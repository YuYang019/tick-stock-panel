"""Shared time-causal observations for a selected stock and the offline study."""

import numpy as np

from . import extension, risk, waves

LOOKBACK = 13
WAIT = 8


def prior(x, width):
    return np.lib.stride_tricks.sliding_window_view(x[:-1], width, axis=0)


def flags(bars):
    """Input is evidence.weekly output, prices adjusted and volumes per session."""
    _, high, low, close, volume = bars.transpose(2, 0, 1)
    if len(close) < LOOKBACK + WAIT + 1:
        raise ValueError("识别起点需要至少 22 个完整交易周")
    valid = np.isfinite(bars).all(2) & (bars > 0).all(2)
    m10, m20, m30 = [risk.aligned_mean(close, n) for n in (10, 20, 30)]
    # tight[t] already looks at t-4:t. A blank last bar also lets us check
    # whether the four bars ending today are ready to watch next week.
    blank = np.full_like(close[:1], np.nan)
    tight, cross, dipping = waves.setup_flags(
        *(np.concatenate((a, blank)) for a in (close, volume, high, m10, m30))
    )
    limit = np.full_like(close, np.nan)
    level = np.full_like(close, np.nan)
    ratio = np.full_like(close, np.nan)
    draw = np.full_like(close, np.nan)
    limit[LOOKBACK:] = prior(high, LOOKBACK).max(-1)
    level[4:] = prior(high, 4).max(-1)
    with np.errstate(invalid="ignore", divide="ignore"):
        ratio[4:] = volume[4:] / prior(volume, 4).mean(-1)
        peaks = np.lib.stride_tricks.sliding_window_view(close, LOOKBACK, axis=0)
        draw[LOOKBACK - 1 :] = close[LOOKBACK - 1 :] / peaks.max(-1) - 1
    high_close = extension.above(close, limit)
    # Eight earlier negative observations require their own preceding high windows.
    fresh = np.zeros_like(valid)
    window = LOOKBACK + WAIT
    fresh[window:] = (
        high_close[window:]
        & ~prior(high_close, WAIT)[LOOKBACK:].any(-1)
        & np.lib.stride_tricks.sliding_window_view(valid, window + 1, axis=0).all(-1)
    )
    anchor = np.full(close.shape, -1, np.int32)
    gap, broken, base, touch, held, reclaim, staged = [
        np.zeros_like(valid) for _ in range(7)
    ]
    start = np.full(close.shape[1], -1, np.int32)
    top = np.full(close.shape[1], np.nan)
    touched, crossed, added = [np.zeros(close.shape[1], bool) for _ in range(3)]
    for t in range(window, len(close)):
        new = fresh[t]
        start[new] = t
        top[new] = high[t, new]
        for done in (touched, crossed, added):
            done[new] = False
        active = (start >= 0) & (t - start <= WAIT)
        anchor[t, active] = start[active]
        gap[t] = active & (~valid[t] | (~new & gap[t - 1]))
        broken[t] = active & (
            extension.above(m10[t], close[t]) | (~new & broken[t - 1])
        )
        following = active & ~new & ~gap[t] & ~broken[t]
        # A later visit cannot replace a failed first visit to the prior ten-week line.
        touch[t] = following & ~touched & (low[t] <= m10[t - 1] * 1.03)
        touched |= touch[t]
        held[t] = touch[t] & dipping[t] & (close[t] >= m10[t - 1])
        reclaim[t] = following & held[t - 1] & extension.above(close[t], high[t - 1])
        base[t] = (
            following
            & (t - start >= 4)
            & ~crossed
            & tight[t]
            & cross[t]
            & extension.above(close[t], level[t])
            & (ratio[t] > 1)
        )
        crossed |= base[t]
        staged[t] = following & ~added & extension.above(close[t], top)
        added |= staged[t]
    return dict(
        breakout=fresh,
        anchor=anchor,
        base=base,
        touch=touch,
        held=held,
        pullback=reclaim,
        staged=staged,
        gap=gap,
        broken=broken,
        ma10=m10,
        ma20=m20,
        ma30=m30,
        high4=level,
        high13=limit,
        volume_ratio=ratio,
        drawdown=draw,
        tight=tight[:-1],
        tight_next=tight[1:],
    )


def weekly(bars, ends):
    """A single missing session makes that week's extremes unverified."""
    from . import evidence

    result = evidence.weekly(bars, ends)
    start = 0
    for t, end in enumerate(ends):
        result[t, ~np.isfinite(bars[start : end + 1, :, 3]).all(0)] = np.nan
        start = end + 1
    return result
