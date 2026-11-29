from __future__ import annotations

import math
import re
from collections import deque
from dataclasses import asdict, dataclass
from datetime import date
from pathlib import Path
from typing import Literal

import polars as pl


@dataclass(frozen=True)
class MarketMetric:
    id: str
    label: str
    unit: str
    description: str
    op: Literal[">=", "<="] | None = None
    index_scoped: bool = False
    legacy: bool = False


METRICS = (
    MarketMetric("breadth_ad_line", "腾落线 A/D", "家", "逐日累计上涨家数减下跌家数；缺口后重新累计。"),
    MarketMetric("breadth_net_advances_20d", "20 日净腾落", "家", "连续 20 个有效交易日的上涨家数减下跌家数之和。", ">="),
    MarketMetric("breadth_trin", "阿姆氏指数 TRIN", "", "涨跌家数比除以涨跌组成交量比。单边市场或量缺失时无值。", "<="),
    MarketMetric("breadth_up_pct", "上涨占比", "%", "上涨家数占有效成交样本的百分比，分母包含平盘股。"),
    MarketMetric("breadth_median_return_pct", "个股涨跌幅中位数", "%", "将有效成交股票当日复权涨跌幅排序后取中位数，每只股票等权。"),
    MarketMetric("breadth_limit_down_pct", "收盘跌停占比", "%", "有有效跌停判定价的成交股票中，收盘价达到跌停价的比例；缺少判定价不计入分母，收盘跌停也不等于一定卖不掉。"),
    MarketMetric("breadth_above_ma20_pct", "MA20 上方占比", "%", "收盘价高于 MA20 的比例，仅统计均线有效的样本。", ">="),
    MarketMetric("breadth_net_advances_norm20_pct", "20 日归一化净腾落", "%", "20 日净上涨家数之和除以同期有效样本数之和。", ">="),
    MarketMetric("breadth_top20_amount_pct", "沪深股票成交额前 20 名占比", "%", "当日成交额前 20 只股票占沪深 A 股成交额的比例，非持仓集中度。"),
    MarketMetric("breadth_tech_relative_20d_pct", "科创芯片相对强弱（20 日）", "%", "科创芯片指数与沪深 300 指数之比的 20 日变化率。", ">=", legacy=True),
    MarketMetric("breadth_tech_top_warning", "科创芯片窄幅领涨预警", "", "指数距 60 日收盘高点不超过 2%，同时 20 日归一化净腾落低于 −5%。1 为触发，不是卖点。", legacy=True),
    MarketMetric("breadth_tech_weak_trend", "科创芯片趋势转弱", "", "连续两日低于自身 MA20，且当前 20 日相对强弱为负。1 为触发，设上限 0 可过滤新开仓。", "<=", legacy=True),
    MarketMetric("breadth_panic", "全市场恐慌观察", "", "MA20 上方占比不超过 15%，且 20 日归一化净腾落不超过 −10%。1 为触发，不是买点。"),
    MarketMetric("breadth_tech_repair", "科创芯片恐慌后修复", "", "过去 10 日出现过恐慌、当日已脱离恐慌，MA20 宽度较 5 日前上升至少 5 个百分点，且指数连续两日站上 MA10。1 为触发。", ">=", legacy=True),
)

