"""Read-only execution attribution. An import describes one reconciled account."""

import math
from typing import Literal
from datetime import date
from pydantic import Field, model_validator

from .advice import StrictInput, Symbol, Money


class Fill(StrictInput):
    id: str = Field(min_length=1, max_length=128)
    day: date = Field(strict=False)
    symbol: Symbol
    qty: int = Field(ge=-(10**12), le=10**12)
    price: Money
    fee: Money
    dividend: Money = 0
    split: float = Field(default=1, gt=0, le=100)


class Ledger(StrictInput):
    verified: bool
    source: Literal["simulation", "private"] = "private"
    trades: list[Fill] = Field(min_length=1, max_length=10000)

    @model_validator(mode="after")
    def check(self):
        if not self.verified or len({t.id for t in self.trades}) != len(self.trades):
            raise ValueError("请核对流水与成交编号")
        if any(t.day < u.day for t, u in zip(self.trades[1:], self.trades)):
            raise ValueError("请按成交时序导入")
        return self


def annotate_cycles(cycles, active):
    # All records come from this request's reconciled ledger only.
    later = dict(active)
    for cycle in reversed(cycles):
        k = cycle["symbol"]
        if k in later:
            cycle.update(next_entry=later[k]["start"], next_exit=later[k].get("exit"))
        later[k] = cycle


def calculate(book):
    """Proportional disposal across outstanding lots, not their original cash weights."""
    cycles = []
    active = {}
    for t in book.trades:
        key = t.symbol
        if not t.qty and t.split == 1 and not t.dividend:
            raise ValueError("无效流水")
        if key not in active:
            if t.qty <= 0 or t.dividend or t.split != 1:
                raise ValueError("缺少期初记录")
            active[key] = dict(
                symbol=key,
                start=str(t.day),
                qty=0,
                first_qty=0,
                first=0.0,
                extra=0.0,
                additions=0,
                full_qty=0,
                full_dividend=0.0,
                sales=0,
                paid=0.0,
                received=0.0,
            )
        row = active[key]
        if t.qty and t.price <= 0:
            raise ValueError("成交价格无效")
        if t.split != 1:
            row["full_qty"] *= t.split
            row["first_qty"] *= t.split
            x = row["qty"] * t.split
            if not math.isclose(x, round(x), abs_tol=1e-6, rel_tol=0):
                raise ValueError("送转股数未对齐")
            if round(x) < 1:
                raise ValueError("无效送转")
            row["qty"] = round(x)
        share = row["first_qty"] / row["qty"] if row["qty"] else 1
        if t.dividend:
            row["full_dividend"] += t.dividend * row["full_qty"] / row["qty"]
            row["first"] += t.dividend * share
            row["extra"] += t.dividend * (1 - share)
            row["received"] += t.dividend
        if t.qty > 0:
            cost = t.price * t.qty + t.fee
            row["paid"] += cost
            row["full_qty"] += t.qty
            if row["qty"]:
                row["extra"] -= cost
                row["additions"] += 1
            else:
                row["first"] -= cost
                row["first_qty"] = t.qty
        else:
            if t.qty < 0:
                row["sales"] += 1
            if -t.qty > row["qty"]:
                raise ValueError("卖出股数超过持仓")
            proceeds = -t.qty * t.price - t.fee
            row["received"] += proceeds
            row["first"] += proceeds * share
            row["extra"] += proceeds * (1 - share)
            row["first_qty"] += t.qty * share
        row["qty"] += t.qty
        if row["qty"] == 0:
            row.update(exit=str(t.day), net=round(row["received"] - row["paid"], 2))
            # Same terminal price, with proportional fees. This is a sensitivity, not a fill.
            row["hold_delta"] = round(
                row["full_qty"] * (t.price - t.fee / (-t.qty))
                + row["full_dividend"]
                - row["received"],
                2,
            )
            if not math.isclose(row["first"] + row["extra"], row["net"], abs_tol=0.011):
                raise ValueError("资金不平")
            row["first"] = round(row["first"], 2)
            row["extra"] = round(row["net"] - row["first"], 2)
            cycles.append(active.pop(key))
    annotate_cycles(cycles, active)
    net = round(sum(z["net"] for z in cycles), 2)
    wins = [x["net"] for x in cycles if x["net"] > 0]
    losses = [-x["net"] for x in cycles if x["net"] < 0]
    factor = sum(wins) / sum(losses) if losses else None
    streak = longest = 0
    for z in cycles:
        streak = streak + 1 if z["net"] < 0 else 0
        longest = max(longest, streak)
    first = round(sum(x["first"] for x in cycles), 2)
    n = len(cycles)
    return dict(
        source=book.source,
        closed=n,
        open=len(active),
        cycles=cycles,
        open_symbols=list(active),
        wins=len(wins),
        losses=len(losses),
        net=net,
        first=first,
        extra=round(net - first, 2),
        win_rate=len(wins) / n if n else None,
        expectancy=net / n if n else None,
        streak=longest,
        factor=factor,
        payoff=factor * len(losses) / len(wins) if losses and wins else None,
        top3=sum(sorted(wins, reverse=True)[:3]) / net if net > 0 else None,
    )


