"""Read a bounded, dated market tape for the independent validation ledgers."""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta
from functools import cache
import json
import math
import re

import numpy as np
import polars as pl

from . import evidence, extension, market, motion, risk, swing


@dataclass(frozen=True, slots=True)
class Quote:
    name: str
    close: float | None  # raw close
    opening: float | None
    scale: float | None  # adjusted / raw
    upper: float | None
    lower: float | None
    amount: float  # trailing 20-session average
    suspended: bool = False
    delisted: bool = False
    ma10: float | None = None  # adjusted weekly prices
    ma24: float | None = None
    confirm: bool = False
    high: bool = False
    blade: bool = False
    overextended: bool = False
    gain13: float | None = None
    rebreak: bool = False
    relative: float = 0.0
    ma20: float | None = None
    recovered: bool = False
    repeated: bool = False


@dataclass(frozen=True, slots=True)
class Session:
    day: date
    week: int | None
    state: str
    trend: tuple
    cycle: tuple
    quote: Callable[[str], Quote]
    expanded: tuple | None = None
    over: tuple = ()


def _completed(day, calendar):
    # The calendar may extend beyond cut. Only published closure dates are
    # consulted, never subsequent prices or the absence of a Friday quote.
    return all(
        calendar.get(day + timedelta(days=i)) is False
        for i in range(1, 5 - day.weekday())
    )


def _calendar(raw, weeks, cut):
    frame = pl.read_parquet(raw / "cal.parquet")
    if "exchange" in frame.columns:
        frame = frame.filter(pl.col("exchange") == "SSE")
    calendar = {
        date.fromisoformat(str(d)): bool(v)
        for d, v in frame.select("cal_date", "is_open").iter_rows()
        if v in (0, 1)
    }
    if len(calendar) != frame.height:
        raise ValueError("模拟交易日历重复或状态缺失")
    days = [d for week in weeks for d, _ in week]
    first = days[0]
    expected = [first + timedelta(days=i) for i in range((cut - first).days + 1)]
    if any(d not in calendar for d in expected) or days != [
        d for d in expected if calendar[d]
    ]:
        raise ValueError("模拟交易日历与本地日线不一致")
    return calendar


def _securities(root):
    p0 = root / "research/p0"
    doc = json.loads((p0 / "current.json").read_bytes())
    files = []
    for k, v in doc["files"].items():
        if k.startswith("stock_basic/"):
            sha = v["sha256"]
            if not re.fullmatch("[a-f0-9]{64}", sha):
                raise ValueError("上市状态档案签名错误")
            files.append(p0 / "objects" / (sha + ".parquet"))
    if not files or "stock_basic/D" not in doc["files"]:
        raise ValueError("缺少上市或退市资料")
    assets = pl.concat(
        [pl.read_parquet(f, columns=["ts_code", "name", "delist_date"]) for f in files],
        how="vertical_relaxed",
    )
    return {
        s: (n or s, date.fromisoformat(d) if d else date.max)
        for s, n, d in assets.iter_rows()
    }


def _market(root, weeks):
    quotes = {}
    for i in range(0, len(weeks), 24):
        quotes.update(market._daily(root, weeks[i : i + 24]))
    prices = [quotes[w[-1][0]][0] for w in weeks]
    amounts = [math.fsum(quotes[d][1] for d, _ in w) / len(w) for w in weeks]
    return [
        market.classify_window(prices[t - 23 : t + 1], amounts[t - 23 : t + 1])["state"]
        if t >= 23
        else ""
        for t in range(len(weeks))
    ]


def _signals(weeks, axis, eligible=None):
    # Weekly arrays include delisted and currently ineligible names. Removal
    # from a discovery pool must never suppress the sale of an existing lot.
    from .supply_signals import failures

    if eligible is None:
        c, h, v, _ = extension.price_arrays(weeks, axis)
    else:
        c, h, v, _, _low, _peak, _amount, total = extension.price_arrays(
            weeks, axis, include_low=True, include_amount=True, include_coverage=True
        )
        complete = total == np.array([len(w) for w in weeks])[:, None]
        symbols = axis["symbol"].to_list()
        pool = np.zeros_like(complete)
        for t in range(29, len(weeks)):
            allowed = eligible.get(weeks[t][-1][0].strftime("%Y%m%d"), set())
            pool[t] = [s in allowed for s in symbols]
        _, repeated = failures(
            np.where(complete, c, np.nan),
            np.where(complete, h, np.nan),
            pool & complete,
        )
    ma10, ma24, ma30 = [risk.aligned_mean(c, n) for n in (10, 24, 30)]
    hot = risk.acceleration(c)
    turnover = np.zeros_like(c, bool)
    turnover[26:] = (
        h[26:] >= np.lib.stride_tricks.sliding_window_view(h[:-1], 26, axis=0).max(-1)
    ) & (v[26:] >= risk.aligned_mean(v, 10)[25:-1] * (1.5 - 1e-12))
    confirm = np.zeros_like(turnover)
    confirm[1:] = turnover[:-1] & (c[1:] < c[:-1])
    danger = np.zeros_like(confirm)
    danger[3:] = np.lib.stride_tricks.sliding_window_view(hot, 4, axis=0).any(-1) & (
        c[3:] < risk.aligned_mean(c, 5)[3:]
    )
    gain = np.full_like(c, np.nan)
    gain[13:] = c[13:] / c[:-13] - 1
    gate, stretched = risk.trend_limits(c, ma10, ma30, danger, gain)
    from .waves import setup_flags

    tight, cross, _ = setup_flags(c, v, h, ma10, ma30)
    return (
        ma10,
        ma24,
        confirm,
        gate,
        gate & (c >= ma24),
        stretched,
        gain,
        tight,
        cross,
        risk.aligned_mean(c, 20),
        *((repeated,) if eligible is not None else ()),
    )