INDEX_METRICS = (
    MarketMetric("index_relative_20d_pct", "指数相对强弱（20 日）", "%", "观察指数与比较基准的收盘价之比在 20 个交易日内的变化率。", ">=", index_scoped=True),
    MarketMetric("index_top_warning", "指数高位与全市场弱宽度", "", "观察指数距 60 日收盘高点不超过 2%，且全市场 20 日归一化净腾落低于 −5%。1 为触发。", index_scoped=True),
    MarketMetric("index_weak_trend", "指数趋势转弱", "", "观察指数连续两日低于自身 MA20，且当前 20 日相对强弱为负。1 为触发。", "<=", index_scoped=True),
    MarketMetric("index_repair", "恐慌后指数修复", "", "全市场近期出现恐慌，当前脱离恐慌且宽度较 5 日前回升至少 5 个百分点，同时观察指数连续两日站上 MA10。1 为触发。", ">=", index_scoped=True),
)
_INDEX_COLUMNS = {
    "breadth_tech_relative_20d_pct": "index_relative_20d_pct",
    "breadth_tech_top_warning": "index_top_warning",
    "breadth_tech_weak_trend": "index_weak_trend",
    "breadth_tech_repair": "index_repair",
}
_FILTER_METRICS = {metric.id: metric.op for metric in (*METRICS, *INDEX_METRICS) if metric.op is not None}
_SH_SZ_PATTERN = r"^\d{6}\.(SH|SZ)$"
TECH_INDEX = "000685.SH"
TECH_BENCHMARK = "000300.SH"
INDEX_HISTORY_SESSIONS = 60
_DAILY_SCHEMA = {
    "date": pl.Date,
    "breadth_sample_count": pl.UInt32,
    "breadth_net_advances": pl.Int64,
    "breadth_trin": pl.Float64,
    "breadth_up_pct": pl.Float64,
    "breadth_median_return_pct": pl.Float64,
    "breadth_return_p10": pl.Float64,
    "breadth_return_p90": pl.Float64,
    "breadth_amount": pl.Float64,
    "breadth_up_count": pl.Int64,
    "breadth_down_count": pl.Int64,
    "breadth_flat_count": pl.Int64,
    "breadth_ma_sample_count": pl.UInt32,
    "breadth_up_volume": pl.Float64,
    "breadth_down_volume": pl.Float64,
    "breadth_limit_down_sample_count": pl.UInt32,
    "breadth_limit_down_count": pl.UInt32,
    "breadth_limit_up_count": pl.UInt32,
    "breadth_limit_down_pct": pl.Float64,
    "breadth_above_ma20_pct": pl.Float64,
    "breadth_top20_amount_pct": pl.Float64,
}


def metric_definitions() -> list[dict]:
    return [asdict(metric) for metric in (*INDEX_METRICS, *METRICS)]


@dataclass(frozen=True)
class IndexPair:
    symbol: str
    benchmark: str

    def __post_init__(self) -> None:
        if any(not isinstance(code, str) or not re.fullmatch(r"[A-Z0-9]{1,16}\.[A-Z]{2,8}", code)
               for code in (self.symbol, self.benchmark)):
            raise ValueError("请选择带交易所后缀的观察指数和比较基准")
        if self.symbol == self.benchmark:
            raise ValueError("观察指数和比较基准须不同")


@dataclass(frozen=True)
class MarketCondition:
    metric_id: str
    op: str
    threshold: float
    pair: IndexPair | None = None


def parse_market_conditions(value: object) -> list[MarketCondition]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError("市场指标条件必须是数组")
    conditions = []
    for item in value:
        if not isinstance(item, dict):
            raise ValueError("市场指标条件格式无效")
        metric_id, op, threshold = item.get("metric_id"), item.get("op"), item.get("threshold")
        if not isinstance(metric_id, str) or metric_id not in _FILTER_METRICS or _FILTER_METRICS[metric_id] != op:
            raise ValueError("市场指标或比较方向无效")
        if isinstance(threshold, bool) or not isinstance(threshold, (int, float)):
            raise ValueError("市场指标阈值必须是有限数值")
        try:
            number = float(threshold)
        except OverflowError as exc:
            raise ValueError("市场指标阈值必须是有限数值") from exc
        if not math.isfinite(number):
            raise ValueError("市场指标阈值必须是有限数值")
        pair = None
        if metric_id in _INDEX_COLUMNS.values():
            pair = IndexPair(item.get("index_symbol"), item.get("benchmark_symbol"))
        elif "index_symbol" in item or "benchmark_symbol" in item:
            raise ValueError("该市场指标使用固定范围，不能指定指数或基准")
        conditions.append(MarketCondition(metric_id, op, number, pair))
    return conditions


