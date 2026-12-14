"""Public facts for a completed weekly close. No holdings or trading decisions."""

from datetime import date

import numpy as np


EPS = 1e-12
ROUTES = ("return_watch", "trend", "reclaim", "retry")
WINDOW = 29  # Pivot at t-26 needs two earlier observations.


def unranked(record):
    """Keep the volatility value but never transfer its source group to a shortlist."""
    if record is None:
        return None
    return dict(
        record,
        rank_scope=None,
        rank_n=None,
        sigma_percentile=None,
        high_vol=None,
        ranks={},
    )


def _nullable(values, valid=None):
    """Object columns convert to ordinary JSON numbers, booleans and nulls."""
    if valid is None:
        valid = np.isfinite(values)
    return np.where(valid, values, None)


def _inputs(days, close, high, low, volume):
    dates = [date.fromisoformat(d) for d in days]
    clocks = [d.isocalendar()[:2] for d in dates]
    if not dates or clocks != sorted(set(clocks)):
        raise ValueError("Expected distinct market weeks in chronological order")
    shape = np.shape(close)
    if len(shape) != 2 or shape[0] != len(days):
        raise ValueError("Expected a weekly price matrix aligned with days")
    n = min(WINDOW, len(dates))
    stamps = np.full(WINDOW, None, dtype=object)
    stamps[-n:] = [d.isoformat() for d in dates[-n:]]
    panels = []
    for series in (close, high, low, volume):
        panel = np.full((WINDOW, shape[1]), np.nan)
        if series is not None:
            if np.shape(series) != shape:
                raise ValueError("Expected identically shaped weekly matrices")
            x = np.asarray(series[-n:], dtype=float)
            panel[-n:] = np.where(np.isfinite(x) & (x > 0), x, np.nan)
        panels.append(panel)
    return stamps, panels


def _anchors(days, c, h):
    # A tie uses the most recent high. Neither four-week threshold includes today.
    c4 = c[-5:-1].max(axis=0)
    h4 = h[-5:-1].max(axis=0)
    close, high = c[-1], h[-1]
    known = np.isfinite(h4) & np.isfinite(close) & np.isfinite(high)
    state = np.select(
        [close > h4 * (1 + EPS), high > h4 * (1 + EPS)], ["above", "rejected"], "inside"
    )
    earlier = h[-14:-5].max(axis=0)
    descending = (earlier > h4 * (1 + EPS)) & (h4 > high * (1 + EPS))
    return dict(
        c4=_nullable(c4),
        h4=_nullable(h4),
        c4_week=_nullable(days[-2 - c[-5:-1][::-1].argmax(axis=0)], np.isfinite(c4)),
        h4_week=_nullable(days[-2 - h[-5:-1][::-1].argmax(axis=0)], np.isfinite(h4)),
        above_c4=_nullable(
            close > c4 * (1 + EPS), np.isfinite(c4) & np.isfinite(close)
        ),
        h4_state=_nullable(state, known),
        up_to_h4=_nullable(h4 / close - 1),
        lower=_nullable(descending, known & np.isfinite(earlier)),
    )


def _runup(days, c, h):
    """The base must precede the highest intraday price, including within a tie."""
    prior = h[-27:-1]
    peak = 25 - prior[::-1].argmax(axis=0)
    prices = np.where(np.arange(26)[:, None] < peak, c[-27:-1], np.inf)
    base = prices.argmin(axis=0)
    top, bottom = prior.max(axis=0), prices.min(axis=0)
    # Use the research universe for volatility percentiles as well.
    valid = (
        (peak > 0) & np.isfinite(h[-27:]).all(axis=0) & np.isfinite(c[-27:]).all(axis=0)
    )
    runup = np.where(valid, top / bottom - 1, np.nan)
    return dict(
        prior_runup=_nullable(runup),
        run=_nullable(runup >= 1 - EPS, valid),
        base_close=_nullable(bottom, valid),
        base_week=_nullable(days[base - 27], valid),
        high_price=_nullable(top),
        high_week=_nullable(days[peak - 27], np.isfinite(top)),
    ), valid


def _pivots(days, x, peaks):
    """Strict five-week extrema, known only after both right neighbours close."""
    windows = np.lib.stride_tricks.sliding_window_view(x, 5, axis=0)
    left, right = windows[:, :, :2], windows[:, :, 3:]
    if peaks:
        hit = windows[:, :, 2] > np.maximum(left.max(axis=2), right.max(axis=2)) * (
            1 + EPS
        )
    else:
        hit = windows[:, :, 2] < np.minimum(left.min(axis=2), right.min(axis=2)) * (
            1 - EPS
        )
    indices = np.where(hit, np.arange(2, 27)[:, None], -1)
    latest = indices.max(axis=0)
    prev = np.where(indices < latest, indices, -1).max(axis=0)
    fields = {}
    name = "peak" if peaks else "trough"
    for idx, prefix in [(latest, ""), (prev, "prev_")]:
        valid = idx >= 0
        key = prefix + name
        fields[prefix + name if prefix else "last_" + name] = _nullable(
            x[idx, np.arange(x.shape[1])], valid
        )
        fields[key + "_week"] = _nullable(days[idx], valid)
        fields["confirmed_on" if key == "peak" else key + "_confirmed_on"] = _nullable(
            days[idx + 2], valid
        )
    j = np.arange(x.shape[1])
    shift = np.where(prev >= 0, x[latest, j] / x[prev, j] - 1, np.nan)
    return fields, shift


