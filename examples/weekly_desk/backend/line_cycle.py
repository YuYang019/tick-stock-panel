"""As-of evidence only. Never changes the sector or stock selection."""

from collections import defaultdict
from math import isfinite
from statistics import fmean

import numpy as np

from . import extension

ANCHOR = 13
SPAN = 26


def market_backdrop(index):
    if len(index) < 24 or not (np.isfinite(index[-24:]) & (index[-24:] > 0)).all():
        return None
    last = float(index[-1])
    ma = fmean(index[-20:])
    prior = fmean(index[-24:-4])
    return dict(weak=last < ma < prior, gap=last / ma - 1, slope=ma / prior - 1)


def industry(returns, index, gains, top, known, t, j):
    """Check the preceding thirteen observations including this one."""
    history = slice(max(0, t - 12), t + 1)
    former = bool(top[history, j].any())
    complete = t >= 12 and known[history, j].all()
    old = former if former or complete else None
    gain = float(gains[t, j])
    market = None
    if index[t] > 0 and index[t - 13] > 0:
        market = float(index[t] / index[t - 13] - 1)
    weak = None
    if old is not None and isfinite(gain) and market is not None:
        weak = old and gain < 0 and gain < market
    # Never bridge an unpriced interval on the chart.
    path = returns[t - 25 : t + 1, j]
    price = np.cumprod(1 + path)
    series = None
    if np.isfinite(price).all() and (price > 0).all():
        series = [0.0, *(price - 1).tolist()]
    return dict(former=old, weak=weak, market13=market, series=series)


def _leaders(pool, close):
    """Fix the group and rank at the anchor, including stocks that later leave."""
    groups = defaultdict(list)
    window = close[-40:-13]
    if len(window) != SPAN + 1:
        return groups
    good = (np.isfinite(window) & (window > 0)).all(0)
    for j, symbol, name, group in pool.select(
        "j", "symbol", "name", "l2_name"
    ).iter_rows():
        if group and good[j]:
            gain = float(window[-1, j] / window[0, j] - 1)
            groups[group].append((gain, symbol, name, j))
    return groups


def _check(positions, close):
    rows = []
    count = 0
    for gain, symbol, name, j in sorted(positions, key=lambda z: (-z[0], z[1]))[:3]:
        prices = close[-SPAN:, j]
        gap = draw = weak = None
        if (np.isfinite(prices) & (prices > 0)).all():
            count += 1
            avg = fmean(prices[-10:])
            last = float(prices[-1])
            gap = last / avg - 1
            draw = last / float(prices.max()) - 1
            weak = draw <= -0.20 + 1e-12 and last < avg * (1 - 1e-12)
        rows.append(
            dict(
                symbol=symbol,
                name=name or symbol,
                gain=gain,
                gap=gap,
                draw=draw,
                weak=weak,
            )
        )
    return rows, count


def calculate(groups, close, index, pool, anchor_pool, anchor_day):
    """Keep the original industry weights separate from current typical returns."""
    backdrop = market_backdrop(index)
    fixed = _leaders(anchor_pool, close)
    members = defaultdict(list)
    usable = (np.isfinite(close[-27:]) & (close[-27:] > 0)).all(0)
    for j, group in pool.select("j", "l2_name").iter_rows():
        if group and usable[j]:
            members[group].append(j)
    result = {}
    for name, g in groups.items():
        info = g.pop("_cycle")
        rows, count = _check(fixed.get(name, []), close)
        broken = sum(r["weak"] is True for r in rows)
        risk = [
            backdrop and backdrop["weak"],
            info["weak"],
            broken >= 2 if count >= 2 else None,
        ]
        idx = members[name]
        rebound = None
        if len(idx) >= 10:
            rebound = float(np.median(close[-1, idx] / close[-5, idx] - 1))
        result[name] = dict(
            **info,
            market=backdrop,
            anchor=anchor_day if len(close) >= 40 else None,
            leaders=rows,
            valid=count,
            broken=broken,
            collective=risk[-1],
            median4=rebound,
            count=len(idx),
            known=None not in risk,
            caution=sum(r is True for r in risk) >= 2,
        )
    return result


def cleared(pool, close):
    """The review requires a strict reclaim. Equality still isn't a breakdown."""
    last = close[-10:]
    usable = (np.isfinite(last) & (last > 0)).all(0)
    ok = usable & extension.above(last[-1], last.mean(axis=0))
    return {
        k
        for j, k, stopped in pool.select("j", "symbol", "suspended").iter_rows()
        if ok[j] and not stopped
    }


def chart(benchmark):
    prices = benchmark[-27:]
    if len(prices) == 27 and (np.isfinite(prices) & (prices > 0)).all():
        return (prices / prices[0] - 1).tolist()
    return None
