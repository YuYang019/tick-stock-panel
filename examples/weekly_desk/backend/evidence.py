"""Point-in-time market evidence. No account, star list, user notes or forward returns."""

from hashlib import sha256
import numpy as np
import polars as pl
from fastapi import HTTPException
from . import extension as ext, motion, risk, scores, structure, strength
from .motion import number

VERSION = "structure-1"
LABELS = {
    "advance": "日线推进",
    "recover_line": "收复前高",
    "break": "突破启动",
    "range": "出现分歧",
    "lost": "关键位失守",
    "blade": "放量断头铡刀",
    "surge": "放量创新高",
    "high": "放量新高后回落",
    "rebound": "超跌反弹待验证",
    "weekhigh": "周线高位分歧",
    "weeklow": "周线急跌放量低点",
    "top": "日线局部高点",
    "bottom": "日线局部低点",
    "c1": "新低但跌幅收窄",
    "c2": "回撤低点抬高",
    "c3": "离开区间后回试",
    "cSell": "创新高但推升减弱",
    "breakout": "突破后强收盘",
    "retest": "缩量回踩守线",
    "failure": "跌回原平台",
    "spring": "破低后收回",
    "upthrust": "放量冲高未守",
    "dow": "峰谷双升再过峰",
    "dowrisk": "收盘失守前谷",
    "impulse": "抬高低点再突破",
    "wave": "回撤后再突破",
    "weak5": "末段涨幅收窄",
    "climax": "加速放量",
    "stall": "加速后放量收弱",
    "lowerhigh": "反弹未越前峰",
    "up": "峰谷双升",
    "down": "峰谷双降",
    "recover": "收复十周线",
    "leader": "价格持续领先",
    "wk": "触高后次周收低",
    "washout": "急跌放量尚未收复",
    "upper": "长上影",
    "lower": "长下影",
    "retry": "破位后重新走强",
}
ALERTS = {"blade", "surge", "high", "rebound", "weeklow", "weekhigh"}


def load(weeks, symbols):
    """Read one rectangular slice. Never slide across a missing market session."""
    days, files = zip(*(pair for wk in weeks for pair in wk))
    raw = ext._quotes(list(files), ["open", "high", "low"])
    if len(symbols) == 1:
        raw = raw.filter(pl.col("symbol") == symbols[0])
    fields = ["open", "high", "low", "close", "volume"]
    quotes = (
        raw.select("date", "symbol", *fields)
        .collect()
        .join(pl.DataFrame({"symbol": symbols}).with_row_index("j"), on="symbol")
        .join(pl.DataFrame({"date": days}).with_row_index("i"), on="date")
    )
    idx = (quotes["i"].to_numpy(), quotes["j"].to_numpy())
    arr = np.full((len(days), len(symbols), 5), np.nan)
    if quotes.n_unique(["i", "j"]) != quotes.height:
        raise ValueError("日线重复")
    arr[idx] = quotes.select(fields).to_numpy()
    o, h, low, c, v = arr.transpose(2, 0, 1)
    ok = (
        np.isfinite(arr).all(2)
        & (low > 0)
        & (v > 0)
        & (low <= np.minimum(o, c) + 1e-7)
        & (h >= np.maximum(o, c) - 1e-7)
    )
    arr[~ok] = np.nan
    ends = np.cumsum(list(map(len, weeks))) - 1
    return [str(d) for d in days], arr, ends


def weekly(arr, ends):
    # Volume used by the signal is daily mean. Chart volume is computed separately.
    result = []
    start = 0
    for stop in ends:
        block = arr[start : stop + 1]
        ok = np.isfinite(block[:, :, 3])
        j = ok.argmax(axis=0)
        highs = np.max(np.where(ok, block[:, :, 1], -np.inf), axis=0)
        lows = np.min(np.where(ok, block[:, :, 2], np.inf), axis=0)
        mean = np.nansum(block[:, :, 4], axis=0) / np.maximum(ok.sum(0), 1)
        summary = np.stack(
            [block[j, np.arange(len(j)), 0], highs, lows, block[-1, :, 3], mean], axis=1
        )
        summary[~ok[-1]] = np.nan
        result.append(summary)
        start = stop + 1
    return np.stack(result)


