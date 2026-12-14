"""Read completed weekly cross sections from one shared daily price scan."""

from datetime import date
from pathlib import Path

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension

# Reclaim has a 36-week lookback plus a 13-week repeat check.
WARMUP = 48
MIN_FRAMES = 5


def _statuses(path, days):
    schema = pl.read_parquet_schema(path)
    status = pl.lit(None, dtype=pl.Boolean)
    for field in ("suspended", "is_suspended"):
        if field in schema:
            status = pl.col(field).cast(pl.Boolean)
            break
    return (
        pl.scan_parquet(path)
        .filter(pl.col("trade_date").is_in(days))
        .select("trade_date", "ts_code", "listed", "is_st", suspended=status)
        .collect()
    )


def _pools(data, weeks, cut):
    days = [week[-1][0].strftime("%Y%m%d") for week in weeks[WARMUP:]]
    by_month = {day[:6]: day for day in days}
    archives = [extension.archive_paths(data, day) for day in by_month.values()]
    if not all(archives):
        raise HTTPException(422, "周线跟踪需要完整的 P0 历史股票池和申万行业归档。")
    extension.check_dates(data, archives[-1], weeks, cut)
    members = pl.concat(
        [pl.read_parquet(p) for p in archives[-1][1:]], how="diagonal_relaxed"
    )
    statuses = pl.concat([_statuses(paths[0], days) for paths in archives])
    result = []
    for day in days:
        info = statuses.filter(pl.col("trade_date") == day)
        pool = extension.dated_membership(info, members, day)
        result.append(
            pool.join(
                info.select(pl.col("ts_code").alias("symbol"), "suspended"),
                on="symbol",
                how="left",
                validate="1:1",
            )
        )
    return result


def _extremes(close):
    """Compare with all 26 preceding closes. Missing observations are unknown."""
    window = close[-27:]
    missing = pl.Series(~np.isfinite(window).all(axis=0))
    return {
        "new_high": pl.Series(window[-1] > window[:-1].max(axis=0)).set(missing, None),
        "new_low": pl.Series(window[-1] < window[:-1].min(axis=0)).set(missing, None),
    }


def frames(data: Path, cut: date, count: int = 18, *, marks=None) -> list[pl.DataFrame]:
    """Oldest first, ending at or before complete_friday. No latest-pool fallback."""
    if count < MIN_FRAMES:
        raise HTTPException(422, "周线跟踪至少需要对比 5 周。")
    weeks = extension.calendar(data, cut, count=count + WARMUP)
    if len(weeks) < WARMUP + MIN_FRAMES:
        raise HTTPException(422, "周线跟踪需要至少 53 个完整交易周，才能对比 5 周。")
    pools = _pools(data, weeks, cut)
    # The union is only a storage index. RPS and eligibility use that week's pool.
    symbols = (
        pl.concat([pool.select("symbol") for pool in pools])
        .unique()
        .with_row_index("j")
    )
    *prices, amount = extension.price_arrays(weeks, symbols, include_amount=True)
    if marks is not None:
        names = symbols["symbol"].to_list()
        # One more price than sector frames is needed for the 13-week return.
        marks.extend(
            dict(zip(names, pl.Series(row, nan_to_null=True).to_list(), strict=True))
            for row in prices[0][WARMUP - 1 :]
        )
    result = []
    for i, pool in enumerate(pools, start=WARMUP):
        indexed = pool.join(symbols, on="symbol", how="left")
        columns = indexed["j"].to_numpy()
        arrays = [
            np.ascontiguousarray(x[max(0, i - 49) : i + 1, columns]) for x in prices
        ]
        weekly = indexed.drop("j").with_columns(
            day=pl.lit(weeks[i][-1][0].isoformat()),
            amount=pl.Series(amount[i, columns], nan_to_null=True),
            **_extremes(arrays[0]),
        )
        result.append(extension.rows_frame(weekly, arrays))
    return result
