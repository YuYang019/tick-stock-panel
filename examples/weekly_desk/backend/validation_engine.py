"""Frozen A/B/C experiments. Never read or mutate a personal trading account."""

from dataclasses import dataclass, replace
from datetime import date
import math
from pathlib import Path
from statistics import fmean, median

from . import validation_data

VERSION = "weekly-validation-4"
PARALLEL = "supply-1"
SHADOW = ("reference", "tight", "repeat", "linked")
GROUPS = ("A", "B", "C")
CAPITAL = 1_000_000.0
WINDOW = 26


def _fee(amount, day, sell):
    transfer = 0.00002 if day < date(2022, 4, 29) else 0.00001
    tax = 0.001 if day < date(2023, 8, 28) else 0.0005
    return max(5.0, amount * 0.0002) + amount * (
        0.0005 + transfer + (tax if sell else 0)
    )


def _lot(symbol):
    return 200 if symbol.startswith(("688", "689")) else 100


def _gate(q, sell):
    if q.delisted:
        return "delist"
    if q.suspended:
        return "suspension"
    if not q.opening or not q.scale or not q.close:
        return "missing"
    if not q.upper or not q.lower:
        return "no_limits"
    if sell and q.opening <= q.lower + 0.005:
        return "limit_down"
    if not sell and q.opening >= q.upper - 0.005:
        return "limit_up"
    if not q.lower - 0.005 <= q.opening <= q.upper + 0.005:
        return "price_error"
    return ""


@dataclass(frozen=True, slots=True)
class Order:
    symbol: str
    signal: date
    reason: str
    action: str
    week: int | None
    qty: int = 0
    ceiling: float = 0.0


def _entry(day, symbol, cycle, budget, cash, *, multiplier=1, capacity=0.01):
    quote = day.quote(symbol)
    if not quote.close or not quote.scale or quote.delisted:
        return None
    pct = (
        0.3
        if symbol.endswith(".BJ")
        else (
            0.2
            if _lot(symbol) == 200
            or (symbol.startswith("30") and day.day >= date(2020, 8, 21))
            else 0.1
        )
    )
    ceiling = math.ceil(quote.close * (1 + pct) * 100 - 1e-6) / 100
    room = min(budget, quote.amount * capacity)
    n = 100 * math.floor(
        min(
            room / quote.close,
            (cash - 5 * multiplier) / (ceiling * (1 + 0.00072 * multiplier)),
        )
        / 100
    )
    if n < _lot(symbol):
        return None
    return Order(
        symbol, day.day, "cycle" if cycle else "trend", "buy", day.week, n, ceiling
    )


