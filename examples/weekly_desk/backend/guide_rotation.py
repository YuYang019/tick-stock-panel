"""Industry participation at a completed weekly close. Descriptive, never an order."""

from dataclasses import dataclass
from math import isfinite

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension, line_industry, line_log, line_signals, supply_signals
from .guide_rotation_hub import hub_close

VERSION = "guide-rotation-2"
WINDOW = 63  # two 4-week snapshots, each against at most 52 earlier 4-week means
_HISTORY = WINDOW - line_signals.WINDOW + 1
_MISSING = (OSError, TypeError, ValueError, KeyError, pl.exceptions.PolarsError)
_ABSENT = -2  # -1 is an eligible but unclassified stock, still in the denominator


@dataclass(frozen=True)
class Panel:
    tags: np.ndarray
    close: np.ndarray
    amount: np.ndarray
    sessions: np.ndarray
    mass: np.ndarray
    market: np.ndarray
    strength: np.ndarray


def _divide(num, den):
    return np.divide(
        num, den, out=np.full_like(num, np.nan, dtype=float), where=den > 0
    )


def panel(tags, close, amount, weights, sessions, size):
    """Dated members at each observation. One and only one sector per eligible stock."""
    market = np.full(len(tags), np.nan)
    mass = np.full((len(tags), size), np.nan)
    relative = np.full_like(mass, np.nan)
    for t, groups in enumerate(tags):
        members = groups != _ABSENT
        labeled = groups >= 0

        def totals(values, groups=groups, labeled=labeled):
            return np.bincount(groups[labeled], weights=values[labeled], minlength=size)

        n = totals(members)
        liquid = members & np.isfinite(amount[t]) & (amount[t] > 0)
        if not liquid.any() or liquid.sum() < 0.90 * members.sum():
            continue
        market[t] = amount[t, liquid].sum()
        q = totals(np.where(liquid, amount[t], 0))
        usable = (n > 0) & (totals(liquid) >= 0.90 * n) & (q > 0)
        mass[t, usable] = q[usable]
        valued = members & np.isfinite(weights[t]) & (weights[t] > 0)
        if not valued.any() or valued.sum() < 0.95 * members.sum():
            continue
        # The comparison of turnover and float must use the same names on both
        # sides. A single missing giant also matters when counts look complete.
        common = valued & liquid
        paired_q = np.where(common, amount[t], 0)
        paired_cap = np.where(common, weights[t], 0)
        if (
            common.sum() < 0.90 * members.sum()
            or paired_q.sum() < 0.95 * market[t]
            or paired_cap.sum() < 0.95 * weights[t, valued].sum()
        ):
            continue
        capital = totals(np.where(valued, weights[t], 0))
        used = totals(paired_q)
        base = totals(paired_cap)
        comparable = (
            usable
            & (totals(valued) >= 0.95 * n)
            & (totals(common) >= 0.90 * n)
            & (used >= 0.95 * q)
            & (base >= 0.95 * capital)
        )
        rel = _divide(used, base) * (paired_cap.sum() / paired_q.sum())
        relative[t] = np.where(comparable, rel, np.nan)
    strength = np.full_like(mass, np.nan)
    if len(tags) >= 4:
        strength[3:] = np.lib.stride_tricks.sliding_window_view(
            relative, 4, axis=0
        ).mean(axis=2)
    return Panel(tags, close, amount, np.asarray(sessions), mass, market, strength)


def _heat(history, t):
    # Latest comparison ends four weeks earlier. Ties receive half weight.
    past = history[max(0, t - 55) : t - 3]
    now = history[t]
    available = np.isfinite(past).sum(0)
    tied = np.isclose(past, now, rtol=1e-12, atol=0)
    below = ((past < now) & ~tied).sum(0)
    pct = _divide(below + 0.5 * tied.sum(0), available)
    return np.where((available >= 26) & np.isfinite(now), pct, np.nan), available


def _finite(v):
    return float(v) if isfinite(v) else None


