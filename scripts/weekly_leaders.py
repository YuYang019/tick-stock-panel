"""Weekly leadership candidates; use only bars known at the signal close."""

import argparse
import json
from pathlib import Path

import pandas as pd
import polars as pl

from weekly_etf_trend import weekly_target


def screener(close, high, eligible):
    mean10 = close.rolling(10).mean()
    mean20 = close.rolling(20).mean()
    ret = (close / close.shift(13) - 1).where(eligible)
    rank = ret.rank(axis=1, ascending=False, method="min")
    total = ret.count(axis=1)
    strength = 100 * (1 - (rank - 1).div(total - 1, axis=0))
    trend = (close > mean10) & (mean10 > mean20) & (mean20 > mean20.shift(4))
    trigger = (close > high.rolling(4).max().shift(1)) & (close > mean10) & eligible
    return trigger, trigger & trend & (strength >= 90), rank, total, strength


def run(data, root, out, symbol):
    m = json.loads((root / "current.json").read_text())
    files = [
        root / "objects" / (r["sha256"] + ".parquet")
        for k, r in m["files"].items()
        if k.startswith("features/")
    ]
    info = pl.scan_parquet(files).select(
        pl.col("trade_date").str.to_date("%Y%m%d").alias("date"),
        pl.col("ts_code").alias("symbol"),
        (pl.col("listed") & ~pl.col("is_st")).alias("ok"),
    )
    bars = pl.scan_parquet(data / "kline_daily_enriched/date=*/part.parquet").select(
        "date", "symbol", "open", "high", "low", "close", "volume"
    )
    bars = bars.filter(
        pl.col("date").is_between(pl.date(2023, 1, 1), pl.date(2026, 12, 11))
    )
    weekly = (
        bars.sort("date")
        .group_by(pl.col("date").dt.truncate("1w").alias("week"), "symbol")
        .agg(
            pl.col("date").last(),
            pl.col("high").max(),
            pl.col("low").min(),
            pl.col("close").last(),
            pl.col("volume").last(),
        )
        .filter(pl.col("date") == pl.col("date").max().over("week"))
        .join(info, on=["date", "symbol"], how="left")
        .select(
            "date",
            "symbol",
            "close",
            "high",
            "low",
            ((pl.col("volume") > 0) & pl.col("ok")).fill_null(False).alias("ok"),
        )
        .collect()
    )
    f = pd.DataFrame(weekly.to_dict(as_series=False))
    f.date = pd.to_datetime(f.date)
    panel = f.pivot(index="date", columns="symbol").sort_index()
    trigger, leader, rank, total, strength = screener(
        panel.close, panel.high, panel.ok.eq(True)
    )
    s = pd.DataFrame(
        dict(
            close=panel.close[symbol],
            high=panel.high[symbol],
            low=panel.low[symbol],
            ma10=panel.close[symbol].rolling(10).mean(),
            ma20=panel.close[symbol].rolling(20).mean(),
            rank=rank[symbol],
            total=total,
            rps=strength[symbol],
            trigger=trigger[symbol],
            leader=leader[symbol],
            candidates=leader.sum(axis=1),
            all_breakouts=trigger.sum(axis=1),
        )
    )
    s = s.loc["2024-12-13":]
    out.mkdir(exist_ok=True, parents=True)
    s.to_csv(out / "leader.csv")
    print(s[s.trigger].round(2).to_string())
    if not s.leader.any():
        return
    start = s.index[s.leader][0]
    # Recompute on a prefix to ensure that today's candidate list is invariant to the future.
    prefix = screener(
        panel.close.loc[:start], panel.high.loc[:start], panel.ok.loc[:start].eq(True)
    )
    if not prefix[1].iloc[-1].equals(leader.loc[start]):
        raise ValueError("截断后候选发生变化")
    pool = leader.columns[leader.loc[start]].to_list()
    sample = bars.filter(pl.col("symbol").is_in(pool)).sort("date").collect()
    d = pd.DataFrame(sample.to_dict(as_series=False))
    d.date = pd.to_datetime(d.date)
    all_days = d.pivot(index="date", columns="symbol")
    first = all_days.index[all_days.index > start][0]
    stock_names = dict(
        pl.read_parquet(
            data / "instruments/instruments.parquet", columns=["symbol", "name"]
        ).rows()
    )

    def names(day):
        stocks = leader.columns[leader.loc[day]]
        return pd.DataFrame(
            dict(
                symbol=stocks,
                name=[stock_names.get(c, "") for c in stocks],
                date=day,
                rank=rank.loc[day, stocks].values,
                rps=strength.loc[day, stocks].values,
                close=panel.close.loc[day, stocks].values,
                ma10=panel.close[stocks].rolling(10).mean().loc[day].values,
                ma20=panel.close[stocks].rolling(20).mean().loc[day].values,
            )
        ).sort_values("rank")

    cohort = names(start)
    detail = []
    for code in pool:
        q = all_days.xs(code, axis=1, level=1)
        below = panel.close[code] < panel.close[code].rolling(10).mean()
        stop = below.index[(below.index > start) & below]
        entry = q.loc[first, "open"]
        can_exit = (
            q.loc[(q.index > stop[0]) & (q.volume > 0)] if len(stop) else q.iloc[:0]
        )
        exit_day = can_exit.index[0] if len(can_exit) else q.index[-1]
        price = q.loc[exit_day, "open" if len(can_exit) else "close"]
        detail.append(
            dict(
                symbol=code,
                entry_day=first,
                entry=entry,
                exit_day=exit_day,
                exit=price,
                held=not len(can_exit),
                gross=price / entry - 1,
                entry_gap=entry / panel.close.loc[start, code] - 1,
                locked=q.loc[first, "high"] == q.loc[first, "low"],
            )
        )
    cohort.merge(pd.DataFrame(detail), on="symbol", validate="1:1").to_csv(
        out / "cohort.csv", index=False
    )
    names(leader.index[-1]).to_csv(out / "last.csv", index=False)
    daily = pd.DataFrame(
        bars.filter(pl.col("symbol") == symbol)
        .sort("date")
        .collect()
        .to_dict(as_series=False)
    )
    daily.date = pd.to_datetime(daily.date)
    daily = daily.set_index("date")
    dates = daily.index
    events = []
    for rule in ("w10", "w10x2", "wlow4"):
        target = weekly_target(daily, rule)
        changes = target.ne(target.shift(1, fill_value=False))
        for d in dates[changes]:
            if d < pd.Timestamp("2024-12-13"):
                continue
            i = dates.get_loc(d)
            events.append(
                dict(
                    rule=rule,
                    signal=dates[i - 1].date(),
                    day=d.date(),
                    buy=bool(target[d]),
                    price=daily.loc[d, "open"],
                    gap=daily.loc[d, "open"] / daily.iloc[i - 1].close - 1,
                )
            )
    e = pd.DataFrame(events)
    print(e.round(3).to_string(index=False))
    e.to_csv(out / "actions.csv", index=False)
    daily.loc["2024-12-13":].to_csv(out / "daily.csv")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("archive", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--symbol", default="688498.SH")
    args = p.parse_args()
    run(args.data, args.archive, args.out, args.symbol)
