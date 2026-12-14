"""Replay MA120 entries with lagged weekly RS and daily historical sector membership."""

import argparse
import json
from dataclasses import replace
from datetime import date
from pathlib import Path
import sys

import numpy as np
import polars as pl

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.backtest.engine import BacktestEngine, MatcherConfig  # noqa: E402
from app.backtest.matrix import (  # noqa: E402
    MatrixPipelineConfig,
    MatrixStrategyPipeline,
    load_market_data_matrix_from_parquet,
    build_market_matrix_from_signals,
    valid_shift,
    matrix_feature,
    make_signal_matrix,
)
from app.backtest.strategy import StrategyBacktestService  # noqa: E402
from app.factors.relative_strength import load_benchmark  # noqa: E402
from app.repository import DataStore, KlineRepository  # noqa: E402
from app.strategy.engine import StrategyEngine  # noqa: E402


def divergence(close, benchmark, n=6, tolerance=0.0):
    """Price lows on completed weekly closes. Compare RS on those same dates."""
    c = close[-2 * n :]
    b = benchmark[-2 * n :]
    if len(c) < 2 * n or not np.all(np.isfinite(c + b) & (c > 0) & (b > 0)):
        return None
    first = np.argmin(c[:n])
    last = n + np.argmin(c[n:])
    return bool(
        last - first >= 2
        and c[last] <= c[first] * (1 + tolerance)
        and c[last] / b[last] > c[first] / b[first]
    )


def early_high(prices, benchmark):
    if len(prices) < 80 or not np.all(np.isfinite(prices[-80:] + benchmark[-80:])):
        return None
    line = prices[-80:] / benchmark[-80:]
    windows = np.lib.stride_tricks.sliding_window_view(line, 61)
    return bool(np.any(windows[:, -1] > windows[:, :-1].max(axis=1)))


def peer_stats(r, money, sector, count):
    valid = (sector > 0) & np.isfinite(r) & np.isfinite(money) & (money > 0)
    codes = sector[valid]
    return (
        np.bincount(codes, weights=r[valid], minlength=count),
        np.bincount(codes, minlength=count),
        np.bincount(codes, weights=money[valid], minlength=count),
    )


def load_market(data):
    strategy = StrategyEngine._load_file(
        ROOT / "examples/strategies/custom_ma120_reversal.py"
    )
    fields = StrategyEngine._matrix_field_columns(strategy) | {"amount", "raw_close"}
    m = load_market_data_matrix_from_parquet(
        data / "kline_daily_enriched",
        date(2016, 12, 13),
        date(2026, 12, 11),
        field_columns=fields,
        instruments=pl.read_parquet(data / "instruments/instruments.parquet"),
    )
    cfg = MatrixPipelineConfig(
        basic_filter=strategy.basic_filter,
        scoring=strategy.meta["scoring"],
        order_by="score",
        descending=True,
    )
    sig = MatrixStrategyPipeline().run(strategy.matrix_strategy, m, {}, cfg)
    return m, sig, cfg


class BroadBreakout:
    """Keep MA120 compression, trigger and exits. Remove the double-bottom and 60-day history tests."""

    def __init__(self, sig):
        self.sig = sig

    def compute_signals(self, m, params):
        line = matrix_feature(m, "ma120")
        prev = valid_shift(m.close)
        old = valid_shift(line)
        candidate = (
            (prev < old)
            & (prev >= old * 0.95)
            & (line >= valid_shift(line, 5) * 0.99)
            & (m.close >= line * 1.01)
            & (m.close >= prev * 1.04)
            & (m.high > m.low)
            & (matrix_feature(m, "close_position") >= 0.7)
            & np.isfinite(m.volume)
        )
        entry = np.zeros(m.shape, dtype=np.uint8)
        bars = m.valid_bars
        for t, j in zip(*np.nonzero(candidate), strict=True):
            idx = bars.rows[bars.offsets[j] : bars.offsets[j + 1]]
            stop = np.searchsorted(idx, t)
            if stop < 179:
                continue
            v = m.volume[idx[stop - 20 : stop], j]
            if np.all(v > 0) and m.volume[t, j] >= 1.8 * v.mean(dtype=np.float64):
                entry[t, j] = 1
        return make_signal_matrix(
            m.shape,
            entry=entry,
            exit=self.sig.exit,
            entry_signal_code=np.where(entry, 0, -1).astype(np.int16),
            exit_signal_code=self.sig.exit_signal_code,
            entry_signal_ids=self.sig.entry_signal_ids,
            exit_signal_ids=self.sig.exit_signal_ids,
        )