def _ranks(group_idx, order, selected, size):
    """Top three per sector. Columns are ordered by symbol to break ties."""
    groups = [[] for _ in range(size)]
    candidates = np.flatnonzero(selected & (group_idx >= 0))
    for j in candidates[np.argsort(-order[candidates], kind="stable")]:
        sector = groups[group_idx[j]]
        if len(sector) < 3:
            sector.append(int(j))
    return groups


def _classify(row):
    delta = row["delta"]
    broad = 2 * row["up"] > row["valid"]
    if delta > 1e-12:
        growing = (
            broad
            and row["width"] > 0.5
            and row["relative"] > 1e-12
            and row["persist"] >= 3
            and row["amount_change"] > 1e-12
        )
        stage = "扩散" if growing else "分化"
    elif delta < -1e-12:
        stage = "降温" if broad else "收缩"
    else:
        stage = "平稳"
    weaker = row["width"] <= row["old_width"] - 0.15 + 1e-12
    fading = row["peak"] < row["old_peak"] or row["broken"] >= 2 or row["relative"] <= 0
    hot = row["heat"]
    warm = row["old_heat"]
    crowded = None if hot is None else hot >= 0.90
    elevated = crowded or (warm is not None and warm >= 0.90)
    return stage, crowded, bool(elevated and weaker and fading)


def inspect(data, t):
    """Use slices ending at t only. Shared by the product and offline replay."""
    result = {
        "rows": {},
        "market_change": None,
        "market_width": None,
        "market_old_width": None,
        "market_valid": 0,
        "liquidity": "待核",
    }
    if t < 17 or not np.isfinite(data.market[t - 7 : t + 1]).all():
        return result
    tags = data.tags[t]
    size = data.mass.shape[1]
    amount = data.mass[t - 7 : t + 1]
    old = amount[:4].sum(0)
    new = amount[4:].sum(0)
    base = data.market[t - 7 : t - 3].sum()
    full = data.market[t - 3 : t + 1].sum()
    old_share = old / base
    share = new / full
    persist = (amount[4:] / data.market[t - 3 : t + 1, None] > old_share + 1e-12).sum(0)
    calendar = data.sessions[t - 7 : t + 1]
    factor = calendar[:4].sum() / calendar[4:].sum()
    old_heat, old_count = _heat(data.strength, t - 4)
    heat, count = _heat(data.strength, t)
    prices = data.close[t - 17 : t + 1]
    complete = np.isfinite(prices) & (prices > 0)
    valid = (tags != _ABSENT) & complete[1:].all(0)
    if valid.sum() < 0.80 * (tags != _ABSENT).sum():
        return result
    before = prices[-5]
    current = prices[-1]
    avg = prices[-10:].mean(0)
    above = extension.above(current, avg)
    old_above = extension.above(before, prices[-14:-4].mean(0))
    peak = current >= prices[-13:].max(0)
    old_peak = before >= prices[-17:-4].max(0)
    gain = _divide(current, before) - 1
    market_change = float(factor * (full / base) - 1)
    typical = float(np.median(gain[valid]))
    width = float(above[valid].mean())
    old_width = float(old_above[valid].mean())
    thin = market_change < 0 and width < min(0.5, old_width)
    result.update(
        market_change=market_change,
        market_width=width,
        market_old_width=old_width,
        market_valid=int(valid.sum()),
        liquidity="收缩" if thin else "未同时收缩",
    )
    old_return = _divide(before, prices[0]) - 1
    old_front = _ranks(
        data.tags[t - 4],
        old_return,
        complete[:-4].all(0) & old_above & (old_return > 0),
        size,
    )
    paired = valid & (data.tags[t - 7 : t + 1] == tags).all(0)
    old_break = extension.above(avg, current)
    front = _ranks(tags, _divide(current, prices[-14]) - 1, paired, size)
    totals = np.bincount(tags[tags >= 0], minlength=size)
    for g in np.flatnonzero(
        (totals >= 10) & np.isfinite(share) & np.isfinite(old_share)
    ):
        ids = np.flatnonzero(paired & (tags == g))
        if len(ids) < 0.8 * totals[g]:
            continue
        known = [j for j in old_front[g] if valid[j] and tags[j] == g]
        q = data.amount[t, tags == g]
        concentration = float(
            np.sort(q[np.isfinite(q) & (q > 0)])[-3:].sum() / amount[-1, g]
        )
        row = {
            "share": float(share[g]),
            "old_share": float(old_share[g]),
            "delta": float(share[g] - old_share[g]),
            "amount_change": float(new[g] * factor / old[g] - 1),
            "persist": int(persist[g]),
            "total": int(totals[g]),
            "valid": len(ids),
            "up": int((gain[ids] > 0).sum()),
            "relative": float(np.median(gain[ids]) - typical),
            "width": float(above[ids].mean()),
            "old_width": float(old_above[ids].mean()),
            "peak": int(peak[ids].sum()),
            "old_peak": int(old_peak[ids].sum()),
            "leaders": len(known),
            "leaders_total": len(old_front[g]),
            "broken": int(old_break[known].sum()),
            "concentration": concentration,
            "heat": _finite(heat[g]),
            "heat_weeks": int(count[g]),
            "old_heat": _finite(old_heat[g]),
            "old_heat_weeks": int(old_count[g]),
            "samples": front[g],
        }
        row["stage"], row["crowded"], row["caution"] = _classify(row)
        result["rows"][int(g)] = row
    return result


