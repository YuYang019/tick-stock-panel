"""Counterfactual exit policies, replayed on the same MA120 signal dates."""

import argparse
import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import polars as pl

from ma120_rotation import (
    BacktestEngine,
    BroadBreakout,
    DataStore,
    KlineRepository,
    MatcherConfig,
    MatrixStrategyPipeline,
    StrategyBacktestService,
    build_market_matrix_from_signals,
    load_market,
    matrix_feature,
    valid_shift,
    week_ends,
)


def confirmation(days, cols, close, trades, threshold):
    """First stop observed at close during each live position; next bar executes."""
    events = set()
    for tr in trades:
        a = days[tr["entry_date"]]
        b = days[tr["exit_date"]]
        j = cols[tr["symbol"]]
        # Exclude the exit day, but keep the last trigger even when the exit was already scheduled.
        hit = np.flatnonzero(close[a:b, j] <= tr["entry_price"] * (1 - threshold))
        if len(hit):
            events.add((int(a + hit[0]), j))
    return events


def solve(engine, m, sig, mask, base, stop, hold, close_stop=False):
    config = MatcherConfig(
        matching="open_t+1",
        entry_fill="open_t+1",
        exit_fill="open_t+1",
        commission_pct=0.0002,
        stamp_tax_pct=0.0005,
        slippage_bps=5.0,
        stop_loss_pct=None if close_stop or stop == 0 else -stop,
        max_hold_days=hold,
        max_positions=10,
        initial_capital=1e6,
    )
    days = {d[:10]: i for i, d in enumerate(m.timestamp_labels)}
    cols = {s: i for i, s in enumerate(m.symbols)}
    codes = np.where(mask, 0, -1).astype(np.int16)
    mask.setflags(write=False)
    codes.setflags(write=False)
    events = set()
    # The engine accepts a date-by-symbol exit mask. Rebuild after changes in
    # fills until every stop belongs to the actual live trade that created it.
    for _ in range(32):
        exits = base.astype(np.uint8)
        labels = np.where(exits, 0, -1).astype(np.int16)
        for i, j in events:
            if not exits[i, j]:
                exits[i, j] = 1
                labels[i, j] = 1
        exits.setflags(write=False)
        labels.setflags(write=False)
        x = replace(
            sig,
            entry=mask,
            entry_signal_code=codes,
            exit=exits,
            exit_signal_code=labels,
            exit_signal_ids=("technical", "close_stop"),
        )
        matrix = build_market_matrix_from_signals(
            m, x, entry_delay_bars=1, exit_delay_bars=1
        )
        result = engine.simulate_market_matrix(matrix, config)
        del matrix, x, exits, labels
        if result.stats.get("error"):
            raise ValueError(result.stats["error"])
        trades = [StrategyBacktestService._trade_to_dict(t) for t in result.trades]
        if not close_stop:
            break
        updated = confirmation(days, cols, m.close, trades, stop)
        if updated == events:
            break
        events = updated
    else:
        raise ValueError("收盘止损信号尚未与持仓一致")
    return dict(count=int(mask.sum()), trades=trades, curve=result.equity_curve)


def week_rules(close,low,days):
    """Evaluate only completed exchange weeks; respect holiday-shortened weeks."""
    ends=week_ends(days)
    c=close[ends].astype(float)
    weekly_low=np.fmin.reduceat(low, np.r_[0,ends[:-1]+1],axis=0)
    below=np.zeros_like(c,dtype=bool)
    below[9:]=c[9:]<np.lib.stride_tricks.sliding_window_view(c,10,axis=0).mean(axis=-1)
    two=below.copy()
    two[1:] &= below[:-1]
    floor=np.zeros_like(below)
    floor[4:]=c[4:]<np.lib.stride_tricks.sliding_window_view(weekly_low[:-1],4,axis=0).min(axis=-1)
    out={}
    for key,hits in [("w10",below),("w10x2",two),("wlow4",floor)]:
        signal=np.zeros_like(close,dtype=np.uint8)
        signal[ends]=hits
        out[key]=signal
    return out


def cases(weekly_only=False):
    for key in ("w10","w10x2","wlow4"):
        for stop in (0,.06):
            yield key,stop,120,False
    if weekly_only:
        return
    for hold in (20, 60, 120):
        for ma in ("both", "none"):
            for stop in (0.06, 0):
                yield ma, stop, hold, False
    for stop in (0.04, 0.08, 0.10, 0.12):
        yield "both", stop, 20, False
    for hold in (20, 120):
        for ma in ("ma120", "two"):
            for stop in (0.06, 0):
                yield ma, stop, hold, False
    for ma, hold in [("both", 20), ("none", 20), ("none", 120), ("two", 120)]:
        yield ma, 0.06, hold, True


def subset(m, sig, folder):
    df = pl.read_csv(folder / "signals.csv").filter(
        pl.col("weekly") & pl.col("rotation")
    )
    mask = np.zeros(m.shape, dtype=np.uint8)
    for row in df.iter_rows(named=True):
        t, j = row["i"], row["j"]
        if (
            m.symbols[j] != row["symbol"]
            or m.timestamp_labels[t][:10] != row["day"]
            or not sig.entry[t, j]
        ):
            raise ValueError("请用同一份行情重建候选")
        mask[t, j] = 1
    return mask


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("replay", type=Path)
    p.add_argument("--weekly-only",action="store_true")
    args = p.parse_args()
    m, sig, cfg = load_market(args.data)
    broad = MatrixStrategyPipeline().run(BroadBreakout(sig), m, {}, cfg)
    line = matrix_feature(m, "ma120")
    below = m.close < line
    prev = valid_shift(m.close)
    last = valid_shift(line)
    rules = {
        "both": sig.exit,
        "none": np.zeros(m.shape, dtype=np.uint8),
        "ma120": below & (prev >= last),
        "two": below & (prev < last),
    }
    rules.update(week_rules(m.close,m.low,[s[:10] for s in m.timestamp_labels]))
    ds = DataStore(args.data, defer_database=True)
    try:
        engine = BacktestEngine(KlineRepository(ds))
        for tag, s, mask in [
            ("original", sig, sig.entry),
            ("expanded", broad, subset(m, broad, args.replay / "broad")),
            ("strict", sig, subset(m, sig, args.replay)),
        ]:
            root = args.replay / "exits" / tag
            root.mkdir(exist_ok=True, parents=True)
            for ma, stop, hold, close in cases(args.weekly_only):
                key = f"{ma}_{'close' if close else 'hard'}{round(stop * 100)}_{hold}"
                result = solve(engine, m, s, mask, rules[ma], stop, hold, close)
                (root / f"{key}.json").write_text(
                    json.dumps(result, ensure_ascii=False, default=str)
                )
                print(
                    tag,
                    key,
                    len(result["trades"]),
                    result["curve"][-1]["value"],
                    flush=True,
                )
    finally:
        ds.close()


if __name__ == "__main__":
    main()
