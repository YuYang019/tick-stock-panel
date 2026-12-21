"""Dated, read-only daily structures. Never consumed by scores or orders."""

from datetime import date
from functools import lru_cache
import logging

from fastapi import HTTPException
import numpy as np
import polars as pl

from . import extension as ext, lifecycle, priority_snapshot
from .chan_core.ChanConfig import CChanConfig
from .chan_core.Common.CEnum import KL_TYPE
from .chan_core.Common.CTime import CTime
from .chan_core.Common.ChanException import CChanException
from .chan_core.KLine.KLine_List import CKLine_List
from .chan_core.KLine.KLine_Unit import CKLine_Unit

LOG = logging.getLogger(__name__)
SPAN = 240
WINDOW = 5
FIELDS = ["open", "high", "low", "close", "volume", "amount"]


def _point(days, i, value):
    return [days[i], float(value)]


def _event(days, t, kind, level, points, *, zone=None, **stats):
    return dict(
        kind=kind, day=days[t], level=float(level), points=points, zone=zone, **stats
    )


def _chan_event(days, t, lines, p, typ):
    bi = p.bi
    idx = bi.idx
    original = p.relate_bsp1 if typ == "2" else p
    fields = dict(original.features.items()) if original else {}
    key = "retest" if typ.startswith("3") else "base"
    zone = None
    first = max(0, idx - 5)
    if key + "_start" in fields:
        a, b = fields[key + "_start"], fields[key + "_end"]
        if 0 <= a <= b <= idx:
            start = lines[a].get_begin_klu().idx
            end = lines[b].get_end_klu().idx
            zone = [days[start], days[end], fields[key + "_low"], fields[key + "_high"]]
            first = max(0, min(first, a - 1))
    first = max(first, idx - 24)
    points = [
        _point(days, lines[first].get_begin_klu().idx, lines[first].get_begin_val())
    ]
    for part in lines[first : idx + 1]:
        points.append(_point(days, part.get_end_klu().idx, part.get_end_val()))
    anchor = p.klu.idx
    extra = dict(anchor=days[anchor], delay=t - anchor, low=float(p.klu.low))
    level = p.klu.low
    if typ == "1":
        extra["strength"] = fields["divergence_rate"]
    elif typ == "2":
        if not original:
            return None
        level = original.klu.low
        extra.update(prior=days[original.klu.idx], lift=p.klu.low / level - 1)
    else:
        if not zone:
            return None
        level = zone[3]
        extra["variant"] = typ
    return _event(days, t, "c" + typ[0], level, points, zone=zone, **extra)


def chan_events(days, bars):
    """Observe each endpoint only when the upstream library first confirms the pen."""
    model = CKLine_List(
        KL_TYPE.K_DAY, CChanConfig({"trigger_step": True, "divergence_rate": 1.0})
    )
    prev = None
    seen = set()
    for t, (day, row) in enumerate(zip(days, bars, strict=True)):
        d = date.fromisoformat(day)
        bar = CKLine_Unit(
            dict(
                time_key=CTime(d.year, d.month, d.day, 0, 0),
                **dict(zip(FIELDS[:5], map(float, row[:5]), strict=True)),
            )
        )
        bar.set_idx(t)
        bar.kl_type = KL_TYPE.K_DAY
        bar.set_pre_klu(prev)
        prev = bar
        model.add_single_klu(bar)
        if t < len(days) - SPAN - 10:
            continue
        for p in model.bs_point_lst.bsp_store_flat_dict.values():
            if not p.is_buy or not p.bi.is_sure or t - p.klu.idx > 10:
                continue
            for code in p.type:
                typ = code.value
                key = (p.klu.idx, typ[0])
                if typ not in ("1", "2", "3a", "3b") or key in seen:
                    continue
                seen.add(key)
                event = _chan_event(days, t, model.bi_list, p, typ)
                if event:
                    yield event


