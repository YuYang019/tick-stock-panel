"""Decision-time evidence. No portfolio, terminal returns or private file storage."""

import gzip
from hashlib import sha256
import json
import math
from pathlib import Path
import numpy as np
import polars as pl

from . import (
    extension,
    history,
    risk,
    market,
    lifecycle,
    strength,
    shift,
    continuity,
    participation,
)


def setup_flags(close, volume, high, ma10, ma30):
    """Prior four completed bars only. Volume is already per trading day."""
    vr = np.full_like(volume, np.nan)
    with np.errstate(divide="ignore", invalid="ignore"):
        vr[10:] = volume[10:] / risk.aligned_mean(volume, 10)[9:-1]
    ok = (close >= ma10) & np.isfinite(vr)
    dipping = (close < np.roll(close, 1, axis=0)) & (vr < 1)
    tight = np.zeros_like(ok)
    cross = np.zeros_like(ok)
    for t in range(4, len(close)):
        c = close[t - 4 : t]
        tight[t] = (
            ok[t - 4 : t].all(0)
            & (c.max(0) <= 1.2 * c.min(0))
            & dipping[t - 4 : t].any(0)
        )
        cross[t] = (close[t] > np.maximum(ma10[t], ma30[t])) & (
            close[t] > high[t - 4 : t].max(0)
        )
    return tight, cross, dipping


def leaders(c, rs, broken, t):
    if t < 26:
        return
    for j in np.flatnonzero(broken[t]):
        window = c[t - 26 : t, j]
        if not np.isfinite(window).all() or window.min() <= 0:
            continue
        peak = int(window.argmax())
        if peak >= 13 and rs[t - 26 + peak, j] >= 90:
            gain = window[peak] / window[:peak].min() - 1
            if gain >= 0.5:
                yield int(j), t - 26 + peak, float(gain)


def public_rounds(weeks, c, rs, broken, cross, tradable):
    # A break itself is not a fill. Deferred limit-down and suspension days
    # cannot start the clock or grant a reminder before the first tradable open.
    pending, rounds, notified = {}, {}, set()
    for t, week in enumerate(weeks):
        for d, _ in week:
            for j in list(pending):
                if tradable(d, j):
                    peak, gain = pending.pop(j)
                    rounds[j] = dict(
                        start=t,
                        sale=str(d),
                        peak=float(c[peak, j]),
                        crest=str(weeks[peak][-1][0]),
                        gain=gain,
                    )
                    notified.discard(j)
        for j, peak, gain in leaders(c, rs, broken, t):
            if j not in pending and (j not in rounds or t - rounds[j]["start"] >= 26):
                pending[j] = peak, gain
        batch = [
            j
            for j, r in rounds.items()
            if t - r["start"] < 26 and j not in notified and cross[t, j]
        ]
        batch.sort(
            key=lambda j: (abs(c[t, j] / rounds[j]["peak"] - 1), -rounds[j]["start"], j)
        )
        for j in batch[:10]:
            notified.add(j)
            rounds[j]["reported"] = str(week[-1][0])
    return rounds


