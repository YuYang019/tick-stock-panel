"""Read-only comparison of market observation rules with a fixed ETF momentum strategy."""

from __future__ import annotations

import argparse
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import duckdb
import polars as pl

from app.backtest.engine import BacktestEngine, MatcherConfig
from app.backtest.regime_alignment import build_regime_filter_mask
from app.indicators.pipeline import compute_indicators
from app.parquet import scan_enriched_parquet
from app.services.daily_readiness import ready_stock_dates
from app.services.market_breadth import (
    INDEX_HISTORY_SESSIONS,
    TECH_BENCHMARK,
    TECH_INDEX,
    aggregate_daily,
    index_observations,
    market_trading_dates,
    with_breadth_history,
)
from app.tickflow.repository import KlineRepository

ETFS = ("159995.SZ", "512760.SH", "588000.SH", "588200.SH")
WEAK = "breadth_tech_weak_trend"
REPAIR = "breadth_tech_repair"
CONCENTRATION = "breadth_top20_amount_pct"


def market_history(repo: KlineRepository, sessions: list[date]) -> pl.DataFrame:
    start, end = sessions[0], sessions[-1]
    stock = scan_enriched_parquet(repo.store.data_dir / "kline_daily_enriched" / "date=*" / "*.parquet").filter(
        pl.col("date").is_between(start, end),
    ).select("date", "symbol", "close", "volume", "amount").collect()
    ready = ready_stock_dates(repo.store.data_dir, sessions)
    stock = compute_indicators(stock.filter(pl.col("date").is_in(ready)), needed={"change_pct", "ma20"})
    breadth = aggregate_daily(stock)
    indices = [repo.get_index_daily(symbol, start, end, columns=["date", "close"])
               for symbol in (TECH_INDEX, TECH_BENCHMARK)]
    return with_breadth_history(breadth.join(index_observations(sessions, *indices), on="date", how="left"), sessions)


def etf_panel(repo: KlineRepository, sessions: list[date]) -> pl.DataFrame:
    columns = ["symbol", "date", "open", "high", "low", "close", "raw_close", "volume"]
    frames = [repo.get_etf_daily(symbol, sessions[0], sessions[-1], columns=columns) for symbol in ETFS]
    for symbol, frame in zip(ETFS, frames, strict=True):
        if (frame.is_empty() or set(frame["date"].to_list()) != set(sessions) or frame.height != len(sessions)
            or not frame.select(pl.all_horizontal(
                [pl.col(col).is_finite() & (pl.col(col) > 0) for col in columns[2:]],
            ).fill_null(False).all()).item()):
            raise ValueError(f"{symbol} lacks complete, tradable daily coverage")
    panel = pl.concat(frames).sort(["symbol", "date"])
    return panel.with_columns((pl.col("close") / pl.col("close").shift(20).over("symbol") - 1).alias("score"))


def change_in_window(curve: list[dict], start: date, end: date) -> float | None:
    before = [row["value"] for row in curve if date.fromisoformat(str(row["date"])) < start]
    values = [row["value"] for row in curve if start <= date.fromisoformat(str(row["date"])) <= end]
    if not values:
        return None
    return values[-1] / (before[-1] if before else curve[0]["value"]) - 1