def _table(files, days):
    if not files:
        raise ValueError("模拟缺少涨跌停或停复牌归档")
    return (
        pl.scan_parquet(files, hive_partitioning=False, glob=False)
        .filter(pl.col("trade_date").is_in([d.strftime("%Y%m%d") for d in days]))
        .with_columns(
            date=pl.col("trade_date").str.to_date("%Y%m%d"), symbol=pl.col("ts_code")
        )
        .collect()
    )


def _prices(root, raw, days, axis):
    sessions = pl.DataFrame({"date": days}).with_row_index("i")
    keys = axis.with_row_index("j")

    def rows(df):
        return df.join(sessions, on="date").join(keys, on="symbol")

    shape = (len(days), len(axis))

    def arrays(df, *cols):
        frame = rows(df)
        if frame.n_unique(["i", "j"]) != len(frame):
            raise ValueError("同一交易日出现重复报价")
        ij = frame["i"].to_numpy(), frame["j"].to_numpy()
        for col in cols:
            v = np.full(shape, np.nan)
            v[ij] = frame[col].to_numpy()
            yield v

    files = [root / "kline_daily" / f"date={d}" / "part.parquet" for d in days]
    prices = (
        pl.scan_parquet(files, hive_partitioning=False, glob=False)
        .select("date", "symbol", "open", "close", "amount")
        .collect()
    )
    if set(prices["date"]) != set(days):
        raise ValueError("模拟缺少原始日线")
    opening, close, amount = arrays(prices, "open", "close", "amount")
    limits = _table(sorted((raw / "stk_limit").glob("*.parquet")), days)
    if set(limits["date"]) != set(days):
        raise ValueError("模拟缺少交易日涨跌停资料")
    upper, lower = arrays(limits, "up_limit", "down_limit")
    pauses = rows(_table(sorted((raw / "suspend_d").glob("*.parquet")), days))
    susp = np.zeros(shape, bool)
    all_day = np.zeros(shape, bool)
    stopped = pauses.filter(pl.col("suspend_type") == "S")
    for mask, cond in [
        (all_day, pl.col("suspend_timing").is_null()),
        (
            susp,
            pl.col("suspend_timing").is_null()
            | pl.col("suspend_timing").str.starts_with("09:30"),
        ),
    ]:
        selected = stopped.filter(cond)
        mask[selected["i"].to_numpy(), selected["j"].to_numpy()] = True
    # A full halt has zero turnover. An unexplained hole must not inflate ADV.
    adv = risk.aligned_mean(np.where(all_day & ~np.isfinite(close), 0.0, amount), 20)
    return opening, close, upper, lower, susp, adv


def _num(x):
    return float(x) if math.isfinite(x) and x > 0 else None


