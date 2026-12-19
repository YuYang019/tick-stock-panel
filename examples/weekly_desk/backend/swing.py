"""Public weekly research lists. Holdings and future returns never enter ranking."""

import hashlib
import json
import re
from collections import Counter, defaultdict, deque
from datetime import date
from functools import lru_cache
from threading import Lock

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import market, trend_context

VERSION = "swing-v1"
# Preserve the published dual-route observation window, including its warm-up.
START = date(2017, 12, 29)
WARMUP = 48
_build_lock = Lock()


def _objects(root, weeks):
    """Only resolve the feature and valuation months relevant to this replay."""
    home = root / "research/p0"
    doc = json.loads((home / "current.json").read_bytes())
    months = {w[-1][0].strftime("%Y%m") for w in weeks}
    objects = []
    for key, meta in sorted(doc["files"].items()):
        name, _, suffix = key.partition("/")
        if name not in ("features", "daily_basic") or suffix[:6] not in months:
            continue
        digest = meta["sha256"]
        if not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError("invalid P0 object")
        objects.append((name, suffix[:6], home / "objects" / (digest + ".parquet")))
    return objects


def inputs(root, cut, paths):
    from . import extension

    weeks = extension.calendar(root, cut, count=10000)
    indexes = market.index_paths(root, weeks)
    objects = _objects(root, weeks) if paths else []
    refs = (
        [p for week in weeks for _, p in week]
        + indexes
        + [p for _, _, p in objects]
        + paths
        + [root / "research/p0/current.json"]
    )
    stamp = extension._stamp([p for p in refs if p.is_file()])
    return weeks, objects, stamp


def _read(files, dates, fields):
    if not files:
        raise ValueError("missing P0 months")
    return (
        pl.scan_parquet(files, hive_partitioning=False)
        .filter(pl.col("trade_date").is_in(dates))
        .select("trade_date", "ts_code", *fields)
        .collect()
    )


def _strong(values):
    """Average percentile for ties, matching rank(pct=True) in the study."""
    good = np.isfinite(values)
    sorted_values = np.sort(values[good])
    lo = np.searchsorted(sorted_values, values)
    hi = np.searchsorted(sorted_values, values, side="right")
    return good & ((lo + hi + 1) * 5 >= 8 * len(sorted_values))


def _industry_map(members, days, wanted):
    # Restrict membership work to actual signals. Most securities never need a lookup.
    by_symbol = defaultdict(list)
    for sym, start, end, code in (
        members.select("ts_code", "in_date", "out_date", "l3_code")
        .drop_nulls(["in_date", "l3_code"])
        .sort("in_date", "l3_code")
        .iter_rows()
    ):
        if sym in wanted:
            by_symbol[sym].append((start, end or "99999999", code))
    return {
        (d, sym): next((k for a, b, k in reversed(by_symbol[sym]) if a <= d <= b), None)
        for d, syms in days
        for sym in syms
    }