def aggregate_daily(frame: pl.DataFrame) -> pl.DataFrame:
    """Aggregate only rows from the stock (not ETF or index) data path."""
    if not {"date", "symbol", "change_pct", "volume"}.issubset(frame.columns):
        return pl.DataFrame(schema=_DAILY_SCHEMA)
    returns = pl.col("change_pct")
    volume = pl.col("volume")
    traded = volume.is_finite() & (volume > 0)
    up = returns > 0
    down = returns < 0
    valid = returns.is_finite() & traded
    has_ma = {"close", "ma20"}.issubset(frame.columns)
    close, ma20 = pl.col("close"), pl.col("ma20")
    valid_ma = valid & close.is_finite() & (close > 0) & ma20.is_finite() & (ma20 > 0)
    if {"raw_close", "limit_down_price"}.issubset(frame.columns):
        raw_close = pl.col("raw_close")
        limit_price = pl.col("limit_down_price")
        limit_sample = traded & raw_close.is_finite() & (raw_close > 0) & limit_price.is_finite() & (limit_price > 0)
        limit_count = pl.when(limit_sample.any()).then(limit_sample.sum().cast(pl.UInt32))
        limit_hits = pl.when(limit_sample.any()).then((limit_sample & (raw_close <= limit_price)).sum().cast(pl.UInt32))
        limit_share = 100 * limit_hits / limit_count
    else:
        limit_count = pl.lit(None, dtype=pl.UInt32)
        limit_hits = pl.lit(None, dtype=pl.UInt32)
        limit_share = pl.lit(None, dtype=pl.Float64)
    limit_up_hits = pl.lit(None, dtype=pl.UInt32)
    if {"raw_close", "limit_up_price"}.issubset(frame.columns):
        raw_close, upper_price = pl.col("raw_close"), pl.col("limit_up_price")
        eligible = traded & raw_close.is_finite() & (raw_close > 0) & upper_price.is_finite() & (upper_price > 0)
        limit_up_hits = pl.when(eligible.any()).then((eligible & (raw_close >= upper_price)).sum().cast(pl.UInt32))
    amount = pl.col("amount")
    valid_amount = traded & amount.is_finite() & (amount > 0)
    concentration = pl.when((traded.sum() >= 20) & (valid_amount.sum() == traded.sum())).then(
        100 * amount.filter(valid_amount).top_k(20).sum() / amount.filter(valid_amount).sum()
    ) if "amount" in frame.columns else pl.lit(None, dtype=pl.Float64)
    daily = (
        frame.filter(pl.col("symbol").str.contains(_SH_SZ_PATTERN))
        .group_by("date")
        .agg(
            valid.sum().alias("breadth_sample_count"),
            (valid & up).sum().cast(pl.Int64).alias("up"),
            (valid & down).sum().cast(pl.Int64).alias("down"),
            (100 * returns.filter(valid).median()).alias("breadth_median_return_pct"),
            (100 * returns.filter(valid).quantile(0.1, interpolation="linear")).alias("breadth_return_p10"),
            (100 * returns.filter(valid).quantile(0.9, interpolation="linear")).alias("breadth_return_p90"),
            (pl.when((traded.sum() > 0) & (valid_amount.sum() == traded.sum())).then(amount.filter(traded).sum())
             if "amount" in frame.columns else pl.lit(None, dtype=pl.Float64)).alias("breadth_amount"),
            limit_count.alias("breadth_limit_down_sample_count"),
            limit_hits.alias("breadth_limit_down_count"),
            limit_up_hits.alias("breadth_limit_up_count"),
            limit_share.alias("breadth_limit_down_pct"),
            volume.filter(valid & up).sum().alias("up_volume"),
            volume.filter(valid & down).sum().alias("down_volume"),
            (returns.is_finite() & (up | down) & (~volume.is_finite() | (volume < 0)).fill_null(True))
            .any().alias("missing_volume"),
            (valid_ma & ((close - ma20) > ma20 * 1e-12)).sum().alias("above_ma") if has_ma else pl.lit(0).alias("above_ma"),
            valid_ma.sum().alias("ma_sample") if has_ma else pl.lit(0).alias("ma_sample"),
            concentration.alias("breadth_top20_amount_pct"),
        )
        .filter(pl.col("breadth_sample_count") > 0)
    )
    return daily.with_columns(
        pl.col("up").alias("breadth_up_count"), pl.col("down").alias("breadth_down_count"),
        (pl.col("breadth_sample_count") - pl.col("up") - pl.col("down")).alias("breadth_flat_count"),
        pl.col("ma_sample").cast(pl.UInt32).alias("breadth_ma_sample_count"),
        pl.when(~pl.col("missing_volume")).then(pl.col("up_volume").cast(pl.Float64)).alias("breadth_up_volume"),
        pl.when(~pl.col("missing_volume")).then(pl.col("down_volume").cast(pl.Float64)).alias("breadth_down_volume"),
        (pl.col("up") - pl.col("down")).alias("breadth_net_advances"),
        (100 * pl.col("up") / pl.col("breadth_sample_count")).alias("breadth_up_pct"),
        pl.when(pl.col("ma_sample") > 0)
        .then(100 * pl.col("above_ma") / pl.col("ma_sample")).alias("breadth_above_ma20_pct"),
        pl.when(
            (pl.col("down") > 0) & (pl.col("up_volume") > 0) & (pl.col("down_volume") > 0)
            & ~pl.col("missing_volume")
        ).then((pl.col("up") / pl.col("down")) / (pl.col("up_volume") / pl.col("down_volume"))).alias("breadth_trin"),
    ).select(list(_DAILY_SCHEMA))