def simulate(engine, m, sig, entry, horizon=None):
    selected = replace(
        sig,
        entry=entry.astype(np.uint8),
        entry_signal_code=np.where(entry, sig.entry_signal_code, -1).astype(np.int16),
    )
    if horizon:
        exits = np.zeros_like(sig.exit)
        labels = np.full_like(sig.exit_signal_code, -1)
        exits.setflags(write=False)
        labels.setflags(write=False)
        selected = replace(selected, exit=exits, exit_signal_code=labels)
    selected.entry.setflags(write=False)
    selected.entry_signal_code.setflags(write=False)
    matrix = build_market_matrix_from_signals(
        m, selected, entry_delay_bars=1, exit_delay_bars=1
    )
    config = MatcherConfig(
        matching="open_t+1",
        entry_fill="open_t+1",
        exit_fill="open_t+1",
        commission_pct=0.0002,
        stamp_tax_pct=0.0005,
        slippage_bps=5.0,
        stop_loss_pct=None if horizon else -0.06,
        max_hold_days=horizon or 20,
        max_positions=10,
        initial_capital=1e6,
    )
    result = engine.simulate_market_matrix(matrix, config)
    if result.stats.get("error"):
        raise ValueError(result.stats["error"])
    trades = [StrategyBacktestService._trade_to_dict(t) for t in result.trades]
    return trades, result.equity_curve


def sector_matrix(root, days, symbols):
    manifest = json.loads((root / "current.json").read_text())
    files = [
        root / "objects" / (r["sha256"] + ".parquet")
        for k, r in manifest["files"].items()
        if k.startswith("features/")
    ]
    ids = np.zeros((len(days), len(symbols)), np.int16)
    codes = {"": 0}
    sym = pl.DataFrame(dict(ts_code=symbols)).with_row_index("j")
    cal = pl.DataFrame(
        dict(trade_date=[d.replace("-", "") for d in days])
    ).with_row_index("i")
    for f in sorted(files):
        df = (
            pl.read_parquet(
                f, columns=["trade_date", "ts_code", "listed", "is_st", "l1_code"]
            )
            .filter(
                pl.col("listed") & ~pl.col("is_st") & pl.col("l1_code").is_not_null()
            )
            .join(cal, on="trade_date")
            .join(sym, on="ts_code")
        )
        for code in sorted(df["l1_code"].unique()):
            codes.setdefault(code, len(codes))
        ids[df["i"].to_numpy(), df["j"].to_numpy()] = (
            df["l1_code"].replace_strict(codes, return_dtype=pl.Int16).to_numpy()
        )
    return ids, {v: k for k, v in codes.items()}, manifest["version"]


def sector_history(m, ids):
    n = int(ids.max()) + 1
    ret = np.full(m.shape, np.nan)
    ret[1:] = m.close[1:].astype(float) / m.close[:-1] - 1
    amounts = m.fields["amount"]
    agg = np.array(
        [peer_stats(r, a, s, n) for r, a, s in zip(ret, amounts, ids, strict=True)]
    )
    total = np.nansum(np.where(ids > 0, amounts, 0), axis=1, dtype=float)
    return agg, total, ret


def sector_signal(m, t, j, bench, ids, stats):
    """Use the last known sector. Each day uses that sector's then-active members."""
    sector = ids[t - 1, j]
    if t < 121 or not sector:
        return {}
    agg, total, ret = stats
    span = slice(t - 120, t)
    r = ret[span, j]
    a = m.fields["amount"][span, j].astype(float)
    own = (ids[span, j] == sector) & np.isfinite(r) & np.isfinite(a) & (a > 0)
    sums, n, amount = agg[span, :, sector].T
    n = n - own
    if np.min(n) < 10:
        return {}
    exret = (sums - np.where(own, r, 0)) / n
    examount = amount - np.where(own, a, 0)
    market = total[span] - np.where((ids[span, j] > 0) & np.isfinite(a), a, 0)
    share = examount / market
    recent = np.prod(1 + exret[-20:])
    old = np.prod(1 + exret[:-20])
    growth = share[-20:].mean() / share[:-20].mean()
    recent_rel = recent / (bench[t - 1] / bench[t - 21]) - 1
    old_rel = old / (bench[t - 21] / bench[t - 121]) - 1
    stock = m.close[t - 1, j] / float(m.close[t - 21, j]) / recent - 1
    if not np.all(np.isfinite([recent_rel, old_rel, growth])):
        return {}
    return dict(
        peer20=recent_rel,
        peer100=old_rel,
        share_ratio=growth,
        stock20=stock,
        sector_up=bool(recent_rel > 0),
        chain=bool(stock > 0 and recent_rel > 0) if np.isfinite(stock) else None,
        turn=bool(old_rel <= 0 and recent_rel > 0),
        rotation=bool(old_rel <= 0 and recent_rel > 0 and growth > 1),
    )


def week_ends(days):
    keys = [date.fromisoformat(d).isocalendar()[:2] for d in days]
    return np.array(
        [i for i in range(len(days) - 1) if keys[i] != keys[i + 1]], dtype=int
    )


