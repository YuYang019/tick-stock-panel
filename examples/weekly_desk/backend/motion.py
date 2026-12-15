"""Forward-only price action. Axes are session, symbol, then qfq OHLC and raw volume."""

import math
import numpy as np

EPS = 1e-10


def number(x):
    return round(float(x), 6) if math.isfinite(x) else None


def sequence(bars, dates, *, weekly=False, replay=False):
    """One pass for a whole cross-section. Replay emits the same state at each close."""
    width, n = (2, 3) if weekly else (10, 5)
    count = len(bars[0])
    if replay and count != 1:
        raise ValueError("单股回放")
    o, h, low, c, _ = bars.transpose(2, 0, 1)
    valid = (
        np.isfinite(bars).all(2)
        & (o > 0)
        & (c > 0)
        & (low > 0)
        & (h >= np.maximum(o, c))
        & (low <= np.minimum(o, c))
    )
    with np.errstate(invalid="ignore", divide="ignore"):
        body = c / o - 1

    def empty():
        return np.full(count, -1, dtype=int)

    entry, origin, first, paused, peak, advance, loss = [empty() for _ in range(7)]
    ref, ceiling, floor, top, peak_close, starting, under = [
        np.full(count, np.nan) for _ in range(7)
    ]
    running = np.zeros(count, bool)
    streak = np.zeros(count, int)
    failed_range = running.copy()
    result = []
    for i, day in enumerate(dates):
        ok = valid[i]
        streak = np.where(ok, streak + 1, 0)
        for idx in (entry, loss, paused, origin, peak, first, advance):
            idx[~ok] = -1
        ready = streak > width
        a = max(0, i - n + 1)
        b = body[a : i + 1]
        up = b > EPS
        down = b < -EPS
        reds, greens = up.sum(0), down.sum(0)
        red = np.where(up, b, 0).sum(0) / np.maximum(reds, 1)
        green = -np.where(down, b, 0).sum(0) / np.maximum(greens, 1)
        rises = up & (c[a : i + 1] > c[np.maximum(np.arange(a, i + 1) - 1, 0)])
        strong = (
            ready
            & (rises[-2:].all(0) | (rises.sum(0) >= (2 if weekly else 3)))
            & (red > green)
            & (c[i] > o[a])
        )
        prior = h[max(0, i - width) : max(i, 1)].max(0)
        old = h[max(0, i - 2 * width) : max(i, 1)].max(0)
        barrier = np.where((streak > 2 * width) & (c[i] > old), old, prior)
        # Invalidate at the previously frozen line, never today's rolling high.
        lost = (entry >= 0) & ((c[i] < ref) | ((paused >= 0) & (c[i] < floor)))
        failed_range[lost] = c[i, lost] >= ref[lost]
        under[lost] = np.where(failed_range, floor, ref)[lost]
        loss[lost] = i
        entry[lost] = -1
        paused[lost] = -1
        fresh = ready & (entry < 0) & (c[i] > prior * (1 + EPS)) & ~lost
        restart = (paused >= 0) & (c[i] > ceiling * (1 + EPS))
        begin = fresh | restart
        ref[fresh] = barrier[fresh]
        ref[restart] = ceiling[restart]
        origin[fresh] = i
        first[fresh] = advance[fresh] = -1
        loss[begin] = paused[begin] = -1
        entry[begin] = i
        starting[begin] = c[i, begin]
        running[begin] = False
        active = (entry >= 0) & (paused < 0)
        higher = active & (begin | (c[i] > peak_close))
        peak[higher] = i
        peak_close[higher] = c[i, higher]
        top[begin] = h[i, begin]
        top[active] = np.maximum(top, h[i])[active]
        pause = (
            active
            & ~higher
            & (
                (i - peak >= 2)
                | ((body[i] <= -np.maximum(red, 1e-5)) & (c[i] < c[max(i - 1, 0)]))
            )
        )
        first[pause & (first < 0)] = i
        paused[pause] = i
        ceiling[pause] = top[pause]
        floor[pause] = np.where(
            i - peak >= 2, np.minimum(low[max(i - 1, 0)], low[i]), low[i]
        )[pause]
        running |= active & (paused < 0) & strong & (begin | (c[i] > starting))
        advance[active & running & (advance < 0)] = i
        if not replay and i != len(dates) - 1:
            continue
        recent = (loss >= 0) & (i - loss <= n)
        lows = low[max(i - width, 0) : max(i, 1)].min(0)
        labels = np.select(
            [
                ~ok,
                ~ready,
                recent & (c[i] >= under),
                recent & failed_range,
                recent,
                (paused >= 0) & (advance >= 0),
                paused >= 0,
                active & running,
                active & (entry != origin),
                active,
                c[i] < lows,
                (c[i] < c[max(i - width, 0)]) & (c[i] < c[a : i + 1].mean(0)),
                strong,
            ],
            [
                "缺少行情",
                "前序不足",
                "收复失地",
                "分歧下沿失守",
                "突破位失守",
                "高位分歧",
                "突破后整理",
                "主升推进",
                "再突破",
                "突破启动",
                "跌破前低",
                "震荡回落",
                "连续上攻",
            ],
            default="区间整理",
        )
        for j in range(count):
            item = dict(stage=str(labels[j]), as_of=day)
            if ready[j]:
                item.update(
                    positive=int(reds[j]),
                    negative=int(greens[j]),
                    red=number(red[j]),
                    green=number(green[j]),
                    rising=int(rises[:, j].sum()),
                    window=n,
                    pressure=number(barrier[j]),
                )
            if entry[j] >= 0 or recent[j]:
                item.update(
                    level=number(under[j] if recent[j] else ref[j]),
                    duration=int(i - origin[j] + 1),
                    drawdown=number(c[i, j] / top[j] - 1),
                )
                for key, index in [
                    ("start", origin),
                    ("breakout", entry),
                    ("advance", advance),
                    ("first_pause", first),
                    ("pause", paused),
                    ("lost", loss),
                ]:
                    if index[j] >= 0:
                        item[key] = dates[index[j]]
                if paused[j] >= 0:
                    item.update(lower=number(floor[j]), upper=number(ceiling[j]))
            result.append(item)
    return result


