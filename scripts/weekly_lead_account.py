"""Exploratory accounts for fixed weekly pre-breakout lists. No outcome-based filters."""

import argparse
import hashlib
import json
from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd

from weekly_risk_audit import reconcile
from weekly_risk_replay import load, simulate

START = "2018-02-14"
STOP = "2026-09-11"
METHODS = ("both", "strength", "matched")
SCENARIOS = {
    "main": {},
    "2018": dict(start="2018", end="2020"),
    "2021": dict(start="2021", end="2023"),
    "2024": dict(start="2024", end="2026"),
    "fee2": dict(fee=2),
    "five": dict(slots=5),
    "twenty": dict(slots=20),
}


def rank_pools(tape, picks, weeks, start=START, stop=STOP):
    """Account inputs consist solely of weekly ranks, codes and the signal calendar."""
    calendar = {tape.days[i]: w for i, w in tape.ends.items()}
    target = [day for day in calendar if start <= day <= stop]
    schedule = weeks[weeks.day.between(start, stop)]
    if (
        not target
        or target[0] != start
        or target[-1] != stop
        or schedule.day.tolist() != target
    ):
        raise ValueError("Missing selection week")
    if (
        not schedule.budget.eq(schedule.both.clip(upper=10)).all()
        or (schedule.budget < 0).any()
    ):
        raise ValueError("Invalid number of selected ranks")
    symbols = {s: j for j, s in enumerate(tape.symbols)}
    pools = {}
    for method in METHODS:
        rows = picks[picks.method == method].sort_values(["day", "rank"])
        if not rows.day.isin(target).all() or not rows.symbol.isin(symbols).all():
            raise ValueError("Pick outside the common calendar or stock universe")
        if rows.duplicated(["day", "symbol"]).any():
            raise ValueError("Duplicate stock on one list")
        grouped = rows.groupby("day")
        if not rows["rank"].eq(grouped.cumcount() + 1).all():
            raise ValueError("Missing or repeated rank")
        sizes = grouped.size().reindex(target, fill_value=0).to_numpy()
        if not np.array_equal(sizes, schedule.budget.to_numpy()):
            raise ValueError("List does not match weekly budget")
        pools[method, "cap"] = {
            calendar[d]: [symbols[s] for s in g.symbol] for d, g in grouped
        }
    for w, original in pools["both", "cap"].items():
        if not set(original).isdisjoint(pools["matched", "cap"][w]):
            raise ValueError("Matched control contains an intersection pick")
    return pools


def match_audit(selection):
    """Check signal-time characteristics only. Never use these to replace or drop a pick."""
    cols = ["method", "day", "rank", "divergence", "rotation", "r13"]
    df = pd.read_csv(selection / "picks.csv", usecols=cols)
    both = df.loc[df.method == "both"].set_index(["day", "rank"]).sort_index()
    other = (
        pd.read_csv(selection / "matched.csv", usecols=cols)
        .set_index(["day", "rank"])
        .sort_index()
    )
    if (
        not both.index.equals(other.index)
        or not other.method.eq("matched").all()
        or not (both.rotation & both.divergence).all()
        or (other.rotation & other.divergence).any()
    ):
        raise ValueError("Invalid contemporaneous pair")
    gap = (both.r13 - other.r13).abs()
    if not np.isfinite(gap).all():
        raise ValueError("Non-finite match strength")
    return dict(median_gap=gap.median(), p95_gap=gap.quantile(0.95), max_gap=gap.max())


class ThirteenWeeks:
    """The replay reads one exit flag for each held stock at each weekly close.

    After an exit, pre-reserved slots prevent a same-open re-entry. Consequently
    at least one weekly close is unheld between purchases of a given stock.
    Reset the count after that gap. The independent fill audit below verifies
    every signal and every unclosed trade against the original purchase date.
    """

    def __init__(self):
        self.observations = {}

    def __getitem__(self, key):
        week, j = key
        last, count = self.observations.get(j, (-1, 0))
        if last >= week:
            raise ValueError("Expected a single increasing weekly check per holding")
        count = count + 1 if last + 1 == week else 1
        self.observations[j] = (week, count)
        return count >= 13


