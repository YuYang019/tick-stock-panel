"""Price-only observations. They must never gate a live order or change ranks."""

import itertools
from bisect import bisect_left
from math import isclose

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import guide_outcome_panel as panels

WINDOW = 4
HORIZON = 13
FEATURES = 7
EPS = 1e-12
FEEDBACK = (
    "原趋势池要求 13 周相对强度至少 90，十周线高于二十周线且后者较四周前抬高，"
    "周收在十周线和三十周线上并超过此前四周最高价。超限和暂停周也记录。"
    "守住指次周收盘未低于信号前四周最高价。同一股票可在不同周重复计入。"
)
METHOD = (
    "取中证全指环境、26 周涨跌和距近 26 周最高周收的回撤档，"
    "再看十周线位置、周日均量比此前四周、同一二级行业其余股票 13 周涨幅中位数是否超过市场。"
    "对照取同一天、前三项相同、后三项至少一项不同。"
    "剔除本股，两组内各自对同股间隔至少 13 周，按起始周等权。"
    "比较 13 周末涨跌和途中最大周收回撤，不代表成交收益。"
)
TAG_MARKET = ("强市", "震荡", "过渡", "缩量下跌", "下跌")
TAG_RETURN = ("半年下跌", "半年涨幅不足三成", "半年涨三成至翻倍前", "半年至少翻倍")
TAG_DROP = ("距高点不足 5%", "回撤 5% 至 15%", "回撤 15% 至 30%", "回撤至少三成")
_ERRORS = (KeyError, OSError, ValueError, TypeError, pl.exceptions.PolarsError)


def _weekly(p, indices):
    t, j = np.nonzero(np.isfinite(p.barriers[indices]))
    t = t + indices.start
    old, new = p.close[t, j], p.close[t + 1, j]
    valid = np.isfinite(new) & (new > 0)
    returns = new[valid] / old[valid] - 1
    n = len(returns)
    up = int((returns > EPS).sum())
    failed = int((new[valid] < p.barriers[t[valid], j[valid]] * (1 - EPS)).sum())
    return {
        "total": len(t),
        "missing": len(t) - n,
        "n": n,
        "weeks": len(np.unique(t[valid])),
        "up": up,
        "failed": failed,
        "held": n - failed,
        "up_rate": up / n if n else None,
        "failed_rate": failed / n if n else None,
        "held_rate": (n - failed) / n if n else None,
        "median": float(np.median(returns)) if n else None,
    }


def _block(p, stop, size=WINDOW):
    start = max(panels.FIRST, stop - size)
    enough = start < stop
    segment = slice(start, max(start, stop))
    return dict(
        start=p.days[start] if enough else None,
        end=p.days[stop - 1] if enough else None,
        **_weekly(p, segment),
    )


def _reliable(a):
    return a["weeks"] >= 3 and a["n"] >= 30 and a["n"] >= a["total"] * 0.8


def _feedback(p):
    stop = len(p.days) - 1  # the current week has no completed next-week result
    now = _block(p, stop)
    before = _block(p, stop - WINDOW)
    batches = [
        dict(day=p.days[i], end=p.days[i + 1], **_weekly(p, slice(i, i + 1)))
        for i in range(stop - 1, max(stop - 2 * WINDOW, panels.FIRST) - 1, -1)
    ]
    if not now["n"]:
        headline = "近期没有可核对的突破结果"
    elif not _reliable(now):
        headline = "近期突破样本少或缺价较多，暂不判断"
    else:
        lead = "多数上涨" if now["up_rate"] > 0.5 else "上涨未过半"
        headline = "突破后一周，" + lead
        if _reliable(before) and len(batches) == 2 * WINDOW:
            diff = now["failed_rate"] - before["failed_rate"]
            direction = "持平" if diff == 0 else ("上升" if diff > 0 else "下降")
            headline += "，失守比例" + direction
    return {
        "ready": bool(batches),
        "headline": headline,
        "note": "只统计已有次周收盘的信号。失守看原突破位，回落后仍在线上也算守住。"
        "近期变化不预示下周盈亏。",
        "recent": now,
        "previous": before,
        "batches": batches,
        "comparable": _reliable(now)
        and _reliable(before)
        and len(batches) == 2 * WINDOW,
    }


