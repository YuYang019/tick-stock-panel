"""中证全指周线环境。只读取观察周及此前 23 个交易周的指数分区。"""

from math import isfinite
from pathlib import Path
from statistics import fmean

import polars as pl


def index_paths(root, weeks):
    """Include absent partitions so a backfill also changes the snapshot key."""
    home = Path(root) / "kline_index_enriched"
    return [
        home / f"date={day}" / "part.parquet" for week in weeks[-24:] for day, _ in week
    ]


def _daily(root, weeks):
    files = index_paths(root, weeks)
    # Polars returns forward slashes even when Windows supplied backslashes.
    expected = dict(zip(files, (d for week in weeks[-24:] for d, _ in week), strict=True))
    rows = (
        # Archived and newly synced days may differ in optional fields such as quote_ts.
        pl.scan_parquet(
            files,
            include_file_paths="_source",
            glob=False,
            hive_partitioning=False,
            extra_columns="ignore",
        )
        .filter(pl.col("symbol").is_in(["000985.CSI", "000985.SH"]))
        .select("_source", "date", "symbol", "close", "amount")
        .collect()
    )
    # Both aliases can occur in a partition. Match the replay's CSI-first choice.
    by_day = {}
    for source, day, symbol, close, amount in rows.iter_rows():
        if day != expected[Path(source)]:
            continue
        aliases = by_day.setdefault(day, {})
        if symbol in aliases:
            raise ValueError("duplicate index quote")
        aliases[symbol] = (close, amount)
    daily = {}
    for day in expected.values():
        aliases = by_day[day]
        quote = aliases[min(aliases)]
        if not all(isfinite(x) and x > 0 for x in quote):
            raise ValueError("invalid index quote")
        daily[day] = quote
    return daily


def _classify(close, ma10, ma20, ma20_prev, previous, ratio):
    if close < ma20 < ma20_prev and close < previous:
        if ratio < 1:
            return "dry", "收盘低于下行的20周线，近4周下跌且缩量。"
        return "down", "收盘低于下行的20周线，近4周下跌，成交额未萎缩。"
    if close > ma20 > ma20_prev:
        return "up", "收盘高于20周线，20周线高于4周前。"
    if close > ma10 and close > previous:
        return "transition", "收盘高于10周线且近4周上涨，20周趋势尚未确认。"
    return "side", "尚未形成明确的上行、下行或反弹信号。"


def market_state(root, weeks):
    """Use extension.calendar's trading days including holiday-shortened weeks."""
    weeks = weeks[-24:]
    day = weeks[-1][-1][0].isoformat() if weeks and weeks[-1] else None
    missing = dict(
        day=day,
        state="missing",
        close=None,
        ma10=None,
        ma20=None,
        ma20_prev=None,
        return4=None,
        volume_ratio=None,
        reason="中证全指近24个交易周的行情不完整，暂不判断市场状态。",
    )
    if len(weeks) < 24 or not all(weeks):
        return missing
    days = [d for week in weeks for d, _ in week]
    if days != sorted(set(days)) or len({d.isocalendar()[:2] for d in days}) != 24:
        return missing
    try:
        daily = _daily(root, weeks)
        closes = [daily[week[-1][0]][0] for week in weeks]
        # Short weeks have the same weight as full weeks in both averages.
        amounts = [fmean(daily[d][1] for d, _ in week) for week in weeks]
        decision = classify_window(closes, amounts)
    except (
        OSError,
        pl.exceptions.PolarsError,
        KeyError,
        ValueError,
        TypeError,
        ArithmeticError,
    ):
        return missing
    return dict(
        day=day,
        **decision,
        weekly=[
            [week[-1][0].isoformat(), value]
            for week, value in zip(weeks, closes, strict=True)
        ],
    )


def classify_window(closes, amounts):
    """Use identical weights and thresholds in the dashboard and prior-week evidence."""
    close = float(closes[-1])
    ma10 = fmean(closes[-10:])
    ma20 = fmean(closes[-20:])
    ma20_prev = fmean(closes[:-4])
    ratio = fmean(amounts[-4:]) / fmean(amounts[:-4])
    return4 = close / closes[-5] - 1
    if not isfinite(ratio) or not isfinite(return4):
        raise ValueError("invalid market ratio")
    state, reason = _classify(close, ma10, ma20, ma20_prev, closes[-5], ratio)
    return dict(
        state=state,
        close=close,
        ma10=ma10,
        ma20=ma20,
        ma20_prev=ma20_prev,
        return4=return4,
        volume_ratio=ratio,
        reason=reason,
    )
