# /// script
# requires-python = ">=3.11"
# dependencies = ["polars==1.44.1"]
# ///
"""Label previously executed MA120 trades with information available at signal time."""

import argparse
import json
from bisect import bisect_left
from pathlib import Path

import polars as pl


def label(data):
    """Use previous complete market periods only. Never treat a suspended period as flat."""
    data = data.sort("symbol", "date")
    result = data.select("symbol", "date")
    for span, name in [("1w", "weekly"), ("1mo", "monthly")]:
        numbered = data.with_columns(
            period=pl.col("date").dt.truncate(span).rank("dense")
        )
        bars = numbered.group_by("symbol", "period", maintain_order=True).agg(
            pl.col("close").last(), pl.col("low").min()
        )
        if name == "weekly":
            test = pl.col("close") > pl.col("close").rolling_mean(5)
            lag = 4
        else:
            test = pl.col("low") >= pl.col("low").shift(1)
            lag = 1
        contiguous = pl.col("period") == pl.col("period").shift(lag) + lag
        prior = bars.select(
            "symbol",
            pl.col("period") + 1,
            pl.when(contiguous).then(test).over("symbol").alias(name),
        )
        joined = numbered.select("symbol", "date", "period").join(
            prior,
            on=["symbol", "period"],
            how="left",
            validate="m:1",
            maintain_order="left",
        )
        result = result.with_columns(joined[name])
    return result


def contraction(history, day):
    """Compare five-bar volume through each trough using the V1 search windows."""
    stop = bisect_left(history, (day,))
    if stop < 60 or stop >= len(history) or history[stop][0] != day:
        return None
    rows = history[stop - 60 : stop]
    if any(not v or v <= 0 for row in rows for v in row[1:]):
        return None
    recent = min(range(50, 59), key=lambda i: rows[i][1])
    rebound = max(range(recent - 15, recent - 1), key=lambda i: rows[i][2])
    prior = min(range(rebound - 8, rebound), key=lambda i: rows[i][1])

    def volume(i):
        return sum(row[3] for row in rows[i - 4 : i + 1])

    return volume(recent) < volume(prior)


def review(data_dir, archive, trades):
    m = json.loads((archive / "current.json").read_text())
    trades = trades.with_columns(
        symbol=pl.col("code"), date=pl.col("entry_signal_date").str.to_date()
    )
    all_bars = pl.scan_parquet(
        data_dir / "kline_daily_enriched/date=*/part.parquet"
    ).select("symbol", "date", "low", "close", "high", "volume")
    # Number periods using the market calendar even when every selected stock was suspended.
    symbols = trades["symbol"].unique().to_list()
    calendar = all_bars.select(pl.col("date").unique()).collect()
    bars = all_bars.filter(pl.col("symbol").is_in(symbols)).collect()
    histories = (
        bars.sort("symbol", "date")
        .select("symbol", "date", "low", "high", "volume")
        .rows_by_key("symbol")
    )
    trades = trades.with_columns(
        shrunk=pl.Series(
            [
                contraction(histories.get(c, []), d)
                for c, d in trades.select("symbol", "date").rows()
            ]
        )
    )
    missing = calendar.join(bars.select("date").unique(), on="date", how="anti")
    if missing.height:
        bars = pl.concat(
            [bars, missing.with_columns(symbol=pl.lit("_calendar"))],
            how="diagonal_relaxed",
        )
    inputs = [
        archive / "objects" / (r["sha256"] + ".parquet")
        for k, r in m["files"].items()
        if k.startswith("features/")
    ]
    features = (
        pl.scan_parquet(inputs)
        .filter(pl.col("ts_code").is_in(symbols))
        .rename({"ts_code": "symbol"})
        .with_columns(date=pl.col("trade_date").str.to_date("%Y%m%d"))
        .collect()
    )
    rows = trades.join(
        label(bars), on=["symbol", "date"], how="left", validate="m:1"
    ).join(features, on=["symbol", "date"], how="left", validate="m:1")
    if rows["trade_date"].null_count():
        raise ValueError("成交匹配不到 P0 信号日")
    return rows.with_columns(
        p0_version=pl.lit(m["version"]), both=pl.col("weekly") & pl.col("monthly")
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("trades", type=Path)
    args = parser.parse_args()
    rows = review(args.data, args.archive, pl.read_csv(args.trades))
    print("P0", rows["p0_version"][0], "成交笔数", rows.height)
    pnl = pl.col("pnl_pct") * 100
    for field in [
        "monthly",
        "weekly",
        "both",
        "shrunk",
        "pb_pct",
        "pe_ttm_pct",
        "total_mv_pct",
    ]:
        test = pl.col(field)
        if field.endswith("_pct"):
            test = test <= 0.3
        for item in (
            rows.group_by(test.alias("pass"))
            .agg(
                pl.len(),
                pnl.mean().alias("mean_pct"),
                pnl.median().alias("median_pct"),
                ((pnl > 0).mean() * 100).alias("win_pct"),
                pnl.max().alias("best_pct"),
            )
            .sort("pass")
            .to_dicts()
        ):
            print(field, item)


if __name__ == "__main__":
    main()