def run(data_dir: Path, end: date, start: date | None, hold_days: int) -> None:
    sessions = [day for day in market_trading_dates(data_dir) if day <= end]
    if len(sessions) < INDEX_HISTORY_SESSIONS + 2:
        raise ValueError("Need at least 60 warmup sessions and 2 evaluation sessions")
    begin = start or sessions[INDEX_HISTORY_SESSIONS]
    if begin < sessions[INDEX_HISTORY_SESSIONS] or sessions[-1] <= begin or hold_days < 1:
        raise ValueError("Start must follow a 60-session warmup and precede the end")

    with duckdb.connect() as database:
        repo = KlineRepository(SimpleNamespace(data_dir=data_dir, db=database))
        history = market_history(repo, sessions)
        if history.filter(pl.col("date") >= begin).select(pl.col(WEAK, REPAIR).is_null().any()).row(0) != (False, False):
            raise ValueError("Observation coverage is incomplete in the evaluation window")
        panel = etf_panel(repo, sessions).filter(pl.col("date") >= begin)
        regime = {row["date"]: row for row in history.iter_rows(named=True)}
        labels = tuple(map(str, sessions))
        weak_pass = build_regime_filter_mask(
            labels, {"market_conditions": [{"metric_id": WEAK, "op": "<=", "threshold": 0}]},
            regime, required_start=begin, market_dates=sessions, entry_fill="open_t+1",
        )
        repair_pass = build_regime_filter_mask(
            labels, {"market_conditions": [{"metric_id": REPAIR, "op": ">=", "threshold": 1}]},
            regime, required_start=begin, market_dates=sessions, entry_fill="open_t+1",
        )
        concentration = history.select("date", (
            pl.col(CONCENTRATION) > pl.col(CONCENTRATION).shift(1).rolling_quantile(.8, window_size=60)
        ).alias("concentrated"))
        panel = panel.join(pl.DataFrame({"date": sessions, "allow_weak": weak_pass, "repair": repair_pass}), on="date")
        panel = panel.join(concentration, on="date").sort(["symbol", "date"])
        variants = (
            ("baseline", pl.lit(True), pl.lit(False)),
            ("weak_entry", pl.col("allow_weak"), pl.lit(False)),
            ("repair_entry", pl.col("repair"), pl.lit(False)),
            ("both_entry", pl.col("repair") & pl.col("allow_weak"), pl.lit(False)),
            ("weak_entry_exit", pl.col("allow_weak"), ~pl.col("allow_weak")),
            ("weak_and_concentrated_entry", pl.col("allow_weak") | ~pl.col("concentrated"), pl.lit(False)),
        )
        engine = BacktestEngine(repo)
        config = MatcherConfig(
            entry_fill="open_t+1", exit_fill="open_t+1", asset_type="etf", max_positions=1,
            max_hold_days=hold_days, commission_pct=.0002, slippage_bps=5, stamp_tax_pct=0,
        )
        evaluation_days = [day for day in sessions if day >= begin]
        print(f"Evaluation: {evaluation_days[0]} to {sessions[-1]}; {len(evaluation_days)} sessions; hold={hold_days}")
        print("variant,total_return,max_drawdown,closed_trades,june_return,post_june_return")
        for name, entry, exit_signal in variants:
            decisions = panel.select((entry & (pl.col("score") > 0)).fill_null(False).alias("entry"), exit_signal.alias("exit"))
            result = engine.simulate_portfolio(panel, decisions["entry"], decisions["exit"], config)
            curve = result.equity_curve or [{"date": day, "value": config.initial_capital} for day in evaluation_days]
            june = change_in_window(curve, date(2026, 6, 1), date(2026, 6, 30))
            post_june = change_in_window(curve, date(2026, 7, 1), end)
            print(f"{name},{result.stats.get('total_return', 0.)},{result.stats.get('max_drawdown', 0.)},"
                  f"{len(result.trades)},{june},{post_june}")
            if name == "repair_entry":
                for trade in result.trades:
                    print(f"repair_trade,{trade.symbol},{trade.entry_date},{trade.exit_date},{trade.pnl_pct}")
        interesting = ("breadth_tech_top_warning", WEAK, "breadth_panic", REPAIR)
        actual = history.filter(pl.col("date") >= begin)
        for metric in interesting:
            for period, predicate in (("through_june", pl.col("date") <= date(2026, 6, 30)),
                                      ("post_june", pl.col("date") > date(2026, 6, 30))):
                hits = actual.filter(predicate & (pl.col(metric) == 1))["date"]
                print(f"{metric},{period},n={len(hits)},first={hits.min()},last={hits.max()}")
        repairs = actual.filter(pl.col(REPAIR) == 1)
        print("repair_dates=" + ",".join(map(str, repairs["date"])))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--end", type=date.fromisoformat, required=True)
    parser.add_argument("--start", type=date.fromisoformat)
    parser.add_argument("--hold-days", type=int, default=10)
    args = parser.parse_args()
    run(args.data_dir.resolve(), args.end, args.start, args.hold_days)


if __name__ == "__main__":
    main()
