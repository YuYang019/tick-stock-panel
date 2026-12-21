"""Descriptive, point-in-time research. No portfolio decisions or reordering signals."""

from collections import defaultdict
import json
import math
import re
from statistics import median

import numpy as np
import polars as pl

EPS = 1e-12
VERSION = "quality-v2"


def valuations(root, day):
    """Read just the requested session from both monthly and incremental P0 objects."""
    home = root / "research/p0"
    fields = ("total_mv", "circ_mv", "pe", "pe_ttm", "pb", "ps_ttm", "dv_ttm")
    try:
        doc = json.loads((home / "current.json").read_bytes())
        if day > doc["end"]:
            return {}
        values = {}
        for slot, item in doc["files"].items():
            if (
                not slot.startswith("daily_basic/" + day[:6])
                or slot.partition("/")[2] > day
            ):
                continue
            sha = item["sha256"]
            if not re.fullmatch("[0-9a-f]{64}", sha):
                return {}
            scan = pl.scan_parquet(
                home / "objects" / (sha + ".parquet"), hive_partitioning=False
            )
            schema = scan.collect_schema()
            rows = (
                scan.filter(pl.col("trade_date") == day)
                .select(
                    "ts_code",
                    *[
                        pl.col(k).cast(pl.Float64, strict=False)
                        if k in schema
                        else pl.lit(None).alias(k)
                        for k in fields
                    ],
                )
                .collect()
            )
            for symbol, *raw in rows.iter_rows():
                if symbol in values:
                    return {}
                row = {
                    k: v if v is not None and math.isfinite(v) else None
                    for k, v in zip(fields, raw, strict=True)
                }
                for k in ("total_mv", "circ_mv"):
                    row[k] = round(row[k] / 10000, 4) if row[k] and row[k] > 0 else None
                values[symbol] = row
        return values
    except (OSError, ValueError, KeyError, TypeError, pl.exceptions.PolarsError):
        return {}


def directions(pool, axis, close, index, weeks):
    """Descriptive same-week comparison; keep formal ranking independent."""
    groups = defaultdict(list)
    for symbol, name in pool.select("symbol", "l3_name").iter_rows():
        if name:
            groups[name].append(symbol)
    benchmark = dict(index.get("weekly") or [])
    closes = [benchmark.get(w[-1][0].isoformat()) for w in weeks[-14:]]
    down = [
        (i, c / closes[i - 1] - 1)
        for i, c in enumerate(closes)
        if i and c and closes[i - 1] and c < closes[i - 1]
    ]
    result = []
    for name, members in groups.items():
        prices = close[-14:, [axis[k] for k in members]]
        valid = np.isfinite(prices).all(0) & (prices > 0).all(0)
        if valid.sum() < max(5, 0.8 * len(members)):
            continue
        keys = [k for k, ok in zip(members, valid, strict=True) if ok]
        prices = prices[:, valid]
        gains = prices[-1] / prices[0] - 1
        recent = prices[-1] / prices[-5] - 1
        order = sorted(range(len(keys)), key=lambda i: (-gains[i], keys[i]))
        others = order[1:]
        hits = sum(
            float(np.median(prices[i] / prices[i - 1] - 1)) > change
            for i, change in down
        )
        result.append(
            dict(
                name=name,
                total=len(members),
                valid=len(keys),
                gain13=float(median(gains)),
                gain4=float(median(recent)),
                advancing=int((recent[others] > 0).sum()),
                peers=len(others),
                resilient=int(hits),
                down=len(down),
                leaders=[keys[i] for i in order[:3]],
            )
        )
    result.sort(key=lambda r: (-r["gain13"], r["name"]))
    for rank, row in enumerate(result, 1):
        row["rank"] = rank
    return result


def percentile(x):
    order = np.sort(x)
    return (
        (np.searchsorted(order, x) + np.searchsorted(order, x, side="right") + 1)
        * 50
        / len(x)
    )


def bursts(close, symbols, only=None):
    """Independent of the half-year direction gate. A positive surge on either horizon counts."""
    if len(close) < 5:
        return {}
    c = close[-5:]
    ids = np.flatnonzero((np.isfinite(c) & (c > 0)).all(0))
    if len(ids) < 2:
        return {}
    one = c[-1, ids] / c[-2, ids] - 1
    four = c[-1, ids] / c[0, ids] - 1
    p1, p4 = percentile(one), percentile(four)
    value = np.maximum(np.where(one > EPS, p1, 0), np.where(four > EPS, p4, 0))
    order = np.lexsort((np.asarray(symbols)[ids], -four, -one, -value))
    result = {}
    for rank, i in enumerate(order, 1):
        key = symbols[ids[i]]
        if only is None or key in only:
            result[key] = dict(
                score=float(value[i]),
                rank=rank if value[i] > 0 else None,
                total=len(ids),
                gain1=float(one[i]),
                gain4=float(four[i]),
                pct1=float(p1[i]),
                pct4=float(p4[i]),
            )
    return result