def review_exits(view, result):
    """Measure closing-price changes after an actual exit; no fictitious fills."""
    from . import extension
    from .review import close_panel

    weeks = extension.calendar(view.root, view.cut, count=104)
    stamps = [str(w[-1][0]) for w in weeks]
    targets = [row for row in result["cycles"] if row["exit"] >= str(weeks[0][0][0])]
    if not targets:
        return
    exits = {row["exit"] for row in targets}
    # Include the actual sale date even when the position was closed midweek.
    sessions = {str(d): (d, p) for w in weeks for d, p in w if str(d) in exits}
    pairs = {str(w[-1][0]): w[-1] for w in weeks} | sessions
    keys = sorted(pairs)
    files = [pairs[k][1] for k in keys]
    before = extension._stamp(files)
    index, prices = close_panel(
        [[pairs[k]] for k in keys], {x["symbol"] for x in targets}
    )
    if before != extension._stamp(files):
        raise ValueError("报价版本变化")
    dates = {d: i for i, d in enumerate(keys)}
    for row in targets:
        start = row["exit"]
        if start not in sessions:
            continue
        j = index[row["symbol"]]
        pos = next(i for i, d in enumerate(stamps) if d >= start)
        base = prices[dates[start], j]
        if not math.isfinite(base) or pos + 13 >= len(stamps):
            continue
        day = stamps[pos + 13]
        end = prices[dates[day], j]
        if math.isfinite(end):
            row.update(after_13=float(end / base - 1), through=day)


def missed(view, book):
    """Post-hoc comparison against an existing historical roster. No user data in shared caches."""
    from . import review
    from collections import defaultdict

    windows = defaultdict(list)
    # Only count names with no holding at signal time and no entry through observation end.
    for row in calculate(book)["cycles"]:
        windows[row["symbol"]].append((row["start"], row["exit"]))
    for item in book.trades:
        if item.qty > 0 and (
            not windows[item.symbol] or windows[item.symbol][-1][1] < str(item.day)
        ):
            windows[item.symbol].append((str(item.day), view.day))
    roster = review.read(
        view.root,
        view.cut,
        bucket="picks",
        origin="rebuild",
        outcome="before",
        size=10000,
    )
    start = str(book.trades[0].day)
    records = [
        r
        for r in roster["rows"]
        if r["day"] >= start
        and r["through"]
        and not r["missing"]
        and not any(
            a <= r["through"] and b >= r["day"] for a, b in windows[r["symbol"]]
        )
    ]
    return view.reply(count=len(records), rows=records[:30], since=start)


def watch_rounds(view, book, result):
    """Only the last fully closed cycle of an explicitly reconciled ledger."""
    from . import extension, waves
    from .review import close_panel

    latest = {
        r["symbol"]: r
        for r in result["cycles"]
        if r["symbol"] not in result["open_symbols"]
    }
    if not latest:
        return []
    weeks = extension.calendar(view.root, view.cut, 156)
    targets = [
        r
        for r in latest.values()
        if r["exit"] >= str(weeks[-min(104, len(weeks))][0][0])
    ]
    if not targets:
        return []
    pairs = [p for w in weeks for p in w]
    before = extension._stamp([p for _, p in pairs])
    index, px = close_panel([[p] for p in pairs], set(latest))
    if before != extension._stamp([p for _, p in pairs]):
        raise ValueError("观察窗口报价已变更")
    days = [str(d) for d, _ in pairs]
    return waves.qualified(
        book.trades,
        targets,
        days,
        {k: px[:, j].tolist() for k, j in index.items()},
        [days.index(str(w[-1][0])) for w in weeks],
    )