def label(m, mask, days, bench, ids, codes, stats, opens):
    ends = week_ends(days)
    for t, j in zip(*np.nonzero(mask), strict=True):
        # Exclude signal week, even on the last trading day of that week.
        weeks = ends[ends < t][-16:]
        c = m.close[weeks, j].astype(float)
        b = bench[weeks]
        row = dict(
            i=int(t),
            j=int(j),
            day=days[t],
            symbol=m.symbols[j],
            name=m.names[j],
            industry=codes[ids[t - 1, j]],
            weekly=divergence(c, b),
            week8=divergence(c, b, 4),
            week16=divergence(c, b, 8),
            retest=divergence(c, b, 6, 0.03),
            rs_high=early_high(
                m.close[max(0, t - 80) : t, j], bench[max(0, t - 80) : t]
            ),
        )
        row.update(sector_signal(m, t, j, bench, ids, stats))
        # Outcomes for event analysis only. Never consumed by entry masks.
        for h in (20, 60, 120):
            if (
                t + h < len(days)
                and m.open[t + 1, j] > 0
                and np.isfinite(m.close[t + h, j])
            ):
                row[f"forward{h}"] = float(
                    m.close[t + h, j] / float(m.open[t + 1, j])
                    - bench[t + h] / opens[t + 1]
                )
        yield row


def study(m, sig, engine, rows, out):
    # Outcomes are recorded separately from the pre-trade features.
    df = pl.DataFrame(rows, infer_schema_length=None)
    df.write_csv(out / "signals.csv")
    print("缺失", df.null_count().row(0, named=True), flush=True)
    masks = {
        k: df[k].fill_null(False).to_numpy()
        for k in (
            "weekly",
            "rs_high",
            "chain",
            "rotation",
            "turn",
            "sector_up",
            "week8",
            "week16",
            "retest",
        )
    }
    valid = (df["weekly"].is_not_null() & df["rotation"].is_not_null()).to_numpy()
    w, r = masks["weekly"], masks["rotation"]
    cases = {
        "V1": np.ones(len(rows), bool),
        **masks,
        "weekly_rotation": w & r,
        "weekly_turn": w & masks["turn"],
        "weekly_chain": w & masks["chain"],
        "weekly_sector_up": w & masks["sector_up"],
        "weekly_high": w & masks["rs_high"],
        "high_rotation": masks["rs_high"] & r,
        "chain_rotation": masks["chain"] & r,
        "week8_rotation": masks["week8"] & r,
        "week16_rotation": masks["week16"] & r,
        "retest_rotation": masks["retest"] & r,
        "weekly_only": valid & w & ~r,
        "rotation_only": valid & ~w & r,
        "neither": valid & ~w & ~r,
    }
    experiments = [(case, keep, None) for case, keep in cases.items()]
    for horizon in (20, 60, 120):
        for case in ("weekly_rotation", "weekly_only", "rotation_only", "neither"):
            experiments.append((f"hold{horizon}_{case}", cases[case], horizon))
    for case, keep, horizon in experiments:
        mask = np.zeros(m.shape, dtype=np.uint8)
        mask[df["i"].to_numpy()[keep], df["j"].to_numpy()[keep]] = 1
        if mask.sum():
            trades, curve = simulate(engine, m, sig, mask, horizon)
        else:
            trades, curve = [], []
        print(case, mask.sum(), len(trades), curve[-1] if curve else "-", flush=True)
        (out / (case + ".json")).write_text(
            json.dumps(
                dict(count=int(mask.sum()), trades=trades, curve=curve),
                ensure_ascii=False,
                default=str,
            )
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--broad", action="store_true")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    m, sig, cfg = load_market(args.data)
    print("行情", m.shape, "V1", sig.entry.sum(), flush=True)
    days = [s[:10] for s in m.timestamp_labels]
    b = load_benchmark(args.data)
    if b is None:
        raise ValueError("基准缺失")
    prices = {str(d): c for d, c in b.rows()}
    bench = np.array([prices[d] for d in days])
    index = (
        pl.scan_parquet(args.data / "kline_index_enriched/date=*/part.parquet")
        .filter(pl.col("symbol").is_in(["000985.SH", "000985.CSI"]))
        .select("date", "symbol", "open")
        .collect()
        .sort("symbol")
    )
    opens_by_date = {str(d): o for d, _, o in index.rows()}
    opens = np.array([opens_by_date[d] for d in days])
    ids, codes, version = sector_matrix(args.archive, days, m.symbols)
    print("P0", version, "行业", len(codes) - 1, flush=True)
    stats = sector_history(m, ids)
    rows = list(label(m, sig.entry, days, bench, ids, codes, stats, opens))
    store = DataStore(args.data, defer_database=True)
    try:
        engine = BacktestEngine(KlineRepository(store))
        study(m, sig, engine, rows, args.out)
        if args.broad:
            alt = MatrixStrategyPipeline().run(BroadBreakout(sig), m, {}, cfg)
            if np.any((sig.entry > 0) & (alt.entry == 0)):
                raise ValueError("宽口径未覆盖原信号")
            print("放宽后信号", alt.entry.sum(), flush=True)
            extra = args.out / "broad"
            extra.mkdir(exist_ok=True)
            broad = list(label(m, alt.entry, days, bench, ids, codes, stats, opens))
            study(m, alt, engine, broad, extra)
    finally:
        store.close()


if __name__ == "__main__":
    main()