def score(close, symbols, only=None, *, with_burst=True):
    """Columns belong to the selected week's eligible universe. Rank before filtering."""
    prices = close[-36:]
    invalid = ((prices <= 0) | np.isinf(prices)).any(axis=0)
    valid = np.isfinite(prices).all(axis=0) & ~invalid & (len(prices) == 36)
    results = {}
    for i, symbol in enumerate(symbols):
        if only is None or symbol in only:
            reason = "invalid" if invalid[i] else "direction" if valid[i] else "history"
            results[symbol] = dict(reason=reason, score=None, rank=None)
    burst = bursts(close, symbols, only) if with_burst else {}
    for key, item in burst.items():
        results[key]["burst"] = item
    if not results or not valid.any():
        return results
    indexes = np.flatnonzero(valid)
    prices = prices[:, indexes]
    means = np.lib.stride_tricks.sliding_window_view(prices, 10, axis=0).mean(-1)
    y = np.log(prices[-27:])
    centered = y - y.mean(0)
    time = np.arange(-13.0, 14.0)
    slope = time @ centered
    up = (y[-1] > y[0]) & (slope > 0)
    for col in np.flatnonzero(~up):
        item = results.get(symbols[indexes[col]])
        if item is not None:
            item["weekly_rate"] = float(np.expm1(slope[col] / (time @ time)))
    indexes = indexes[up]
    if not len(indexes):
        return results
    fit = np.minimum(
        1.0, slope[up] ** 2 / ((time @ time) * (centered[:, up] ** 2).sum(0))
    )
    p, ma, y = prices[-27:, up], means[:, up], y[:, up]
    holds = (p[1:] > ma[1:] * (1 + EPS)) & (ma[1:] > ma[:-1] * (1 + EPS))
    hold = holds.sum(0)
    above = p[1:] > ma[1:] * (1 + EPS)
    streak = np.cumprod(above[::-1], axis=0).sum(0)
    weekly_rate = np.expm1(slope[up] / (time @ time))
    gains = np.maximum(np.diff(y, axis=0), 0)
    residual = y[-1] - y[0] - np.sort(gains, axis=0)[-3:].sum(0)
    drawdown = (p / np.maximum.accumulate(p, axis=0) - 1).min(0)
    full_gain = p[-1] / p[0] - 1
    parts = np.stack([percentile(x) for x in (fit, hold, full_gain)])
    legacy = (parts[0] + parts[1] + percentile(residual)) / 3
    former = np.lexsort((np.asarray(symbols)[indexes], -legacy))
    old_ranks = np.argsort(former) + 1
    values = parts.mean(0)
    order = np.lexsort((np.asarray(symbols)[indexes], -values))
    for rank, j in enumerate(order, 1):
        key = symbols[indexes[j]]
        if key not in results:
            continue
        results[key] = dict(
            rank=rank,
            total=len(order),
            score=float(values[j]),
            legacy_score=float(legacy[j]),
            legacy_rank=int(old_ranks[j]),
            gain26=float(full_gain[j]),
            burst=burst.get(key),
            fit=float(fit[j]),
            hold=int(hold[j]),
            consecutive=int(streak[j]),
            weekly_rate=float(weekly_rate[j]),
            residual=float(np.expm1(residual[j])),
            percentiles=parts[:, j].tolist(),
            drawdown=float(drawdown[j]),
            gap=float(p[-1, j] / ma[-1, j] - 1),
            intact=bool(holds[-1, j]),
            broken=bool(p[-1, j] < ma[-1, j]),
            top=rank * 10 <= len(order),
        )
    return results


def candle_masks(o, high, low, close, vol, prior_high):
    """Sufficient range avoids labelling tiny dojis. Volume is daily mean / prior 10 weeks."""
    spread = high - low
    valid = (
        np.isfinite(o)
        & np.isfinite(high)
        & np.isfinite(low)
        & np.isfinite(close)
        & (low > 0)
        & (high >= np.maximum(o, close))
        & (low <= np.minimum(o, close))
        & (spread > 0)
    )
    with np.errstate(divide="ignore", invalid="ignore"):
        upper = np.where(valid, (high - np.maximum(o, close)) / spread, np.nan)
        lower = np.where(valid, (np.minimum(o, close) - low) / spread, np.nan)
    wide = spread >= 0.05 * o - EPS
    vol_ok = np.isfinite(vol) & (vol > 0)
    peak_ok = np.isfinite(prior_high) & (prior_high > 0)
    return dict(
        upper=upper,
        lower=lower,
        long_upper=wide & (upper >= 0.5 - EPS),
        long_lower=wide & (lower >= 0.5 - EPS),
        valid=valid,
        heavy=vol_ok & (vol >= 1.5 - EPS),
        vol_ok=vol_ok,
        high_test=peak_ok & (high >= prior_high),
        peak_ok=peak_ok,
    )