def _load(view, full):
    try:
        return panels.read(view, full)
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
    except _ERRORS:
        # A missing partition is not a week without breakouts.
        pass
    return None


def market(view):
    p = _load(view, False)
    data = (
        _feedback(p)
        if p is not None
        else {
            "ready": False,
            "headline": "突破反馈待补",
            "note": panels.UNAVAILABLE,
            "recent": None,
            "previous": None,
            "batches": [],
            "comparable": False,
        }
    )
    return dict(
        day=view.day,
        source_id=view.source,
        horizon=1,
        window=WINDOW,
        method=FEEDBACK,
        **data,
    )


def _tags(key):
    return [
        TAG_MARKET[key // 128],
        TAG_RETURN[(key // 32) % 4],
        TAG_DROP[(key // 8) % 4],
        "十周线上" if key & 4 else "未站上十周线",
        "日均量高于前四周" if key & 2 else "日均量未高于前四周",
        "同行强于市场中位数" if key & 1 else "同行未强于市场中位数",
    ]


def _weights(rows):
    counts = np.bincount(rows)
    return 1 / counts[rows] / np.count_nonzero(counts)


def _quantiles(data, weights, quantiles):
    order = np.argsort(data)
    mass = np.cumsum(weights[order])
    values = data[order]
    out = []
    for q in quantiles:
        i = int(np.searchsorted(mass, q - EPS))
        if i + 1 < len(values) and isclose(mass[i], q, rel_tol=0.0, abs_tol=EPS):
            out.append(float((values[i] + values[i + 1]) / 2))
        else:
            out.append(float(values[i]))
    return out


def _thin(rows, columns, size):
    # Select episodes first, before inspecting any subsequent price. A gap
    # inside a path must not make the next signal eligible for the same run.
    last = np.full(size, -HORIZON)
    cuts = np.flatnonzero(np.r_[True, np.diff(rows) != 0, True]) if len(rows) else []
    keep = np.zeros(len(rows), dtype=bool)
    for a, b in itertools.pairwise(cuts):
        idx = columns[a:b]
        valid = rows[a] - last[idx] >= HORIZON
        keep[a:b] = valid
        last[idx[valid]] = rows[a]
    return rows[keep], columns[keep]


def _paths(p, rows, columns):
    path = p.close[rows[:, None] + np.arange(HORIZON + 1), columns[:, None]]
    known = (np.isfinite(path) & (path > 0)).all(1)
    return {
        "rows": rows[known],
        "columns": columns[known],
        "path": path[known],
        "total": len(rows),
    }


def _pair(p, t, j, bits=FEATURES):
    key = int(p.profile[t, j])
    if key < 0 or t < HORIZON:
        return None
    labels = p.profile[: t - HORIZON + 1]
    # Each comparison can only use the exact set of calendar dates represented
    # by the target. Unknown or negative codes can never pass the coarse filter.
    rows, columns = np.nonzero((labels >> 3) == (key >> 3))
    include = columns != j
    rows, columns = rows[include], columns[include]
    matched = (labels[rows, columns] & bits) == (key & bits)
    common = np.intersect1d(rows[matched], rows[~matched])
    groups = []
    for group in (matched, ~matched):
        present = group & np.isin(rows, common)
        a, b = _thin(rows[present], columns[present], len(p.codes))
        groups.append(_paths(p, a, b))
    dates = np.intersect1d(groups[0]["rows"], groups[1]["rows"])
    for g in groups:
        ok = np.isin(g["rows"], dates)
        g.update({k: g[k][ok] for k in ("rows", "columns", "path")})
    return groups


def _intervals(rows):
    end = -1
    n = 0
    for i in np.unique(rows):
        if i >= end:
            end = i + HORIZON
            n += 1
    return n


def _counts(group=None):
    n, symbols, weeks, spans, total = 0, 0, 0, 0, 0
    if group is not None:
        rows = group["rows"]
        total = group["total"]
        n, symbols = len(rows), len(np.unique(group["columns"]))
        weeks, spans = len(np.unique(rows)), _intervals(rows)
    return {
        "n": n,
        "total": total,
        "missing": total - n,
        "symbols": symbols,
        "weeks": weeks,
        "periods": spans,
        "median": None,
        "p25": None,
        "p75": None,
        "up_rate": None,
        "big_up_rate": None,
        "big_down_rate": None,
        "drawdown": None,
    }


def _enough(profile):
    return (
        profile["n"] >= 30
        and profile["weeks"] >= 6
        and profile["periods"] >= 3
        and profile["symbols"] >= 10
        and profile["n"] >= profile["total"] * 0.8
    )


def _stats(group):
    paths = group["path"]
    gain = paths[:, -1] / paths[:, 0] - 1
    draw = (paths / np.maximum.accumulate(paths, axis=1) - 1).min(axis=1)
    weights = _weights(group["rows"])
    p25, median, p75 = _quantiles(gain, weights, [0.25, 0.5, 0.75])
    return {
        "p25": p25,
        "median": median,
        "p75": p75,
        "up_rate": min(1.0, float(weights[gain > EPS].sum())),
        "big_up_rate": min(1.0, float(weights[gain >= 0.3 - EPS].sum())),
        "big_down_rate": min(1.0, float(weights[gain <= -0.2 + EPS].sum())),
        "drawdown": _quantiles(draw, weights, [0.5])[0],
    }


def _label(p, symbol, day):
    if p.names is None:
        return symbol
    day = day.replace("-", "")
    candidates = p.names.filter(
        (pl.col("ts_code") == symbol)
        & (pl.col("in_date") <= day)
        & (pl.col("out_date").fill_null("99999999") >= day)
    )
    return (candidates.item(0, "name") or symbol) if len(candidates) else symbol


def _cases(p, group):
    paths = group["path"]
    gain = paths[:, -1] / paths[:, 0] - 1
    for kind, eligible in [("上涨", gain > EPS), ("下跌", gain < -EPS)]:
        choices = np.flatnonzero(eligible)
        if not len(choices):
            continue
        center = _quantiles(gain[choices], _weights(group["rows"][choices]), [0.5])[0]
        i = choices[np.argmin(np.abs(gain[choices] - center))]
        index = group["rows"][i]
        symbol = p.codes[group["columns"][i]]
        dates = p.days[index : index + HORIZON + 1]
        path = paths[i] / paths[i, 0] - 1
        yield {
            "symbol": symbol,
            "name": _label(p, symbol, dates[0]),
            "day": dates[0],
            "end": dates[-1],
            "gain": float(gain[i]),
            "drawdown": float(((path + 1) / np.maximum.accumulate(path + 1) - 1).min()),
            "kind": kind,
            "path": [
                {"day": d, "gain": float(g)} for d, g in zip(dates, path, strict=True)
            ],
        }


def similar(view, symbol):
    result = {
        "day": view.day,
        "source_id": view.source,
        "symbol": symbol,
        "horizon": HORIZON,
        "method": METHOD,
        "ready": False,
        "headline": "相似样本待补",
        "note": panels.UNAVAILABLE,
        "sample": _counts(),
        "baseline": _counts(),
        "tags": [],
        "cases": [],
        "start": None,
        "end": None,
    }
    p = _load(view, True)
    if p is None:
        return result
    i = bisect_left(p.codes, symbol)
    if i == len(p.codes) or p.codes[i] != symbol or p.profile[-1, i] < 0:
        result["note"] = (
            "需连续周收、当周成交量、完整指数环境和至少五家可比的二级同行。"
        )
        return result
    result["tags"] = _tags(int(p.profile[-1, i]))
    matched = _pair(p, len(p.days) - 1, i)
    if matched is None:
        return result
    sample, control = matched
    result.update(sample=_counts(sample), baseline=_counts(control))
    if len(sample["rows"]):
        result.update(start=p.days[sample["rows"][0]], end=p.days[sample["rows"][-1]])
    if not (_enough(result["sample"]) and _enough(result["baseline"])):
        result.update(
            headline="可比历史较少，暂不报比例",
            note="两组各需 30 次、10 只、6 个起始周，至少 3 段互不重叠窗口，完整且可配对的路径达到八成。",
        )
        return result
    result["sample"].update(_stats(sample))
    result["baseline"].update(_stats(control))
    result.update(
        ready=True,
        headline="相似时期的 13 周结果",
        note="仅统计到期且有同周对照的完整周收。按历史涨跌两侧各取接近该侧中位数的实例。历史占比不能当作本次胜率。",
        cases=list(_cases(p, sample)),
    )
    return result