def market_trading_dates(data_dir: Path) -> list[date]:
    dates = set()
    for directory in ("kline_daily", "kline_daily_enriched", "kline_index_daily"):
        for partition in (data_dir / directory).glob("date=*"):
            if any(partition.glob("*.parquet")):
                try:
                    dates.add(date.fromisoformat(partition.name.removeprefix("date=")))
                except ValueError:
                    continue
    return sorted(dates)


def with_breadth_history(frame: pl.DataFrame, market_dates: list[date]) -> pl.DataFrame:
    if frame.is_empty() or "breadth_net_advances" not in frame.columns:
        return frame
    frame = frame.sort("date")
    observed = {day: (net, count) for day, net, count in frame.select(
        "date", "breadth_net_advances", "breadth_sample_count",
    ).iter_rows()}
    derived = {}
    advances = deque(maxlen=20)
    counts = deque(maxlen=20)
    cumulative = 0
    sessions = sorted(set(market_dates).union(observed))
    for day in sessions:
        value, count = observed.get(day, (None, None))
        if value is None or not count:
            cumulative = 0
            advances.clear()
            counts.clear()
            derived[day] = (None, None, None, False)
        else:
            segment_start = not advances
            cumulative += value
            advances.append(value)
            counts.append(count)
            net20 = sum(advances) if len(advances) == 20 else None
            derived[day] = (cumulative, net20, 100.0 * net20 / sum(counts) if net20 is not None else None, segment_start)
    dates = frame["date"].to_list()
    if "breadth_amount" in frame.columns:
        amounts = pl.DataFrame({"date": sessions}).join(frame.select("date", "breadth_amount"), on="date", how="left").sort("date")
        typical = pl.col("breadth_amount").shift(1).rolling_median(20, min_samples=20)
        rank = pl.col("breadth_amount").rolling_rank(121, min_samples=121)
        relative = amounts.select("date", pl.when(typical > 0).then(pl.col("breadth_amount") / typical).alias("breadth_relative_amount"),
                                  ((rank - 1) * (100 / 120)).alias("breadth_amount_rank120"))
        frame = frame.drop("breadth_relative_amount", "breadth_amount_rank120", strict=False).join(relative, on="date", how="left", maintain_order="left")
    frame = frame.with_columns(
        pl.Series("breadth_ad_line", [derived[day][0] for day in dates], dtype=pl.Int64),
        pl.Series("breadth_net_advances_20d", [derived[day][1] for day in dates], dtype=pl.Int64),
        pl.Series("breadth_net_advances_norm20_pct", [derived[day][2] for day in dates], dtype=pl.Float64),
        pl.Series("breadth_segment_start", [derived[day][3] for day in dates], dtype=pl.Boolean),
    )
    if "breadth_above_ma20_pct" not in frame.columns:
        return frame
    return _with_timing_signals(frame, sessions)