def contraction(days, bars, t):
    """Two or three progressively shallower corrections before a volume breakout."""
    _, h, lows, c, v, _ = bars.T
    if t < 69 or c[t] <= c[t - 1]:
        return
    mean = c[t - 59 : t + 1].mean()
    base = v[t - 20 : t].mean()
    dry = v[t - 5 : t].mean() / base
    volume = v[t] / base
    if not (c[t] > mean > c[t - 69 : t - 9].mean() and dry < 1 and volume >= 1.5):
        return
    pivots = []
    for i in range(t - 58, t - 2):
        high = h[i] >= max(h[i - 2 : i]) and h[i] > max(h[i + 1 : i + 3])
        low = lows[i] <= min(lows[i - 2 : i]) and lows[i] < min(lows[i + 1 : i + 3])
        if high == low:
            continue
        price = h[i] if high else lows[i]
        if pivots and pivots[-1][0] == high:
            if price >= pivots[-1][2] if high else price <= pivots[-1][2]:
                pivots[-1] = (high, i, price)
        elif high or pivots:
            pivots.append((high, i, price))
    if pivots and pivots[-1][0]:
        pivots.pop()
    if len(pivots) < 4:
        return
    legs = [
        (a, b, 1 - lows[b] / h[a])
        for (_, a, _), (_, b, _) in zip(pivots[::2], pivots[1::2], strict=True)
    ]
    p, q = legs[-2:]
    pivot = h[q[0]]
    if not (
        0 < q[2] < p[2] < 0.50
        and q[2] <= 0.10
        and lows[q[1]] > lows[p[1]]
        and c[t] > pivot >= max(c[q[1] : t])
    ):
        return
    count = (
        3
        if len(legs) > 2 and p[2] < legs[-3][2] < 0.5 and lows[p[1]] > lows[legs[-3][1]]
        else 2
    )
    points = []
    for a, b, _ in legs[-count:]:
        points.extend([_point(days, a, h[a]), _point(days, b, lows[b])])
    points.append(_point(days, t, c[t]))
    return _event(
        days,
        t,
        "vcp",
        pivot,
        points,
        depths=[float(x[2]) for x in legs[-count:]],
        dry=float(dry),
        volume=float(volume),
    )


def price_volume(days, bars):
    """Freeze each box before the break. Stop at the first qualifying test."""
    o, h, lows, c, v, _ = bars.T
    tr = np.maximum(h[1:], c[:-1]) - np.minimum(lows[1:], c[:-1])
    atr = np.full(len(days), np.nan)
    if len(tr) >= 14:
        atr[14:] = np.convolve(tr, np.ones(14) / 14, "valid")

    def z(i):
        window = v[i - 19 : i + 1]
        sd = window.std()
        return (v[i] - window.mean()) / sd if sd else np.nan

    for t in range(max(34, len(days) - SPAN - 25), len(days)):
        pattern = contraction(days, bars, t)
        if pattern:
            yield pattern
        lo, hi = min(lows[t - 20 : t]), max(h[t - 20 : t])
        if (hi - lo) / c[t - 1] >= 0.18 or hi <= lo:
            continue
        buf = 0.25 * np.median(atr[t - 20 : t])
        zone = [days[t - 20], days[t - 1], float(lo), float(hi)]
        if lows[t] < lo - buf and c[t] > lo:
            pts = [
                _point(days, t - 20 + np.argmin(lows[t - 20 : t]), lo),
                _point(days, t, lows[t]),
            ]
            yield _event(days, t, "spring", lo, pts, zone=zone, low=float(lows[t]))
            for j in range(t + 3, min(t + 16, len(days))):
                spread = h[j] - lows[j]
                if (
                    abs(lows[j] - lows[t]) <= buf
                    and z(j) < 0.25
                    and 0 < spread <= 1.05 * atr[j]
                    and (c[j] - lows[j]) / spread >= 0.55
                ):
                    yield _event(
                        days,
                        j,
                        "test",
                        lows[t],
                        pts + [_point(days, j, lows[j])],
                        zone=zone,
                        prior=days[t],
                        volume=float(v[j] / v[j - 20 : j].mean()),
                    )
                    break
        if c[t] > hi + buf and z(t) > 0.8:
            pts = [
                _point(days, t - 20 + np.argmax(h[t - 20 : t]), hi),
                _point(days, t, c[t]),
            ]
            yield _event(
                days,
                t,
                "sos",
                hi,
                pts,
                zone=zone,
                volume=float(v[t] / v[t - 20 : t].mean()),
            )
            for j in range(t + 3, min(t + 26, len(days))):
                if min(c[t + 1 : j + 1]) < hi - buf:
                    break
                if (
                    abs(lows[j] - hi) <= max(buf, 0.4 * atr[j])
                    and z(j) < 0.5
                    and c[j] > o[j]
                    and c[j] >= hi
                ):
                    yield _event(
                        days,
                        j,
                        "lps",
                        hi,
                        pts + [_point(days, j, lows[j])],
                        zone=zone,
                        prior=days[t],
                        volume=float(v[j] / v[j - 20 : j].mean()),
                    )
                    break


@lru_cache(maxsize=96)
def detect(days, raw):
    bars = np.frombuffer(raw, dtype=np.float64).reshape(-1, len(FIELDS))
    o, h, lows, c, v, _ = bars.T
    valid = (
        np.isfinite(bars[:, :5]).all(axis=1)
        & (lows > 0)
        & (v > 0)
        & (lows <= np.minimum(o, c))
        & (h >= np.maximum(o, c))
    )
    # Do not join swings across missing sessions. Keep older completed stretches
    # in the diagnostic history even if the current stretch is short.
    edges = np.flatnonzero(np.diff(np.r_[False, valid, False])).reshape(-1, 2)
    out = {}
    partial = False
    for a, b in edges:
        if b <= len(days) - SPAN or b - a < 35:
            continue
        dates = days[a:b]
        segment = bars[a:b]
        for event in price_volume(dates, segment):
            out[event["day"], event["kind"]] = event
        try:
            for event in chan_events(dates, segment):
                out[event["day"], event["kind"]] = event
        except (CChanException, ArithmeticError, AssertionError, IndexError):
            LOG.warning("日线笔结构无法确认，保留独立量价证据", exc_info=True)
            partial = True
    return [
        out[key] for key in sorted(out, reverse=True) if key[0] >= days[-SPAN:][0]
    ], partial