@dataclass(slots=True)
class Position:
    entry: Order
    bought: date
    cost: float
    units: float
    mark: float
    proceeds: float = 0.0
    pending: Order | None = None
    half_signal: date | None = None
    half_day: date | None = None
    half_reason: str = ""
    # Observation only. Keep the undiluted unit cost through corporate actions.
    cost_per_unit: float = 0.0
    reviewed: bool = False
    multiplier: int = 1
    best: float = 0.0
    initial: float = 0.0
    exit: date | None = None
    reason: str = "open"

    @classmethod
    def enter(cls, order, day, q, multiplier=1):
        gross = q.opening * order.qty
        fee = _fee(gross, day, False) * multiplier
        return (
            cls(
                order,
                day,
                gross + fee,
                order.qty / q.scale,
                q.close * q.scale,
                multiplier=multiplier,
                initial=q.opening * q.scale,
                cost_per_unit=(gross + fee) * q.scale / order.qty,
            ),
            gross,
            fee,
        )

    @property
    def value(self):
        return self.units * self.mark

    @property
    def pnl(self):
        return self.value + self.proceeds - self.cost

    @property
    def ret(self):
        return self.pnl / self.cost

    def sell(self, day, q):
        if q.delisted:
            self.exit, self.reason, self.units, self.pending = day, "delist", 0.0, None
            return "writeoff", "delist", 0, 0.0, 0.0
        order = self.pending
        if day <= self.bought or day <= order.signal:
            raise ValueError("卖出早于允许的交易日")
        blocked = _gate(q, True)
        if blocked:
            return "deferred", blocked, 0, 0.0, 0.0
        qty = self.units * q.scale
        self.pending = None
        if order.action == "half":
            n = 100 * math.floor((qty + 1e-6) / 200)
            if min(n, qty - n) < _lot(order.symbol) - 1e-5:
                return "rejected", "lot_size", 0, 0.0, 0.0
            self.half_day, self.half_signal, self.half_reason = (
                day,
                order.signal,
                order.reason,
            )
            self.units *= 1 - n / qty
            qty = n
        else:
            self.exit, self.reason, self.units = day, order.reason, 0.0
        gross = qty * q.opening
        fee = _fee(gross, day, True) * self.multiplier
        self.proceeds += gross - fee
        return "filled", order.reason, qty, gross, fee

    def observe(self, frame, q, group, variant="base"):
        if q.close and q.scale:
            self.mark = q.close * q.scale
            self.best = max(self.best, self.mark)
        elif not q.suspended:
            raise ValueError("模拟持仓缺少当日报价且没有停牌依据")
        else:
            return None
        cycle = self.entry.reason == "cycle"
        # The formal exit supersedes a delayed trim, including on the same day.
        use_twenty = (
            not cycle and variant in ("twenty", "half20") and q.ma20 is not None
        )
        line = q.ma24 if cycle else q.ma20 if use_twenty else q.ma10
        if frame.week is not None and line and self.mark < line * (1 - 1e-12):
            if not self.pending or self.pending.action == "half":
                return Order(
                    self.entry.symbol,
                    frame.day,
                    "ma24" if cycle else "ma20" if use_twenty else "ma10",
                    "exit",
                    frame.week,
                )
        if (
            use_twenty
            and variant == "half20"
            and not self.half_day
            and not self.pending
            and frame.week is not None
            and q.ma10
            and self.mark < q.ma10 * (1 - 1e-12)
        ):
            return Order(self.entry.symbol, frame.day, "half10", "half", frame.week)
        if (
            variant == "repeat"
            and q.repeated
            and frame.week is not None
            and not cycle
            and not self.half_day
            and not self.pending
        ):
            return Order(self.entry.symbol, frame.day, "repeat", "half", frame.week)
        if group == "A" or cycle or self.half_day or self.pending:
            return None
        if q.confirm and frame.week is not None and frame.week > self.entry.week + 1:
            reason = "volume"
        elif group == "C" and q.blade:
            reason = "blade"
        elif group == "C" and q.high and self.bought < frame.day:
            reason = "high"
        else:
            return None
        return Order(self.entry.symbol, frame.day, reason, "half", frame.week)


def _date(value):
    return str(value) if value else None


def _trade(p, name):
    return dict(
        symbol=p.entry.symbol,
        name=name,
        signal=str(p.entry.signal),
        buy=str(p.bought),
        exit=_date(p.exit),
        cycle=p.entry.reason == "cycle",
        entry=p.entry.reason,
        cost=p.cost,
        pnl=p.pnl,
        ret=p.ret,
        half=bool(p.half_day),
        half_signal=_date(p.half_signal),
        half_day=_date(p.half_day),
        half_reason=p.half_reason,
        reason=p.reason,
    )