@lru_cache(maxsize=24)
def _block(weeks, objects, members, stamp):
    """Retain only a year of compact signals per key, never a daily price matrix."""
    from . import extension

    days = [week[-1][0].strftime("%Y%m%d") for week in weeks]
    status = _read(
        [p for kind, _, p in objects if kind == "features"], days, ["listed", "is_st"]
    )
    values = _read(
        [p for kind, _, p in objects if kind == "daily_basic"],
        days[WARMUP:],
        ["total_mv"],
    )
    if set(status["trade_date"]) != set(days) or set(values["trade_date"]) != set(
        days[WARMUP:]
    ):
        raise ValueError("missing weekly P0 data")
    axis = status.select("ts_code").unique().sort("ts_code").with_row_index("j")
    dates = pl.DataFrame({"trade_date": days}).with_row_index("i")
    keys = status.join(dates, on="trade_date").join(axis, on="ts_code")
    keys = keys.join(values, on=["trade_date", "ts_code"], how="left", validate="1:1")
    shape = len(days), len(axis)
    i, j = keys["i"].to_numpy(), keys["j"].to_numpy()
    ok = np.zeros(shape, bool)
    ok[i, j] = (keys["listed"] & ~keys["is_st"]).fill_null(False).to_numpy()
    cap = np.full(shape, np.nan)
    cap[i, j] = keys["total_mv"].to_numpy()
    syms = axis["ts_code"].to_list()
    c, h, v, _, highs = extension.price_arrays(
        weeks, axis.select(pl.col("ts_code").alias("symbol")), barrier=True
    )
    rank = np.zeros(shape, bool)
    with np.errstate(invalid="ignore", divide="ignore"):
        for w in range(13, len(days)):
            rank[w] = _strong(np.where(ok[w], c[w] / c[w - 13] - 1, np.nan))
    out = []
    for w in range(WARMUP, len(days)):
        rows = np.flatnonzero(ok[w])
        if len(rows) < 2:
            raise ValueError("empty historical pool")
        with np.errstate(invalid="ignore", divide="ignore"):
            data = extension.indicators(
                *(
                    np.ascontiguousarray(x[w - WARMUP : w + 1, rows])
                    for x in (c, h, v, c)
                )
            )
        base = extension.above(data["close"], data["m10"]) & extension.above(
            data["close"], data["m30"]
        )
        trend = base & data["trend"]
        reversal = base & data["reclaim"] & ~data["repeated"]
        scores = rank[w - 12 : w + 1].sum(axis=0)
        order = sorted(
            np.flatnonzero(trend | reversal),
            key=lambda k: (
                -cap[w, rows[k]] if np.isfinite(cap[w, rows[k]]) else np.inf,
                syms[rows[k]],
            ),
        )
        levels = highs[w - 4 : w, rows].max(axis=0)
        items = {
            syms[rows[k]]: (
                int(scores[rows[k]]),
                float(data["close"][k]),
                bool(trend[k]),
                bool(reversal[k]),
                float(levels[k]) if np.isfinite(levels[k]) else None,
            )
            for k in order
        }
        out.append((days[w], items))
    groups = _industry_map(
        pl.concat([pl.read_parquet(p) for p in members], how="diagonal_relaxed"),
        out,
        {s for _, items in out for s in items},
    )
    return [
        (day, {s: (*item[:4], groups[day, s], item[4]) for s, item in items.items()})
        for day, items in out
    ]


def _history(weeks, objects, members, stamp):
    from . import extension

    stamps = {s[0]: s for s in stamp}
    start = next(
        (i for i, w in enumerate(weeks) if w[-1][0] >= START and i >= WARMUP),
        len(weeks),
    )
    for off in range(start, len(weeks), 52):
        batch = tuple(tuple(w) for w in weeks[off - WARMUP : off + 52])
        months = {w[-1][0].strftime("%Y%m") for w in batch}
        parts = tuple(x for x in objects if x[1] in months)
        refs = [p for week in batch for _, p in week] + [p for _, _, p in parts]
        key = tuple(stamps[p] for p in refs) + extension._stamp(members)
        with _build_lock:
            block = _block(batch, parts, tuple(members), key)
        yield from block


def _select(ranked, items, last, i, size):
    selected = []
    groups = set()
    for sym in ranked:
        sector = items[sym][4]
        if i - last.get(sym, -5) <= 4 or (sector and sector in groups):
            continue
        selected.append(sym)
        last[sym] = i
        groups.add(sector)
        if len(selected) == size:
            break
    return selected


def week_lists(items, i, last3, last8):
    """The same per-budget reminder history feeds live ranking and offline review."""
    cap = [s for s, v in items.items() if v[2]]
    ranked = sorted(cap, key=lambda s: -items[s][0])
    reversal = [s for s, v in items.items() if v[3]]
    picks = _select(ranked, items, last3, i, 3)
    focus = _select(ranked, items, last8, i, 8)
    return cap, ranked, reversal, picks, focus


