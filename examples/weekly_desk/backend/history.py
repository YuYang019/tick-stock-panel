"""Read completed weekly cross sections from one shared daily price scan."""

import json
from datetime import date
from pathlib import Path

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension, swing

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


def _archives(data, weeks, warmup=WARMUP):
    days = [week[-1][0].strftime("%Y%m%d") for week in weeks[warmup:]]
    by_month = {day[:6]: day for day in days}
    archives = [extension.archive_paths(data, day) for day in by_month.values()]
    if not all(archives):
        raise HTTPException(422, "周线跟踪需要完整的 P0 历史股票池和申万行业归档。")
    return days, archives


def _pools(data, weeks, cut, warmup=WARMUP):
    days, archives = _archives(data, weeks, warmup)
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


def _axis(pools):
    # The union is only a storage index. RPS and eligibility use that week's pool.
    return (
        pl.concat([pool.select("symbol") for pool in pools])
        .unique()
        .with_row_index("j")
    )


def frames(data: Path, cut: date, count: int = 18, *, marks=None) -> list[pl.DataFrame]:
    """Oldest first, ending at or before complete_friday. No latest-pool fallback."""
    if count < MIN_FRAMES:
        raise HTTPException(422, "周线跟踪至少需要对比 5 周。")
    weeks = extension.calendar(data, cut, count=count + WARMUP)
    if len(weeks) < WARMUP + MIN_FRAMES:
        raise HTTPException(422, "周线跟踪需要至少 53 个完整交易周，才能对比 5 周。")
    pools = _pools(data, weeks, cut)
    symbols = _axis(pools)
    enabled = extension.phase_enabled()
    *prices, amount = extension.price_arrays(
        weeks, symbols, include_amount=True, include_low=enabled
    )
    phase_high = prices.pop() if enabled else None
    low = prices.pop() if enabled else None
    days = [w[-1][0].isoformat() for w in weeks]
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
        age = len(weeks) - 1 - i
        if enabled:
            fields = dict(
                week_high=phase_high[i, columns],
                week_low=low[i, columns],
                week_volume=arrays[2][-1],
                c4=arrays[0][-5:-1].max(axis=0),
                h4=phase_high[i - 4 : i, columns].max(axis=0),
            )
            weekly = weekly.with_columns(
                **{
                    key: pl.Series(value, nan_to_null=True)
                    for key, value in fields.items()
                }
            )
        full = age in (0, 1, 2, 3, 4, 13, 17)
        needs_phase = enabled and (full or age < 14)
        result.append(
            extension.rows_frame(
                weekly,
                arrays,
                days=days[max(0, i - 49) : i + 1] if needs_phase else None,
                low=low[max(0, i - 49) : i + 1, columns] if needs_phase else None,
                phase_high=phase_high[max(0, i - 49) : i + 1, columns]
                if needs_phase
                else None,
                full_phase=full,
            )
        )
    return result