def candles(o, high, low, close, vol, prior_high):
    f = candle_masks(o, high, low, close, vol, prior_high)
    rows = []
    for i, valid in enumerate(f["valid"]):

        def flag(key, known=valid):
            return bool(f[key][i]) if known else None

        peak = flag("high_test", valid and f["peak_ok"][i])
        upper = flag("long_upper")
        rows.append(
            dict(
                upper=float(f["upper"][i]) if valid else None,
                lower=float(f["lower"][i]) if valid else None,
                heavy=flag("heavy", f["vol_ok"][i]),
                high_test=peak,
                long_upper=upper,
                long_lower=flag("long_lower"),
                rejection=peak and upper and bool(close[i] < prior_high[i]),
            )
        )
    return rows


def sectors(pool, rows):
    by_group = defaultdict(list)
    for symbol, name in pool.select("symbol", "l3_name").iter_rows():
        if name and rows[symbol].get("reason") not in ("history", "invalid"):
            by_group[name].append(rows[symbol])
    return {
        name: dict(
            valid=len(members),
            count=sum(bool(q.get("top") and q["intact"]) for q in members),
        )
        for name, members in by_group.items()
        if len(members) >= 5
    }


def project(weeks, pools, axis, arrays, *, highs=None):
    from . import reading

    close, _, volume, _, low, high, opened = arrays
    from . import swing

    strength = np.zeros(close.shape[1], dtype=int)
    previous = None
    groups = []
    for i, pool in enumerate(pools, -len(pools)):
        keys = pool["symbol"].to_list()
        idx = np.array([axis[s] for s in keys], dtype=int)
        end = len(close) + i + 1
        if len(pools) == 13:
            with np.errstate(divide="ignore", invalid="ignore"):
                strength[idx] += swing._strong(close[i, idx] / close[i - 13, idx] - 1)
        if i < -5:
            continue
        c = close[end - 36 : end, idx]
        ranked = score(c, keys, with_burst=i == -1)
        groups.append(sectors(pool, ranked))
        if i == -2:
            previous = {s for s, q in ranked.items() if q.get("top")}
    with np.errstate(divide="ignore", invalid="ignore"):
        ratio = volume[-1, idx] / volume[-11:-1, idx].mean(0)
    lenses = reading.readings(
        c,
        (high if highs is None else highs)[:, idx],
        pool["l3_code"].to_list() if "l3_code" in pool.columns else [None] * len(keys),
        keys,
        ranked,
    )
    shapes = candles(
        opened[-1, idx],
        high[-1, idx],
        low[-1, idx],
        c[-1],
        ratio,
        high[-27:-1, idx].max(0),
    )
    with np.errstate(divide="ignore", invalid="ignore"):
        moves = c[-26:] / c[-27:-1] - 1
    for j, key in enumerate(keys):
        item = ranked[key]
        if item.get("reason") == "direction" or item["score"] is not None:
            move = moves[:, j]
            item["gain26"] = float(c[-1, j] / c[-27, j] - 1)
            item["best_weeks"] = [
                dict(day=weeks[int(i) - 26][-1][0].isoformat(), gain=float(move[i]))
                for i in np.argsort(-move, kind="stable")[:3]
                if move[i] > 0
            ]

        item["reading"] = lenses[key]
        item["candle"] = shapes[j]
        avg = c[-20:, j].mean()
        item["ma20"] = float(avg) if np.isfinite(avg) else None
        if len(pools) == 13:
            item["strong_weeks"] = int(strength[idx[j]])
        if item["score"] is not None:
            item["new"] = (
                None if previous is None else item["top"] and key not in previous
            )
            item["path"] = np.round(c[-26:, j], 4).tolist()
    industries = []
    for name, stats in groups[-1].items():
        if stats["count"]:
            changes = [g.get(name, {}).get("count") for g in groups]
            industries.append(dict(name=name, **stats, counts=changes))
    industries.sort(key=lambda r: (-r["count"], -r["count"] / r["valid"], r["name"]))
    return dict(
        version=VERSION,
        day=weeks[-1][-1][0].isoformat(),
        watch_only=True,
        days=[w[-1][0].isoformat() for w in weeks[-len(groups) :]],
        industries=industries,
        total=sum(q["rank"] is not None for q in ranked.values()),
        rows=ranked,
    )