class Account:
    def __init__(self, group, slots, variant="base", stress=""):
        self.multiplier = 2 if stress == "fees" else 1
        self.capacity = 0.001 if stress == "thin" else 0.01
        self.weight = 0.4 / slots if stress == "equal" else 0.2
        self.stress = stress
        self.watch_start = {}
        self.variant = variant
        self.watch = {}
        self.elapsed = 0
        self.group, self.slots = group, slots
        self.nav = self.cash = self.peak = CAPITAL
        self.locked = self.paused = False
        self.book = {}
        self.buys = []
        self.trades = []
        self.events = []
        self.curve = []

    def log(
        self, frame, order, status, reason=None, qty=0, gross=0.0, fee=0.0, origin=None
    ):
        q = frame.quote(order.symbol)
        p = self.book.get(order.symbol)
        self.events.append(
            dict(
                day=str(frame.day),
                signal=str(order.signal),
                symbol=order.symbol,
                name=q.name,
                action=order.action,
                status=status,
                reason=reason or order.reason,
                trigger=order.reason,
                gain13=q.gain13,
                qty=qty,
                price=q.opening if status == "filled" else None,
                gross=gross,
                fee=fee,
                cash=self.cash,
                remaining=(p.units * q.scale if p and q.scale else None if p else 0.0),
                origin=str(origin or order.signal),
                state=frame.state,
                close=q.close,
                ma10=q.ma10,
                ma24=q.ma24,
                adjusted_close=q.close * q.scale if q.close and q.scale else None,
            )
        )

    def opening(self, frame):
        for symbol, p in list(self.book.items()):
            q = frame.quote(symbol)
            if not p.pending and not q.delisted:
                continue
            order = p.pending or Order(symbol, frame.day, "delist", "exit", frame.week)
            status, reason, qty, gross, fee = p.sell(frame.day, q)
            self.cash += gross - fee
            if p.exit:
                self.trades.append(_trade(p, q.name))
                if (
                    self.variant in ("sold", "both")
                    and p.reason == "ma10"
                    and p.best >= 1.2 * p.initial
                ):
                    self.watch[symbol] = self.elapsed
                if (
                    self.variant == "recover13"
                    and symbol in self.watch_start
                    and p.reason == "ma10"
                ):
                    self.watch[symbol] = self.watch_start.pop(symbol)
                del self.book[symbol]
            self.log(frame, order, status, reason, qty, gross, fee, p.entry.signal)
        for order in self.buys:
            q = frame.quote(order.symbol)
            if order.signal >= frame.day or order.symbol in self.book:
                raise ValueError("模拟入场时序异常")
            problem = _gate(q, False)
            if problem or q.opening > order.ceiling + 1e-8:
                self.log(frame, order, "rejected", problem or "over_budget", order.qty)
                continue
            p, gross, fee = Position.enter(order, frame.day, q, self.multiplier)
            self.watch.pop(order.symbol, None)
            self.watch_start.pop(order.symbol, None)
            self.book[order.symbol] = p
            self.cash -= p.cost
            self.log(frame, order, "filled", None, order.qty, gross, fee)
        self.buys = []

    def step(self, frame):
        self.opening(frame)
        if frame.week is not None:
            self.elapsed += 1
            horizon = 12 if self.variant == "recover13" else 52
            self.watch = {
                k: t for k, t in self.watch.items() if self.elapsed - t <= horizon
            }
        for symbol, p in self.book.items():
            before = p.best
            order = p.observe(frame, frame.quote(symbol), self.group, self.variant)
            if (
                self.variant == "recover13"
                and order
                and order.reason == "ma10"
                and before >= 1.2 * p.initial
            ):
                self.watch_start[symbol] = self.elapsed
            if order:
                if p.pending:
                    self.log(
                        frame,
                        p.pending,
                        "superseded",
                        "formal_exit",
                        origin=p.entry.signal,
                    )
                p.pending = order
                self.log(frame, order, "pending", origin=p.entry.signal)
        value = sum(p.value for p in self.book.values())
        self.nav = self.cash + value
        if self.cash < -0.00001 or len(self.book) > self.slots:
            raise ValueError("模拟现金或持仓数量越限")
        self.peak = max(self.nav, self.peak)
        dd = self.nav / self.peak - 1
        self.locked |= dd <= -0.4 + 1e-12
        self.paused = self.locked or dd <= -0.3 + 1e-12
        self.curve.append(
            dict(
                day=str(frame.day),
                nav=self.nav,
                cash=self.cash,
                count=len(self.book),
                drawdown=dd,
                peak=self.peak,
                paused=self.paused,
                locked=self.locked,
                exposure=value / self.nav if self.nav else 0.0,
            )
        )
        if self.paused or frame.week is None:
            return
        cycle = frame.state == "transition" and not self.book
        if not cycle and frame.state != "up":
            return
        # Record the first renewed eligible breakout after a partial sale. Never
        # alter cash, the experimental position, or the user's formal settings.
        if not cycle:
            for symbol, p in self.book.items():
                if (
                    p.half_day
                    and not p.reviewed
                    and not p.pending
                    and frame.day.isocalendar()[:2] > p.half_day.isocalendar()[:2]
                    and (symbol in frame.trend or frame.quote(symbol).overextended)
                    and p.mark > p.cost_per_unit
                ):
                    stretched = frame.quote(symbol).overextended
                    p.reviewed = not stretched
                    self.log(
                        frame,
                        Order(
                            symbol,
                            frame.day,
                            "overextended" if stretched else "renewed",
                            "review",
                            frame.week,
                        ),
                        "watch",
                        origin=p.entry.signal,
                    )
        free = 1 if cycle else self.slots - len(self.book)
        cash = self.cash
        space = 0.8 * self.nav - value
        normal = frame.trend
        if self.variant in ("reset", "both", "tight") and frame.expanded is not None:
            normal = frame.expanded
        retry = sorted(
            (
                s
                for s in self.watch
                if (
                    frame.quote(s).recovered
                    if self.variant == "recover13"
                    else frame.quote(s).rebreak
                )
            ),
            key=lambda s: (-frame.quote(s).relative, s),
        )
        for symbol in frame.cycle if cycle else dict.fromkeys((*retry, *normal)):
            if not free:
                break
            if symbol in self.book:
                continue
            budget = min(space, (0.1 if cycle else self.weight) * self.nav)
            order = _entry(
                frame,
                symbol,
                cycle,
                budget,
                cash,
                multiplier=self.multiplier,
                capacity=self.capacity,
            )
            if order:
                if not cycle and (symbol in retry or symbol not in frame.trend):
                    order = replace(
                        order, reason="reentry" if symbol in retry else "reset"
                    )
                ceiling = order.ceiling * order.qty
                cash -= ceiling + _fee(ceiling, frame.day, False) * self.multiplier
                space -= order.qty * frame.quote(symbol).close
                free -= 1
                self.buys.append(order)
                self.log(frame, order, "pending", qty=order.qty)

    def report(self, frame, start):
        trades = self.trades + [
            _trade(p, frame.quote(s).name) for s, p in self.book.items()
        ]
        fills = [r for r in self.events if r["status"] == "filled"]
        delta = math.fsum(
            r["gross"] * (-1 if r["action"] == "buy" else 1) - r["fee"] for r in fills
        )
        if (
            abs(self.nav - CAPITAL - sum(p["pnl"] for p in trades)) > 0.001
            or abs(self.cash - CAPITAL - delta) > 0.001
        ):
            raise ValueError("模拟现金与逐笔盈亏核对失败")
        period = (frame.day - start).days
        orders = self.buys + [p.pending for p in self.book.values() if p.pending]
        keys = {(r.symbol, str(r.signal), r.action) for r in orders}
        pending = [
            e
            for e in self.events
            if e["status"] == "pending"
            and (e["symbol"], e["signal"], e["action"]) in keys
        ]
        return dict(
            group=self.group,
            variant=self.variant,
            slots=self.slots,
            nav=self.nav,
            cash=self.cash,
            peak=self.peak,
            locked=self.locked,
            paused=self.paused,
            total=self.nav / CAPITAL - 1,
            cagr=(self.nav / CAPITAL) ** (365.25 / period) - 1 if period else None,
            dd=min(r["drawdown"] for r in self.curve),
            closed=len(self.trades),
            opened=len(self.book),
            halves=sum(r["half"] for r in trades),
            fees=sum(r["fee"] for r in fills),
            turnover=sum(r["gross"] for r in fills)
            / fmean(r["nav"] for r in self.curve),
            average_exposure=fmean(r["exposure"] for r in self.curve),
            curve=self.curve,
            trades=trades,
            events=self.events,
            pending=pending,
        )


