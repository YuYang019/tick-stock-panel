"""Separate forward returns for every candidate from capital-constrained fills."""

import argparse
from pathlib import Path
import polars as pl
from dual_portfolio import weekly_pool, week_ends, FIRST, LAST, clustered


def outcomes(data, archive, folder):
    files = {
        p.parent.name[5:]: p
        for p in sorted((data / "kline_daily_enriched").glob("date=*/part.parquet"))
        if FIRST <= p.parent.name[5:] <= LAST
    }
    days = list(files)
    ends = week_ends(days)
    signal = [days[i] for i in ends]
    execution = [days[i + 1] for i in ends]
    calendar = pl.DataFrame(
        {"day": signal, "buy": execution, "sell": execution[13:] + [None] * 13}
    ).drop_nulls()
    prices = (
        pl.scan_parquet([files[d] for d in execution])
        .filter((pl.col("volume") > 0) & (pl.col("open") > 0))
        .select(
            "symbol",
            pl.col("date").cast(pl.String).alias("buy"),
            pl.col("open").alias("p0"),
        )
        .collect()
    )
    pool = (
        weekly_pool(archive)
        .filter(pl.col("day").is_in(signal))
        .select("day", "symbol")
        .collect()
    )
    panel = (
        pool.join(calendar, on="day")
        .join(prices, on=["buy", "symbol"])
        .join(prices.rename({"buy": "sell", "p0": "p1"}), on=["sell", "symbol"])
        .with_columns(ret=pl.col("p1") / pl.col("p0") - 1)
        .select("day", "symbol", "ret")
        .with_columns(market=pl.col("ret").mean().over("day"))
    )
    rows = (
        pl.read_csv(folder / "ranks.csv")
        .join(calendar, on="day")
        .join(panel, on=["day", "symbol"], how="left", validate="m:1")
    )
    clusters = clustered(rows)
    clusters.group_by(
        "case", "day", "buy", "sell", "l3_code", "l3_name", "fine_n", "fine_hits"
    ).agg(
        valid=pl.col("ret").count(),
        avg=pl.col("ret").mean(),
        bench=pl.col("market").mean(),
    ).with_columns(excess=pl.col("avg") - pl.col("bench")).sort(
        ["case", "day", "l3_code"]
    ).write_csv(folder / "industries.csv")
    stats = []
    for name, mask in [
        ("all", pl.lit(True)),
        (
            "cluster",
            pl.col("l3_code").is_not_null()
            & (pl.col("fine_hits") >= 3)
            & (4 * pl.col("fine_hits") >= pl.col("fine_n")),
        ),
        ("top10", pl.col("rank") <= 10),
        ("size10", pl.col("cap_rank") <= 10),
        (
            "sector",
            (pl.col("peers") >= 3) & (pl.col("peers") >= 0.05 * pl.col("sector_n")),
        ),
    ]:
        groups = (
            rows.filter(mask)
            .group_by("case", "day")
            .agg(
                n=pl.len(),
                valid=pl.col("ret").count(),
                avg=pl.col("ret").mean(),
                bench=pl.col("market").mean(),
                win=(pl.col("ret") > pl.col("market")).mean(),
            )
            .with_columns(group=pl.lit(name), excess=pl.col("avg") - pl.col("bench"))
        )
        stats.append(groups)
    runs = pl.concat(stats).sort(["case", "group", "day"])
    runs.write_csv(folder / "weekly_forward.csv")
    result = (
        runs.group_by("case", "group")
        .agg(
            pl.col("avg").count().alias("weeks"),
            pl.col("n").sum(),
            pl.col("valid").sum(),
            pl.col("avg", "bench", "excess", "win").mean(),
            pl.col("excess").filter(pl.col("day") < "2024-01-01").mean().alias("early"),
            pl.col("excess").filter(pl.col("day") >= "2024-01-01").mean().alias("late"),
        )
        .sort(["case", "group"])
    )
    result.write_csv(folder / "forward.csv")
    print(result)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("data", "archive", "folder"):
        p.add_argument(name, type=Path)
    args = p.parse_args()
    outcomes(args.data, args.archive, args.folder)
