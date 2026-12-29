"""Read-only price signals. A reconstruction is never a saved observation."""

from hashlib import sha256
from math import isfinite
import json
import re

from fastapi import HTTPException
import numpy as np
import polars as pl

from . import extension, history, line_cycle, line_industry, market, scores, swing

VERSION = "line-prices-2"
# 36 closes for the existing trend signal, 40 for participation when available.
WINDOW = 40
MINIMUM = 36


def _signature(path):
    if path.is_file():
        stat = path.stat()
        return path.name, stat.st_mtime_ns, stat.st_size
    return path.name, None


def _inputs(view, count):
    if count < 1:
        raise ValueError("需指定至少一个交易周")
    weeks = extension.calendar(view.root, view.cut, count=WINDOW - 1 + count)
    if weeks[-1][-1][0].isoformat() != view.day:
        raise HTTPException(409, "周收已变化，请重新核对。")
    first = max(MINIMUM - 1, len(weeks) - count)
    days = [w[-1][0].strftime("%Y%m%d") for w in weeks]
    refs = extension.archive_paths(view.root, days[-1])
    if not refs:
        raise HTTPException(422, "缺少可核对的历史行业和在市股票池。")
    root = refs[0].parent
    files = json.loads((root.parent / "current.json").read_bytes())["files"]
    months = {d[:6] for d in days}
    fixed = [VERSION, swing.VERSION]
    by_month = {}
    values = []
    for key, item in sorted(files.items()):
        kind, _, start = key.partition("/")
        shared = key in ("index_member_all/N", "index_member_all/Y", "namechange/all")
        if not shared and (
            kind not in ("features", "daily_basic")
            or start[:6] not in months
            or start > days[-1]
        ):
            continue
        digest = item["sha256"]
        if not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError("invalid P0 object")
        path = root / (digest + ".parquet")
        record = (key, _signature(path))
        if shared:
            fixed.append(record)
        else:
            by_month.setdefault(start[:6], []).append((start, record))
            if kind == "daily_basic" and path.is_file():
                values.append(path)
    pieces = []
    revisions = {}
    for i, w in enumerate(weeks):
        quotes = [(d.isoformat(), _signature(path)) for d, path in w]
        index = _signature(market.index_paths(view.root, [w])[-1])
        archives = [
            record
            for start, record in by_month.get(days[i][:6], [])
            if start <= days[i]
        ]
        pieces.append((quotes, index, archives))
        if i >= first:
            raw = repr((fixed, pieces[-WINDOW:])).encode()
            revisions[w[-1][0].isoformat()] = sha256(raw).hexdigest()
    return weeks, first, values, revisions


def revisions(view, count=13):
    """Bounded per-week signatures. A later observation cannot extend an earlier key."""
    return _inputs(view, count)[3]


def _valuations(paths, days):
    fields = ["circ_mv", "total_mv"]
    parts = []
    for path in paths:
        source = pl.scan_parquet(path, hive_partitioning=False)
        schema = source.collect_schema()
        parts.append(
            source.filter(pl.col("trade_date").is_in(days)).select(
                "trade_date",
                pl.col("ts_code").alias("symbol"),
                *[
                    pl.col(f).cast(pl.Float64, strict=False)
                    if f in schema
                    else pl.lit(None, dtype=pl.Float64).alias(f)
                    for f in fields
                ],
            )
        )
    if not parts:
        return pl.DataFrame(
            schema={
                "trade_date": pl.String,
                "symbol": pl.String,
                "circ_mv": pl.Float64,
                "total_mv": pl.Float64,
            }
        )
    return pl.concat(parts).collect()


def _pools(view, weeks, offset, values):
    pools = history._pools(view.root, weeks, view.cut, warmup=offset)
    dates = [w[-1][0].strftime("%Y%m%d") for w in weeks[offset:]]
    axis = history._axis(pools)
    frames = pl.concat(
        [
            p.with_columns(trade_date=pl.lit(d))
            for p, d in zip(pools, dates, strict=True)
        ]
    )
    frames = frames.join(axis, on="symbol", how="left", validate="m:1").join(
        _valuations(values, dates),
        on=["trade_date", "symbol"],
        how="left",
        validate="1:1",
    )
    return axis, frames.sort("trade_date", "symbol").partition_by(
        "trade_date", maintain_order=True
    )


def _number(value):
    return float(value) if isfinite(value) else None


def _leadership(pool, prices, values, power):
    # Same primary industry percentile as evidence.compute. L3 participation is
    # this week's close against the prior week, excluding the subject itself.
    stocks = {
        s: dict(
            l1_name=g,
            r13=_number(values["r13"][j]),
            r4=_number(values["r4"][j]),
            close=_number(values["close"][j]),
            m10=_number(values["m10"][j]),
        )
        for j, (s, g) in enumerate(pool.select("symbol", "l1_name").iter_rows())
    }
    stats = scores.sectors(stocks)
    tags = pool["l3_code"].to_list()
    counts = {}
    rises = prices[-1] > prices[-2]
    good = (np.isfinite(prices[-2:]) & (prices[-2:] > 0)).all(0)
    for j, tag in enumerate(tags):
        if tag and good[j]:
            count = counts.setdefault(tag, [0, 0])
            count[0] += 1
            count[1] += int(rises[j])
    for j, s in enumerate(stocks):
        peer = stats[s]["peer"]
        leader = None if peer is None else bool(peer <= 0.1 and power[j] >= 8)
        label = None
        if leader:
            total, up = counts.get(tags[j], (0, 0))
            if not good[j] or total < 6:
                label = "sparse"
            else:
                label = "broad" if 2 * (up - int(rises[j])) > total - 1 else "solo"
        yield leader, label