class Paired:
    """Same frozen entries, equal initial budget, no reinvestment before expiry."""

    def __init__(self):
        self.last = {}
        self.orders = []
        self.active = {}
        self.rows = []
        self.rejected = 0

    def step(self, frame):
        for order in self.orders:
            q = frame.quote(order.symbol)
            if _gate(q, False) or q.opening > order.ceiling + 1e-8:
                self.rejected += 1
                continue
            self.active[order.symbol] = [
                Position.enter(order, frame.day, q)[0] for _ in GROUPS
            ]
        self.orders = []
        for symbol, positions in list(self.active.items()):
            q = frame.quote(symbol)
            for group, p in zip(GROUPS, positions, strict=True):
                if p.exit:
                    continue
                if p.pending or q.delisted:
                    p.sell(frame.day, q)
                if not p.exit:
                    new = p.observe(frame, q, group)
                    if new:
                        p.pending = new
            base = positions[0]
            if frame.week is not None and frame.week - base.entry.week >= WINDOW:
                self.rows.append(
                    dict(
                        symbol=symbol,
                        name=q.name,
                        signal=str(base.entry.signal),
                        buy=str(base.bought),
                        end=str(frame.day),
                        returns={
                            g: p.ret for g, p in zip(GROUPS, positions, strict=True)
                        },
                        halves={
                            g: _date(p.half_day)
                            for g, p in zip(GROUPS, positions, strict=True)
                        },
                        exits={
                            g: _date(p.exit)
                            for g, p in zip(GROUPS, positions, strict=True)
                        },
                    )
                )
                del self.active[symbol]
        if frame.week is None or frame.state != "up":
            return
        for symbol in frame.trend:
            if frame.week - self.last.get(symbol, -WINDOW) < WINDOW:
                continue
            self.last[symbol] = frame.week
            order = _entry(frame, symbol, False, CAPITAL * 0.20, CAPITAL)
            if order:
                self.orders.append(order)
            else:
                self.rejected += 1

    def report(self):
        groups = []
        for group in GROUPS:
            values = [r["returns"][group] for r in self.rows]
            diff = [r["returns"][group] - r["returns"]["A"] for r in self.rows]
            groups.append(
                dict(
                    group=group,
                    n=len(values),
                    mean=fmean(values) if values else None,
                    median=median(values) if values else None,
                    loss20=sum(v < -0.2 for v in values),
                    win50=sum(v >= 0.50 for v in values),
                    early=sum(bool(r["halves"][group]) for r in self.rows),
                    better=sum(d > 1e-10 for d in diff),
                    worse=sum(d < -1e-10 for d in diff),
                )
            )
        return dict(
            count=len(self.rows) + len(self.active),
            mature=len(self.rows),
            pending=len(self.active),
            queued=len(self.orders),
            rejected=self.rejected,
            groups=groups,
            rows=self.rows,
        )


