"""Close-only risk conditions shared by the weekly desk and the account replay."""

import numpy as np


def trend_limits(close, ten, thirty, danger, gain):
    """Default simulator screen for both an array of prices and a single row.

    Use the simulator's strict upper bound. Personal limits are checked by
    advice.calculate and never change this public reading.
    """
    gate = (close > thirty) & (close >= ten) & np.logical_not(danger)
    return gate & (gain <= 0.50), gate & (gain > 0.50)


def acceleration(close):
    """One row per completed market week. Missing history never confirms a high."""
    result = np.zeros_like(close, dtype=bool)
    if len(close) < 27:
        return result
    prev = np.lib.stride_tricks.sliding_window_view(close[:-1], 26, axis=0)
    c = close[26:]
    with np.errstate(invalid="ignore", divide="ignore"):
        ratio = c / close[22:-4]
        result[26:] = (
            (c / close[:-26] - 1 >= 0.30)
            & (c > prev.max(axis=-1))
            & (ratio - 1 >= 0.25)
            & (ratio**2 > close[22:-4] / close[14:-12])
        )
    return result


def below_twice(close, ma10):
    """The two observations must be adjacent and use their own moving averages."""
    below = close < ma10
    result = np.zeros_like(below)
    result[1:] = below[1:] & below[:-1]
    return result


def guard_hit(price, peak, peak_drop=0.2):
    return price <= (1 - peak_drop) * peak


def return_setup(close, ma10, ma30):
    """Public shape only. Account simulation separately checks a recent actual exit."""
    result = np.zeros_like(close, dtype=bool)
    prior = np.lib.stride_tricks.sliding_window_view(close[:-1], 4, axis=0)
    result[4:] = (
        (close[4:] > ma10[4:])
        & (close[4:] > ma30[4:])
        & (ma30[4:] > ma30[:-4])
        & (close[4:] > prior.max(axis=-1))
    )
    return result


def aligned_mean(close, n):
    result = np.full_like(close, np.nan, dtype=float)
    if len(close) >= n:
        result[n - 1 :] = np.lib.stride_tricks.sliding_window_view(
            close, n, axis=0
        ).mean(axis=-1)
    return result


def review_sessions(days, close, ends, *, peak_drop=0.2):
    """Public close observations only. Attach dates for each potential anchor.

    The browser can choose an anchor locally without disclosing a lot date.
    Weekends/holidays have no rows. Missing trading sessions stay unknown.
    """
    weekly = close[ends]
    hot = acceleration(weekly)
    mid = aligned_mean(weekly, 10)
    slow = aligned_mean(weekly, 24)
    # Ignore sub-tick roundoff on a flat line in the review UI.
    threshold = mid * (1 - 1e-12)
    low = weekly < threshold
    confirmed = below_twice(weekly, threshold)
    retry = return_setup(weekly, mid, aligned_mean(weekly, 30))
    stamps = [d.isoformat() for d in days]

    def num(x):
        return float(x) if np.isfinite(x) else None

    result = []
    for w, t in enumerate(ends):
        row = dict(
            day=stamps[t],
            close=num(weekly[w]),
            ma10=num(mid[w]),
            ma24=num(slow[w]),
            below=bool(low[w]),
            confirmed=bool(confirmed[w]),
            setup=bool(retry[w]),
        )
        if hot[w]:
            path = close[t:]
            peak = np.fmax.accumulate(path)
            hit = np.flatnonzero(guard_hit(path, peak, peak_drop))
            high = int(np.nanargmax(path))
            row["guard"] = dict(
                high=stamps[t + high],
                peak=float(peak[-1]),
                drawdown=num(path[-1] / peak[-1] - 1),
                trigger=stamps[t + hit[0]] if len(hit) else None,
            )
        result.append(row)
    return dict(
        weeks=result,
        sessions=stamps,
        missing=[stamps[i] for i in np.flatnonzero(~np.isfinite(close))],
        last=stamps[-1],
        price=num(close[-1]),
    )
