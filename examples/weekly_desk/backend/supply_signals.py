"""Causal daily response, high tests and entry windows. No outcome or account inputs."""

import warnings

import numpy as np

from . import extension

EPS = 1e-12


def rolling(x, n, method):
    out = np.full(x.shape, np.nan)
    if len(x) >= n:
        windows = np.lib.stride_tricks.sliding_window_view(x, n, axis=0)
        out[n - 1 :] = getattr(windows, method)(-1)
    return out


def prior(x, n, method="max"):
    v = rolling(x, n, method)
    v[1:] = v[:-1]
    v[0] = np.nan
    return v


def other_medians(groups, values):
    """Daily median of the previous completed week's peers, excluding self."""
    out = np.full(values.shape, np.nan)
    good = np.flatnonzero((groups > 0) & np.isfinite(values))
    if len(good) < 11:
        return out
    order = good[np.lexsort((good, values[good], groups[good]))]
    keys = groups[order]
    sizes = np.bincount(keys)
    counts = sizes[keys]
    offset = (sizes.cumsum() - sizes)[keys]
    i = np.flatnonzero(counts >= 11)
    left = offset[i] + (counts[i] - 2) // 2
    right = offset[i] + (counts[i] - 1) // 2
    out[order[i]] = (
        values[order[left + (left >= i)]] + values[order[right + (right >= i)]]
    ) / 2
    return out


def response(change, peers, amount):
    if len(change) != 40:
        raise ValueError("需要四十日变化")
    cur = change[-20:]
    ref = peers[-20:]
    up = ref > EPS
    down = ref < -EPS
    u, d = up.sum(0), down.sum(0)
    wu = (up & (cur > ref + EPS)).sum(0)
    wd = (down & (cur > ref + EPS)).sum(0)
    peer_ok = np.isfinite(cur + ref).all(0) & (u >= 5) & (d >= 5)

    def measure(r, a):
        pos, neg = r > EPS, r < -EPS
        good = (
            (np.isfinite(r + a) & (a > 0)).all(0)
            & (pos.sum(0) >= 5)
            & (neg.sum(0) >= 5)
        )
        with warnings.catch_warnings(), np.errstate(divide="ignore", invalid="ignore"):
            warnings.simplefilter("ignore", RuntimeWarning)
            efficiency = np.abs(r) / a
            rising = np.nanmedian(np.where(pos, efficiency, np.nan), axis=0)
            falling = np.nanmedian(np.where(neg, efficiency, np.nan), axis=0)
        return good, rising, falling

    ok, rise, fall = measure(cur, amount[20:])
    was, rise0, fall0 = measure(change[:20], amount[:20])
    ok &= (np.isfinite(change[:20] + amount[:20]) & (amount[:20] > 0)).all(0)
    larger = amount[20:].mean(0) >= amount[:20].mean(0)
    return dict(
        peer_ok=peer_ok,
        dual=peer_ok & (wu * 2 > u) & (wd * 2 > d),
        up=u,
        down=d,
        won_up=wu,
        won_down=wd,
        impact_ok=ok,
        impact=ok & (rise > fall) & larger,
        thin=ok & was & (rise > rise0) & (fall > fall0) & ~larger,
    )


def stages(c, h, active):
    high = prior(h, 13)
    breaking = extension.above(c, high)
    no_prior = prior(breaking, 8) == 0
    fresh = active & breaking & no_prior & (rolling(np.isfinite(c), 22, "min") == 1)
    pre = np.zeros_like(active)
    r13 = np.full_like(c, np.nan)
    for t in range(26, len(c)):
        good = active[t] & np.isfinite(c[t - 26 : t + 1]).all(0)
        r13[t] = c[t] / c[t - 13] - 1
        values = r13[t, good]
        if len(values) < 2:
            continue
        ordered = np.sort(values)
        percentile = (
            np.searchsorted(ordered, values)
            + np.searchsorted(ordered, values, side="right")
            + 1
        ) / (2 * len(values))
        strong = np.zeros_like(good)
        strong[good] = percentile >= 0.8
        pre[t] = (
            strong
            & (c[t] > c[t - 9 : t + 1].mean(0))
            & (c[t] >= 0.9 * high[t] - EPS)
            & ~breaking[t]
            & no_prior[t]
        )
    return dict(pre=pre, fresh=fresh, r13=r13, high=high)


def failures(close, high, active):
    """Only count failures at an extended price, never after a gap in the base."""
    barrier = prior(high, 4)
    price = active & extension.above(high, barrier) & (close <= barrier * (1 + EPS))
    price &= high >= 1.5 * prior(close, 26, "min") * (1 - EPS)
    repeat = price & (rolling(price, 4, "sum") >= 2)
    return price, repeat


def disputes(c, h, low, active):
    price, repeat = failures(c, h, active)
    ref = np.full(c.shape, -1, np.int32)
    last = np.full(c.shape[1], -1, np.int32)
    origin, broken, relief, cancel = [np.zeros_like(active) for _ in range(4)]
    j = np.arange(c.shape[1])
    for t in range(26, len(c)):
        pending = last >= 0
        anchor = np.maximum(last, 0)
        ref[t, pending] = last[pending]
        cancel[t] = pending & ~active[t]
        broken[t] = pending & active[t] & (c[t] < low[anchor, j] * (1 - EPS))
        relief[t] = pending & active[t] & extension.above(c[t], h[anchor, j])
        done = cancel[t] | broken[t] | relief[t] | (t - last >= 4)
        last[done] = -1
        origin[t] = price[t] & ~pending
        last[origin[t]] = t
    return dict(
        price=price,
        repeat=repeat,
        ref=ref,
        origin=origin,
        broken=broken,
        relief=relief,
        cancel=cancel,
    )


def roles(c, tags, fresh, symbols, t, sector):
    """Fix the old front at t-4. A survivor today never replaces a former member."""
    prev = c[t - 4]
    now = c[t]
    history = c[t - 17 : t - 3]
    old_gain = prev / c[t - 17] - 1
    ok = (tags[t - 4] == sector) & np.isfinite(history).all(0) & (old_gain > 0)
    ok &= extension.above(prev, c[t - 13 : t - 3].mean(0))
    top = sorted(np.flatnonzero(ok), key=lambda i: (-old_gain[i], symbols[i]))[:3]
    old = np.zeros_like(now, bool)
    old[top] = True
    valid = (tags[t - 4 : t + 1] == sector).all(0) & np.isfinite(c[t - 9 : t + 1]).all(
        0
    )
    new = valid & ~old & fresh[t - 3 : t + 1].any(0)
    rest = valid & ~old & ~new
    above = extension.above(now, c[t - 9 : t + 1].mean(0))
    qual = new & above & (now > prev)
    total = int((tags[t] == sector).sum())

    def group(mask, passed):
        return dict(n=int(mask.sum()), yes=int((passed & mask).sum()))

    return dict(
        total=total,
        n=int(valid.sum()),
        known=bool(valid.sum() >= max(5, 0.8 * total)),
        front=group(valid & old, above),
        old_count=len(top),
        new=group(new, qual),
        others=group(rest, above),
        original=[
            dict(symbol=symbols[i], held=bool(above[i]) if valid[i] else None)
            for i in top
        ],
        added=[symbols[i] for i in np.flatnonzero(qual)],
    )