def check_exits(tape, fills, end_day, rule, method):
    """Independently derive the first scheduled close and next executable sale."""
    last = tape.days.index(end_day)
    ends = [i for i in tape.ends if i <= last]
    calendar = {tape.days[i]: w for i, w in tape.ends.items()}
    symbols = {s: j for j, s in enumerate(tape.symbols)}
    held = {}
    for f in fills.itertuples():
        j = symbols[f.symbol]
        w = calendar[f.signal]
        if f.action in ("enter", "again"):
            if (
                j in held
                or j not in tape.pools[method, "cap"][w]
                or f.day != tape.days[ends[w] + 1]
            ):
                raise ValueError("Unexpected purchase")
            if rule == "hold13":
                due = w + 13
            else:
                due = next(
                    (k for k in range(w + 1, len(ends)) if tape.twice[k, j]), len(ends)
                )
            signal = ends[due] if due < len(ends) else last + 1
            sale = next(
                (i for i in range(signal + 1, last + 1) if tape.sellable[i, j]), None
            )
            held[j] = (signal, sale)
        elif f.action == "exit":
            signal, sale = held.pop(j)
            if ends[w] != signal or sale is None or f.day != tape.days[sale]:
                raise ValueError("Wrong exit signal or execution date")
        else:
            raise ValueError("Unexpected trade type")
    if any(sale is not None for _, sale in held.values()):
        raise ValueError("Missing executable exit")


def verdicts(stats):
    rows = []
    for (method, rule), g in stats.groupby(["route", "rule"]):
        s = g.set_index("scenario")
        if not s.index.is_unique or set(s.index) != set(SCENARIOS):
            raise ValueError("Incomplete comparison")
        main = s.loc["main"]
        periods = s.loc[["2018", "2021", "2024"]]
        ahead = int((periods.total > periods["index"]).sum())
        fee2 = s.loc["fee2", "total"]
        rows.append(
            dict(
                route=method,
                rule=rule,
                beats_index=ahead,
                fee2=fee2,
                accepted=main.total > max(0, main["index"])
                and main.dd >= -0.3
                and ahead >= 2
                and fee2 > 0,
            )
        )
    return pd.DataFrame(rows)


def execute(tape, method, rule, **kwargs):
    active = replace(tape, twice=ThirteenWeeks()) if rule == "hold13" else tape
    r, curve, trades = simulate(
        active, method, "twice", "fresh", reserve=True, **kwargs
    )
    check_exits(tape, trades, curve.day.iloc[-1], rule, method)
    # The replay's default pool key is cap. rank_pools supplied the raw weekly
    # order instead and intentionally did not re-sort it by market cap.
    r.update(rule=rule, rank="weekly_list")
    return r, curve, trades


def phase_checks(tape, first, stats):
    """Skip 0 to 12 selection weeks. Empty weeks still occupy a calendar slot."""
    rows = []
    main = stats[(stats.scenario == "main") & (stats.rule == "hold13")].set_index(
        "route"
    )
    for lag in range(13):
        cut = first + lag
        row = dict(lag=lag, allow_from=tape.days[list(tape.ends)[cut]])
        for method in ("both", "matched"):
            orders = tape.pools[method, "cap"]
            active = replace(
                tape,
                pools={(method, "cap"): {w: v for w, v in orders.items() if w >= cut}},
            )
            r, _, _ = execute(active, method, "hold13")
            if not lag:
                assert (
                    r["total"] == main.loc[method, "total"]
                    and r["dd"] == main.loc[method, "dd"]
                )
            row[method] = r["total"]
            row[method + "_dd"] = r["dd"]
        row["difference"] = row["both"] - row["matched"]
        rows.append(row)
    return pd.DataFrame(rows)