def _block(
    root, raw, weeks, t0, states, history, assets, axis, calendar, start, eligible
):
    ids = {s: i for i, s in enumerate(axis["symbol"])}
    (
        m10,
        m24,
        confirm,
        can_buy,
        can_try,
        stretched,
        gain,
        tight,
        cross,
        m20,
        repeated,
    ) = _signals(weeks, axis, eligible)
    # 22 previous sessions cover the longest daily pattern, independent of
    # holiday weeks. No signal is generated from an incomplete week.
    pairs = [p for week in weeks[:32] for p in week][-22:] + [
        p for week in weeks[32:] for p in week
    ]
    days = [d for d, _ in pairs]
    _, bars, _ = evidence.load([pairs], list(ids))
    opening, close, upper, lower, susp, adv = _prices(root, raw, days, axis)
    with np.errstate(invalid="ignore", divide="ignore"):
        scale = bars[:, :, 3] / close
        invalid = np.abs(bars[:, :, 0] / opening - scale) > 1e-7
    if (
        invalid.any()
        or not np.array_equal(np.isfinite(close), np.isfinite(bars[:, :, 3]))
        or not np.array_equal(np.isfinite(close), np.isfinite(scale))
        or np.any((opening <= 0) | (close <= 0))
    ):
        raise ValueError("原始行情与复权报价不匹配")
    pos = {d: i for i, d in enumerate(days)}
    for w, week in enumerate(weeks[32:], 32):
        for day, _ in week:
            if day < start:
                continue
            i = pos[day]
            t = (
                t0 + w - 32
                if day == week[-1][0] and _completed(day, calendar)
                else None
            )
            state = states[t] if t is not None else ""
            trend = cycles = expanded = over = ()
            items = {}
            if t is not None:
                items = history[day.strftime("%Y%m%d")]
                trend = tuple(
                    s
                    for s in sorted(items, key=lambda s: -items[s][0])
                    if items[s][2] and can_buy[w, ids[s]]
                )
                expanded = tuple(
                    s
                    for s in sorted(items, key=lambda s: -items[s][0])
                    if items[s][2]
                    and (
                        can_buy[w, ids[s]]
                        or (stretched[w, ids[s]] and tight[w, ids[s]])
                    )
                )
                over = tuple(s for s in items if items[s][2] and stretched[w, ids[s]])
                cycles = tuple(
                    s for s, x in items.items() if x[3] and can_try[w, ids[s]]
                )
            masks = motion.pivots(bars[i - 21 : i + 1])

            @cache
            def quote(symbol, *, day=day, i=i, w=w, t=t, masks=masks, items=items):
                j = ids[symbol]
                name, end = assets[symbol]
                return Quote(
                    name,
                    _num(close[i, j]),
                    _num(opening[i, j]),
                    _num(scale[i, j]),
                    _num(upper[i, j]),
                    _num(lower[i, j]),
                    _num(adv[i, j]) or 0.0,
                    bool(susp[i, j]),
                    day >= end,
                    _num(m10[w, j]) if t is not None else None,
                    _num(m24[w, j]) if t is not None else None,
                    t is not None and bool(confirm[w, j]),
                    bool(masks["high"][j]),
                    bool(masks["blade"][j]),
                    symbol in items and bool(items[symbol][2] and stretched[w, j]),
                    float(gain[w, j])
                    if t is not None and np.isfinite(gain[w, j])
                    else None,
                    t is not None
                    and symbol in eligible[day.strftime("%Y%m%d")]
                    and bool(cross[w, j] and can_buy[w, j]),
                    float(gain[w, j])
                    if t is not None and np.isfinite(gain[w, j])
                    else 0.0,
                    _num(m20[w, j]) if t is not None else None,
                    t is not None
                    and symbol in eligible[day.strftime("%Y%m%d")]
                    and bool(can_buy[w, j])
                    and close[i, j] * scale[i, j] > m10[w, j] * (1 + 1e-12)
                    and close[i, j] * scale[i, j] >= m20[w, j],
                    t is not None and bool(repeated[w, j]),
                )

            yield Session(day, t, state, trend, cycles, quote, expanded, over)


def sessions(root, cut, start, raw):
    paths = extension.archive_paths(root, cut.strftime("%Y%m%d"))
    if not paths:
        raise ValueError("模拟截止日的 P0 状态或行业档案不完整")
    weeks, objects, stamp = swing.inputs(root, cut, paths)
    first = next((t for t, w in enumerate(weeks) if w[-1][0] >= start), len(weeks))
    if first < swing.WARMUP or first >= len(weeks) or start < swing.START:
        raise ValueError("验证日期需要 48 周预热及至少一个交易日")
    weeks = weeks[first - swing.WARMUP :]
    extension.check_dates(root, paths, weeks, cut, daily=True)
    calendar = _calendar(raw, weeks, cut)
    completed = weeks if _completed(weeks[-1][-1][0], calendar) else weeks[:-1]
    history = dict(swing._history(completed, objects, paths[1:], stamp))
    states = _market(root, completed)
    # A former holding can break out without appearing on either current entry board.
    dated = [w[-1][0].strftime("%Y%m%d") for w in completed]
    status = swing._read(
        [p for kind, _, p in objects if kind == "features"], dated, ["listed", "is_st"]
    )
    eligible = {d: set() for d in dated}
    for day, symbol in (
        status.filter(pl.col("listed") & ~pl.col("is_st"))
        .select("trade_date", "ts_code")
        .iter_rows()
    ):
        eligible[day].add(symbol)
    assets = _securities(root)
    symbols = sorted({s for row in history.values() for s in row})
    # Keep the storage axis independent of the decision pool. No order is
    # considered unless it was eligible on that signal's own close.
    if not assets or not set(symbols).issubset(assets):
        raise ValueError("缺少候选股的上市状态")
    if not symbols:
        symbols = [next(iter(assets))]
    axis = pl.DataFrame({"symbol": symbols})
    for off in range(swing.WARMUP, len(weeks), 26):
        yield from _block(
            root,
            raw,
            weeks[off - 32 : off + 26],
            off,
            states,
            history,
            assets,
            axis,
            calendar,
            start,
            eligible,
        )
