"""Lower-wick recoveries for the existing weekly desk. No trade decisions."""

from datetime import date
from functools import lru_cache

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension as ext, history, lifecycle, priority_snapshot


def reclaim(bars):
    """120 consecutive quotes ending at the close being assessed."""
    if len(bars) != 120:
        return None
    o, h, low, close, volume, amount = bars.T
    if (
        not np.isfinite(bars[:, :5]).all()
        or (bars[:, :5] <= 0).any()
        or (low > np.minimum(o, close)).any()
        or (h < np.maximum(o, close)).any()
        or not np.isfinite(amount[-20:]).all()
        or amount[-20:].mean() < 20_000_000
    ):
        return None
    offset = int(np.argmin(low[-41:-1])) - 40
    level = low[offset - 1]
    if not low[-1] < level < close[-1]:
        return None
    # Twenty prior ATR14s, excluding the signal day and including overnight gaps.
    tr = np.maximum(h[-34:-1], close[-35:-2]) - np.minimum(low[-34:-1], close[-35:-2])
    buffer = float(np.median(np.convolve(tr, np.ones(14) / 14, "valid"))) / 4
    if low[-1] >= level - buffer:
        return None
    return offset, float(level), buffer


def project(days, bars, entries, market):
    """A weak-market first reclaim also consumes this week's observation."""
    out = {}
    last = -10
    for w in entries:
        for t in range(w + 1, min(w + 11, len(days))):
            if t < 119 or t - last < 10:
                continue
            candidate = reclaim(bars[t - 119 : t + 1])
            if not candidate:
                continue
            breadth = market(t)
            if breadth is None or not np.isfinite(breadth):
                continue
            last = t
            if breadth < 0.01:
                break
            offset, level, buffer = candidate
            fact = dict(
                day=days[t],
                week=days[w],
                origin=days[t + offset],
                level=level,
                buffer=buffer,
                low=float(bars[t, 2]),
                close=float(bars[t, 3]),
                market=float(breadth),
            )
            # T is the next open. Freeze the original support through T+2.
            lost = None
            for i in range(t, min(len(days), t + 4)):
                p, vol = bars[i, 3:5]
                if not np.isfinite([p, vol]).all() or min(p, vol) <= 0:
                    break
                if p < level and not lost:
                    lost = days[i]
                out[days[i]] = dict(fact, lost=lost)
            break
    return out


@lru_cache(maxsize=40)
def _market(day, files, paths, stamp):
    """Use the signal day's industry and listing status, not the latest pool."""
    members = pl.concat([pl.read_parquet(p) for p in paths[1:]], how="diagonal_relaxed")
    pool = ext.dated_membership(history._statuses(paths[0], [day]), members, day)
    pool = pool.filter(pl.col("l3_code").is_not_null()).select("symbol")
    today = (
        ext._quotes([files[1]], ["open", "high", "close"])
        .filter(
            pl.all_horizontal(
                [
                    pl.col(k).is_finite() & (pl.col(k) > 0)
                    for k in ("open", "high", "close", "volume")
                ]
            )
        )
        .select("symbol", "close")
        .collect()
    )
    prev = ext._quotes([files[0]], ["close"]).select("symbol", prior="close").collect()
    frame = pool.join(today, on="symbol", validate="1:1").join(
        prev, on="symbol", validate="1:1"
    )
    frame = frame.filter(pl.col("prior").is_finite() & (pl.col("prior") > 0))
    return frozenset(pool["symbol"]), (frame["close"] / frame["prior"] - 1).median()


def read(view, symbol, through):
    if symbol not in view.stocks:
        raise HTTPException(404, "当前截面无此股票")
    if through > view.request_day:
        return view.reply(symbol=symbol, unavailable=True)
    if through < date.fromisoformat(view.day):
        raise HTTPException(422, "日线复核日期不符")
    weeks = ext.calendar(view.root, through, count=100)
    if weeks[-1][-1][0] != through:
        return view.reply(symbol=symbol, unavailable=True)
    paths = ext.archive_paths(view.root, through.strftime("%Y%m%d"))
    if not paths:
        return view.reply(symbol=symbol, unavailable=True)
    ext.check_dates(view.root, paths, weeks, through, daily=True)
    # Reuse the same verified weekly snapshots as the desk, including old picks.
    priority_snapshot.read(view)
    frames = lifecycle.archive(view, 53)
    days = [str(d) for w in weeks for d, _ in w]
    files = [p for w in weeks for _, p in w]
    entries = [
        i
        for i, day in enumerate(days)
        if day in frames
        and frames[day]
        and frames[day]["version"] == priority_snapshot.VERSION
        and symbol in frames[day]["selected"]
    ]
    result = {}
    if entries:
        start = max(0, entries[0] - 119)
        stamp = ext._stamp(files[start:])
        fields = ["open", "high", "low", "close", "volume", "amount"]
        prices = (
            ext._quotes(files[start:], fields)
            .filter(pl.col("symbol") == symbol)
            .select("date", *fields)
            .collect()
        )
        if prices["date"].n_unique() != prices.height:
            raise HTTPException(409, "日线重复")
        rows = {str(d): values for d, *values in prices.iter_rows()}
        bars = np.array(
            [rows.get(d, [np.nan] * len(fields)) for d in days], dtype=float
        )

        def market(t):
            day = days[t].replace("-", "")
            refs = tuple(ext.archive_paths(view.root, day))
            pair = tuple(files[t - 1 : t + 1])
            if not refs:
                raise HTTPException(422, "缺少信号日股票池")
            pool, median = _market(day, pair, refs, ext._stamp(pair + refs))
            return median if symbol in pool else None

        result = project(days, bars, entries, market)
        if stamp != ext._stamp(files[start:]):
            raise HTTPException(409, "日线行情已更新")
    return view.reply(symbol=symbol, through=str(through), repairs=result)
