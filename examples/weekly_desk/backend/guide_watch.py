"""Per-week public participation screen, using the same price paths as stock details."""

from math import isfinite

from fastapi import HTTPException
import numpy as np
import polars as pl

from . import evidence, extension, guide_path_patterns as patterns, guide_paths, scores


def _scan(weeks, symbols):
    # Aggregate limited daily blocks once per cross section. Only the final masks
    # and comparison columns are retained by the existing single-flight cache.
    combined = []
    for offset in range(0, len(weeks), 10):
        _, bars, ends = evidence.load(weeks[offset : offset + 10], symbols)
        combined.append(patterns.weekly(bars, ends))
    panel = np.concatenate(combined)
    f = patterns.flags(panel)
    close = panel[:, :, 3]
    needed = patterns.LOOKBACK + patterns.WAIT + 1
    finite = np.isfinite(close)
    valid = finite[-needed:].all(0)
    complete = finite[-(needed + patterns.WAIT) :].all(0)
    selected = {}
    for j in np.flatnonzero(valid):
        hits = tuple(key for key in guide_paths.METHODS if f[key][-1, j])
        if hits:
            first = int(f["anchor"][-1, j])
            selected[j] = (hits, str(weeks[first][-1][0]))
    expected = guide_paths.comparison(close, f["ma10"][-1], f["ma30"][-1])
    # Detach small row views so the entire history can be reclaimed.
    return (
        valid,
        complete,
        selected,
        {k: values.copy() for k, values in expected.items()},
    )


def _project(view, symbols, observed):
    valid, complete, selected, reference = observed
    quality = view.snap.get("quality_v1") or {}
    if quality.get("day") not in (None, view.day):
        raise HTTPException(409, "价格领先资料已切换交易周，请刷新。")
    strength = quality.get("rows") or {}
    sectors = scores.sectors(view.stocks) if strength else {}
    rows = []
    usable = total_history = 0
    for j in np.flatnonzero(valid):
        key = symbols[j]
        item = view.stocks[key]
        if not item.get("close"):
            continue
        guide_paths.check_current(
            item, {name: col[j] for name, col in reference.items()}
        )
        usable += 1
        total_history += int(complete[j])
        if j not in selected:
            continue
        signals, first = selected[j]
        gain = item.get("r13")
        if gain is not None and not isfinite(gain):
            gain = None
        power = strength.get(key, {}).get("strong_weeks")
        rank = sectors.get(key, {}).get("peer")
        leader = (
            None if power is None or rank is None else bool(rank <= 0.1 and power >= 8)
        )
        rows.append(
            dict(
                symbol=key,
                name=item.get("name") or key,
                industry=item.get("l2_name"),
                leader=leader,
                over=bool(gain > 0.5 + 1e-12) if gain is not None else None,
                gain13=gain,
                paths=list(signals),
                anchor=first,
            )
        )
    rows.sort(
        key=lambda r: (
            r["leader"] is not True,
            -r["gain13"] if r["gain13"] is not None else float("inf"),
            r["symbol"],
        )
    )
    return rows, usable, total_history


def read(view):
    """Read the dated eligible market without account filters or future outcomes."""
    symbols = tuple(sorted(view.stocks))
    result = dict(
        day=view.day,
        source_id=view.source,
        ready=False,
        rows=[],
        reason="近期缺少连续量价资料，无法确认本周形态。",
        coverage=dict(total=len(symbols), valid=0, complete=0),
    )
    if not symbols:
        return result
    try:
        weeks = extension.calendar(view.root, view.cut, count=40)
        if str(weeks[-1][-1][0]) != view.day:
            raise HTTPException(409, "形态清单与所选交易周不符，请刷新。")
        files = [p for week in weeks for _, p in week]
        stamp = extension._stamp(files)
        observed = extension._singleflight(
            (guide_paths.VERSION, "watch", view.root, view.day, symbols, stamp),
            lambda: _scan(weeks, symbols),
        )
        rows, n, full = _project(view, symbols, observed)
        if (
            stamp != extension._stamp(files)
            or extension.calendar(view.root, view.cut, count=40) != weeks
        ):
            raise HTTPException(409, "形态清单行情已更新，请重新核对。")
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
        return result
    except (OSError, ValueError, pl.exceptions.PolarsError):
        return result
    if n:
        result.update(
            ready=True, reason="" if rows else "本周没有新增形态。", rows=rows
        )
        result["coverage"].update(valid=n, complete=full)
    return result