def _text(row):
    stage = row["stage"]
    has_risk = row["caution"]
    falling = row["peak"] < row["old_peak"]
    if has_risk:
        period = "本期" if row["crowded"] else "四周前"
        why = f"{period}成交热度位于历史前一成，站上十周线的比例下降。"
        if row["broken"] >= 2:
            why += "原前排至少两家失守。"
        elif falling:
            why += "创新高的公司也在减少。"
        else:
            why += "行业涨跌中位数未跑赢市场。"
        return (
            why,
            "短期整理后仍可能修复，尚不能判定见顶。",
            "下周核对原前排是否收复十周线，同行能否跟上。",
        )
    if stage == "扩散":
        why = f"最近四周有 {row['persist']} 周成交占比超过前四周整体占比，上涨家数和站上十周线的家数各占过半。"
        check = "下周看涨势能否延续到更多同行。"
    elif stage == "分化":
        why = "成交占比提高，" + (
            "日均成交额却没有增加。"
            if row["amount_change"] <= 1e-12
            else "上涨家数未过半。"
            if row["up"] * 2 <= row["valid"]
            else "站上十周线的公司未过半。"
            if row["width"] <= 0.5
            else "同行中位表现未跑赢市场。"
            if row["relative"] <= 1e-12
            else f"最近四周仅 {row['persist']} 周超过前四周整体占比。"
        )
        check = "下周看成交额和多数同行能否同时走强。"
    elif stage in ("降温", "收缩"):
        why = "成交占比回落，" + (
            "但过半同行仍上涨。" if stage == "降温" else "上涨家数也未过半。"
        )
        check = "下周看原前排能否守线，成交占比是否企稳。"
    else:
        why = "两段成交占比接近。"
        check = "下周核对同行新高家数和占比变化。"
    counter = (
        "交易热度居历史前一成，留意价格是否跟得上。"
        if row["crowded"]
        else "原前排已有至少两家跌破十周线。"
        if row["broken"] >= 2
        else "新高家数较四周前减少。"
        if falling
        else "成交额可能只集中在少数公司。"
        if row["concentration"] >= 0.50
        else "缺少可比的历史换手资料，热度待核。"
        if row["crowded"] is None
        else "成交份额无法说明资金来源或买入意图。"
    )
    return why, counter, check