def concentration(trips):
    """Net P&L of winning trades, including all commissions, tax and slippage."""
    wins = trips.pnl[trips.pnl > 0]
    top = wins.nlargest(5).sum()
    profit = wins.sum()
    net = trips.pnl.sum()
    return dict(
        closed=len(trips),
        winning=len(wins),
        top5=top,
        profit=profit,
        net=net,
        gross_share=top / profit if profit else None,
        net_share=top / net if net > 0 else None,
    )


def run(data, archive, src, selection, out):
    out.mkdir(parents=True, exist_ok=True)
    picks = pd.concat(
        [
            pd.read_csv(selection / name, usecols=["day", "method", "rank", "symbol"])
            for name in ("picks.csv", "matched.csv")
        ],
        ignore_index=True,
    )
    quality = match_audit(selection)
    weeks = pd.read_csv(selection / "weekly.csv", usecols=["day", "budget", "both"])
    raw = load(data, archive, src)
    cal = [raw.days[i] for i in raw.ends]
    if cal[-14] != STOP or cal[-1] != "2026-12-11":
        raise ValueError("Calendar does not cover the final 13 weeks")
    pools = rank_pools(raw, picks, weeks)
    tape = replace(raw, pools=pools)
    rows = []
    for method in METHODS:
        for rule in ("hold13", "twice"):
            for scenario, kwargs in SCENARIOS.items():
                r, curve, trades = execute(tape, method, rule, **kwargs)
                rows.append(dict(scenario=scenario, **r))
                if scenario == "main":
                    key = f"{method}_{rule}_fresh"
                    curve.to_csv(out / f"{key}_curve.csv", index=False)
                    trades.to_csv(out / f"{key}_trades.csv", index=False)
                    print(key, r["total"], r["dd"], flush=True)
    stats = pd.DataFrame(rows)
    trips = reconcile(out, stats)
    pd.DataFrame(
        [
            dict(policy=policy, **concentration(group))
            for policy, group in trips.groupby("policy")
        ]
    ).to_csv(out / "concentration.csv", index=False)
    phase_checks(tape, cal.index(START), stats).to_csv(out / "offsets.csv", index=False)
    stats.to_csv(out / "accounts.csv", index=False)
    verdicts(stats).to_csv(out / "review.csv", index=False)
    base = Path(__file__).resolve().parent
    files = [
        selection / "picks.csv",
        selection / "weekly.csv",
        selection / "matched.csv",
        archive / "current.json",
        src / "weeks.parquet",
        base / "weekly_rotation_lead.py",
        base.parent / "examples/weekly_desk/backend/stock_lead.py",
        base.parent / "examples/weekly_desk/backend/rotation.py",
        base.parent / "examples/weekly_desk/backend/risk.py",
        base / "weekly_risk_replay.py",
        base / "weekly_risk_audit.py",
        base / "weekly_stock_lead.py",
        Path(__file__),
    ]
    digest = hashlib.sha256()
    digest.update(
        json.dumps([tape.days, tape.symbols, list(tape.ends)], default=int).encode()
    )
    for field in (
        "px",
        "op",
        "raw",
        "raw_close",
        "buyable",
        "sellable",
        "index",
        "twice",
    ):
        digest.update(np.ascontiguousarray(getattr(tape, field)).data)
    info = {
        "execution_inputs_sha256": digest.hexdigest(),
        "weeks": sum(START <= d <= STOP for d in cal),
        "active_weeks": len(pools["both", "cap"]),
        "picks_per_method": sum(map(len, pools["both", "cap"].values())),
        **quality,
    }
    for p in files:
        with p.open("rb") as f:
            info[p.name] = hashlib.file_digest(f, "sha256").hexdigest()
    (out / "inputs.json").write_text(json.dumps(info, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("data", "archive", "src", "selection", "out"):
        parser.add_argument(key, type=Path)
    run(**vars(parser.parse_args()))