def context(c, ends, dates, until):
    ix = ends[ends < until]
    if len(ix) < 11:
        return None, np.full(c.shape[1], np.nan), np.full(c.shape[1], "未知")
    last = c[ix[-11:]]
    ma = last[1:].mean(0)
    prev = last[:-1].mean(0)
    labels = np.select(
        [
            ~np.isfinite(prev + ma),
            (last[-1] > ma) & (ma > prev),
            (last[-1] < ma) & (ma < prev),
        ],
        ["未知", "强", "弱"],
        default="混合",
    )
    return dates[ix[-1]], ma, labels


def months(dates):
    return np.asarray(
        [i for i in range(len(dates) - 1) if dates[i][:7] != dates[i + 1][:7]],
        dtype=int,
    )


def events(prices, dates, ends, settings, *, week=False, first=None):
    """Emit both raw local turns and actionable *review* events; no next-day data."""
    arr = weekly(prices, ends) if week else prices
    indexes = ends if week else np.arange(len(arr))
    month = months(dates)
    found = [[] for _ in range(prices.shape[1])]
    start = len(arr) - 1 if week else int(ends[-2]) + 1
    if first is not None:
        start = first
    move = settings.weekly_move if week else settings.daily_move
    for i in range(max(start, 15 if week else 22), len(arr)):
        f = motion.pivots(arr[: i + 1], week, move=move, multiple=settings.volume)
        wd, _, wstate = context(prices[:, :, 3], ends, dates, indexes[i - 2] + 1)
        md, _, mstate = context(prices[:, :, 3], month, dates, indexes[i - 2] + 1)
        day = dates[indexes[i]]
        if not week:
            for key in ("blade", "surge"):
                for j in np.flatnonzero(f[key]):
                    found[j].append(
                        dict(
                            type=key,
                            observed_on=day,
                            confirmed_on=day,
                            ratio=number(f["current"][j]),
                            close=number(arr[i, j, 3]),
                        )
                    )
        mask = f["climax"] | f["washout"] if week else f["top"] | f["bottom"]
        for j in np.flatnonzero(mask):
            top = f["top"][j]
            p = arr[i - 1, j]
            key = "top" if top else "bottom"
            known = wstate[j] != "未知" and mstate[j] != "未知"
            if week:
                key = "weekhigh" if top else "weeklow"
            elif f["high"][j]:
                key = "high"
            elif f["rebound"][j] and known:
                key = "rebound"
            elif f["washout"][j]:
                key = "washout"
            if week and not known:
                continue
            found[j].append(
                dict(
                    type=key,
                    observed_on=dates[indexes[i - 1]],
                    confirmed_on=day,
                    move=number(f["move"][j]),
                    ratio=number(f["ratio"][j]),
                    side="高" if top else "低",
                    price=number(p[1 if top else 2]),
                    reference=number(f["prior_high" if top else "prior_low"][j]),
                    threshold=number(p[2 if top else 1]),
                    close=number(arr[i, j, 3]),
                    crossed=bool(arr[i, j, 3] < p[2] if top else arr[i, j, 3] > p[1]),
                    week=wd,
                    month=md,
                    weekly=str(wstate[j]),
                    monthly=str(mstate[j]),
                )
            )
    return found


def breadth(bars, dates, ends, settings, week=False):
    """Count unique new occurrences after 20 market sessions, without forward tradability."""
    indexes = ends if week else np.arange(len(bars))
    data = weekly(bars, ends) if week else bars
    n = len(data)
    first = n - 1 if week else ends[-2] + 1
    last = np.full(data.shape[1], -999)
    month = months(dates)
    rows = []
    for i in range(max(15 if week else 22, first - (14 if week else 60)), n):
        f = motion.pivots(
            data[: i + 1],
            week,
            move=settings.weekly_move if week else settings.daily_move,
            multiple=settings.volume,
        )
        start = indexes[i - 2] + 1
        _, _, wd = context(bars[:, :, 3], ends, dates, start)
        _, _, md = context(bars[:, :, 3], month, dates, start)
        ok = (
            np.isfinite(
                f["ratio"]
                + f["move"]
                + f["prior_low"]
                + f["prior_high"]
                + data[i, :, 3]
            )
            & (wd != "未知")
            & (md != "未知")
        )
        alert = ok & f["washout"] & (last <= indexes[i] - 20)
        last[alert] = indexes[i]
        if i >= first:
            rows.append(
                dict(day=dates[indexes[i]], count=int(alert.sum()), total=int(ok.sum()))
            )
    return rows


