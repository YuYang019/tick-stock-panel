"""Detect a change of pace at a completed weekly close, then test the next three closes."""

import numpy as np

EPS = 1e-10


def _value(n):
    return round(float(n), 6) if np.isfinite(n) else None


def _details(t, j, age, dates, close, rs, volume, ratio, ma10, level, valid):
    end = t + age
    # The last four changes start *after* this comparison window.
    prices = close[t - 16 : t - 3, j]
    strength = rs[t - 16 : t - 3, j]
    known = (
        np.isfinite(prices).all()
        and prices.min() > 0
        and np.isfinite(strength).all()
        and valid[t - 16 : t - 3, j].all()
    )
    spread = prices.max() / prices.min() - 1 if known else None
    strong = int((strength >= 80).sum()) if known else None
    initial = close[t, j]
    floor = max(level, initial * 0.90)
    later = close[t + 1 : end + 1, j]
    complete = (
        valid[t : end + 1, j].all() and np.isfinite(later).all() and (later > 0).all()
    )
    minimum = later.min() if age and complete else None
    state = "new"
    if not complete:
        state = "incomplete"
    elif age:
        if close[end, j] < level * (1 - EPS):
            state = "lost"
        elif minimum < floor * (1 - EPS):
            state = "shaken"
        else:
            state = "held" if age == 3 else "watch"
    volumes = volume[t : end + 1, j]
    relative = (
        volumes[1:].mean() / volumes[0]
        if age and complete and np.isfinite(volumes).all() and (volumes > 0).all()
        else None
    )

    def gap(i):
        if ma10[i, j] > 0 and valid[i, j]:
            return _value(close[i, j] / ma10[i, j] - 1)

    return dict(
        signal=dates[t],
        as_of=dates[end],
        weeks=age,
        state=state,
        prior_day=dates[t - 4],
        rps_before=_value(rs[t - 4, j]),
        rps=_value(rs[t, j]),
        gain4=_value(initial / close[t - 4, j] - 1),
        volume_peak=_value(ratio[t - 3 : t + 1, j].max()),
        quiet=bool(spread <= 0.25 and strong <= 2) if known else None,
        prior_range=_value(spread) if known else None,
        prior_strong=strong,
        platform=_value(level),
        signal_close=_value(initial),
        floor=_value(floor),
        min_close=_value(minimum) if minimum is not None else None,
        volume_after=_value(relative) if relative is not None else None,
        initial_gap=gap(t),
        gap=gap(end),
    )


def detect(dates, close, high, volume, ratio, rs, ma10, valid):
    """Return sparse current observations and dated events, with no forward labels."""
    n = len(dates)
    marks = {
        name: np.zeros_like(valid, dtype=bool)
        for name in ("shift", "shift_held", "shift_lost", "shift_shaken")
    }
    current = {}
    # Never re-anchor a live observation on a second breakout in its three-week test.
    for t in range(26, n):
        level = high[t - 26 : t].max(0)
        activity = ratio[t - 3 : t + 1].max(0)
        signal = (
            valid[t]
            & valid[t - 4]
            & (level > 0)
            & np.isfinite(level)
            & np.isfinite(close[t])
            & (close[t] > level * (1 + EPS))
            & (close[t - 4] > 0)
            & (close[t] >= close[t - 4] * (1.20 - EPS))
            & np.isfinite(activity)
            & (activity >= 1.5 - EPS)
            & (rs[t] >= 90)
            & (rs[t - 4] < 80)
            & (rs[t] - rs[t - 4] >= 20)
            & ~marks["shift"][t - 3 : t].any(0)
        )
        marks["shift"][t] = signal
        for j in np.flatnonzero(signal):
            age = min(3, n - 1 - t)
            record = _details(
                t, j, age, dates, close, rs, volume, ratio, ma10, level[j], valid
            )
            if t + age == n - 1:
                current[int(j)] = record
            if age == 3 and record["state"] != "incomplete":
                marks["shift_" + record["state"]][t + age, j] = True
    return current, marks