def replay(tape, start, *, parallel_start=None):
    parallel_start = parallel_start or start
    parallel = [
        Account("C" if v == "linked" else "A", n, v) for n in (2, 3) for v in SHADOW
    ]
    opportunities = []
    sold = {}
    counts = {n: 0 for n in (2, 3)}
    accounts = [Account(group, slots) for slots in (2, 3) for group in GROUPS]
    experiments = [
        Account(g, n, v)
        for v in ("sold", "reset", "both")
        for n in (2, 3)
        for g in GROUPS
    ]
    stress = [
        Account(a.group, a.slots, a.variant, mode)
        for a in accounts + experiments
        for mode in ("fees", "thin", "equal")
    ]
    comparisons = [
        Account("A", n, variant)
        for n in (2, 3)
        for variant in ("twenty", "half20", "recover13")
    ]
    ledgers = accounts + experiments + stress + comparisons
    paired = Paired()
    weeks = 0
    last = None
    for frame in tape:
        if frame.day < start or (last and frame.day <= last.day):
            raise ValueError("模拟交易日重复或顺序不一致")
        weeks += int(frame.week is not None)
        for account in ledgers:
            account.step(frame)
        if frame.day >= parallel_start:
            for shadow in parallel:
                shadow.step(frame)
                if shadow.variant == "reference":
                    for event in shadow.events[counts[shadow.slots] :]:
                        if event["action"] == "exit" and event["status"] == "filled":
                            scale = frame.quote(event["symbol"]).scale
                            if scale:
                                sold[shadow.slots, event["symbol"], event["day"]] = [
                                    event["price"] * scale,
                                    0,
                                ]
                    counts[shadow.slots] = len(shadow.events)
            if frame.week is not None:
                follow = []
                for key, (base, age) in list(sold.items()):
                    n, k, day = key
                    if day == str(frame.day):
                        continue
                    q = frame.quote(k)
                    change = (
                        q.close * q.scale / base - 1 if q.close and q.scale else None
                    )
                    follow.append(
                        dict(symbol=k, slots=n, exit=day, age=age + 1, change=change)
                    )
                    if age >= 12:
                        del sold[key]
                    else:
                        sold[key][1] += 1
                opportunities.append(
                    dict(
                        day=str(frame.day),
                        state=frame.state,
                        follow=follow,
                        trend=list(frame.trend),
                        cycle=list(frame.cycle),
                        over=list(frame.over),
                    )
                )
        paired.step(frame)
        last = frame
    if not last:
        raise ValueError("验证时间内无交易日")
    sensitivity = {}
    for account in stress:
        r = account.report(last, start)
        key = (account.variant, account.group, account.slots)
        sensitivity.setdefault(key, {})[account.stress] = dict(
            cagr=r["cagr"], dd=r["dd"]
        )

    def finish(account):
        r = account.report(last, start)
        r["stress"] = sensitivity[account.variant, account.group, account.slots]
        return r

    return dict(
        version=VERSION,
        start=str(start),
        day=str(last.day),
        weeks=weeks,
        accounts=[finish(a) for a in accounts],
        experiments=[finish(a) for a in experiments],
        comparisons=[a.report(last, start) for a in comparisons],
        paired=paired.report(),
        parallel_version=PARALLEL,
        parallel_start=str(parallel_start),
        parallel=[a.report(last, parallel_start) for a in parallel]
        if last.day >= parallel_start
        else [],
        opportunities=opportunities,
    )


def run(
    root: Path, cut: date, start: date, *, raw: Path | None = None, parallel_start=None
):
    """Consume only local snapshots, starting with the first allowed signal close."""
    data = Path(root)
    source = Path(raw) if raw else data / "research/weekly-validation-inputs"
    return replay(
        validation_data.sessions(data, cut, start, source),
        start,
        parallel_start=parallel_start,
    )
