"""Independently rebuild the 13-week intersection account and stress its fills.

Read only the published signal date, method, rank and stock code at selection.
Daily turnover and volume on execution dates are used for diagnostics only.
"""

import argparse
import json
from pathlib import Path
from datetime import date

import numpy as np
import pandas as pd
import polars as pl


def trailing_amount(amount):
    """Include the signal close. A missing quote contributes zero turnover."""
    return pd.DataFrame(amount).fillna(0).rolling(20).mean().fillna(0).to_numpy()


def order_lots(cash, nav, price, ceiling, budget):
    return min(
        int(nav / 10 / (100 * price)),
        int((cash - 5) / (100 * ceiling * 1.0007)),
        int(budget / (100 * ceiling)) if np.isfinite(budget) else np.inf,
    )


class Prices:
    def __init__(self, data, picks):
        self.codes = sorted(set(picks.symbol))
        root = data / "kline_daily_enriched"
        paths = {
            p.parent.name[5:]: p
            for p in sorted(root.glob("date=*/part.parquet"))
            if "2018-01-01" <= p.parent.name[5:] <= "2026-12-11"
        }
        self.days = list(paths)
        ends = list(
            {
                date.fromisoformat(d).isocalendar()[:2]: i
                for i, d in enumerate(self.days)
            }.values()
        )
        self.due = dict(zip(ends[:-13], ends[13:], strict=True))
        ci = {s: i for i, s in enumerate(self.codes)}
        di = {d: i for i, d in enumerate(self.days)}
        self.pools = {di[d]: [ci[s] for s in g.symbol] for d, g in picks.groupby("day")}
        if not self.pools.keys() <= self.due.keys():
            raise ValueError("Signal outside a complete 13-week observation window")
        shape = (len(paths), len(self.codes))
        (
            self.close,
            self.op,
            self.raw_open,
            self.raw_close,
            self.amount,
            self.volume,
            self.low,
            self.high,
        ) = (np.full(shape, np.nan) for _ in range(8))
        axes = pl.DataFrame(
            {"date": [date.fromisoformat(d) for d in paths]}
        ).with_row_index("day")
        symbols = pl.DataFrame({"symbol": self.codes}).with_row_index("col")
        for k in range(0, len(paths), 65):
            dates = self.days[k : k + 65]
            a = pl.read_parquet(
                [paths[d] for d in dates], columns=["date", "symbol", "open", "close"]
            ).join(symbols, on="symbol")
            b = pl.read_parquet(
                [data / "kline_daily" / ("date=" + d) / "part.parquet" for d in dates]
            )
            live = a.join(b, on=["symbol", "date"], suffix="_raw", validate="1:1").join(
                axes, on="date"
            )
            ij = live["day"].to_numpy(), live["col"].to_numpy()
            for col, key in [
                (self.close, "close"),
                (self.op, "open"),
                (self.raw_open, "open_raw"),
                (self.raw_close, "close_raw"),
                (self.amount, "amount"),
                (self.volume, "volume"),
                (self.low, "low"),
                (self.high, "high"),
            ]:
                col[ij] = live[key].to_numpy()
        self.marks = pd.DataFrame(self.close).ffill().to_numpy()
        self.basis = trailing_amount(self.amount)
        self.st = np.zeros(shape, bool)
        home = data / "research/p0"
        manifest = json.loads((home / "current.json").read_text())
        files = [
            home / "objects" / (v["sha256"] + ".parquet")
            for key, v in manifest["files"].items()
            if key.startswith("features/")
        ]
        flags = (
            pl.scan_parquet(files)
            .filter(pl.col("is_st"))
            .select(
                pl.col("trade_date").str.to_date("%Y%m%d").alias("date"),
                pl.col("ts_code").alias("symbol"),
            )
            .collect()
            .join(symbols, on="symbol")
            .join(axes, on="date")
        )
        self.st[flags["day"].to_numpy(), flags["col"].to_numpy()] = True

    def rate(self, j, i, actual=False):
        s = self.codes[j]
        if s.endswith(".BJ"):
            return 0.3
        if s.startswith("688") or (s.startswith("30") and self.days[i] >= "2020-08-24"):
            return 0.2
        return 0.05 if actual and self.st[i, j] else 0.1

    def fillable(self, i, j, side):
        if not (self.op[i, j] > 0 and self.raw_open[i, j] > 0):
            return False
        reference = np.round(
            self.marks[i - 1, j] * self.raw_open[i, j] / self.op[i, j], 2
        )
        price = reference * (1 - side * self.rate(j, i, True))
        return side * (self.raw_open[i, j] - price) > 0.00501