@np.errstate(invalid="ignore", divide="ignore")
def plan_rows(
    symbols,
    pools,
    close,
    high,
    volume,
    *,
    alert_weeks,
    trend_weeks,
    exit_weeks,
    cycle_weeks,
):
    """Rerank in each week's own eligible universe. Only the last week is published."""
    previous = np.zeros(len(symbols), bool)
    for i, pool in enumerate(pools, start=WARMUP):
        rows = pool.join(symbols, on="symbol", how="left").sort("symbol")
        idx = rows["j"].to_numpy()
        c, h, v = (
            np.ascontiguousarray(x[i - WARMUP : i + 1, idx])
            for x in (close, high, volume)
        )
        last = c[-1]
        quick = last / c[-1 - alert_weeks] - 1
        rps = extension.percentile(quick)
        # Reuse the published rules including the fixed 13-week strength and
        # the 13-week reclaim cooldown. A personal window cannot relabel either.
        facts = extension.indicators(c, h, v, c)
        above = extension.above
        h4 = h[-5:-1].max(axis=0)
        base = above(last, facts["m30"]) & above(last, facts["m10"])
        official = base & facts["trend"]
        reversal = base & facts["reclaim"] & ~facts["repeated"]
        strength, rank, trend = facts["r13"], facts["rps"], official
        if trend_weeks != 13:
            strength = last / c[-1 - trend_weeks] - 1
            rank = extension.percentile(strength)
            m20 = extension.rolling(c, 20)
            rising = above(facts["m10"], m20[-1]) & above(m20[-1], m20[-5])
            trend = base & extension.trend_signal(rank, rising, last, facts["m10"], h4)
        if not all(np.isfinite(x).any() for x in (rps, rank, facts["rps"])):
            raise HTTPException(422, "相对强度缺少足够的同期报价，无法核对启动预警。")
        alert = (
            (rps >= 90)
            & above(last, h4)
            & above(last, facts["m10"])
            & (facts["vol"] >= 1.5)
            & ~(trend | official | reversal)
        )
        if "suspended" in rows.columns:
            tradable = ~rows["suspended"].fill_null(False).to_numpy()
            trend &= tradable
            alert &= tradable
        if i < len(close) - 1:
            previous[idx] |= alert
    ma = extension.rolling(c, exit_weeks)
    cycle = extension.rolling(c, cycle_weeks)
    return rows.select("symbol").with_columns(
        alert=pl.Series(alert),
        alert_fresh=pl.Series(alert & ~previous[idx]),
        alert_return=pl.Series(quick, nan_to_null=True),
        alert_rps=pl.Series(rps, nan_to_null=True),
        plan_trend=pl.Series(trend),
        plan_return=pl.Series(strength, nan_to_null=True),
        plan_rps=pl.Series(rank, nan_to_null=True),
        plan_ma=pl.Series(ma[-1], nan_to_null=True),
        plan_prev_ma=pl.Series(ma[-2], nan_to_null=True),
        plan_cycle=pl.Series(cycle[-1], nan_to_null=True),
        plan_prev_cycle=pl.Series(cycle[-2], nan_to_null=True),
        h4=pl.Series(h4, nan_to_null=True),
    )


def plans(data, as_of, **settings):
    """Personal windows never affect the public board, replay or archive."""
    cut = extension.complete_friday(as_of)
    weeks = extension.calendar(data, cut, count=WARMUP + MIN_FRAMES)
    if len(weeks) < WARMUP + MIN_FRAMES:
        raise HTTPException(422, "启动预警需要至少 53 个完整交易周。")
    _, archives = _archives(data, weeks)
    paths = {p for archive in archives for p in archive}
    refs = [
        data / "research/p0/current.json",
        *sorted(paths),
        *[p for w in weeks for _, p in w],
    ]
    stamp = extension._stamp(refs)
    source = json.loads(extension.snapshot(data, cut))["swing"]

    def load():
        pools = _pools(data, weeks, cut)
        symbols = _axis(pools)
        c, _, v, _, h = extension.price_arrays(weeks, symbols, barrier=True)
        return symbols, pools, c, h, v

    def compute():
        inputs = extension._singleflight(("plan-inputs", data, cut, stamp), load)
        rows = plan_rows(*inputs, **settings)
        candidates = rows.filter(
            pl.col("plan_trend") | pl.col("symbol").is_in(source["reversal"])
        )
        halted = set(inputs[1][-1].filter(pl.col("suspended"))["symbol"])
        amounts = swing._capacity(
            weeks, [s for s in candidates["symbol"] if s not in halted]
        )
        rows = rows.with_columns(
            plan_adv20=pl.Series(
                [amounts.get(s) for s in rows["symbol"]],
                dtype=pl.Float64,
                nan_to_null=True,
            )
        )
        return json.dumps(
            dict(
                day=source["day"],
                source_id=source["source_id"],
                settings=settings,
                columns=rows.columns,
                rows=rows.rows(),
            ),
            allow_nan=False,
            separators=(",", ":"),
        ).encode()

    key = (
        "plans",
        data,
        cut,
        stamp,
        source["source_id"],
        tuple(sorted(settings.items())),
    )
    result = extension._singleflight(key, compute)
    if extension._stamp(refs) != stamp:
        raise HTTPException(409, "行情或归档刚完成更新，请重新扫描。")
    return result