def history_for(view, symbol):
    """Replay deliberately has no later outcomes, account fields or research scores."""
    view.stock(symbol)
    weeks = ext.calendar(view.root, view.cut, 84)
    stamp = ext._stamp([p for wk in weeks for _, p in wk])
    dates, arr, ends = load(weeks, [symbol])
    wk = weekly(arr, ends)
    weeks_at = [dates[t] for t in ends]
    ma = risk.aligned_mean(wk[:, :, 3], 10)[:, 0]
    m20 = risk.aligned_mean(wk[:, :, 3], 20)[:, 0]
    days = motion.sequence(arr, dates, replay=True)
    states = motion.sequence(wk, weeks_at, weekly=True, replay=True)
    for i, d in enumerate(days):
        j = np.searchsorted(ends, i, side="right") - 1
        if j >= 0:
            motion.backdrop(d, wk[j, 0, 3], ma[j])
    for i, d in enumerate(states):
        motion.backdrop(d, wk[i, 0, 3], ma[i])

    def attach(items, values):
        for item, bar in zip(items, values[:, 0], strict=True):
            item["bar"] = [number(x) for x in bar] if np.isfinite(bar).all() else None

    for j, t in enumerate(ends):
        if np.isfinite(wk[j, 0, 4]):
            wk[j, 0, 4] = np.nansum(arr[0 if not j else ends[j - 1] + 1 : t + 1, 0, 4])
        states[j]["ma10"] = number(ma[j])
        states[j]["ma20"] = number(m20[j])
        states[j]["ma20_prior"] = number(m20[j - 4]) if j >= 4 else None
    attach(days, arr)
    attach(states, wk)
    if stamp != ext._stamp([p for w in weeks for _, p in w]) or dates[-1] != view.day:
        raise HTTPException(409, "历史行情已变化")
    return view.reply(symbol=symbol, daily=days[-180:], weekly=states[-66:])


