"""Capacity-limited accounts for weekly return-watch candidates, using signal-time evidence only."""

import argparse
import hashlib
import json
from copy import copy
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from weekly_lead_reconcile import Prices, replay, trailing_amount


FIELDS = ["day", "symbol", "r13", "runup", "return_watch", "risk", "strict"]
WINDOWS = {
    "main": ("2018", "2026", 0.01),
    "2018": ("2018", "2020", 0.01),
    "2021": ("2021", "2023", 0.01),
    "2024": ("2024", "2026", 0.01),
    "tight": ("2018", "2026", 0.001),
}


def eligible(frame):
    # Ignore maturity, future prices, event-study labels and its post-event cooldown.
    events = frame[FIELDS]
    if (
        events.duplicated(["day", "symbol"]).any()
        or events[["day", "symbol"]].isna().any().any()
    ):
        raise ValueError("Invalid signal key")
    for col in ("return_watch", "risk", "strict"):
        if events[col].isna().any() or not pd.api.types.is_bool_dtype(events[col]):
            raise ValueError(f"Invalid flag: {col}")
    x = events.loc[events.return_watch & np.isfinite(events.runup)]
    if not np.isfinite(x.r13).all():
        raise ValueError("Missing signal-time ranking")
    return x


def rank_lists(frame, prices=None):
    x = eligible(frame)
    score = x.r13
    if prices is not None:
        # Post hoc attribution only. Use the identical trailing window that
        # fixes order capacity, before taking any of the weekly top tens.
        di = {day: i for i, day in enumerate(prices.days)}
        ci = {code: j for j, code in enumerate(prices.codes)}
        score = prices.basis[x.day.map(di).to_numpy(), x.symbol.map(ci).to_numpy()]
    x = x.assign(score=score).sort_values(
        ["day", "score", "symbol"], ascending=[True, False, True]
    )
    return {
        name: g.groupby("day", sort=False).head(10)[["day", "symbol"]]
        for name, g in (
            ("base", x),
            ("exclude", x.loc[~x.risk]),
            ("strict", x.loc[x.strict]),
        )
    }


def calendar(days):
    last = {}
    for i, day in enumerate(days):
        last[date.fromisoformat(day).isocalendar()[:2]] = i
    # Missing the 13th subsequent close at the end of the tape is not a
    # reason to reject a buy. Such holdings remain marked and unsold.
    ends = list(last.values())
    return {
        k: (ends[w + 13] if w + 13 < len(ends) else len(days))
        for w, k in enumerate(ends)
    }


def prices(data, universe):
    # Prices normally accepts only mature lists. Load the joint symbol axis
    # without any scheduled orders; each portfolio supplies its own schedule.
    p = Prices(data, pd.DataFrame({"symbol": universe, "day": None}))
    p.due = calendar(p.days)
    if p.days[-1] != "2026-12-11":
        raise ValueError("Wrong final trading day")
    # Supply the 19 earlier sessions for a full trailing window in January 2018.
    prior = sorted(
        path
        for path in (data / "kline_daily").glob("date=*/part.parquet")
        if path.parent.name[5:] < p.days[0]
    )[-19:]
    if len(prior) != 19:
        raise ValueError("Insufficient turnover warm-up")
    warm = np.full((19, len(p.codes)), np.nan)
    codes = pl.DataFrame({"symbol": p.codes}).with_row_index("j")
    for i, path in enumerate(prior):
        row = pl.read_parquet(path, columns=["symbol", "amount"]).join(
            codes, on="symbol"
        )
        warm[i, row["j"].to_numpy()] = row["amount"].to_numpy()
    p.basis = trailing_amount(np.vstack([warm, p.amount]))[19:]
    days = [prior[-1].parent.name[5:], *p.days]
    index = (
        pl.scan_parquet(
            [
                data / "kline_index_enriched" / ("date=" + d) / "part.parquet"
                for d in days
            ]
        )
        .filter(pl.col("symbol").is_in(["000985.CSI", "000985.SH"]))
        .select("date", "symbol", "close")
        .collect()
        .sort("date", "symbol")
        .unique("date", keep="first")
        .sort("date")
    )
    if index["date"].to_list() != [date.fromisoformat(d) for d in days]:
        raise ValueError("Missing benchmark day")
    return p, index["close"].to_numpy()


def pool(p, rows):
    days = {p.days[i]: i for i in p.due}
    codes = {s: j for j, s in enumerate(p.codes)}
    if not rows.day.isin(days).all():
        raise ValueError("Expected actual market-week closes")
    return {days[d]: [codes[s] for s in g.symbol] for d, g in rows.groupby("day")}


