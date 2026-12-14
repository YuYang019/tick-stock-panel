"""Generate closing signals on completed A-share weeks, before portfolio execution.

Use the same adjusted bars, market calendar and P0 vintage for prefix comparisons.
The supplied end date must be the last actual session in a completed exchange week.
"""

import argparse
import json
from datetime import date
from itertools import groupby
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from weekly_leaders import screener


def read_panels(data, root, end, *, with_volume=False):
    """Use one row per market week. A missing final session stays missing."""
    files = sorted((data / "kline_daily_enriched").glob("date=*/part.parquet"))
    dates = {date.fromisoformat(p.parent.name[5:]): p for p in files}
    if end not in dates:
        raise ValueError("Signal date absent from daily history")
    weeks = []
    for _, days in groupby(dates, key=lambda day: day.isocalendar()[:2]):
        days = list(days)
        if days[-1] <= end:
            weeks.append(days)
    ends = [week[-1] for week in weeks]
    if not ends or ends[-1] != end:
        raise ValueError("Expected a completed market week")
    manifest = json.loads((root / "current.json").read_text())
    features = [
        root / "objects" / (r["sha256"] + ".parquet")
        for k, r in manifest["files"].items()
        if k.startswith("features/")
    ]
    info = (
        pl.scan_parquet(features)
        .filter(pl.col("trade_date").is_in([d.strftime("%Y%m%d") for d in ends]))
        .select(
            pl.col("trade_date").str.to_date("%Y%m%d").alias("date"),
            pl.col("ts_code").alias("symbol"),
            (pl.col("listed") & ~pl.col("is_st")).alias("ok"),
        )
        .collect()
    )
    if set(ends) - set(info["date"].unique().to_list()):
        raise ValueError("P0 coverage missing for one or more market weeks")
    batches = []
    for i in range(0, len(weeks), 20):
        batch = weeks[i : i + 20]
        batches.append(
            pl.scan_parquet([dates[d] for w in batch for d in w])
            .select("symbol", "date", "high", "close", "volume")
            .sort("date")
            .group_by(pl.col("date").dt.truncate("1w").alias("week"), "symbol")
            .agg(
                pl.col("date").last(),
                pl.col("high").max(),
                pl.col("close").last(),
                pl.col("volume").last(),
                pl.col("volume").mean().alias("daily_volume"),
            )
            .filter(pl.col("date").is_in([w[-1] for w in batch]))
            .drop("week")
            .collect()
        )
    weekly = pl.concat(batches)
    del batches
    symbols = weekly["symbol"].unique().sort().to_list()
    weekly = (
        weekly.join(info, on=["date", "symbol"], how="left", validate="1:1")
        .join(pl.DataFrame({"date": ends}).with_row_index("i"), on="date")
        .join(pl.DataFrame({"symbol": symbols}).with_row_index("j"), on="symbol")
        .select(
            "i",
            "j",
            "high",
            "close",
            "daily_volume",
            ((pl.col("volume") > 0) & pl.col("ok")).fill_null(False).alias("ok"),
        )
    )

    def panel(name):
        values = np.full((len(ends), len(symbols)), False if name == "ok" else np.nan)
        values[weekly["i"].to_numpy(), weekly["j"].to_numpy()] = weekly[name].to_numpy()
        return pd.DataFrame(values, index=pd.to_datetime(ends), columns=symbols)

    result = panel("close"), panel("high"), panel("ok")
    return (*result, panel("daily_volume")) if with_volume else result


def signals(close, high, eligible, start):
    """Rank B by 13-week RPS and the same candidates by signed path efficiency.

    Efficiency is net log return divided by total absolute weekly log moves.
    B_simple ranks all weekly breakouts by distance above the prior four-week high.
    """
    _, leader, rank, total, rps = screener(close, high, eligible)
    prior = high.rolling(4).max().shift(1)
    basic = eligible & (close > prior)
    log_moves = np.log(close).diff()
    distance = log_moves.abs().rolling(13).sum()
    efficiency = (100 * log_moves.rolling(13).sum() / distance).mask(distance == 0, 0)
    breakout = 100 * (close / prior - 1)
    days = np.array(close.index.strftime("%Y-%m-%d").tolist())
    symbols = np.array(close.columns.tolist())

    def rows(case, selected, scores):
        i, j = np.nonzero(selected.to_numpy() & (close.index.date >= start)[:, None])
        score = scores.to_numpy()[i, j]
        if not np.isfinite(score).all():
            raise ValueError(f"Nonfinite score for {case}")
        return pl.DataFrame(
            dict(day=days[i], symbol=symbols[j], score=score)
        ).with_columns(case=pl.lit(case))

    result = pl.concat(
        [
            rows("B", leader, rps),
            rows("B_smooth", leader, efficiency),
            rows("B_simple", basic, breakout),
        ]
    ).sort(["day", "case", "score", "symbol"], descending=[False, False, True, False])
    selected = leader.iloc[-1].to_numpy()

    def last(frame):
        return frame.iloc[-1, selected].to_numpy()

    latest = pl.DataFrame(
        dict(
            symbol=symbols[selected],
            close=last(close),
            high=last(high),
            prior_4w_high=last(prior),
            breakout_pct=last(breakout),
            ma10=last(close.rolling(10).mean()),
            ma20=last(close.rolling(20).mean()),
            ma20_4w_ago=last(close.rolling(20).mean().shift(4)),
            return_13w_pct=last((close / close.shift(13) - 1) * 100),
            rank=last(rank),
            rps=last(rps),
            efficiency=last(efficiency),
        )
    ).with_columns(day=pl.lit(str(days[-1])), total=pl.lit(int(total.iloc[-1])))
    return result, latest.sort(["rps", "symbol"], descending=[True, False])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("root", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--start", type=date.fromisoformat, default=date(2017, 12, 29))
    p.add_argument("--end", type=date.fromisoformat, default=date(2026, 12, 11))
    args = p.parse_args()
    result, latest = signals(*read_panels(args.data, args.root, args.end), args.start)
    args.out.mkdir(parents=True, exist_ok=True)
    result.write_csv(args.out / "B.csv", float_precision=8)
    latest.write_csv(args.out / "B_latest.csv", float_precision=8)
    print(
        result.group_by("case").agg(
            pl.len(), pl.col("day").n_unique(), pl.col("symbol").n_unique()
        )
    )


if __name__ == "__main__":
    main()
