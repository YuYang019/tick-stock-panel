"""Confirmed weekly pivots, frozen breakout/retest levels and measured legs.

Time runs down rows. Each mask is stamped when its last required bar closes.
The 5-bar structural extrema are distinct from the 3-bar daily alerts.
"""

import numpy as np
from .risk import aligned_mean, acceleration


def lag(x, k=1):
    y = np.full_like(x, np.nan if x.dtype != bool else False)
    y[k:] = x[:-k]
    return y


def prior(x, n, kind):
    y = np.full_like(x, np.nan)
    y[n:] = getattr(np.lib.stride_tricks.sliding_window_view(x[:-1], n, axis=0), kind)(
        axis=-1
    )
    return y


def structures(c, h, low, v):
    W, S = c.shape
    shape = c.shape
    eps = 1e-12
    prev = lag(c)
    m10 = aligned_mean(c, 10)
    p = prior(h, 13, "max")
    support = prior(low, 13, "min")
    flags = {}
    f = flags
    with np.errstate(all="ignore"):
        loc = (c - low) / (h - low)
    high = lag(h, 2)
    centre_low = lag(low, 2)
    ishi = high > np.maximum.reduce((h, lag(h), lag(h, 3), lag(h, 4))) * (1 + eps)
    islo = centre_low < np.minimum.reduce((low, lag(low), lag(low, 3), lag(low, 4))) * (
        1 - eps
    )
    # Five-week pivots: keep their centre week, but timestamp every update at the right edge.
    pts = [np.full(shape, -1, dtype=np.int16) for _ in range(4)]
    seq = [np.full(S, np.nan) for _ in range(6)]
    signs = np.zeros(S, dtype=np.int8)
    age = np.full((6, S), -1)
    vals = {
        k: np.full(shape, np.nan)
        for k in ["floor", "ceiling", "ratio", "locked", "line"]
    }
    for k in [
        "c1",
        "c2",
        "c3",
        "cSell",
        "impulse",
        "wave",
        "weak5",
        "breakout",
        "retest",
        "failure",
    ]:
        f[k] = np.zeros(shape, bool)
    last1 = np.full(S, -99)
    life = np.full(S, -99)
    anchor = np.full(S, np.nan)
    br = np.full(S, -99)
    bp = np.full(S, np.nan)
    bv = np.full(S, np.nan)
    prevhi = np.full(S, -1)
    prehi = np.full(S, -1)
    prevlo = np.full(S, -1)
    prelo = np.full(S, -1)
    for t in range(4, W):
        hi = ishi[t]
        lo = islo[t]
        bad = ~np.isfinite(c[t])
        last1[bad] = life[bad] = br[bad] = -99
        signs[bad] = 0
        age[:, bad] = -1
        for z in seq:
            z[bad] = np.nan
        for stamp in (prehi, prevhi, prelo, prevlo):
            stamp[bad] = -1
        prehi[hi] = prevhi[hi]
        prevhi[hi] = t - 2
        prelo[lo] = prevlo[lo]
        prevlo[lo] = t - 2
        for a, b in zip(pts, (prehi, prevhi, prelo, prevlo)):
            a[t] = np.where(b >= max(t - 26, 0), b, -1)
        sig = hi.astype(np.int8) - lo.astype(np.int8)
        price = np.where(hi, high[t], centre_low[t])
        switch = (sig != 0) & (signs != sig)
        update = switch | ((sig != 0) & ((price - seq[-1]) * sig > 0))
        for k in range(5):
            seq[k][switch] = seq[k + 1][switch]
            age[k, switch] = age[k + 1, switch]
        seq[-1][update] = price[update]
        age[-1, update] = t - 2
        signs[update] = sig[update]
        x0, x1, a, b, d, e = seq
        valid = age[2] >= max(0, t - 52)
        trough = update & (signs == -1)
        peak = update & (signs == 1)
        f["c2"][t] = trough & (t - last1 <= 26) & (e > b) & (c[t] > e)
        last1[trough] = -99
        f["c1"][t] = (
            trough & valid & (e < b) & (d > e) & (a > b) & ((1 - e / d) < (1 - b / a))
        )
        last1[f["c1"][t]] = t
        f["cSell"][t] = (
            peak & valid & (e > b) & (e > d) & (b > a) & ((e / d - 1) < (b / a - 1))
        )
        floor = np.maximum.reduce(
            [np.minimum(a, b), np.minimum(b, d), np.minimum(d, e)]
        )
        ceil = np.minimum.reduce([np.maximum(a, b), np.maximum(b, d), np.maximum(d, e)])
        center = valid & (floor < ceil)
        vals["ceiling"][t] = np.where(center, ceil, np.nan)
        vals["floor"][t] = np.where(center, floor, np.nan)
        test = (
            (t - life <= 13)
            & (low[t] >= anchor)
            & (low[t] <= anchor * 1.05)
            & (c[t] > prev[t])
        )
        f["c3"][t] = test
        vals["locked"][t] = np.where(t - life <= 13, anchor, np.nan)
        life[test | (low[t] < anchor)] = -99
        leave = center & (prev[t] <= ceil) & (c[t] > ceil) & (t - life > 13)
        life[leave] = t
        anchor[leave] = ceil[leave]
        vals["locked"][t, leave] = ceil[leave]
        leg = (
            (signs == -1)
            & (age[3] >= max(0, t - 52))
            & (d >= 1.2 * b)
            & (e > b)
            & (e < d)
        )
        with np.errstate(all="ignore"):
            ratio = (d - e) / (d - b)
        vals["ratio"][t] = np.where(leg, ratio, np.nan)
        f["impulse"][t] = leg & (c[t] > d) & (prev[t] <= d)
        f["wave"][t] = f["impulse"][t] & (ratio >= 0.382) & (ratio <= 0.618)
        f["weak5"][t] = (
            peak
            & (age[0] >= max(t - 52, 0))
            & (x1 > x0)
            & (a > x0)
            & (a < x1)
            & (b > x1)
            & (d > x1)
            & (d < b)
            & (e > b)
            & ((e / d - 1) < (b / a - 1))
        )
        active = t - br <= 4
        vals["line"][t] = np.where(active, bp, np.nan)
        f["retest"][t] = active & (low[t] <= bp * 1.03) & (c[t] > bp) & (v[t] < bv)
        f["failure"][t] = active & (c[t] <= bp)
        br[f["failure"][t]] = -99
        f["breakout"][t] = (c[t] > p[t] * (1 + eps)) & (loc[t] >= 0.75)
        q = f["breakout"][t]
        br[q] = t
        bp[q] = p[t, q]
        bv[q] = v[t, q]
        vals["line"][t, q] = bp[q]
    for label, k, source in zip(("h1", "h2", "l1", "l2"), pts, (h, h, low, low)):
        vals[label + "_t"] = k
        vals[label] = np.where(k >= 0, source[k, np.arange(S)], np.nan)
    a, b, d, e = (vals[k] for k in ["h1", "h2", "l1", "l2"])
    f["up"] = (b > a * (1 + eps)) & (e > d * (1 + eps))
    f["down"] = (b < a * (1 - eps)) & (e < d * (1 - eps))
    f["dow"] = f["up"] & (c > b) & (prev <= b)
    f["dowrisk"] = (c < e) & (prev >= e)
    f["lowerhigh"] = (b < a * (1 - eps)) & (c < b) & (c > prev)
    f["spring"] = (
        (low < support * (1 - eps)) & (c > support) & (loc >= 0.5) & (prev < lag(m10))
    )
    f["upthrust"] = (h > p * (1 + eps)) & (c <= p) & (v >= 1.5) & (loc <= 0.5)
    hot = acceleration(c)
    f["climax"] = hot & (v >= 1.5)
    f["stall"] = (
        (hot | lag(hot) | lag(hot, 2) | lag(hot, 3)) & (v >= 1.5) & (loc <= 0.5)
    )
    f["near"] = c >= 0.9 * prior(h, 26, "max")
    f["recover"] = (prev < lag(m10)) & (c > m10)
    return f, vals