def compute(view, weeks, settings, keys):
    dates, bars, ends = load(weeks, keys)
    wk = weekly(bars, ends)
    wd = [dates[i] for i in ends]
    o, h, low, c, v = wk.transpose(2, 0, 1)
    ma10 = risk.aligned_mean(c, 10)
    ma20 = risk.aligned_mean(c, 20)
    daily = motion.sequence(bars, dates)
    weekly_states = motion.sequence(wk, wd, weekly=True)
    day_events = events(bars, dates, ends, settings)
    week_events = events(bars, dates, ends, settings, week=True)
    month, monthly, ms = context(bars[:, :, 3], months(dates), dates, len(dates))
    with np.errstate(all="ignore"):
        ratio = v / structure.lag(risk.aligned_mean(v, 10))
        flags, levels = structure.structures(c, h, low, ratio)
        flags["wk"] = (
            (structure.lag(h) >= structure.lag(structure.prior(h, 26, "max")))
            & (structure.lag(ratio) >= 1.5)
            & (c < structure.lag(c))
        )
        flags["retry"] = risk.return_setup(c, ma10, risk.aligned_mean(c, 30))
        from_high = c[-1] / h[-27:-1].max(0) - 1
        loc = (c[-1] - low[-1]) / (h[-1] - low[-1])
    # Count only declines of the benchmark on comparable, already closed weeks.
    defensive = np.zeros(len(keys), int)
    comparable = np.zeros(len(keys), int)
    index = view.base["market"].get("weekly", [])
    benchmarks = {day: value for day, value in index if value is not None}
    for i in range(len(wd) - 13, len(wd)):
        if wd[i - 1] not in benchmarks or wd[i] not in benchmarks:
            continue
        ret = benchmarks[wd[i]] / benchmarks[wd[i - 1]] - 1
        if ret < 0:
            known = np.isfinite(c[i] + c[i - 1])
            comparable += known
            defensive += known & (c[i] > c[i - 1] * (1 + ret))
    from . import industries, narrative
    from .research_task import drivers, scenario

    positions, _ = strength.position(o, h, low, c, ratio, ma10)
    facts = scores.sectors(view.stocks)
    recent = narrative.compare(view.stocks, keys, c[-5:])
    prior = narrative.compare(view.stocks, keys, c[-9:-4])
    quality = view.snap["quality_v1"]["rows"]
    weights = scores.WEIGHTS | settings.weights
    for j, k in enumerate(keys):
        s = view.stocks[k]
        q = quality[k]
        x = facts[k]
        if s["close"] and np.isfinite(c[-1, j]) and abs(s["close"] - c[-1, j]) > 1e-6:
            raise HTTPException(409, "截面报价不一致")
        marks = [name for name, mask in flags.items() if mask[-1, j] and name in LABELS]
        tape = day_events[j] + week_events[j]
        marks += list(dict.fromkeys(e["type"] for e in tape if e["type"] in ALERTS))
        if (
            x["peer"] is not None
            and x["peer"] <= 0.1
            and (q.get("strong_weeks") or 0) >= 8
        ):
            marks.append("leader")
        for flag, field in [("upper", "long_upper"), ("lower", "long_lower")]:
            if q.get("candle", {}).get(field):
                marks.append(flag)
        anchor = {}
        for name, matrix in levels.items():
            if name.endswith("_t"):
                t = matrix[-1, j]
                if t >= 0:
                    anchor[name] = [wd[t], wd[t + 2]]
            else:
                anchor[name] = number(matrix[-1, j])
        x.update(
            position=positions[j],
            daily=motion.backdrop(daily[j], c[-1, j], ma10[-1, j]),
            weekly=motion.backdrop(weekly_states[j], c[-1, j], ma10[-1, j]),
            ma20=number(ma20[-1, j]),
            ma20_prior=number(ma20[-5, j]),
            month=month,
            ma_month=number(monthly[j]),
            monthly=str(ms[j]),
            signals=marks,
            events=tape,
            anchors=anchor,
            from_high=number(from_high[j]),
            location=number(loc[j]),
            h4=number(h[-5:-1, j].max()),
            power=q.get("strong_weeks"),
            defensive=int(defensive[j]),
            declining=int(comparable[j]),
            path=[number(t) for t in c[-26:, j]],
            complete=bool(np.isfinite(bars[-26:, j, 3]).all()),
        )
        x["scores"] = scores.calculate(s, q, x, weights)
        x.update(drivers(s, x))
        x["relative_windows"] = dict(
            recent=recent[k], prior=prior[k], dates=[wd[-9], wd[-5], wd[-1]]
        )
        x["lenses"] = industries.match(
            s, view.concepts_for(k) or [] if hasattr(view, "concepts_for") else []
        )
        x["research_mode"] = scenario(s, x, False, s.get("trend"))
    return dict(
        version=VERSION,
        source_id=view.source,
        day=view.day,
        price_basis="qfq",
        weights=weights,
        thresholds=settings.model_dump(exclude={"weights"}),
        labels=LABELS,
        methods={x["id"]: x for x in industries.methods(industries.CATALOG)},
        rows=facts,
        breadth=dict(
            days=breadth(bars, dates, ends, settings),
            weeks=breadth(bars, dates, ends, settings, True),
        ),
    )


def analysis(view, settings=None):
    settings = settings or scores.Settings()
    weeks = ext.calendar(view.root, view.cut, 84)
    if weeks[-1][-1][0].isoformat() != view.day or not view.snap.get("quality_v1"):
        raise HTTPException(409, "周线质量或行情时间不一致")
    paths = [p for wk in weeks for _, p in wk]
    signature = ext._stamp(paths)
    key = (
        VERSION,
        "breadth-2",
        view.source,
        view.stamp,
        signature,
        settings.model_dump_json(),
    )

    def generate():
        ext.check_dates(
            view.root,
            ext.archive_paths(view.root, view.day.replace("-", "")),
            weeks,
            view.cut,
        )
        result = compute(view, weeks, settings, list(view.stocks))
        if signature != ext._stamp(paths) or view.stamp != view.version():
            raise HTTPException(409, "档案已更新，请重新扫描")
        result["revision"] = sha256(repr(key).encode()).hexdigest()[:16]
        return result

    return ext._singleflight(key, generate)


def public(view, symbol):
    obj = analysis(view)
    row = obj["rows"][symbol]
    return {
        **{k: v for k, v in obj.items() if k != "rows"},
        **row,
    }
