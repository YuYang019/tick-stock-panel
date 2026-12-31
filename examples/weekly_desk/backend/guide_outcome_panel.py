"""Immutable, dated weekly evidence shared by the read-only feedback studies."""

import re
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from json import loads
from math import fsum
from pathlib import Path

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension, history, market, risk, swing

# A complete trend observation needs 36 weekly closes. For the quick view read
# at most eight signal weeks plus the final outcome, without the ten-year scan.
FIRST = 35
SPAN = 520
STATES = ("up", "side", "transition", "dry", "down")
GAIN = (0.0, 0.30, 1.0)
DROP = (0.05, 0.15, 0.30)
UNAVAILABLE = "历史周收或当期股票池不完整，请核对本地行情与 P0 归档。"


@dataclass(frozen=True)
class Panel:
    days: list[str]
    codes: list[str]
    close: np.ndarray
    profile: np.ndarray
    barriers: np.ndarray
    names: pl.DataFrame | None


@dataclass(frozen=True)
class _Inputs:
    root: Path
    cut: date
    weeks: tuple
    features: tuple
    members: tuple
    full: bool
    stamp: tuple


def _inputs(view, full):
    weeks = extension.calendar(view.root, view.cut, count=SPAN if full else FIRST + 9)
    if weeks[-1][-1][0].isoformat() != view.day:
        raise HTTPException(409, "周收已变化，请重新核对。")
    home = view.root / "research/p0"
    manifest = home / "current.json"
    # The upper API checked this stamp when selecting the current stock.
    stamp = extension._stamp([manifest])
    if stamp != getattr(view, "stamp", stamp):
        raise HTTPException(409, "股票池刚更新，请重新核对。")
    # A holiday-shortened week may straddle two different archive months.
    bounds = weeks + [[w[0]] for w in weeks if w[0][0].month != w[-1][0].month]
    months = {m: p for k, m, p in swing._objects(view.root, bounds) if k == "features"}
    # A user may have several years of prices but only recent P0 history.
    # Never bridge a month missing from the dated universe.
    offset = 0
    for i, week in enumerate(weeks):
        if any(d.strftime("%Y%m") not in months for d, _ in week):
            offset = i + 1
    weeks = weeks[offset:]
    if len(weeks) <= FIRST:
        raise HTTPException(422, UNAVAILABLE)
    paths = extension.archive_paths(view.root, weeks[-1][-1][0].strftime("%Y%m%d"))
    if not paths:
        raise HTTPException(422, UNAVAILABLE)

    features = tuple(
        dict.fromkeys(months[d.strftime("%Y%m")] for w in weeks for d, _ in w)
    )
    refs = [p for w in weeks for _, p in w] + list(features)
    members = tuple(paths[1:]) if full else ()
    if full:
        refs.extend(members)
        refs.extend(
            p for w in weeks for p in market.index_paths(view.root, [w]) if p.is_file()
        )
        # Old P0 archives have no dated short names. Present the actual code then.
        item = loads(manifest.read_bytes())["files"].get("namechange/all")
        if item:
            digest = item["sha256"]
            if not re.fullmatch("[0-9a-f]{64}", digest):
                raise HTTPException(422, UNAVAILABLE)
            refs.append(home / "objects" / (digest + ".parquet"))
    return _Inputs(
        view.root,
        view.cut,
        tuple(map(tuple, weeks)),
        features,
        members,
        full,
        stamp + extension._stamp(refs),
    )


def _universe(plan):
    days = [w[-1][0].strftime("%Y%m%d") for w in plan.weeks]
    # Same admitted codes and dated SW membership as history._pools. Partition
    # once instead of walking the full ten-year status table on every date.
    states = pl.concat([history._statuses(path, days) for path in plan.features])
    eligible = states.filter(pl.col("listed") & ~pl.col("is_st"))
    axis = eligible.select(pl.col("ts_code").alias("symbol")).unique().sort("symbol")
    numbered = axis.with_row_index("j")
    indices = pl.DataFrame({"trade_date": days}).with_row_index("i")
    entries = (
        eligible.rename({"ts_code": "symbol"})
        .join(numbered, on="symbol")
        .join(indices, on="trade_date")
    )
    shape = len(days), len(axis)
    active = np.zeros(shape, dtype=bool)
    i, j = entries["i"].to_numpy(), entries["j"].to_numpy()
    active[i, j] = True
    if active.sum() != len(entries) or active.sum(1).min() < 2:
        raise HTTPException(422, UNAVAILABLE)
    suspended = np.zeros(shape, dtype=bool)
    suspended[i, j] = entries["suspended"].fill_null(False).to_numpy()
    groups = np.zeros(shape, dtype=np.int32)
    if plan.full:
        sw = pl.concat(
            [pl.read_parquet(p) for p in plan.members], how="diagonal_relaxed"
        )
        labels = (
            sw.select("l2_name")
            .drop_nulls()
            .unique()
            .sort("l2_name")
            .with_row_index("g", offset=1)
        )
        dated = states.partition_by("trade_date", as_dict=True)
        for row, day in enumerate(days):
            pool = extension.dated_membership(dated[(day,)], sw, day)
            info = pool.join(numbered, on="symbol").join(
                labels, on="l2_name", how="left"
            )
            groups[row, info["j"].to_numpy()] = info["g"].fill_null(0).to_numpy()
    return axis, active, suspended, groups


