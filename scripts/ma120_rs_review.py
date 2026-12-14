"""Review executed trades only, using the last stock bar before the entry signal."""

import argparse
import sys
from pathlib import Path

import polars as pl

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.factors import relative_strength as rs  # noqa: E402

PAIRS = (
    (60, 20),
    (50, 15),
    (50, 20),
    (50, 25),
    (60, 15),
    (60, 25),
    (70, 15),
    (70, 20),
    (70, 25),
)


def relative_windows(bars, benchmark):
    data = rs.compute_relative_strength(
        bars.sort("symbol", "date"),
        ["excess_20", "excess_60"],
        rs.RSContext(instruments=None, benchmark=benchmark),
    ).join(benchmark, on="date", how="left", maintain_order="left", validate="m:1")
    line = pl.when((pl.col("close") > 0) & (pl.col("bench_close") > 0)).then(
        pl.col("close").cast(pl.Float64).log() - pl.col("bench_close").log()
    )
    cols = []
    for n in sorted({n for pair in PAIRS for n in pair}):
        ret = pl.col(f"excess_{n}") if n in (20, 60) else line - line.shift(n)
        cols.append(ret.shift(1).over("symbol").alias(f"pre{n}"))
    return data.select("symbol", "date", *cols)


def report(rows):
    for long, short in PAIRS:
        groups = rows.with_columns(
            strong=pl.col(f"pre{long}") > 0, recent=pl.col(f"pre{short}") > 0
        )
        for (a, b), group in groups.partition_by(
            ["strong", "recent"], as_dict=True
        ).items():
            if (long, short) != (60, 20) and (a, b) != (True, False):
                continue
            p = group["pnl_pct"].sort(descending=True) * 100
            yield dict(
                long_days=long,
                short_days=short,
                long_strong=a,
                short_strong=b,
                n=len(p),
                win_pct=(p > 0).mean() * 100,
                mean_pct=p.mean(),
                median_pct=p.median(),
                without_best_pct=p[1:].mean(),
                without_best_two_pct=p[2:].mean(),
            )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("trades", type=Path)
    args = parser.parse_args()
    trades = pl.read_csv(args.trades).select(
        pl.col("code").alias("symbol"),
        pl.col("entry_signal_date").str.to_date().alias("date"),
        "pnl_pct",
    )
    if trades["pnl_pct"].null_count() or not trades.height:
        raise ValueError("缺少成交收益")
    benchmark = rs.load_benchmark(args.data)
    if benchmark is None:
        raise ValueError("基准行情不可用")
    bars = (
        pl.scan_parquet(args.data / "kline_daily_enriched/date=*/part.parquet")
        .select("date", "symbol", "close")
        .filter(pl.col("symbol").is_in(trades["symbol"].unique().to_list()))
        .collect()
    )
    labels = relative_windows(bars, benchmark)
    joined = trades.join(labels, on=["symbol", "date"], how="left", validate="m:1")
    print(pl.DataFrame(list(report(joined))).write_csv(float_precision=4), end="")


if __name__ == "__main__":
    main()
