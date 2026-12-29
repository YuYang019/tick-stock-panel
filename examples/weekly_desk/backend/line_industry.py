"""Industry price proxies from completed weeks, not official industry indexes."""

import numpy as np
import polars as pl

from . import line_cycle, market, market_cycle

# Four consecutive 26-week observations need 29 changes, hence 30 closes.
PRIOR = 29


def benchmark(root, weeks):
    """Read the actual week ends. market._daily is limited to the last 24 weeks."""
    paths = [(w[-1][0], market.index_paths(root, [w])[-1]) for w in weeks]
    pairs = [(day, p) for day, p in paths if p.is_file()]
    if not pairs:
        return np.full(len(paths), np.nan)
    # Prefer CSI to SH, like market._daily. Never use a different date or average
    # duplicate observations. A missing endpoint only disables impacted windows.
    rows = (
        market_cycle._ends(pairs, ())
        .filter(pl.col("symbol").is_in(["000985.CSI", "000985.SH"]))
        .group_by("date", "symbol")
        .agg(pl.len().alias("n"), pl.col("close").first())
        .sort("date", "symbol")
        .unique("date", keep="first")
        .filter(
            (pl.col("n") == 1) & pl.col("close").is_finite() & (pl.col("close") > 0)
        )
        .select("date", "close")
        .collect()
    )
    by_day = dict(rows.iter_rows())
    return np.array([by_day.get(d, np.nan) for d, _ in paths])


def week_return(group, weights, previous, current, size):
    """Use the *previous* pool and floats. Unpriced weight counts against coverage."""
    valid = (group >= 0) & np.isfinite(weights) & (weights > 0)
    paired = (
        valid
        & np.isfinite(previous)
        & np.isfinite(current)
        & (previous > 0)
        & (current > 0)
    )
    full = np.bincount(group[valid], weights=weights[valid], minlength=size)
    good = np.bincount(group[paired], weights=weights[paired], minlength=size)
    count = np.bincount(group[paired], minlength=size)
    total = np.bincount(
        group[paired],
        weights=weights[paired] * (current[paired] / previous[paired] - 1),
        minlength=size,
    )
    usable = (count >= 5) & (good >= 0.95 * full) & (good > 0)
    # If the denominator itself is unknown, even a seemingly complete group can mislead.
    usable[group[(group >= 0) & ~valid]] = False
    return np.divide(total, good, out=np.full(size, np.nan), where=usable)


def _ranks(returns, index, span):
    """One full cross-section per week, preserving missing intervals and ties."""
    gains = np.full_like(returns, np.nan)
    ranks = np.full_like(returns, np.nan)
    front = np.zeros_like(returns, dtype=bool)
    known = np.zeros_like(front)
    for t in range(span, len(returns)):
        gains[t] = (1 + returns[t - span + 1 : t + 1]).prod(axis=0) - 1
        valid = np.isfinite(gains[t])
        values = -gains[t, valid]
        ranks[t, valid] = 1 + np.searchsorted(np.sort(values), values)
        if index[t] > 0 and index[t - span] > 0:
            known[t] = valid
            front[t] = (ranks[t] <= (len(values) + 4) // 5) & (
                gains[t] > max(0.0, index[t] / index[t - span] - 1)
            )
    return gains, ranks, front, known


def _width(tags, close, paused, size):
    if len(close) < 40:
        return np.full(size, np.nan)
    # Keep the research and market board reduction order for near-equal closes.
    mean = np.ascontiguousarray(close[-40:]).mean(0)
    ok = (tags >= 0) & ~paused & np.isfinite(mean) & (mean > 0)
    valid = np.bincount(tags[ok], minlength=size)
    above = np.bincount(tags[ok & (close[-1] > mean)], minlength=size)
    return np.divide(above, valid, out=np.full(size, np.nan), where=valid >= 5)


def _number(value):
    return float(value) if np.isfinite(value) else None


def project(pools, close, index, start=PRIOR):
    """Yield a new dictionary per signal. Extra warmup only supplies the cycle history."""
    offset = len(close) - len(pools)
    labels = [p["l2_name"].to_list() for p in pools]
    names = sorted({s for group in labels for s in group if s})
    axis = {s: i for i, s in enumerate(names)}
    tags = [np.array([axis.get(s, -1) for s in group], dtype=int) for group in labels]
    size = len(names)
    returns = np.full((len(pools), size), np.nan)
    for i, p in enumerate(pools[:-1]):
        cols = p["j"].to_numpy()
        pair = close[offset + i : offset + i + 2, cols]
        returns[i + 1] = week_return(
            tags[i], p["circ_mv"].to_numpy(), pair[0], pair[1], size
        )
    g13, r13, top13, known13 = _ranks(returns, index[offset:], 13)
    g26, r26, top26, known26 = _ranks(returns, index[offset:], 26)
    for i in range(start, len(pools)):
        p = pools[i]
        breadth = _width(
            tags[i],
            close[: offset + i + 1, p["j"].to_numpy()],
            p["suspended"].fill_null(False).to_numpy(),
            size,
        )
        active = (
            top26[i]
            & (top26[i - 3 : i + 1].sum(0) >= 3)
            & known26[i - 3 : i + 1].all(0)
        )
        early = top13[i] & (r13[i] <= 10) & (r26[i] > 10)
        yield {
            s: dict(
                name=s,
                rank13=int(r13[i, j]) if np.isfinite(r13[i, j]) else None,
                rank26=int(r26[i, j]) if np.isfinite(r26[i, j]) else None,
                gain13=_number(g13[i, j]),
                gain26=_number(g26[i, j]),
                breadth=_number(breadth[j]),
                early=bool(early[j]),
                lasting=bool(active[j]),
                _cycle=line_cycle.industry(
                    returns, index[offset:], g13, top26, known26, i, j
                ),
                candidates=[],
                early_known=bool(known13[i, j] and np.isfinite(r26[i, j])),
                lasting_known=bool(known26[i - 3 : i + 1, j].all()),
            )
            for s in sorted(set(labels[i]) - {None, ""})
            for j in [axis[s]]
        }