def audit_fills(p, fills, capacity):
    """Notionals must fit the pre-open budget, independent of actual day turnover."""
    held = {}
    cash = 1e6
    before = cash
    last = None
    for f in fills.itertuples():
        if f.i != last:
            before = cash
            last = f.i
        if f.i <= f.t or not p.fillable(f.i, f.j, f.side):
            raise ValueError("Invalid trade clock or opening price")
        if f.side == -1:
            if (
                f.t != f.i - 1
                or f.j not in p.pools[f.t]
                or f.j in held
                or p.st[f.i, f.j]
            ):
                raise ValueError("Unexpected purchase")
            held[f.j] = [p.due[f.t], f.amount / p.op[f.i, f.j]]
            before += f.flow
            estimate = f.amount
        else:
            if f.j not in held or f.t != held[f.j][0]:
                raise ValueError("Unexpected sale")
            # Partial sells may span many days. Each daily attempt uses only
            # the previous session's mark and 20-session turnover estimate.
            estimate = f.amount / p.op[f.i, f.j] * p.marks[f.i - 1, f.j]
            held[f.j][1] -= f.amount / p.op[f.i, f.j]
            if held[f.j][1] < -1e-5:
                raise ValueError("Oversold position")
            if abs(held[f.j][1]) < 1e-5:
                del held[f.j]
        if estimate > capacity * p.basis[f.i - 1, f.j] + 1e-5 or before < -1e-5:
            raise ValueError("Exceeded pre-open cash or capacity")
        cash += f.flow
    return len(held)


def simulate(p, index, orders, start, end, capacity):
    first = int(np.searchsorted(p.days, start + "-01-01"))
    last = int(np.searchsorted(p.days, end + "-12-31", side="right"))
    book = copy(p)
    book.days = p.days[:last]
    book.pools = {
        i: stocks for i, stocks in orders.items() if first - 1 <= i < last - 1
    }
    nav, fills, positions = replay(book, capacity=capacity)
    if audit_fills(book, fills, capacity) != positions:
        raise ValueError("Terminal position count mismatch")
    v = nav[first:]
    dd = (v / np.maximum.accumulate(np.maximum(1, v)) - 1).min()
    stats = dict(
        capacity=capacity,
        total=v[-1] - 1,
        dd=dd,
        index=index[last] / index[first] - 1,
        candidates=sum(map(len, book.pools.values())),
        weeks=len(book.pools),
        buys=(fills.side == -1).sum(),
        sales=(fills.side == 1).sum(),
        open_count=positions,
        over1=(fills.fraction > 0.01).sum(),
        over_day=(fills.fraction > 1).sum(),
    )
    return stats, pd.Series(v, index=book.days[first:]), fills


def evaluate(groups, frame, p, index, out, *, posthoc=False):
    facts = frame.set_index(["day", "symbol"])
    records = []
    curves = {}
    reference = {}
    for key, group in groups.items():
        orders = pool(p, group)
        for name, args in WINDOWS.items():
            stats, nav, fills = simulate(p, index, orders, *args)
            # Post-trade diagnostics. These do not affect selection or execution.
            entries = fills.loc[fills.side == -1]
            keys = pd.MultiIndex.from_arrays([entries.signal, entries.symbol])
            booked = facts.loc[keys]
            if key == "base":
                reference[name] = keys
            stats.update(
                median_r13=booked.r13.median(),
                bought_risk=booked.risk.sum(),
                bought_strict=booked.strict.sum(),
                common_buys=len(keys.intersection(reference[name])),
                pending_horizon=sum(
                    p.due[t] >= p.days.index(nav.index[-1]) for t in entries.t
                ),
            )
            records.append(dict(rule=key, scenario=name, **stats))
            if not posthoc and name in ("main", "tight"):
                curves[key + "_" + name] = nav
                fills[
                    [
                        "day",
                        "signal",
                        "symbol",
                        "side",
                        "amount",
                        "flow",
                        "raw_open",
                        "fraction",
                    ]
                ].to_csv(out / f"{key}_{name}.csv", index=False, float_format="%.10g")
    accounts = pd.DataFrame(records)
    if posthoc:
        accounts.to_csv(out / "amount.csv", index=False)
    else:
        accounts.to_csv(out / "accounts.csv", index=False)
        pd.DataFrame(curves).to_csv(out / "curves.csv", index_label="day")
    print(
        ("Post hoc amount" if posthoc else "R13"),
        accounts.round(5).to_string(index=False),
    )


def run(data, events, out):
    out.mkdir(parents=True, exist_ok=True)
    frame = pd.read_parquet(events, columns=FIELDS)
    p, index = prices(data, eligible(frame).symbol.unique())
    evaluate(rank_lists(frame), frame, p, index, out)
    evaluate(rank_lists(frame, p), frame, p, index, out, posthoc=True)
    files = [
        events,
        data / "research/p0/current.json",
        Path(__file__),
        Path(__file__).with_name("weekly_lead_reconcile.py"),
        Path(__file__).with_name("weekly_phase.py"),
    ]
    stamps = {}
    for path in files:
        with path.open("rb") as f:
            stamps[path.name] = hashlib.file_digest(f, "sha256").hexdigest()
    digest = hashlib.sha256(json.dumps([p.days, p.codes]).encode())
    for value in (p.op, p.raw_open, p.raw_close, p.marks, p.st, p.basis, index):
        digest.update(np.ascontiguousarray(value).data)
    stamps["market_sha256"] = digest.hexdigest()
    (out / "inputs.json").write_text(json.dumps(stamps, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("data", "events", "out"):
        parser.add_argument(arg, type=Path)
    run(**vars(parser.parse_args()))
