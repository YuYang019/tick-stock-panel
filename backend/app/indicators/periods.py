"""Weekly and monthly chart bars derived from adjusted daily OHLCVA."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Literal

import polars as pl

from app.indicators.pipeline import compute_indicators
from app.indicators.tdx.service import rows_to_frame

ChartPeriod = Literal["1w", "1mo"]
MARKET_HISTORY_START = date(1990, 1, 1)
BUILTIN_WARMUP_BARS = 120
_BUILTIN_COLUMNS = {
    "ma5", "ma10", "ma20", "ma30", "ma60", "ma120", "macd_dif", "macd_dea", "macd_hist",
    "rsi_6", "rsi_14", "rsi_24", "kdj_k", "kdj_d", "kdj_j", "boll_upper", "boll_lower",
}


def period_start(day: date, timeframe: ChartPeriod) -> date:
    return day - timedelta(days=day.weekday()) if timeframe == "1w" else day.replace(day=1)


def warmup_start(start: date, timeframe: ChartPeriod, bars: int) -> date:
    calendar_days = bars * (8 if timeframe == "1w" else 32)
    days = min(calendar_days, max(0, (start - MARKET_HISTORY_START).days))
    return period_start(start - timedelta(days=days), timeframe)


def aggregate_rows(symbol: str, rows: list[dict], timeframe: ChartPeriod, end: date) -> pl.DataFrame:
    prices = ("open", "high", "low", "close")
    frame = rows_to_frame(symbol, rows).with_columns(pl.col("date").str.to_date(strict=False)).filter(
        (pl.col("date") <= end)
        & pl.all_horizontal(pl.col(column).is_finite() & (pl.col(column) > 0) for column in prices)
    )
    return (
        frame.group_by(pl.col("date").dt.truncate(timeframe).alias("period"), maintain_order=True)
        .agg(
            pl.col("symbol").first(),
            pl.col("date").last().cast(pl.String),
            pl.col("open").first(),
            pl.col("high").max(),
            pl.col("low").min(),
            pl.col("close").last(),
            *(
                pl.when(pl.col(column).is_finite().fill_null(False).all()).then(pl.col(column).sum()).alias(column)
                for column in ("volume", "amount")
            ),
        )
        .drop("period")
    )


def chart_rows(frame: pl.DataFrame, start: date) -> list[dict]:
    computed = compute_indicators(frame, needed=_BUILTIN_COLUMNS, assume_sorted=True)
    return computed.filter(pl.col("date") >= start.isoformat()).to_dicts()