def _effort(c, h, lo, v):
    spread = h[-1] - lo[-1]
    ratio = v[-1] / v[-11:-1].mean(axis=0)
    valid = (
        (spread > EPS)
        & np.isfinite(c[-1])
        & (c[-1] >= lo[-1] - EPS)
        & (c[-1] <= h[-1] + EPS)
    )
    location = np.clip((c[-1] - lo[-1]) / spread, 0, 1)
    lower = c[-1] <= lo[-1] + spread / 2 + EPS
    return dict(
        volume_ratio10=_nullable(ratio),
        close_position=_nullable(location, valid),
        heavy_lower=_nullable((ratio >= 1.5 - EPS) & lower, valid & np.isfinite(ratio)),
    )


def _retests(days, c, h, lo, v):
    # Today's low can test last week's breakout level, not today's rolling H4.
    threshold = h[-6:-2].max(axis=0)
    tests = [None] * c.shape[1]
    for j in np.flatnonzero(c[-2] > threshold * (1 + EPS)):
        line = float(threshold[j])
        known = np.isfinite(c[-1, j]) and np.isfinite(lo[-1, j])
        ratio = v[-1, j] / v[-2, j]
        tests[j] = dict(
            breakout_week=days[-2],
            h4=line,
            held=bool(lo[-1, j] <= line * (1 + EPS) < c[-1, j]) if known else None,
            volume_ratio=float(ratio) if np.isfinite(ratio) else None,
            shrinking=bool(v[-1, j] < v[-2, j]) if np.isfinite(ratio) else None,
        )
    return tests


def _ranks(sigma, position_known, routes):
    """Average ranks for ties, as in Series.rank(pct=True). Use raw, untruncated lists."""
    ranked = [{} for _ in range(len(sigma))]
    for key in ROUTES:
        if key not in routes:
            continue
        mask = np.asarray(routes[key], dtype=bool)
        if mask.shape != sigma.shape:
            raise ValueError("Route signals must align with the stock axis")
        entered = np.flatnonzero(mask)
        universe = mask & position_known & np.isfinite(sigma)
        ordered = np.sort(sigma[universe])
        n = len(ordered)
        pct = np.full(len(sigma), np.nan)
        if n >= 4:
            left = np.searchsorted(ordered, sigma[universe], side="left")
            right = np.searchsorted(ordered, sigma[universe], side="right")
            pct[universe] = (left + right + 1) / (2 * n)
        for j in entered:
            value = float(pct[j]) if np.isfinite(pct[j]) else None
            ranked[j][key] = dict(
                rank_n=n,
                sigma_percentile=value,
                high_vol=value > 0.75 if value is not None else None,
            )
    return ranked


def records(days, close, high, low, volume, routes=None):
    """One phase_v1 dict per stock in input order, as of the final supplied week.

    Inputs have shape (weeks, symbols). Missing observations stay missing. Pass
    the full same-week route masks before cooldown or capping (reclaim excludes
    repeated). Calling without masks cannot create a volatility percentile.
    """
    stamps, (c, h, lo, v) = _inputs(days, close, high, low, volume)
    with np.errstate(invalid="ignore", divide="ignore", over="ignore"):
        prior, known = _runup(stamps, c, h)
        anchors = _anchors(stamps, c, h)
        peaks, peak_change = _pivots(stamps, h, True)
        lows, low_change = _pivots(stamps, lo, False)
        structure = np.select(
            [
                ~(np.isfinite(peak_change) & np.isfinite(low_change)),
                (peak_change > EPS) & (low_change > EPS),
                (peak_change < -EPS) & (low_change < -EPS),
            ],
            ["unknown", "up", "down"],
            "mixed",
        )
        ma = c[-10:].mean(axis=0)
        previous = c[-14:-4].mean(axis=0)
        direction = np.select(
            [ma > previous * (1 + EPS), ma < previous * (1 - EPS)],
            ["up", "down"],
            "flat",
        )
        sigma = (c[-13:] / c[-14:-1] - 1).std(axis=0, ddof=1)
        columns = dict(
            close=_nullable(c[-1]),
            week_high=_nullable(h[-1]),
            week_low=_nullable(lo[-1]),
            **anchors,
            **prior,
            **peaks,
            **lows,
            structure=structure,
            ma10=_nullable(ma),
            ma10_4w_ago=_nullable(previous),
            ma10_direction=_nullable(
                direction, np.isfinite(ma) & np.isfinite(previous)
            ),
            sigma13=_nullable(sigma),
            **_effort(c, h, lo, v),
        )
        columns["complete"] = np.logical_and.reduce(
            [np.isfinite(a[-27:]).all(axis=0) for a in (c, h, lo)]
        )
        tests = _retests(stamps, c, h, lo, v)
        ranks = _ranks(sigma, known, routes or {})
    keys = tuple(columns)
    result = []
    for values, test, groups in zip(
        zip(*(x.tolist() for x in columns.values()), strict=True),
        tests,
        ranks,
        strict=True,
    ):
        item = dict(zip(keys, values, strict=True))
        scope = next(iter(groups), None)
        rank = groups.get(scope, {})
        item.update(
            day=stamps[-1],
            next_test=test,
            ranks=groups,
            rank_scope=scope,
            rank_n=rank.get("rank_n"),
            sigma_percentile=rank.get("sigma_percentile"),
            high_vol=rank.get("high_vol"),
            risk=item["run"] and item["lower"],
        )
        result.append(item)
    return result