def project(pools, axis, close, amount, sessions):
    """Keep the symbol tie-break stable even when the query engine repartitions the axis."""
    names = sorted({name for p in pools for name in p["l2_name"] if name})
    sectors = {name: i for i, name in enumerate(names)}
    order = np.argsort(np.asarray(axis["symbol"].to_list()))
    symbols = np.asarray(axis["symbol"].to_list())[order].tolist()
    tags = np.full(close.shape, _ABSENT, dtype=np.int32)
    weights = np.full_like(close, np.nan)
    for t, pool in enumerate(pools):
        cols = pool["j"].to_numpy()
        tags[t, cols] = [sectors.get(k, -1) for k in pool["l2_name"]]
        weights[t, cols] = pool["circ_mv"].to_numpy()
        paused = pool["suspended"].fill_null(False).to_numpy()
        if paused.any():
            close[t, cols[paused]] = np.nan
    result = panel(
        tags[:, order],
        close[:, order],
        amount[:, order],
        weights[:, order],
        sessions,
        len(names),
    )
    return result, names, symbols


def _codes(root, day):
    # Some P0 archives predate L2 codes. Never infer a code from the current L3 label.
    try:
        paths = extension.archive_paths(root, day)[1:]
        codes = pl.concat([pl.read_parquet(p) for p in paths], how="diagonal_relaxed")
        if "l2_code" not in codes.columns:
            return {}
        codes = codes.filter(
            (pl.col("in_date") <= day)
            & (pl.col("out_date").fill_null("99999999") >= day)
        )
        grouped = codes.group_by("l2_name").agg(pl.col("l2_code").drop_nulls().unique())
        return {name: vals[0] for name, vals in grouped.iter_rows() if len(vals) == 1}
    except _MISSING:
        return {}


def _line_status(line):
    if line.get("lasting"):
        return "持续领先"
    if line.get("early"):
        return "提前观察"
    if line.get("early_known") and line.get("lasting_known"):
        return "未入主线"
    return "待核"


def _load(view, weeks, values):
    # Missing older membership disables the long lookback only. Do not fill
    # an old date with today's constituents.
    for n in dict.fromkeys((len(weeks), 36, 18)):
        short = weeks[-n:]
        try:
            axis, pools = line_signals._pools(view, short, 0, values)
            return short, axis, pools
        except HTTPException as exc:
            if exc.status_code != 422 or n == 18:
                raise
    raise ValueError("行业归档待补")


def _calculate(view, weeks, values):
    weeks, axis, pools = _load(view, weeks, values)
    close, _, _, _, _, high, amount, counts = extension.price_arrays(
        weeks, axis, include_low=True, include_amount=True, include_coverage=True
    )
    market26 = None
    lines = {}
    if len(weeks) > line_industry.PRIOR:
        try:
            index = line_industry.benchmark(view.root, weeks)
            if index[-27] > 0 and isfinite(index[-1]):
                market26 = float(index[-1] / index[-27] - 1)
            lines = next(
                line_industry.project(pools, close, index, start=len(weeks) - 1)
            )
        except _MISSING:
            # The L2 price benchmark is optional for local turnover comparisons.
            lines = {}
    tape, groups, symbols = project(pools, axis, close, amount, [len(w) for w in weeks])
    t = len(weeks) - 1
    scan = inspect(tape, t)
    # Freeze the three former leaders before looking at any new entrants.
    order = np.argsort(np.asarray(axis["symbol"].to_list()))
    complete = counts[:, order] == tape.sessions[:, None]
    strict = np.where(complete, tape.close, np.nan)
    fresh = supply_signals.stages(
        strict, np.where(complete, high[:, order], np.nan), tape.tags >= 0
    )["fresh"]
    recent = [inspect(tape, i)["rows"] for i in range(t - 3, t)] + [scan["rows"]]
    ids = scan.pop("rows")
    codes = _codes(view.root, view.day.replace("-", ""))
    sector_symbols = {}
    for row in pools[-1].select("symbol", "l2_name").iter_rows():
        symbol, sector = row
        if sector:
            sector_symbols.setdefault(sector, []).append(symbol)
    rows = []
    for idx, raw in ids.items():
        name = groups[idx]
        why, counter, upcoming = _text(raw)
        history_rows = []
        for i, section in enumerate(recent):
            r = section.get(idx)
            history_rows.append(
                dict(
                    day=str(weeks[t - 3 + i][-1][0]),
                    stage=r["stage"] if r else None,
                    width=r["width"] if r else None,
                    up=r["up"] if r else None,
                    valid=r["valid"] if r else None,
                )
            )
        split = (
            supply_signals.roles(strict, tape.tags, fresh, symbols, t, idx)
            if t >= 24
            else None
        )
        gain = lines.get(name, {}).get("gain26")
        narrowed = raw["width"] <= raw["old_width"] - 0.15 + 1e-12
        fading = (
            raw["peak"] < raw["old_peak"] or raw["broken"] >= 2 or raw["relative"] <= 0
        )
        high_risk = (
            None
            if gain is None or market26 is None
            else bool(gain >= 0.25 and gain > market26 and narrowed and fading)
        )
        relay = (
            None
            if not split or not split["known"]
            else bool(
                split["new"]["yes"] >= 2
                and raw["width"] - raw["old_width"] >= 0.15 - 1e-12
                and raw["relative"] > 1e-12
            )
        )
        chosen = []
        for j in raw.pop("samples"):
            symbol = symbols[j]
            label = view.stocks.get(symbol, {}).get("name") or symbol
            chosen.append({"symbol": symbol, "name": label})
        rows.append(
            dict(
                raw,
                roles=split,
                weeks=history_rows,
                narrow=bool(narrowed),
                high_risk=high_risk,
                relay=relay,
                gain26=gain,
                name=name,
                code=codes.get(name),
                line=_line_status(lines.get(name, {})),
                reason=why,
                counter=counter,
                next_check=upcoming,
                symbols=chosen,
            )
        )
    rows.sort(key=lambda r: (-r["delta"], r["name"]))
    return scan, rows, sector_symbols


