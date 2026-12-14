"""Independent cash-account stress test of weekly exit and return-to-position policies.

Inputs: stock data directory, P0 archive, folder with weeks.parquet, B.csv, cycle.csv,
output directory. See docs/research/weekly-risk.md. No account or trading APIs.
"""

import argparse
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from weekly_climax import FIRST, LAST, panels
from examples.weekly_desk.backend.risk import (
    acceleration,
    below_twice,
    guard_hit,
    return_setup,
)


@dataclass
class Tape:
    days: list
    symbols: list
    ends: dict
    px: np.ndarray
    op: np.ndarray
    raw: np.ndarray
    buyable: np.ndarray
    sellable: np.ndarray
    index: np.ndarray
    gate: np.ndarray
    hot: np.ndarray
    below: np.ndarray
    twice: np.ndarray
    retry: np.ndarray
    cap: np.ndarray
    pools: dict
    raw_close: np.ndarray


def limits(symbols, days, st):
    # Approximation for seasoned A shares. Never consult the session's high/low.
    star = np.array([s.startswith("688") for s in symbols])
    gem = np.array([s.startswith("30") for s in symbols])
    bj = np.array([s.endswith(".BJ") for s in symbols])
    reform = np.asarray(days)[:, None] >= "2020-08-24"
    return np.where(
        bj, 0.30, np.where(star | (gem & reform), 0.20, np.where(st, 0.05, 0.10))
    )


def open_gates(op, raw, previous, limit):
    # Use adjusted return to remove corporate actions; half-cent tolerance.
    with np.errstate(invalid="ignore", divide="ignore"):
        ref = np.round(previous * raw / op, 2)
    valid = (op > 0) & (raw > 0) & (ref > 0)
    return valid & (raw < ref * (1 + limit) - 0.00501), valid & (
        raw > ref * (1 - limit) + 0.00501
    )