def replay(history, *, recent=None):
    """Each display budget has its own reminder history. No portfolio filters here."""
    last3, last8, last30, seen = {}, {}, {}, {}
    entries = defaultdict(list)
    since = None
    for i, (stamp, items) in enumerate(history):
        day = date.fromisoformat(stamp).isoformat()
        since = since or day
        cap, ranked, reversal, picks, focus = week_lists(items, i, last3, last8)
        if recent is not None:
            recent.append((day, set(cap)))
        for route, names in (("trend", cap), ("reversal", reversal)):
            for s in names:
                close = items[s][1]
                row = seen.setdefault(s, dict(symbol=s, initial_close=close))
                row.setdefault("first_" + route, day)
                row.setdefault("first_" + route + "_close", close)
                row["last_" + route] = day
        for symbol in focus:
            item = items[symbol]
            entries[symbol].append(
                dict(day=day, close=item[1], h4=item[5] if len(item) > 5 else None)
            )
        shortlist = _select(ranked, items, last30, i, 30)
    if not since:
        raise ValueError("insufficient history")
    groups = defaultdict(list)
    for s in ranked:
        if items[s][4]:
            groups[items[s][4]].append(s)
    rows = []
    ranks = [
        {s: j for j, s in enumerate(names, 1)} for names in (ranked, cap, reversal)
    ]
    for s in dict.fromkeys(ranked + reversal):
        strength, _, trend, _, sector = items[s][:5]
        if s in picks:
            why = "入选本周三只"
        elif not trend:
            why = "独立的放量收复观察"
        elif i - last3.get(s, -5) <= 4:
            why = "此前四周已提醒"
        elif sector and any(items[p][4] == sector for p in picks):
            why = "同一三级行业已有代表"
        else:
            why = "本周顺位在三只之后"
        if s in focus:
            focus_reason = "本周入选独立八只"
        elif not trend:
            focus_reason = why
        elif i - last8.get(s, -5) <= 4:
            focus_reason = "近四周已入选，见往期追踪"
        elif sector and any(items[p][4] == sector for p in focus):
            focus_reason = "同一三级行业已有代表"
        else:
            focus_reason = "本周顺位在八只之后"
        rows.append(
            dict(
                **seen[s],
                focus_reason=focus_reason,
                strong_weeks=strength,
                trend_rank=ranks[0].get(s),
                cap_rank=ranks[1].get(s),
                reversal_rank=ranks[2].get(s),
                reason=why,
            )
        )
    return dict(
        day=day,
        since=since,
        candidates=rows,
        groups=groups,
        picks=picks,
        focus_picks=focus,
        entries=dict(entries),
        cap_picks=cap[:3],
        shortlist=shortlist,
        reversal=reversal,
    )


def _events(prices, highs, lows, ma, i, start, level):
    """Evaluate only information known at the close of week i."""
    from .extension import above

    c = prices[i]
    if not np.isfinite(c):
        return ["missing"]
    if i == start:
        return ["entry"]
    flags = []
    if not np.isfinite(ma[i]):
        flags.append("missing")
    elif above(ma[i], c):
        flags.append(
            "confirmed" if i > start + 1 and above(ma[i - 1], prices[i - 1]) else "weak"
        )
    if level is not None:
        if not above(c, level):
            flags.append("lost")
        elif np.isfinite(lows[i]) and not above(lows[i], level):
            flags.append("held")
    if above(c, highs[i - 4 : i].max()):
        flags.append("breakout")
    if (
        i >= start + 2
        and above(c, prices[i - 1])
        and above(prices[i - 1], prices[i - 2])
        and above(c, ma[i])
    ):
        flags.append("strong")
    return flags


def tracking(weeks, entries, rows):
    """One batch of weekly paths, including names no longer in the trend pool."""
    from . import extension, risk

    if not entries:
        return []
    # 26 visible observations plus MA10 and the prior-week comparison.
    window = weeks[-40:]
    days = [w[-1][0].isoformat() for w in window]
    universe = {r["symbol"]: r for r in rows}
    symbols = sorted(entries)
    closes, _, _, _, lows, highs = extension.price_arrays(
        window, pl.DataFrame({"symbol": symbols}), include_low=True
    )
    result = []
    for j, symbol in enumerate(symbols):
        history = entries[symbol]
        anchor = history[-1]
        start = days.index(anchor["day"]) if anchor["day"] in days else -1
        c = closes[:, j]
        ma = risk.aligned_mean(c, 10)
        row = universe.get(symbol)
        last = len(days) - 1

        def flags(i):
            if not row and i == last:
                return ["missing"]
            return _events(c, highs[:, j], lows[:, j], ma, i, start, anchor["h4"])

        now = flags(last)
        if last - start > 13 and not (
            ("strong" in now or "breakout" in now)
            and c[-1] > anchor["close"]
            and c[-1] > ma[-1]
            and "lost" not in now
        ):
            continue
        path = []
        for i in range(len(days) - 26, len(days)):
            missing = not row and i == last
            path.append(
                dict(
                    day=days[i],
                    close=float(c[i]) if not missing and np.isfinite(c[i]) else None,
                    ma10=float(ma[i]) if not missing and np.isfinite(ma[i]) else None,
                    events=flags(i) if i >= start else [],
                )
            )
        result.append(
            dict(
                symbol=symbol,
                entries=history,
                path=path,
                changed=now != path[-2]["events"],
            )
        )
    return result


def _capacity(weeks, symbols):
    from . import extension

    files = [p for w in weeks for _, p in w][-20:]
    if len(files) < 20 or not symbols:
        return {}
    daily = extension._quotes(files, ["amount"]).filter(pl.col("symbol").is_in(symbols))
    result = (
        daily.group_by("symbol")
        .agg(
            pl.when(
                pl.col("amount").is_finite().fill_null(False).all()
                & (pl.col("amount") >= 0).all()
                & (pl.col("date").n_unique() == pl.len())
            )
            .then(pl.col("amount").sum() / 20)
            .alias("adv20")
        )
        .collect()
    )
    return dict(result.iter_rows())