def replay(p, exclude=frozenset(), no_bj=False, capacity=None):
    """Reserve buy lots at the signal close. Held units are expressed in adjusted prices."""
    cash = 1e6
    held = {}
    orders = {}
    log = []
    nav = []

    def trade(i, side, j, t, units):
        nonlocal cash
        amount = units * p.op[i, j]
        flow = (
            side * amount
            - amount * (0.001 if side == 1 else 0.0005)
            - max(5.0, 0.0002 * amount)
        )
        cash += flow
        log.append((i, t, j, side, amount, flow))

    for i, d in enumerate(p.days):
        for j, (due, units) in list(held.items()):
            if i <= due or not p.fillable(i, j, 1):
                continue
            sell = units
            if capacity is not None:
                # Limit sales using the prior close, with unsold residuals still occupying a slot.
                budget = capacity * p.basis[i - 1, j]
                if p.marks[i - 1, j] * units > budget:
                    ref = p.raw_close[i - 1, j]
                    if not ref > 0:
                        continue
                    lots = int(budget / (100 * ref))
                    if lots < (2 if p.codes[j].startswith("688") else 1):
                        continue
                    sell = min(units, 100 * lots * ref / p.marks[i - 1, j])
            trade(i, 1, j, due, sell)
            if sell == units:
                del held[j]
            else:
                held[j] = (due, units - sell)
        for j, (qty, ceiling) in orders.items():
            if not p.fillable(i, j, -1) or p.st[i, j] or p.raw_open[i, j] > ceiling:
                continue
            units = qty * p.raw_open[i, j] / p.op[i, j]
            held[j] = (p.due[i - 1], units)
            trade(i, -1, j, i - 1, units)
        orders = {}
        if cash < -1e-6 or len(held) > 10:
            raise ValueError("Cash or slot limit breached")
        total = cash + sum(units * p.marks[i, j] for j, (_, units) in held.items())
        nav.append(total / 1e6)
        rem = cash
        for j in p.pools.get(i, []):
            if len(orders) + len(held) >= 10:
                break
            if (
                j in held
                or (d, p.codes[j]) in exclude
                or (no_bj and p.codes[j].endswith(".BJ"))
            ):
                continue
            price = p.raw_close[i, j]
            ceiling = round(price * (1 + p.rate(j, i + 1)) + 1e-8, 2)
            budget = np.inf if capacity is None else p.basis[i, j] * capacity
            n = order_lots(rem, total, price, ceiling, budget)
            if n < (2 if p.codes[j].startswith("688") else 1):
                continue
            orders[j] = (100 * n, ceiling)
            rem -= 100 * n * ceiling * 1.0007 + 5
    f = pd.DataFrame(log, columns=["i", "t", "j", "side", "amount", "flow"])
    f["day"] = np.asarray(p.days)[f.i]
    f["signal"] = np.asarray(p.days)[f.t]
    f["symbol"] = np.asarray(p.codes)[f.j]
    ij = f.i.to_numpy(), f.j.to_numpy()
    f["raw_open"] = p.raw_open[ij]
    f["daily_amount"] = p.amount[ij]
    f["daily_shares"] = p.volume[ij] * 100
    f["fraction"] = f.amount / f.daily_amount
    vwap = f.daily_amount / f.daily_shares
    f["consistent_units"] = vwap.between(p.low[ij] - 0.005, p.high[ij] + 0.005)
    return np.array(nav), f, len(held)


def run(data, selection, account, out):
    picks = pd.read_csv(
        selection / "picks.csv", usecols=["day", "method", "rank", "symbol"]
    )
    prices = Prices(
        data, picks.loc[picks.method == "both"].sort_values(["day", "rank"])
    )
    book = pd.read_csv(account / "both_hold13_fresh_trades.csv")
    curve = pd.read_csv(account / "both_hold13_fresh_curve.csv")
    nav, entries, n = replay(prices)
    if (
        prices.days != curve.day.tolist()
        or n
        or not entries[["day", "symbol", "signal"]].equals(
            book[["day", "symbol", "signal"]]
        )
    ):
        raise ValueError("Trade dates or symbols do not match")
    cols = ["amount", "flow", "raw_open"]
    np.testing.assert_allclose(entries[cols], book[cols], atol=1e-5, rtol=0)
    np.testing.assert_allclose(nav, curve.nav, rtol=0, atol=1e-10)
    entries["episode"] = entries.side.lt(0).groupby(entries.symbol).cumsum()
    trips = (
        entries.groupby(["symbol", "episode"])
        .agg(
            signal=("signal", "first"),
            entry=("day", "first"),
            exit=("day", "last"),
            cost=("amount", "first"),
            net=("flow", "sum"),
        )
        .sort_values("net", ascending=False)
        .reset_index()
    )
    trips["ret"] = trips.net / trips.cost
    print(
        "Sessions",
        len(nav),
        "fills",
        len(entries),
        "consistent units",
        entries.consistent_units.sum(),
        "maximum NAV discrepancy",
        np.max(abs(nav - curve.nav)),
    )
    stress = {
        "base": {},
        "no_bj": {"no_bj": True},
        "adv1": {"capacity": 0.01},
        "adv01": {"capacity": 0.001},
    }
    for k in (1, 3, 5, 10):
        stress[f"omit{k}"] = dict(
            exclude=set(zip(trips.signal.head(k), trips.symbol.head(k), strict=True))
        )
    rows = []
    for name, kwargs in stress.items():
        v, f, open_count = replay(prices, **kwargs)
        rows.append(
            dict(
                scenario=name,
                total=v[-1] - 1,
                dd=(v / np.maximum.accumulate(v) - 1).min(),
                buys=(f.side < 0).sum(),
                sales=(f.side > 0).sum(),
                open_count=open_count,
                over1=(f.fraction > 0.01).sum(),
                largest=f.fraction.max(),
            )
        )
    out.mkdir(exist_ok=True, parents=True)
    entries.to_csv(out / "fill_check.csv", index=False)
    trips.to_csv(out / "rounds.csv", index=False)
    table = pd.DataFrame(rows)
    table.to_csv(out / "capacity.csv", index=False)
    print(table.round(5).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ["data", "selection", "account", "out"]:
        parser.add_argument(name, type=Path)
    run(**vars(parser.parse_args()))