def _result(view, **changes):
    base = {
        "version": VERSION,
        "day": view.day,
        "source_id": view.source,
        "rows": [],
        "total": 0,
        "covered": 0,
        "market_change": None,
        "market_width": None,
        "market_old_width": None,
        "market_valid": 0,
        "liquidity": "待核",
        "from_day": None,
        "previous_end": None,
        "hub": {"status": "missing", "day": None, "note": "未核对资金流。"},
        "status": "missing",
        "reason": "需要同周行业和完整成交额，资料待补。",
    }
    base.update(changes)
    return base


def read(view):
    """One bounded, revision-checked read. No account or research archive is used."""
    try:
        line_log._check(view)
        weeks, _, values, revisions = line_signals._inputs(view, _HISTORY)
        key = (VERSION, view.root, view.source, view.stamp, tuple(revisions.items()))
        stats, rows, members = extension._singleflight(
            key, lambda: _calculate(view, weeks, values)
        )
        line_log._check(view)
        if line_signals.revisions(view, _HISTORY) != revisions:
            raise HTTPException(409, "行业行情刚更新，请重新核对。")
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
        return _result(view)
    except _MISSING:
        return _result(view)
    if not rows:
        return _result(view, total=len(members))
    session = [d for w in weeks[-2:] for d, _ in w]
    hub, flows = hub_close(view.root, session[-1], session[-2].isoformat())
    visible = []
    for r in rows:
        codes = members[r["name"]]
        valid = [flows[k] for k in codes if k in flows]
        flow = (
            {
                "day": hub["day"],
                "positive": sum(valid),
                "valid": len(valid),
                "total": len(codes),
            }
            if valid
            else None
        )
        visible.append(
            dict(r, flow=flow, symbols=[item.copy() for item in r["symbols"]])
        )
    if flows and not any(r["flow"] for r in visible):
        hub = dict(hub, status="missing", note="资金流归档没有可对照的股票。")
    ready = len(rows) == len(members) and all(
        r["heat"] is not None and r["line"] != "待核" for r in rows
    )
    reason = (
        "" if ready else "只看成分和行情可比的行业。历史资料不足的热度或主线状态待核。"
    )
    return _result(
        view,
        **stats,
        rows=visible,
        total=len(members),
        covered=len(rows),
        from_day=weeks[-8][0][0].isoformat(),
        previous_end=weeks[-5][-1][0].isoformat(),
        status="ok" if ready else "partial",
        reason=reason,
        hub=hub,
    )
