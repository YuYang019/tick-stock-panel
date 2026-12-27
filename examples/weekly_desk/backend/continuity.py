"""Point-in-time watch levels and an independent, read-only outcome projection."""

from datetime import date, timedelta
from math import isfinite

import numpy as np
from fastapi import HTTPException

from . import extension, lifecycle, priority_snapshot as priority, review

WINDOW = 4


def trails(close, high, low, ten, thirty, active):
    """Last five weekly facts per symbol. No later bar defines an earlier level.

    Each entry is [adjusted close, low, original reference, kind]. Use the
    complete high (not the legacy partial high). Kind 1 is a retest, 2 a
    breakout watch, 3/4 a recovery of the recording week's 10/30-week line.
    """
    start = len(close) - WINDOW - 1
    if start < 4:
        raise ValueError("观察窗口不足")
    tail = slice(start, None)
    c, lo, short, long = close[tail], low[tail], ten[tail], thirty[tail]
    valid = active[tail] & np.isfinite(c) & (c > 0)
    h4 = np.stack([high[t - 4 : t].max(0) for t in range(start, len(close))])
    below = c < short
    lower = ~below & (c < long)
    kinds = np.select([below, lower, c > h4], [3, 4, 1], default=2)
    level = np.select([below, lower], [short, long], default=h4)
    ready = (
        valid
        & np.isfinite(short)
        & (short > 0)
        & (below | (np.isfinite(long) & (long > 0)))
        & np.isfinite(level)
        & (level > 0)
    )
    values = np.stack(
        [
            np.where(valid, c, np.nan),
            np.where(valid & (lo > 0) & (lo <= c), lo, np.nan),
            np.where(ready, level, np.nan),
            np.where(ready, kinds, np.nan),
        ],
        axis=-1,
    ).transpose(1, 0, 2)
    return np.where(np.isfinite(values), values.round(8), None).tolist()


def outcomes(days, prices, index, frames):
    """Fully observed weekly paths only for extremes. Endpoints suffice for gain."""
    start = frames.get(days[0])
    first = {}
    for day in days:
        row = frames.get(day)
        if row and row.get("version") == priority.VERSION:
            for symbol in row["selected"]:
                first.setdefault(symbol, day)
    result = {}
    for k, j in index.items():
        base, last = prices[0, j], prices[-1, j]
        ok = isfinite(base) and base > 0
        gain = float(last / base - 1) if ok and isfinite(last) and last > 0 else None
        dates = None
        peak = trough = peak_day = None
        if gain is not None:
            path = prices[1:, j]
            if np.all(np.isfinite(path) & (path > 0)):
                peak = float(path.max() / base - 1)
                trough = float(path.min() / base - 1)
                peak_day = days[1 + int(path.argmax())]
                hits = np.flatnonzero(path >= base * 1.5 * (1 - 1e-12))
                if len(hits):
                    dates = days[1 + int(hits[0])]
        result[k] = dict(
            rank=start["ranks"].get(k)
            if start and start.get("version") == priority.VERSION
            else None,
            first=first.get(k),
            gain=gain,
            peak=peak,
            low=trough,
            peak_day=peak_day,
            hit=dates,
        )
    return result


def report(view, weeks, rebuild=False):
    """Batch all start-week names, including those absent from today's universe.

    No private list is submitted and no projection extends beyond view.cut.
    Rebuilding a missing public archive requires an explicit user action.
    """
    if weeks not in (1, 2, 4, 13, 26):
        raise HTTPException(422, "复核期限不支持")
    calendar = extension.calendar(view.root, view.cut, count=weeks + 1)
    days = [w[-1][0].isoformat() for w in calendar]
    if len(days) != weeks + 1 or days[-1] != view.day:
        raise HTTPException(422, "缺少该期限的完整周收")
    origin = days[0]
    paths = extension.archive_paths(view.root, origin.replace("-", ""))
    latest = extension.archive_paths(view.root, view.day.replace("-", ""))
    if not paths or not latest:
        raise HTTPException(422, "起始周或观察周缺少历史股票池")
    inputs = [*paths, *latest, *[p for w in calendar for _, p in w]]
    stamp = extension._stamp(inputs)
    extension.check_dates(view.root, latest, calendar, view.cut)
    archive = lifecycle.archive(view, weeks + 1 + WINDOW)
    frames = lifecycle.review_boards(archive, days)
    recovered = False
    if rebuild and origin not in frames:
        from .agent import View

        lookback = sorted(d for d in archive if d <= origin)[-WINDOW - 1 :]
        if len(lookback) != WINDOW + 1 or lookback[-1] != origin:
            raise HTTPException(422, "起点或去重所需的此前四周资料不足")
        # Ask for the latest gap. The regular builder fills up to four
        # consecutive prior weeks without replacing any published snapshot.
        missing = [
            d for d in lookback if (archive[d] or {}).get("version") != priority.VERSION
        ]
        if missing:
            at = date.fromisoformat(missing[-1])
            prior = View(view.root, at + timedelta(days=4 - at.weekday()))
            if prior.day != missing[-1]:
                raise HTTPException(409, "归档周发生变化，请重新扫描")
            priority.read(prior)
            archive = lifecycle.archive(view, weeks + 1 + WINDOW)
            frames = lifecycle.review_boards(archive, days)
        recovered = origin in frames
    dated = origin.replace("-", "")
    pool, _ = extension.membership(paths, dated, None, False)
    pool = extension.dated_labels(pool, extension.name_periods(view.root), dated)
    names = dict(pool.select("symbol", "name").iter_rows())
    index, price = review.close_panel(calendar, names)
    rows = outcomes(days, price, index, frames)
    for symbol, row in rows.items():
        row["name"] = names[symbol] or symbol
    if extension._stamp(inputs) != stamp:
        raise HTTPException(409, "行情已变化，请重新核对")
    return view.reply(
        start=origin,
        weeks=weeks,
        days=days,
        rows=rows,
        public=lifecycle._previous_picks(
            dict(day=view.day, previous_day=origin), frames
        ),
        rebuilt=recovered,
        covered=[
            day
            for day in days
            if (frames.get(day) or {}).get("version") == priority.VERSION
        ],
    )