def load(data, archive, src):
    wk = panels(src)
    c = wk["close"]
    cap = wk["total_mv"].values
    symbols = list(c.columns)
    paths = sorted(
        p
        for p in (data / "kline_daily_enriched").glob("date=*/part.parquet")
        if FIRST <= p.parent.name[5:] <= LAST
    )
    days = [p.parent.name[5:] for p in paths]
    ends = pd.to_datetime(days).get_indexer(c.index)
    assert min(ends) >= 0 and days[-1] == LAST and len(set(ends)) == len(c)
    axes = [
        pl.DataFrame({"symbol": symbols}).with_row_index("j"),
        pl.DataFrame({"date": pd.to_datetime(days).date.tolist()}).with_row_index("i"),
    ]

    def coords(frame):
        x = frame.join(axes[0], on="symbol").join(axes[1], on="date")
        return x, (x["i"].to_numpy(), x["j"].to_numpy())

    shape = (len(days), len(symbols))
    px, op, raw, raw_close = (np.full(shape, np.nan) for _ in range(4))
    st = np.zeros(shape, bool)
    m = json.loads((archive / "current.json").read_bytes())["files"]
    files = [
        archive / "objects" / (v["sha256"] + ".parquet")
        for k, v in m.items()
        if k.startswith("features/")
    ]
    flags = (
        pl.scan_parquet(files)
        .filter(pl.col("is_st"))
        .select(
            pl.col("ts_code").alias("symbol"),
            pl.col("trade_date").str.to_date("%Y%m%d").alias("date"),
        )
        .collect()
    )
    st[coords(flags)[1]] = True
    for start in range(0, len(days), 150):
        batch = paths[start : start + 150]
        a = pl.scan_parquet(batch).select("date", "symbol", "open", "close", "volume")
        b = pl.scan_parquet(
            [data / "kline_daily" / p.parent.name / p.name for p in batch]
        ).select(
            "date",
            "symbol",
            pl.col("open").alias("raw"),
            pl.col("close").alias("unadjusted"),
        )
        x, ij = coords(
            a.join(b, on=["date", "symbol"], how="left", validate="1:1").collect()
        )
        valid = (x["volume"].to_numpy() > 0) & (x["close"].to_numpy() > 0)
        if np.any(~valid & (x["open"].to_numpy() > 0)):
            raise ValueError(
                "Non-trading bar has a positive open; check suspension data"
            )
        px[ij] = np.where(valid, x["close"].to_numpy(), np.nan)
        op[ij] = x["open"].to_numpy()
        raw[ij] = x["raw"].to_numpy()
        raw_close[ij] = x["unadjusted"].to_numpy()
    assert np.allclose(px[ends], c.values, equal_nan=True)
    mark = pd.DataFrame(px).ffill().values
    prev = np.empty_like(px)
    prev[0] = np.nan
    prev[1:] = mark[:-1]
    buy, sell = open_gates(op, raw, prev, limits(symbols, days, st))
    buy &= ~st
    idx = (
        pl.scan_parquet(
            [data / "kline_index_enriched" / p.parent.name / p.name for p in paths]
        )
        .filter(pl.col("symbol").is_in(["000985.CSI", "000985.SH"]))
        .select("date", "symbol", "close")
        .collect()
    )
    idx = idx.sort("date", "symbol").unique("date", keep="first").sort("date")
    assert idx["date"].to_list() == axes[1]["date"].to_list()
    index = idx["close"].to_numpy()
    bench = pd.Series(index[ends])
    avg = bench.rolling(20).mean()
    gate = ((bench > avg) & (avg > avg.shift(4))).values
    ma10 = c.rolling(10).mean()
    ma30 = c.rolling(30).mean()
    eligible = wk["ok"].eq(1) & (c > ma10) & (c > ma30)
    retry = eligible.values & return_setup(c.values, ma10.values, ma30.values)
    pools = {}
    for name, file in [("B", "B.csv"), ("reclaim", "cycle.csv")]:
        h = (
            pd.read_csv(src / file, usecols=["day", "symbol", "case", "score"])
            .query("case==@name")
            .copy()
        )
        i = c.index.get_indexer(pd.to_datetime(h.day))
        j = c.columns.get_indexer(h.symbol)
        assert min(i) >= 0 and min(j) >= 0 and not h.duplicated(["day", "symbol"]).any()
        h["week"], h["col"], h["cap"] = i, j, cap[i, j]
        h = h[eligible.values[i, j]]
        for rank in ("cap", "score"):
            ranked = h.sort_values(
                ["week", rank, "symbol"], ascending=[True, False, True]
            )
            pools[name, rank] = {w: list(g.col) for w, g in ranked.groupby("week")}
    return Tape(
        days,
        symbols,
        dict(zip(ends, range(len(ends)), strict=True)),
        mark,
        op,
        raw,
        buy,
        sell,
        index,
        gate,
        acceleration(c.values),
        (c < ma10).values,
        below_twice(c.values, ma10.values),
        retry,
        cap,
        pools,
        raw_close,
    )


@dataclass
class Holding:
    units: float
    peak: float
    trimmed: bool = False
    pending: str = ""
    signal: int = -1


def reserve_orders(t, i, candidates, cash, nav, slots, free, fee):
    """Fix priority, lots and available cash at the signal close, before any sales."""
    orders = []
    for j, why in candidates:
        if len(orders) >= free:
            break
        raw = t.raw_close[i, j]
        if not np.isfinite(raw) or raw <= 0:
            continue
        code = t.symbols[j]
        growth = code.startswith("688") or (
            code.startswith("30") and t.days[i + 1] >= "2020-08-24"
        )
        rate = 0.3 if code.endswith(".BJ") else 0.2 if growth else 0.1
        ceiling = round(raw * (1 + rate) + 1e-8, 2)
        lots = min(
            int(nav / slots / (100 * raw)),
            int((cash - 5 * fee) / (100 * ceiling * (1 + 0.0007 * fee))),
        )
        if lots < (2 if code.startswith("688") else 1):
            continue
        cash -= lots * 100 * ceiling * (1 + 0.0007 * fee) + 5 * fee
        orders.append((j, why, lots, ceiling))
    return orders