def _facts(pool, arrays, power, industries):
    cols = pool["j"].to_numpy()
    prices = [np.ascontiguousarray(a[:, cols]) for a in arrays]
    with np.errstate(all="ignore"):
        v = extension.indicators(*prices)
    power = power[cols]
    total = pool["total_mv"].to_numpy()
    highs = prices[1][-5:-1]
    known = np.isfinite(v["rps"]) & np.isfinite(v["m30"])
    known &= (np.isfinite(highs) & (highs > 0)).all(axis=0)
    eligible = known & v["trend"] & extension.above(v["close"], v["m30"]) & ~v["danger"]
    eligible &= ~pool["suspended"].fill_null(False).to_numpy()
    symbols = pool["symbol"].to_list()
    # Missing total values can change the tie order. Do not invent a rank.
    candidates = np.flatnonzero(eligible)
    ready = bool(
        known.any()
        and np.isfinite(total[candidates]).all()
        and (total[candidates] > 0).all()
    )
    order = (
        sorted(candidates, key=lambda j: (-power[j], -total[j], symbols[j]))
        if ready
        else []
    )
    rank = {j: i for i, j in enumerate(order, 1)}
    groups = pool["l2_name"].to_list()
    names = pool["name"].to_list()
    for j in order:
        if groups[j] in industries:
            industries[groups[j]]["candidates"].append(symbols[j])
    leaders = _leadership(pool, prices[0], v, power)
    facts = {}
    for j, (leader, spread) in enumerate(leaders):
        gain = _number(v["r13"][j])
        state = float(v["m10"][j])
        raw = _number(v["raw_close"][j])
        facts[symbols[j]] = dict(
            name=names[j] or symbols[j],
            industry=groups[j],
            rank=rank.get(j),
            leader=leader,
            spread=spread,
            power=int(power[j]),
            gain13=gain,
            # A close on its average is neither a fresh breakout nor a break below.
            above10=not bool(extension.above(state, v["close"][j]))
            if isfinite(state) and v["close"][j] > 0 and isfinite(v["close"][j])
            else None,
            over=gain > 0.5 if gain is not None else None,
            close=raw if raw and raw > 0 else None,
        )
    return facts, ready


def frames(view, count=13):
    """Oldest first. Return ratios and qfq conditions; close is the dated raw close."""
    weeks, first, values, stamps = _inputs(view, count)
    # Up to 38 prior returns for the 13 historical half-year ranks.
    # An incomplete optional extension cannot take down the original 29-week board.
    offset = max(0, first - 38)
    try:
        axis, pools = _pools(view, weeks, offset, values)
    except (HTTPException, OSError, pl.exceptions.PolarsError) as exc:
        if isinstance(exc, HTTPException) and exc.status_code != 422:
            raise
        offset = first - line_industry.PRIOR
        axis, pools = _pools(view, weeks, offset, values)
    arrays = list(extension.price_arrays(weeks, axis))
    close = arrays[0]
    benchmark = line_industry.benchmark(view.root, weeks)
    sectors = line_industry.project(pools, close, benchmark, start=first - offset)
    periods = extension.name_periods(view.root)
    strong = np.zeros_like(close, dtype=bool)
    result = []
    for t in range(first - 12, len(weeks)):
        pool = pools[t - offset]
        cols = pool["j"].to_numpy()
        with np.errstate(all="ignore"):
            strong[t, cols] = swing._strong(close[t, cols] / close[t - 13, cols] - 1)
        if t < first:
            continue
        day = weeks[t][-1][0]
        pool = extension.dated_labels(pool, periods, day.strftime("%Y%m%d"))
        industries = next(sectors)
        anchor = t - line_cycle.ANCHOR
        anchor_day = weeks[anchor][-1][0]
        anchors = extension.dated_labels(
            pools[anchor - offset], periods, anchor_day.strftime("%Y%m%d")
        )
        cycles = line_cycle.calculate(
            industries,
            close[: t + 1],
            benchmark[: t + 1],
            pool,
            anchors,
            anchor_day.isoformat(),
        )
        facts, ready = _facts(
            pool,
            [a[t - MINIMUM + 1 : t + 1] for a in arrays],
            strong[t - 12 : t + 1].sum(0),
            industries,
        )
        result.append(
            dict(
                day=day.isoformat(),
                revision=stamps[day.isoformat()],
                industries=list(industries.values()),
                facts=facts,
                queue_ready=ready,
                cycles=cycles,
                benchmark=line_cycle.chart(benchmark[: t + 1]),
                cleared=sorted(line_cycle.cleared(pool, close[: t + 1])),
                previous_days=[w[-1][0].isoformat() for w in weeks[max(0, t - 4) : t]],
            )
        )
    if revisions(view, count) != stamps:
        raise HTTPException(409, "周线或行业资料刚更新，请重新核对。")
    return result