def _active_entries(days, frames):
    latest = len(days) - 1
    starts = {}
    missing = 0
    for i, day in enumerate(days):
        if day not in frames or not 0 < latest - i < 10 + WINDOW:
            continue
        frame = frames[day]
        if not frame or frame["version"] != priority_snapshot.VERSION:
            missing += 1
            continue
        for symbol in frame["selected"]:
            starts.setdefault(symbol, []).append(i)
    return starts, missing


def _summarize(days, bars, entries):
    """Board events require a dated pick and liquidity. Diagnostics also show historical examples."""
    history, partial = detect(days, bars.tobytes())
    lookup = {d: i for i, d in enumerate(days)}
    events = []
    for e in history:
        t = lookup[e["day"]]
        if t < 119:
            continue
        if entries is not None and (
            t < len(days) - WINDOW or not any(0 < t - w <= 10 for w in entries)
        ):
            continue
        window = bars[t - 119 : t + 1]
        if not np.isfinite(window[:, :5]).all() or (window[:, :5] <= 0).any():
            continue
        money = window[-20:, 5]
        if entries is not None and (
            not np.isfinite(money).all() or money.mean() < 20_000_000
        ):
            continue
        events.append(e)
    if entries is not None:
        events = [e for e in events if e["kind"] != "sos"]
    return events, partial


def read(view, through, symbol=None):
    if symbol and symbol not in view.stocks:
        raise HTTPException(404, "当周无此股票")
    if not date.fromisoformat(view.day) <= through <= view.request_day:
        return view.reply(unavailable=True)
    weeks = ext.calendar(view.root, through, count=10000)
    refs = ext.archive_paths(view.root, through.strftime("%Y%m%d"))
    if not refs or weeks[-1][-1][0] != through:
        return view.reply(unavailable=True)
    ext.check_dates(view.root, refs, weeks, through, daily=True)
    days = tuple(str(d) for week in weeks for d, _ in week)
    paths = [p for week in weeks for _, p in week]
    if symbol:
        entries, revision, missing = {symbol: None}, None, 0
    else:
        frame = priority_snapshot.read(view)
        revision = frame["revision"]
        frames = lifecycle.archive(view, 6)
        if not frames.get(view.day):
            return view.reply(unavailable=True)
        entries, missing = _active_entries(days, frames)
    keys = tuple(sorted(k for k in entries if k in view.stocks))
    stamp = ext._stamp(paths)

    def compute():
        items = {}
        gaps = missing + len(entries) - len(keys)
        if not keys:
            return dict(items=items, incomplete=gaps)
        table = (
            ext._quotes(paths, FIELDS)
            .filter(pl.col("symbol").is_in(keys))
            .select("symbol", "date", *FIELDS)
            .collect()
        )
        if table.n_unique(["date", "symbol"]) != table.height:
            raise HTTPException(409, "日线重复")
        slots = {k: i for i, k in enumerate(keys)}
        lookup = {d: i for i, d in enumerate(days)}
        matrix = np.full((len(keys), len(days), len(FIELDS)), np.nan)
        for k, d, *values in table.iter_rows():
            matrix[slots[k], lookup[str(d)]] = values
        for k, bars in zip(keys, matrix, strict=True):
            if (
                len(days) < 120
                or not np.isfinite(bars[-1, 3])
                or bars[-1, 3] <= 0
                or not bars[-1, 4] > 0
            ):
                gaps += 1
                continue
            events, partial = _summarize(days, bars, entries[k])
            if (
                partial
                or not np.isfinite(bars[-120:, :5]).all()
                or not np.isfinite(bars[-20:, 5]).all()
            ):
                gaps += 1
            if not events and not symbol:
                continue
            recent = [
                [
                    d,
                    float(row[3])
                    if np.isfinite(row[3]) and row[3] > 0 and row[4] > 0
                    else None,
                ]
                for d, row in zip(days[-SPAN:], bars[-SPAN:], strict=True)
            ]
            items[k] = dict(events=events, recent=recent, close=recent[-1][1])
        if ext._stamp(paths) != stamp:
            raise HTTPException(409, "行情更新，请重新核对")
        return dict(items=items, incomplete=gaps)

    result = ext._singleflight(
        (
            "daily-patterns",
            view.source,
            revision,
            tuple((k, tuple(v or [])) for k, v in entries.items()),
            stamp,
        ),
        compute,
    )
    return view.reply(through=str(through), revision=revision, symbol=symbol, **result)
