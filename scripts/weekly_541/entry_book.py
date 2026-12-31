"""Paired entry/holding experiments using the production paper-account primitives."""

from collections import Counter
from dataclasses import dataclass, replace
from datetime import date
import math

from examples.weekly_desk.backend import validation_engine as engine

# (entry family, protection group, exit variant). A, B, C are existing ledgers.
PLANS = {
    "A": ("all", "A", "base"),
    "A-C": ("all", "C", "base"),
    "A20": ("all", "A", "twenty"),
    "A-half20": ("all", "A", "half20"),
    "first": ("first", "A", "base"),
    "base": ("base", "A", "base"),
    "pullback": ("pullback", "A", "base"),
    "half": ("first", "A", "base"),
    "staged": ("first", "A", "base"),
    "first-C": ("first", "C", "base"),
    "first20": ("first", "A", "twenty"),
    "first-half20": ("first", "A", "half20"),
}
FIXED = tuple(k for k, (route, _, _) in PLANS.items() if route != "all")
DURATION = 13
WAIT_SALE = 20
CASH = 200_000.0


@dataclass(frozen=True, slots=True)
class Observation:
    day: date
    week: int
    symbol: str
    regime: str
    group: str
    rank: int
    price: float
    gain13: float


def fill(order, frame, q, factor):
    if frame.day <= order.signal:
        raise ValueError("买单必须在信号后执行")
    rejected = engine._gate(q, False)
    if rejected or q.opening > order.ceiling + 1e-8:
        return None, rejected or "over_budget"
    return engine.Position.enter(order, frame.day, q, factor), None


def add(position, lot):
    if position.pending or position.exit or lot.bought <= position.bought:
        raise ValueError("追加与退出、持有日冲突")
    position.cost += lot.cost
    position.units += lot.units
    position.cost_per_unit = position.cost / position.units


def continuation(position, frame, symbol, nav, cash, space, factor=1, capacity=0.01):
    if position.pending or position.exit or position.mark <= position.cost_per_unit:
        return None
    budget = min(0.1 * nav, 0.2 * nav - position.value, space)
    order = engine._entry(
        frame, symbol, False, budget, cash, multiplier=factor, capacity=capacity
    )
    return replace(order, reason="add") if order else None


def reserved(frame, order, factor):
    gross = order.qty * order.ceiling
    return gross + factor * engine._fee(gross, frame.day, False)


class Replay(engine.Account):
    """Only the ranked opportunity list and the one optional top-up differ."""

    def __init__(self, plan, slots, first, last, tag, stress="normal", skip=None):
        self.plan = plan
        self.route, group, variant = PLANS[plan]
        super().__init__(group, slots, variant, stress)
        self.first, self.last, self.tag = first, last, tag
        self.skip = skip
        self.extra = []
        self.weekly = []
        self.minimum = None
        if plan in ("half", "staged"):
            self.weight = 0.1

    def opening(self, frame):
        super().opening(frame)
        for order in self.extra:
            p = self.book[order.symbol]
            result, why = fill(order, frame, frame.quote(order.symbol), self.multiplier)
            if not result:
                self.log(frame, order, "rejected", why, order.qty)
            else:
                lot, gross, fee = result
                add(p, lot)
                self.cash -= lot.cost
                self.log(
                    frame, order, "filled", None, order.qty, gross, fee, p.entry.signal
                )
        self.extra = []

    def update(self, frame, routes):
        if self.minimum is None:
            self.minimum = frame.day
        if frame.week is None:
            super().step(frame)
            return
        if self.route == "all":
            rank = frame.trend
        else:
            rank = tuple(a.symbol for a in routes[self.route] if a.day >= self.first)
        cycle = frame.cycle
        if self.skip:
            rank = tuple(k for k in rank if k != self.skip)
            cycle = tuple(k for k in cycle if k != self.skip)
        if self.stress == "reverse":
            rank, cycle = rank[::-1], cycle[::-1]
        super().step(replace(frame, trend=rank, cycle=cycle))
        self.weekly.append((frame.day, self.nav))
        if self.plan != "staged" or self.paused or frame.state != "up":
            return
        # Keep the same seats and reserve every new order at the prior close first.
        cash = self.cash - sum(reserved(frame, o, self.multiplier) for o in self.buys)
        room = (
            0.8 * self.nav
            - sum(p.value for p in self.book.values())
            - sum(o.qty * frame.quote(o.symbol).close for o in self.buys)
        )
        for origin in routes["staged"]:
            p = self.book.get(origin.symbol)
            if not p or p.entry.signal != origin.day or p.entry.reason == "cycle":
                continue
            order = continuation(
                p,
                frame,
                origin.symbol,
                self.nav,
                cash,
                room,
                self.multiplier,
                self.capacity,
            )
            if order:
                self.extra.append(order)
                self.log(frame, order, "pending", qty=order.qty)
                cash -= reserved(frame, order, self.multiplier)
                room -= order.qty * frame.quote(order.symbol).close

    def finish(self, frame):
        summary = self.report(frame, self.minimum)
        pnl = Counter()
        for item in summary["trades"]:
            pnl[item["symbol"]] += item["pnl"]
        winner = max(sorted(pnl), key=pnl.get) if pnl else None
        return dict(
            plan=self.plan,
            seats=self.slots,
            period=self.tag,
            stress=self.stress,
            start=self.minimum,
            end=frame.day,
            cagr=summary["cagr"],
            total=summary["total"],
            dd=summary["dd"],
            closed=summary["closed"],
            open=summary["opened"],
            halves=summary["halves"],
            fees=summary["fees"],
            exposure=summary["average_exposure"],
            turnover=summary["turnover"],
            paused=sum(r["paused"] for r in self.curve),
            locked=summary["locked"],
            top=winner,
            top_pnl=pnl.get(winner, 0.0),
            skipped_symbol=self.skip,
            pending=len(summary["pending"]) + len(self.extra),
            adds=sum(
                e["status"] == "filled" and e["trigger"] == "add" for e in self.events
            ),
            denied=sum(e["status"] == "rejected" for e in self.events),
            delayed=sum(e["status"] == "deferred" for e in self.events),
            writeoffs=sum(e["status"] == "writeoff" for e in self.events),
        )