def blind(prices, pool, symbols, days, reveal):
    """Match at the observation date by trailing gain. Never select on the outcome."""
    c, _, _, _, low, high, opened = prices
    end = len(c) - 13
    names = dict(pool.select("symbol", "name").iter_rows())
    keys = sorted(names)
    axis = {k: i for i, k in enumerate(symbols)}
    rows = score(c[end - 36 : end, [axis[k] for k in keys]], keys)
    bars = np.stack([opened, high, low, c], -1)[end - 26 : end]
    valid = (
        np.isfinite(bars).all(axis=(0, 2))
        & (bars > 0).all(axis=(0, 2))
        & (bars[:, :, 1] >= np.maximum(bars[:, :, 0], bars[:, :, 3])).all(0)
        & (bars[:, :, 2] <= np.minimum(bars[:, :, 0], bars[:, :, 3])).all(0)
    )
    eligible = [k for k in keys if rows[k]["rank"] and valid[axis[k]]]
    eligible.sort(key=lambda k: rows[k]["rank"])

    def gain(k):
        j = axis[k]
        return c[end - 1, j] / c[end - 27, j] - 1

    def side(k):
        j = axis[k]
        start = c[end - 27, j]
        ma = np.lib.stride_tricks.sliding_window_view(c[end - 35 : end, j], 10).mean(1)
        values = (np.column_stack([bars[:, j], ma]) / start).round(6).tolist()
        if not reveal:
            return dict(bars=values)
        after = c[end:, j]
        return dict(
            bars=values,
            symbol=k,
            name=names[k] or k,
            score=rows[k]["score"],
            gain=float(gain(k)),
            after=float(after[-1] / c[end - 1, j] - 1)
            if np.isfinite(after).all() and (after > 0).all()
            else None,
        )

    pairs = []
    used = set()
    for a in eligible[:50]:
        if a in used:
            continue
        candidates = [
            k
            for k in eligible
            if k not in used and rows[k]["score"] <= rows[a]["score"] - 10
        ]
        if not candidates:
            break
        b = min(candidates, key=lambda k: abs(gain(k) - gain(a)))
        if abs(gain(a) - gain(b)) > 0.15:
            continue
        used.update((a, b))
        pair = sorted([a, b])
        pairs.append([side(k) for k in pair])
        if len(pairs) == 3:
            break
    return dict(day=days[-1], observation=days[end - 1], pairs=pairs)


def review(root, cut, symbol=None, reveal=False):
    """Optional drill-down. One shared scan per request, separate from the real-time path."""
    from . import extension, history, swing
    from fastapi import HTTPException

    weeks = extension.calendar(root, cut, count=100 if symbol else 49)
    if len(weeks) < 49:
        raise HTTPException(422, "历史对照至少需要 49 个交易周")
    days = [w[-1][0].isoformat() for w in weeks]
    warmup = 35 if symbol else len(weeks) - 14
    manifest = root / "research/p0/current.json"
    refs = [manifest] + [p for w in weeks for _, p in w]
    stamp = extension._stamp(refs)

    def compute():
        pools = history._pools(root, weeks, cut, warmup)
        axis = history._axis(pools).sort("symbol")
        keys = axis["symbol"].to_list()
        if symbol:
            close, *_ = extension.price_arrays(weeks, axis)
            mapping = {k: j for j, k in enumerate(keys)}
            paths = extension.archive_paths(root, days[-1].replace("-", ""))
            blocks = swing.inputs(root, cut, paths)
            trends = {
                day: swing.week_lists(items, 0, {}, {})[1]
                for day, items in swing._history(
                    blocks[0], blocks[1], paths[1:], blocks[2]
                )
            }
            records = []
            for i, pool in enumerate(pools, warmup):
                names = pool["symbol"].to_list()
                if symbol not in names:
                    continue
                idx = [mapping[k] for k in names]
                row = score(close[i - 35 : i + 1, idx], names, {symbol})[symbol]
                value = close[i, mapping[symbol]]
                trend = trends.get(days[i].replace("-", ""))
                records.append(
                    dict(
                        day=days[i],
                        close=float(value) if np.isfinite(value) else None,
                        trend=trend.index(symbol) + 1
                        if trend and symbol in trend
                        else None,
                        trend_total=len(trend) if trend is not None else None,
                        **row,
                    )
                )
            result = dict(day=days[-1], symbol=symbol, records=records)
        else:
            # Dated names stay hidden until the explicit reveal.
            pool = extension.dated_labels(
                pools[0], extension.name_periods(root), days[-14].replace("-", "")
            )
            matrices = tuple(
                extension.price_arrays(weeks, axis, include_low=True, include_open=True)
            )
            result = blind(matrices, pool, keys, days, reveal)
        if stamp != extension._stamp(refs):
            raise HTTPException(409, "数据刚更新，请重新打开历史对照")
        return result

    return extension._singleflight(
        ("quality", root, cut, symbol, reveal, stamp), compute
    )