def projection(view):
    from . import validation, validation_data

    weeks = extension.calendar(view.root, view.cut, count=105)
    raw = validation.raw_path(view.root)

    def stamp():
        files = [view.manifest, *[p for w in weeks for _, p in w]]
        files.extend(
            view.root / "kline_daily" / f"date={d}" / "part.parquet"
            for w in weeks
            for d, _ in w
        )
        files.extend(market.index_paths(view.root, weeks))
        for group in ("stk_limit", "suspend_d"):
            files.extend(sorted((raw / group).glob("*.parquet")))
        return extension._stamp([p for p in files if p.is_file()])

    before = stamp()

    def calculate():
        pools = history._pools(view.root, weeks, view.cut, 13)
        axis = history._axis(pools).select("symbol").sort("symbol")
        keys = axis["symbol"].to_list()
        ids = {k: j for j, k in enumerate(keys)}
        c, h, v, _, low, full_high, opening = extension.price_arrays(
            weeks, axis, include_open=True, include_low=True
        )
        ten, thirty = [risk.aligned_mean(c, n) for n in (10, 30)]
        tight, cross, dip = setup_flags(c, v, h, ten, thirty)
        valid = np.zeros_like(c, bool)
        rs = np.full_like(c, np.nan)
        sectors = np.full_like(c, -1, dtype=np.int32)
        groups = {}
        for t, pool in enumerate(pools, 13):
            ix = [ids[k] for k in pool["symbol"]]
            if t >= len(c) - 14 and "l1_name" in pool.columns:
                sectors[t, ix] = [
                    groups.setdefault(g, len(groups)) if g else -1
                    for g in pool["l1_name"]
                ]
            valid[t, ix] = ~pool["suspended"].fill_null(False).to_numpy()
            with np.errstate(invalid="ignore", divide="ignore"):
                rs[t, ix] = extension.percentile(c[t, ix] / c[t - 13, ix] - 1)
        try:
            regimes = validation_data._market(view.root, weeks)
        except (
            KeyError,
            ValueError,
            OSError,
            pl.exceptions.PolarsError,
            ArithmeticError,
        ):
            regimes = [
                market.market_state(view.root, weeks[: i + 1])["state"]
                for i in range(len(weeks))
            ]
        tags = lifecycle.events(c, h, v, valid, rs, regimes, ten, thirty, tight)
        changes = participation.changes(c, h, valid, rs, regimes, tags["eligible"])
        leaders, pace = strength.leadership(rs, valid)
        peers = strength.companions(c, ten, rs, valid, sectors, keys, view.stocks)
        with np.errstate(divide="ignore", invalid="ignore"):
            volume_ratio = v / np.roll(risk.aligned_mean(v, 10), 1, axis=0)
        _, patterns = strength.position(opening, full_high, low, c, volume_ratio, ten)
        for name, mask in (pace | patterns).items():
            tags[name] = mask & valid
        observations, shifts = shift.detect(
            [str(w[-1][0]) for w in weeks],
            c,
            full_high,
            v,
            volume_ratio,
            rs,
            ten,
            valid,
        )
        tags.update(shifts)
        watch = continuity.trails(c, full_high, low, ten, thirty, valid)
        current, previous = lifecycle.structure(c)
        weak = (c < thirty) & (thirty < np.roll(thirty, 4, 0)) & (rs < 50) & valid
        broken = (c < ten) & np.roll(c >= ten, 1, 0) & valid
        days = [d for w in weeks[27:] for d, _ in w]
        rounds = {}
        available = False
        try:
            op, close, upper, lower, paused, _ = validation_data._prices(
                view.root, raw, days, axis
            )
        except (ValueError, OSError, pl.exceptions.PolarsError):
            pass  # Stock structure does not require an executable opening tape.
        else:
            can = (
                (op > lower + 0.005)
                & (op <= upper + 0.005)
                & (lower > 0)
                & (close > 0)
                & ~paused
            )
            index = {day: i for i, day in enumerate(days)}
            rounds = public_rounds(
                weeks, c, rs, broken, cross & valid, lambda d, j: can[index[d], j]
            )
            available = True
        rows = {}
        # The full cross section stays server-side. Return only the requested
        # symbol's historical strength, volume and price facts in /lifecycle.
        start = max(35, len(weeks) - 52)
        with np.errstate(divide="ignore", invalid="ignore"):
            stats = np.stack(
                [
                    c,
                    ten,
                    risk.aligned_mean(c, 20),
                    rs,
                    volume_ratio,
                    c / np.roll(c, 13, axis=0) - 1,
                ],
                axis=-1,
            )[start:]
        stats = np.where(np.isfinite(stats), stats.round(6), None)
        trace = {}
        for k in view.stocks:
            if k not in ids:
                continue
            j = ids[k]
            prev = c[-5:-1, j]
            trace[k] = stats[:, j, :].tolist()
            span = (
                float(prev.max() / prev.min() - 1)
                if np.isfinite(prev).all() and prev.min() > 0
                else None
            )
            rows[k] = dict(
                active=bool(valid[-1, j]),
                trend_change=changes[j],
                trail=watch[j],
                leadership=leaders[j],
                shift=observations.get(j),
                companions=peers.get(k),
                ma20=lifecycle.number(current[j]),
                ma20_prior=lifecycle.number(previous[j]),
                events={
                    key: np.flatnonzero(mask[:, j]).tolist()
                    for key, mask in tags.items()
                },
                tight=bool(tight[-1, j]),
                span=span,
                stood=bool((prev >= ten[-5:-1, j]).all()),
                dips=int(dip[-5:-1, j].sum()),
                cross=bool(cross[-1, j] and valid[-1, j]),
                weak=bool(weak[-2:, j].all()),
                breaks=np.flatnonzero(cross[:, j] & valid[:, j]).tolist(),
                public=rounds.get(j),
            )
        if before != stamp():
            raise ValueError("行情已变更")
        return dict(
            rows=rows,
            available=available,
            regimes=regimes,
            trace=trace,
            ends=[str(w[-1][0]) for w in weeks],
            sessions=[str(d) for w in weeks for d, _ in w],
        )

    signature = sha256(repr((view.source, before)).encode()).hexdigest()
    path = view.root / "research" / "weekly-waves" / "v8" / (view.day + ".json.gz")

    def compute():
        if path.is_file():
            try:
                saved = json.loads(gzip.decompress(path.read_bytes()))
                if (
                    saved["signature"] == signature
                    and saved["body"]["ends"][-1] == view.day
                ):
                    return saved["body"]
            except (OSError, EOFError, ValueError, TypeError, KeyError, IndexError):
                # Incomplete local cache is disposable, never a license to reuse stale prices.
                pass
        body = calculate()
        if view.version() != view.stamp or validation.raw_path(view.root) != raw:
            raise ValueError("观察资料版本变化")
        if body["available"]:
            data = validation._encode(dict(signature=signature, body=body))
            validation._atomic(path, gzip.compress(data, compresslevel=3, mtime=0))
        return body

    return extension._singleflight(("waves", view.root, view.cut, signature), compute)


def run(root, now=None):
    from .agent import View

    root = Path(root)
    if (root / "research/p0/current.json").is_file():
        cut = extension.complete_friday(now=now)
        projection(View(root, cut))
        lifecycle.warm_history(root, cut)


def qualified(trades, cycles, days, closes, week_ends):
    """An explicit trend exit plus observed 20% peak and first weekly break."""
    out = []
    for row in cycles:
        key = row["symbol"]
        start, end = row["start"], row["exit"]
        buy = next(
            (
                t
                for t in trades
                if t.symbol == key and str(t.day) == start and t.qty > 0
            ),
            None,
        )
        if not buy or end not in days or start not in days or key not in closes:
            continue
        prices = closes[key]
        a, b = days.index(start), days.index(end)
        window = prices[a:b]
        if not window or not all(math.isfinite(x) and x > 0 for x in window):
            continue
        marks = [i for i in week_ends if i < b]
        breaks = []
        for z in range(9, len(marks)):
            i = marks[z]
            if i >= a and prices[i] < sum(prices[p] for p in marks[z - 9 : z + 1]) / 10:
                breaks.append(i)
        if not breaks or breaks[0] != marks[-1] or max(window) < 1.2 * prices[a]:
            continue
        out.append(dict(symbol=key, sale=end, peak=max(window), origin="成交复核"))
    return out