def index_observations(sessions: list[date], target: pl.DataFrame, benchmark: pl.DataFrame) -> pl.DataFrame:
    frame = pl.DataFrame({"date": sorted(set(sessions))}, schema={"date": pl.Date})
    for bars, name in ((target, "target"), (benchmark, "benchmark")):
        if bars.is_empty():
            frame = frame.with_columns(pl.lit(None, dtype=pl.Float64).alias(name))
        else:
            price = pl.col("close")
            frame = frame.join(bars.select("date", pl.when(price.is_finite() & (price > 0)).then(price).alias(name)),
                               on="date", how="left", validate="1:1")
    frame = frame.sort("date")
    close = pl.col("target")
    relative = close / pl.col("benchmark")
    below_ma20 = close < close.rolling_mean(20) * (1 - 1e-12)
    above_ma10 = close > close.rolling_mean(10) * (1 + 1e-12)
    return frame.select(
        "date",
        pl.when(relative.is_not_null().cast(pl.Int8).rolling_sum(21) == 21)
        .then(100 * (relative / relative.shift(20) - 1)).alias("breadth_tech_relative_20d_pct"),
        (close >= .98 * close.rolling_max(INDEX_HISTORY_SESSIONS)).alias("breadth_tech_near_high"),
        (below_ma20.cast(pl.Int8).rolling_sum(2) == 2).alias("breadth_tech_below_ma20_twice"),
        (above_ma10.cast(pl.Int8).rolling_sum(2) == 2).alias("breadth_tech_above_ma10_twice"),
    )


def _with_timing_signals(frame: pl.DataFrame, sessions: list[date]) -> pl.DataFrame:
    width = pl.col("breadth_above_ma20_pct")
    net20 = pl.col("breadth_net_advances_norm20_pct")
    panic = pl.when(width.is_not_null() & net20.is_not_null()).then((width <= 15) & (net20 <= -10)).cast(pl.Int8)
    frame = frame.with_columns(panic.alias("breadth_panic"))
    return _with_index_signals(frame, sessions)


def scoped_index_metrics(breadth: pl.DataFrame, observations: pl.DataFrame, sessions: list[date]) -> pl.DataFrame:
    fields = ("breadth_sample_count", "breadth_above_ma20_pct", "breadth_net_advances_norm20_pct")
    frame = breadth.select("date", *(pl.col(name) if name in breadth.columns else pl.lit(None).alias(name) for name in fields))
    frame = frame.join(observations, on="date", how="left")
    return _with_timing_signals(frame, sessions).select("date", *_INDEX_COLUMNS).rename(_INDEX_COLUMNS).sort("date")


def _with_index_signals(frame: pl.DataFrame, sessions: list[date]) -> pl.DataFrame:
    if "breadth_tech_near_high" not in frame.columns:
        return frame
    on_axis = pl.DataFrame({"date": sessions}, schema={"date": pl.Date}).join(frame, on="date", how="left").sort("date")
    near_high = pl.col("breadth_tech_near_high")
    weak_price = pl.col("breadth_tech_below_ma20_twice")
    relative = pl.col("breadth_tech_relative_20d_pct")
    rising_price = pl.col("breadth_tech_above_ma10_twice")
    current_panic = pl.col("breadth_panic")
    recent_panic = current_panic.shift(1).rolling_max(10)
    width = pl.col("breadth_above_ma20_pct")
    net20 = pl.col("breadth_net_advances_norm20_pct")
    width_change = width - width.shift(5)
    signals = on_axis.select(
        "date",
        pl.when(near_high.is_not_null() & net20.is_not_null())
        .then(near_high & (net20 < -5)).cast(pl.Int8).alias("breadth_tech_top_warning"),
        pl.when(weak_price.is_not_null() & relative.is_not_null() & pl.col("breadth_sample_count").is_not_null())
        .then(weak_price & (relative < 0)).cast(pl.Int8).alias("breadth_tech_weak_trend"),
        pl.when(pl.all_horizontal(current_panic.is_not_null(), recent_panic.is_not_null(),
                                  width_change.is_not_null(), rising_price.is_not_null()))
        .then((current_panic == 0) & (recent_panic == 1) & (width_change >= 5) & rising_price)
        .cast(pl.Int8).alias("breadth_tech_repair"),
    )
    return frame.drop([col for col in signals.columns[1:] if col in frame.columns]).join(signals, on="date", how="left")