class Lot:
    """A single independent nominal budget; no reinvestment after an exit."""

    def __init__(self, plan):
        self.plan = plan
        self.route, self.group, self.variant = PLANS[plan]
        self.position = self.order = self.add_day = None
        self.peak = self.cash = CASH
        self.dd = 0.0
        self.held_at_50 = False
        self.reason = "waiting"
        self.add_result = ""

    def mark(self, frame, q, deadline):
        if self.order:
            result, why = fill(self.order, frame, q, 1)
            if result:
                lot = result[0]
                if self.position:
                    add(self.position, lot)
                    self.add_day = frame.day
                    self.add_result = "filled"
                else:
                    self.position = lot
                    self.reason = "filled"
                self.cash -= lot.cost
            elif self.position:
                self.add_result = why
            else:
                self.reason = why
            self.order = None
        p = self.position
        if p is None or p.exit:
            return
        if p.pending or q.delisted:
            _, _, _, gross, fee = p.sell(frame.day, q)
            self.cash += gross - fee
        if not p.exit:
            order = p.observe(frame, q, self.group, self.variant)
            if order:
                p.pending = order
            if deadline and (not p.pending or p.pending.action == "half"):
                p.pending = engine.Order(
                    p.entry.symbol, frame.day, "horizon", "exit", frame.week
                )
        value = self.cash + p.value
        if self.cash < -0.00001 or not math.isclose(value - CASH, p.pnl, abs_tol=1e-6):
            raise ValueError("固定预算未对账")
        self.peak = max(self.peak, value)
        self.dd = min(self.dd, value / self.peak - 1)

    def apply(self, frame, symbol, method):
        if method == self.route and self.reason == "waiting":
            budget = CASH / 2 if self.plan in ("half", "staged") else CASH
            self.order = engine._entry(frame, symbol, False, budget, self.cash)
            self.reason = "pending" if self.order else "unavailable"
        if method == "staged" and self.plan == "staged" and self.position:
            self.order = continuation(
                self.position, frame, symbol, 5 * CASH, self.cash, self.cash
            )
            self.add_result = "pending" if self.order else "unavailable"

    def export(self, case):
        p = self.position
        complete = (not p or bool(p.exit)) and not self.order
        return dict(
            **case,
            plan=self.plan,
            status=self.reason,
            add_result=self.add_result,
            signal=p.entry.signal if p else None,
            bought=p.bought if p else None,
            add_day=self.add_day,
            exit=p.exit if p else None,
            exit_reason=p.reason if p else "",
            half=p.half_day if p else None,
            invested=p.cost if p else 0,
            net=(self.cash / CASH - 1) if complete else None,
            dd=self.dd if complete else None,
            held_at_50=self.held_at_50,
        )


class Pair:
    def __init__(self, origin):
        self.origin = origin
        plans = FIXED if origin.group == "first" else ("first",)
        self.lots = [Lot(p) for p in plans]
        self.deadline = None
        self.days_after = 0
        self.high50 = None
        self.through = None
        self.complete = True
        self.shapes = {}

    def submit(self, frame, method, allowed):
        self.shapes[method] = frame.day, allowed
        if allowed:
            for lot in self.lots:
                lot.apply(frame, self.origin.symbol, method)

    def mark(self, frame):
        self.through = frame.day
        if self.deadline:
            self.days_after += 1
        q = frame.quote(self.origin.symbol)
        if frame.week == self.origin.week + DURATION:
            self.deadline = frame.day
        for lot in self.lots:
            lot.mark(frame, q, self.deadline == frame.day)
        if frame.week is not None and self.days_after == 0:
            if not q.close or not q.scale:
                self.complete = False
            elif self.high50 is None and q.close * q.scale >= 1.5 * self.origin.price:
                self.high50 = frame.day
                for lot in self.lots:
                    lot.held_at_50 = bool(lot.position and not lot.position.exit)

    def export(self):
        row = dict(
            day=self.origin.day,
            symbol=self.origin.symbol,
            rank=self.origin.rank,
            group=self.origin.group,
            regime=self.origin.regime,
            gain13=self.origin.gain13,
            horizon=self.deadline,
            through=self.through,
            high50=self.high50,
            complete=self.complete,
        )
        for key in ("base", "pullback", "staged"):
            d, accepted = self.shapes.get(key, (None, False))
            row[key] = d
            row[key + "_allowed"] = accepted
        for lot in self.lots:
            yield lot.export(row)