def _peer_status(values, groups):
    """Median 13-week peer change vs. full universe. Remove self before testing."""
    out = np.full(len(groups), -1, dtype=np.int8)
    valid = np.isfinite(values)
    rows = np.flatnonzero((groups > 0) & valid)
    if not len(rows):
        return out
    # Ranks within a group permit all leave-one-out medians in one pass.
    order = rows[np.lexsort((values[rows], groups[rows]))]
    ordered = values[order]
    counts = np.bincount(groups[order])[groups[order]]
    begins = np.flatnonzero(np.r_[True, np.diff(groups[order]) != 0])
    starts = np.repeat(begins, counts[begins])
    at = np.arange(len(order))
    lo, hi = starts + (counts - 2) // 2, starts + (counts - 1) // 2
    known = counts >= 6
    left = (lo + (at <= lo))[known]
    right = (hi + (at <= hi))[known]
    medians = (ordered[left] + ordered[right]) / 2
    out[order[known]] = medians > np.median(values[valid]) + 1e-12
    return out


def _markets(root, weeks):
    # Use the original CSI-first alias rule. A missing week only invalidates
    # windows that need it, never a different date or a substitute index.
    points = {}
    for i in range(0, len(weeks), 24):
        block = weeks[i : i + 24]
        try:
            points.update(market._daily(root, block))
        except (KeyError, ValueError, TypeError, OSError, pl.exceptions.PolarsError):
            for w in block:
                try:
                    points.update(market._daily(root, [w]))
                except (
                    KeyError,
                    ValueError,
                    TypeError,
                    OSError,
                    pl.exceptions.PolarsError,
                ):
                    continue
    prices = np.full(len(weeks), np.nan)
    amounts = prices.copy()
    for i, week in enumerate(weeks):
        if all(d in points for d, _ in week):
            prices[i] = points[week[-1][0]][0]
            amounts[i] = fsum(points[d][1] for d, _ in week) / len(week)
    labels = []
    for i in range(len(weeks)):
        if i < 23 or not np.isfinite(prices[i - 23 : i + 1]).all():
            labels.append(None)
        else:
            item = market.classify_window(
                prices[i - 23 : i + 1], amounts[i - 23 : i + 1]
            )
            labels.append(item["state"])
    return labels


def _features(close, volume, high, active, groups, states):
    ten = risk.aligned_mean(close, 10)
    twenty = risk.aligned_mean(close, 20)
    thirty = risk.aligned_mean(close, 30)
    barriers = np.full_like(close, np.nan)
    profile = np.full_like(close, -1, dtype=np.int16)
    for t in range(26, len(close)):
        c = close[t]
        gain = np.where(active[t], c / close[t - 13] - 1, np.nan)
        if t >= FIRST:
            # Exactly the price part of the public trend screen. No market
            # permission, cap filter, account capacity or later admission.
            level = high[t - 4 : t].max(0)
            rising = extension.above(ten[t], twenty[t]) & extension.above(
                twenty[t], twenty[t - 4]
            )
            shape = extension.trend_signal(
                extension.percentile(gain), rising, c, ten[t], level
            )
            mask = active[t] & shape & extension.above(c, thirty[t])
            barriers[t, mask] = level[mask]
        if not states[t]:
            continue
        level = close[t - 25 : t + 1].max(0)
        half = c / close[t - 26] - 1
        peers = _peer_status(gain, groups[t])
        prior = volume[t - 4 : t].mean(0)
        valid = (peers >= 0) & np.isfinite(level) & np.isfinite(half)
        valid &= (
            np.isfinite(prior) & np.isfinite(volume[t]) & (prior > 0) & (volume[t] > 0)
        )
        # The lowest three bits are the finer features used in the matched
        # comparison. Missing observations have no code and cannot match.
        broad = (
            STATES.index(states[t]) * 4
            + np.searchsorted(GAIN, half + 1e-12, side="right")
        ) * 4
        broad += np.searchsorted(DROP, 1 - c / level + 1e-12, side="right")
        labels = (
            broad * 8
            + extension.above(c, ten[t]) * 4
            + extension.above(volume[t], prior) * 2
            + peers
        )
        profile[t, valid] = labels[valid]
    return profile, barriers


def _build(plan):
    root, weeks = plan.root, plan.weeks
    extension.check_dates(root, [plan.features[-1]], weeks, plan.cut)
    axis, active, suspended, groups = _universe(plan)
    close, volume, high = [np.empty((len(weeks), len(axis))) for _ in range(3)]
    for t in range(0, len(weeks), 52):
        w = weeks[t : t + 52]
        c, _, v, _, h = extension.price_arrays(w, axis, barrier=True)
        close[t : t + 52], volume[t : t + 52], high[t : t + 52] = c, v, h
    close[suspended | ~np.isfinite(close) | (close <= 0)] = np.nan
    # A sparse market partition must not manufacture a strong cross-sectional
    # rank or make a broad withdrawal look like an empty signal list.
    if ((active & np.isfinite(close)).sum(1) < 0.8 * active.sum(1)).any():
        raise HTTPException(422, UNAVAILABLE)
    states = _markets(root, weeks) if plan.full else [None] * len(weeks)
    with np.errstate(all="ignore"):
        profile, barriers = _features(close, volume, high, active, groups, states)
    for matrix in (close, profile, barriers):
        matrix.flags.writeable = False
    return Panel(
        [w[-1][0].isoformat() for w in weeks],
        axis["symbol"].to_list(),
        close,
        profile,
        barriers,
        extension.name_periods(root) if plan.full else None,
    )


@lru_cache(maxsize=2)
def _cached(plan):
    return extension._singleflight(("outcomes-v1", plan), lambda: _build(plan))


def read(view, full):
    plan = _inputs(view, full)
    data = _cached(plan)
    if _inputs(view, full) != plan:
        raise HTTPException(409, "行情或当期股票池刚更新，请重试")
    return data