def backdrop(item, close, ma):
    if item["stage"] in ("突破启动", "再突破", "主升推进", "连续上攻"):
        if not math.isfinite(ma + close):
            item["stage"] = "短线上攻"
        elif close < ma:
            item["stage"] = "反弹上攻"
    return item


def pivots(bars, weekly=False, *, move=None, multiple=1.5):
    """Right bar closes now. Prior return ends on the left bar. Equal highs do not count."""
    lookback, prior = (4, 13) if weekly else (10, 20)
    if move is None:
        move = 0.10 if weekly else 0.08
    o, h, low, c, v = bars.transpose(2, 0, 1)
    if len(c) < prior + 2:
        return {}
    hi, lo = h[-2], low[-2]
    top = (hi > np.maximum(h[-3], h[-1]) * (1 + EPS)) & (
        lo > np.maximum(low[-3], low[-1]) * (1 + EPS)
    )
    bottom = (hi < np.minimum(h[-3], h[-1]) * (1 - EPS)) & (
        lo < np.minimum(low[-3], low[-1]) * (1 - EPS)
    )
    rh = h[-prior - 2 : -2].max(0)
    rl = low[-prior - 2 : -2].min(0)
    with np.errstate(invalid="ignore", divide="ignore"):
        change = c[-3] / c[-3 - lookback] - 1
        ratio = v[-2] / v[-7:-2].mean(0)
        current = v[-1] / v[-6:-1].mean(0)
    heavy = ratio >= multiple - EPS
    high = top & (hi > rh * (1 + EPS)) & heavy
    wash = bottom & (lo < rl * (1 - EPS)) & heavy & (change <= -move + EPS)
    surge = (h[-1] > h[-prior - 1 : -1].max(0) * (1 + EPS)) & (
        current >= multiple - EPS
    )
    ma = np.stack([c[-k:].mean(0) for k in (5, 10, 20)])
    blade = (
        (c[-1] <= o[-1] * (0.97 + EPS))
        & (o[-1] > ma.max(0))
        & (c[-1] < ma.min(0))
        & (current >= multiple - EPS)
    )
    return dict(
        top=top,
        bottom=bottom,
        high=high,
        climax=high & (change >= move - EPS),
        washout=wash,
        rebound=wash & (c[-1] > hi * (1 + EPS)),
        surge=surge,
        blade=blade,
        prior_high=rh,
        prior_low=rl,
        move=change,
        ratio=ratio,
        current=current,
    )
