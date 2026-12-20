"""Lower-wick recoveries for the existing weekly desk. No trade decisions."""

from collections import defaultdict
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
    return _scan(view, through, symbol)


def summary(view, through):
    return _scan(view, through, None)


def _entries(days, frames, symbol):
    """A pick can trigger on sessions 1..10 and remain visible three more."""
    selected = defaultdict(list)
    missing = 0
    last = len(days) - 1
    for i, day in enumerate(days):
        if day not in frames or i == last:
            continue
        frame = frames[day]
        if not frame or frame["version"] != priority_snapshot.VERSION:
            if last - i <= 13:
                missing += 1
            continue
        for k in frame["selected"]:
            selected[k].append(i)
    if symbol is not None:
        return {symbol: selected[symbol]} if symbol in selected else {}, missing
    # Keep older entries for cooldown, even when they have left the visible list.
    return {k: idx for k, idx in selected.items() if last - idx[-1] <= 13}, missing


def _scan(view, through, symbol):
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
    frame = priority_snapshot.read(view)
    frames = lifecycle.archive(view, 53)
    if not frames or not frames.get(view.day):
        return view.reply(symbol=symbol, unavailable=True)
    days = [str(d) for week in weeks for d, _ in week]
    files = [p for week in weeks for _, p in week]
    entries, missing = _entries(days, frames, symbol)
    keys = [k for k in entries if k in view.stocks]
    repairs = {}
    unavailable = len(entries) - len(keys)
    if keys:
        start = max(0, min(entries[k][0] for k in keys) - 119)
        stamp = ext._stamp(files[start:])
        fields = ["open", "high", "low", "close", "volume", "amount"]
        prices = (
            ext._quotes(files[start:], fields)
            .filter(pl.col("symbol").is_in(keys))
            .select("symbol", "date", *fields)
            .collect()
        )
        if prices.n_unique(["symbol", "date"]) != prices.height:
            raise HTTPException(409, "日线重复")
        quotes = {k: {} for k in keys}
        for k, d, *values in prices.iter_rows():
            quotes[k][str(d)] = values

        def breadth(t):
            day = days[t].replace("-", "")
            refs = tuple(ext.archive_paths(view.root, day))
            pair = tuple(files[t - 1 : t + 1])
            if not refs:
                raise HTTPException(422, "缺少信号日股票池")
            return _market(day, pair, refs, ext._stamp(pair + refs))

        for k in keys:
            bars = np.array(
                [quotes[k].get(d, [np.nan] * len(fields)) for d in days], dtype=float
            )

            def market(t, key=k):
                pool, median = breadth(t)
                return median if key in pool else None

            events = project(days, bars, entries[k], market)
            if symbol is not None:
                repairs = events
            elif days[-1] in events:
                # The first chart can open immediately, without waiting for
                # the full 240-session history or weekly peer rankings.
                repairs[k] = dict(
                    close=float(bars[-1, 3]),
                    repairs=events,
                    recent=list(zip(days[-44:], bars[-44:, 3].tolist(), strict=True)),
                )
            elif (
                len(days) < 120
                or not np.isfinite(bars[-120:, :5]).all()
                or not np.isfinite(bars[-20:, 5]).all()
            ):
                unavailable += 1
        if stamp != ext._stamp(files[start:]):
            raise HTTPException(409, "日线行情已更新")
    if symbol is not None:
        return view.reply(symbol=symbol, through=str(through), repairs=repairs)
    return view.reply(
        through=str(through),
        revision=frame["revision"],
        items=repairs,
        missing=missing,
        unavailable_count=unavailable,
    )