def _groups(board, rows):
    counts = Counter(
        r.get("l3_code") for r in rows if r["close"] is not None and r["close"] > 0
    )
    names = {r.get("l3_code"): r["l3_name"] for r in rows}
    strengths = {r["symbol"]: r["strong_weeks"] for r in board["candidates"]}
    groups = board["groups"]
    order = sorted(
        groups,
        key=lambda g: (
            -len(groups[g]),
            -len(groups[g]) / max(1, counts[g]),
            -strengths[groups[g][0]],
            g,
        ),
    )
    return [
        dict(
            code=g,
            name=names.get(g),
            symbols=groups[g],
            count=len(groups[g]),
            total=counts[g],
        )
        for g in order[:3]
    ]


def _digest(data):
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()


def context(root, cut, weeks, paths, snapshot):
    """Keep the original stock table and risk checks independent of the long replay."""
    from . import extension

    ready = bool(paths) and len(weeks) > WARMUP and (cut - weeks[-1][-1][0]).days < 7
    stocks = (
        dict(zip(snapshot["columns"], row, strict=True)) for row in snapshot["rows"]
    )
    reversal = [
        s["symbol"]
        for s in stocks
        if ready
        and s["reclaim"]
        and not s["repeated"]
        and s["m30"] is not None
        and s["m10"] is not None
        and extension.above(s["close"], max(s["m10"], s["m30"]))
    ]
    result = dict(
        version=VERSION,
        day=snapshot["day"],
        ready=ready,
        reversal=reversal,
        market=market.market_state(root, weeks),
    )
    result["source_id"] = _digest([snapshot["columns"], snapshot["rows"], result])
    return result


def _build(root, cut, paths, context, snapshot, *, include_context=False):
    from . import extension

    weeks, objects, stamp = context
    base = snapshot["swing"]
    failed = dict(
        base,
        reason=base.get("reason") or "历史股票池或市值不完整，精选暂停。请查看全市场榜单。",
        candidates=[],
        picks=[],
        focus_picks=[],
        tracking=[],
        cap_picks=[],
        shortlist=[],
        groups=[],
    )
    failed.update(ready=False, reversal=[])
    if not base["ready"]:
        return failed
    try:
        extension.check_dates(root, paths, weeks, cut)
        recent = deque(maxlen=trend_context.LOOKBACK + 1) if include_context else None
        board = replay(_history(weeks, objects, paths[1:], stamp), recent=recent)
        rows = [
            dict(zip(snapshot["columns"], r, strict=True)) for r in snapshot["rows"]
        ]
        if board["day"] != snapshot["day"] or set(board["reversal"]) != set(
            base["reversal"]
        ):
            raise ValueError("weekly inputs disagree")
        board["groups"] = _groups(board, rows)
        entries = board.pop("entries")
        board["tracking"] = tracking(weeks, entries, rows)
        amounts = _capacity(weeks, [v["symbol"] for v in board["candidates"]])
        for record in board["candidates"]:
            record["adv20"] = amounts.get(record["symbol"])
        board.update(
            version=VERSION,
            market=base["market"],
            source_id=base["source_id"],
            ready=True,
            reason="",
        )
        board["revision"] = _digest(board)
    except (ValueError, KeyError, OSError, HTTPException, pl.exceptions.PolarsError):
        return failed
    # The optional evidence has its own digest and never changes the archived selection.
    if include_context:
        board["context"] = trend_context.project(root, weeks, board, rows, recent)
    return board


def read(root, as_of=None, *, include_context=False):
    from . import extension

    cut = extension.complete_friday(as_of)

    def prepare():
        weeks = extension.calendar(root, cut)
        paths = extension.archive_paths(root, weeks[-1][-1][0].strftime("%Y%m%d"))
        history = inputs(root, cut, paths)
        extra = ()
        if include_context:
            earlier = market.index_paths(root, history[0][-trend_context.WINDOW : -24])
            extra = extension._stamp([p for p in earlier if p.is_file()])
        return paths, history, extra

    paths, history, extra = prepare()

    def compute():
        snapshot = json.loads(extension.snapshot(root, cut))
        board = _build(
            root, cut, paths, history, snapshot, include_context=include_context
        )
        if (paths, history, extra) != prepare():
            raise HTTPException(409, "行情或归档已更新，请重试。")
        return json.dumps(
            board, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).encode()

    return extension._singleflight(
        (VERSION, root, cut, history[2], include_context, extra), compute
    )