def simulate(
    t,
    route,
    rule,
    mode="fresh",
    start="2018",
    end="2026",
    slots=10,
    fee=1,
    rank="cap",
    market=False,
    capital=1_000_000,
    reserve=True,
):
    """Schedule orders after the close. Open orders see only prices at that open."""
    days = t.days
    first = int(np.searchsorted(days, start + "-01-01"))
    last = int(np.searchsorted(days, end + "-12-31", side="right"))
    assert first > 0 and first - 1 in t.ends
    pool = t.pools[route, rank]
    cash = nav = capital
    held = {}
    closed = {}
    orders = []
    fills = []
    curve = []
    rejected = blocked = 0
    week = t.ends[first - 1]

    def record(i, j, action, sig, value, amount):
        fills.append(
            (
                days[i],
                t.symbols[j],
                action,
                days[sig],
                value,
                amount,
                t.raw[i, j],
                t.op[i, j],
            )
        )
        assert sig < i and cash >= -1e-6

    for i in range(first - 1, last):
        if i >= first:
            for j, p in list(held.items()):
                if not p.pending:
                    continue
                if not t.sellable[i, j]:
                    blocked += 1
                    continue
                units = p.units
                if p.pending == "trim":
                    lots = int(round(units * t.op[i, j] / t.raw[i, j])) // 100
                    if lots < (4 if t.symbols[j].startswith("688") else 2):
                        p.trimmed = True
                        p.pending = ""
                        continue
                    units = min(units, 100 * (lots // 2) * t.raw[i, j] / t.op[i, j])
                value = t.op[i, j] * units
                proceeds = value * (1 - 0.001 * fee) - max(
                    5 * fee, value * 0.0002 * fee
                )
                cash += proceeds
                if p.pending == "trim":
                    p.units -= units
                    p.trimmed = True
                else:
                    del held[j]
                    closed[j] = (
                        week + 1
                    )  # first eligible week is the week of the actual fill
                record(i, j, p.pending, p.signal, value, proceeds)
                p.pending = ""
            for j, why, planned, ceiling in orders:
                if len(held) >= slots:
                    break
                if not t.buyable[i, j] or t.raw[i, j] > ceiling:
                    rejected += 1
                    continue
                raw = t.raw[i, j]
                budget = min(cash, nav / slots)
                lots = planned or int(
                    (budget - 5 * fee) / (100 * raw * (1 + 0.0007 * fee))
                )
                if lots < (2 if t.symbols[j].startswith("688") else 1):
                    rejected += 1
                    continue
                value = lots * 100 * raw
                cost = value * (1 + 0.0005 * fee) + max(5 * fee, value * 0.0002 * fee)
                assert j not in held and cost <= cash + 1e-6
                cash -= cost
                peak = t.px[i - 1, j] if t.hot[week, j] else 0
                held[j] = Holding(value / t.op[i, j], peak)
                record(i, j, why, i - 1, value, -cost)
            value = sum(p.units * t.px[i, j] for j, p in held.items())
            nav = cash + value
            assert np.isfinite(nav) and nav > 0
            curve.append(
                (
                    days[i],
                    nav / capital,
                    value / nav,
                    len(held),
                    t.index[i] / t.index[first - 1],
                )
            )
        orders = []
        if i in t.ends:
            week = t.ends[i]
            if not market or t.gate[week]:
                recent = {
                    j for j, w in closed.items() if week - w < 13 and j not in held
                }
                regular = pool.get(week, [])
                if mode == "retry":
                    for j in sorted(
                        (k for k in recent if t.retry[week, k]),
                        key=lambda k: (-np.nan_to_num(t.cap[week, k]), k),
                    ):
                        orders.append((j, "retry"))
                queued = {j for j, _ in orders}
                for j in regular:
                    if j in held or j in queued or (mode == "cool" and j in recent):
                        continue
                    orders.append((j, "again" if j in recent else "enter"))
        if orders and i + 1 < last:
            orders = (
                reserve_orders(t, i, orders, cash, nav, slots, slots - len(held), fee)
                if reserve
                else [(j, why, 0, np.inf) for j, why in orders]
            )
        for j, p in held.items():
            if i in t.ends:
                if (t.below if rule == "first" else t.twice)[week, j]:
                    if p.pending != "exit":
                        p.pending, p.signal = "exit", i
                if t.hot[week, j] and not p.peak:
                    p.peak = t.px[i, j]
            if rule == "guard" and p.peak and not p.trimmed and not p.pending:
                p.peak = max(p.peak, t.px[i, j])
                if guard_hit(t.px[i, j], p.peak):
                    p.pending, p.signal = "trim", i
    curve = pd.DataFrame(
        curve, columns=["day", "nav", "exposure", "positions", "benchmark"]
    )
    trades = pd.DataFrame(
        fills,
        columns=[
            "day",
            "symbol",
            "action",
            "signal",
            "amount",
            "flow",
            "raw_open",
            "adjusted_open",
        ],
    )
    assert np.isclose(cash, capital + trades.flow.sum())
    nav = curve.nav.to_numpy()
    years = (pd.Timestamp(days[last - 1]) - pd.Timestamp(days[first - 1])).days / 365.25
    index = t.index[first:last] / t.index[first - 1]

    def dd(v):
        return (v / np.maximum.accumulate(np.maximum(v, 1)) - 1).min()

    stats = dict(
        reserve=reserve,
        route=route,
        rule=rule,
        mode=mode,
        start=start,
        end=end,
        slots=slots,
        fee=fee,
        rank=rank,
        market=market,
        total=nav[-1] - 1,
        cagr=nav[-1] ** (1 / years) - 1,
        dd=dd(nav),
        index=index[-1] - 1,
        index_dd=dd(index),
        exposure=curve.exposure.mean(),
        entries=trades.action.isin(["enter", "again", "retry"]).sum(),
        reentries=trades.action.isin(["again", "retry"]).sum(),
        cuts=(trades.action == "trim").sum(),
        turnover=trades.amount.sum() / nav.mean() / capital / years,
        blocked=blocked,
        rejected=rejected,
        open_count=len(held),
        cash=cash,
    )
    return stats, curve, trades


def run(data, archive, src, out):
    out.mkdir(exist_ok=True, parents=True)
    tape = load(data, archive, src)
    print(len(tape.days), len(tape.symbols), flush=True)
    table = []
    windows = [("2018", "2020"), ("2021", "2023"), ("2024", "2026")]
    scenarios = [
        ("main", {}),
        *[(start, dict(start=start, end=end)) for start, end in windows],
        ("fee2", dict(fee=2)),
        ("five", dict(slots=5)),
        ("twenty", dict(slots=20)),
        ("strength", dict(rank="score")),
        ("market", dict(market=True)),
    ]
    for route in ["B", "reclaim"]:
        for reserve in [True, False]:
            for scenario, kwargs in scenarios:
                for rule, mode in [
                    ("first", "fresh"),
                    ("twice", "fresh"),
                    ("guard", "fresh"),
                    ("twice", "cool"),
                    ("twice", "retry"),
                    ("guard", "cool"),
                    ("guard", "retry"),
                ]:
                    r, curve, trades = simulate(
                        tape, route, rule, mode, reserve=reserve, **kwargs
                    )
                    table.append(dict(scenario=scenario, **r))
                    if scenario == "main":
                        path = out / (
                            ("" if reserve else "same_open_") + f"{route}_{rule}_{mode}"
                        )
                        curve.to_csv(str(path) + "_curve.csv", index=False)
                        trades.to_csv(str(path) + "_trades.csv", index=False)
                print(route, scenario, flush=True)
    df = pd.DataFrame(table)
    df.to_csv(out / "accounts.csv", index=False)
    paths = [
        src / "weeks.parquet",
        src / "B.csv",
        src / "cycle.csv",
        archive / "current.json",
        Path(__file__),
        Path(__file__).resolve().parents[1] / "examples/weekly_desk/backend/risk.py",
    ]
    digest = hashlib.sha256()
    digest.update(json.dumps([tape.days, tape.symbols], separators=(",", ":")).encode())
    for key in [
        "px",
        "op",
        "raw",
        "raw_close",
        "buyable",
        "sellable",
        "index",
        "gate",
        "hot",
        "below",
        "twice",
        "retry",
        "cap",
    ]:
        digest.update(np.ascontiguousarray(getattr(tape, key)).data)
    (out / "inputs.json").write_text(
        json.dumps(
            {
                **{p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths},
                "tape_sha256": digest.hexdigest(),
            },
            indent=2,
        )
    )
    print(
        df[df.scenario == "main"][
            [
                "route",
                "rule",
                "mode",
                "total",
                "cagr",
                "dd",
                "index",
                "exposure",
                "entries",
                "reentries",
                "cuts",
            ]
        ]
        .round(3)
        .to_string(index=False)
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for col in ("data", "archive", "src", "out"):
        parser.add_argument(col, type=Path)
    run(**vars(parser.parse_args()))
