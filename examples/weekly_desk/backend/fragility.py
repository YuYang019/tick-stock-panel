"""Historical, counterfactual replays. No personal account or order interface."""

from dataclasses import replace
from datetime import date
from itertools import groupby

from . import validation_engine as engine

VERSION = "fragility-1"


def best_trade(account):
    positive = [r for r in account.get("trades", []) if r["pnl"] > 0]
    return max(positive, key=lambda r: r["pnl"], default=None)


def describe(account):
    """Use the ledger's daily count, cash and flags, never a guessed position."""
    best = best_trade(account)
    profit = account["nav"] - engine.CAPITAL
    curve = account.get("curve", [])
    halted = [row.get("paused") and row.get("count") == 0 for row in curve]
    spans = [len(list(rows)) for value, rows in groupby(halted) if value]
    last_run = spans[-1] if halted and halted[-1] else 0
    return dict(
        positive=best["symbol"] if best else None,
        name=best.get("name") if best else None,
        gain=best["pnl"] if best else None,
        share=best["pnl"] / profit if best and profit > 0.01 else None,
        marked=bool(best and not best["exit"]),
        flat_days=sum(row.get("count") == 0 for row in curve),
        pause_days=sum(bool(row.get("paused")) for row in curve),
        cash_pause=last_run,
        cash_since=curve[-last_run]["day"] if last_run else None,
        longest=max(spans, default=0),
        drawdown=curve[-1]["drawdown"] if curve else None,
        deferred=sum(row["status"] == "deferred" for row in account.get("events", [])),
    )


def _alter(frame, mode, exclude):
    if frame.week is None:
        return frame

    def change(keys):
        if keys is None:
            return None
        if mode == "exclude":
            return tuple(k for k in keys if k != exclude)
        if mode == "reverse":
            return keys[::-1]
        front = keys[:5]
        return front[1:] + front[:1] + keys[5:]

    return replace(
        frame,
        trend=change(frame.trend),
        cycle=change(frame.cycle),
        expanded=change(frame.expanded),
    )


def replay(report, tape):
    """Eliminate a stock across all routes for the entire interval, no subtraction.

    One additional tape pass for all holdings limits, exits and trial variants.
    The order changes do not alter the composition of the input queues.
    """
    sims = []
    for original in [*report["accounts"], *report.get("experiments", [])]:
        if not original.get("trades"):
            continue
        best = best_trade(original)
        outcomes = {}
        original["sensitivity"] = outcomes
        for mode in ("exclude", "rotate", "reverse"):
            if mode == "exclude" and not best:
                continue
            ledger = engine.Account(
                original["group"], original["slots"], original.get("variant", "base")
            )
            sims.append(
                (
                    ledger,
                    mode,
                    best["symbol"] if best and mode == "exclude" else None,
                    outcomes,
                )
            )
    if not sims:
        return
    start = date.fromisoformat(report["start"])
    days = report["accounts"][0]["curve"]
    last = None
    count = 0
    for frame in tape:
        if count >= len(days) or days[count]["day"] != str(frame.day):
            raise ValueError("压力复核的交易日不一致")
        altered = {}
        for account, mode, k, _ in sims:
            key = mode, k
            if key not in altered:
                altered[key] = _alter(frame, mode, k)
            account.step(altered[key])
        count += 1
        last = frame
    if last is None or str(last.day) != report["day"] or count != len(days):
        raise ValueError("压力复核缺少交易日")
    for account, mode, k, results in sims:
        value = account.report(last, start)
        results[mode] = dict(
            cagr=value["cagr"],
            dd=value["dd"],
            excluded=k,
            closed=value["closed"],
            cash_pause=describe(value)["cash_pause"],
        )
