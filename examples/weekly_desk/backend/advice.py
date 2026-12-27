"""Stateless reference sizing shared by the desk and authorized clients.

The caller supplies a complete portfolio marked at the requested close. Neither
account files nor browser preferences are available to this module.
"""

import math
import re
from datetime import date
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Symbol = Annotated[str, Field(pattern=r"^[0-9]{6}\.(SH|SZ|BJ)$")]
Money = Annotated[float, Field(ge=0, le=9e13)]
Fraction = Annotated[float, Field(ge=0.01, le=1, multiple_of=0.01)]


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)


class Rules(StrictInput):
    # The same keys and units as weekly-desk.rules v1.
    slots: int = Field(2, ge=1, le=10)
    entry: Fraction = 0.2
    stockCap: Fraction = 0.3
    add: Fraction = 0.1
    totalCap: Fraction = 0.8
    trial: Fraction = 0.1
    sectorCap: Fraction | None = None
    pause: Fraction = 0.3
    lock: Fraction = 0.4
    letRun: bool = True
    blockDry: bool = True
    alertWeeks: int = Field(2, ge=2, le=8)
    trendWeeks: int = Field(13, ge=4, le=26)
    exitWeeks: int = Field(10, ge=5, le=20)
    cycleWeeks: int = Field(24, ge=12, le=30)
    peakDrop: float = Field(0.2, ge=0.05, le=0.5, multiple_of=0.01)
    maxGain: float = Field(0.5, ge=0.1, le=2, multiple_of=0.01)
    allowAdd: bool = False

    @model_validator(mode="after")
    def check(self):
        if not (
            self.trial <= self.entry <= self.stockCap <= self.totalCap
            and self.add <= self.stockCap
            and (self.sectorCap or 0) <= self.totalCap
            and self.pause < self.lock
        ):
            raise ValueError("交易规则上限不一致")
        return self

    def windows(self):
        return dict(
            alert_weeks=self.alertWeeks,
            trend_weeks=self.trendWeeks,
            exit_weeks=self.exitWeeks,
            cycle_weeks=self.cycleWeeks,
        )


class Pressure(StrictInput):
    enabled: bool = False
    budget: float = Field(default=0.01, gt=0, le=1)
    gap: float = Field(default=0.05, ge=0, lt=1)


class Position(StrictInput):
    sellable: int | None = Field(default=None, ge=0, le=10**12)
    symbol: Symbol
    qty: int = Field(gt=0, le=10**12)
    cost: Money | None = Field(None, description="当前持仓总成本（元），缺失时不追加")
    cycle: bool = False


class Portfolio(StrictInput):
    pressure: Pressure = Field(default_factory=Pressure)
    account_day: date = Field(
        strict=False, description="持仓估值交易日，须与响应 day 相等"
    )
    assets: Money
    cash: Money
    peak: Money
    verified: bool
    locked: bool = False
    positions: list[Position] = Field(max_length=100)
    watch: list[Symbol] = Field(max_length=100)
    rules: Rules = Field(default_factory=Rules)
    source_id: str | None = Field(None, min_length=1, max_length=128)

    @field_validator("account_day", mode="before")
    @classmethod
    def exact_day(cls, value):
        if isinstance(value, str) and re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value
        ):
            return value
        raise ValueError("账户估值日期格式错误")

    @model_validator(mode="after")
    def check(self):
        if (
            not self.verified
            or not 0 < self.assets <= self.peak
            or self.cash > self.assets
        ):
            raise ValueError("请核对账户净值、现金和历史高点")
        if any(p.sellable is not None and p.sellable > p.qty for p in self.positions):
            raise ValueError("可卖数量超过持仓")
        if len({r.symbol for r in self.positions}) != len(self.positions) or len(
            set(self.watch)
        ) != len(self.watch):
            raise ValueError("同一持仓须合并，关注列表须去重")
        return self


def positive(value):
    return isinstance(value, (float, int)) and math.isfinite(value) and value > 0


def fee(value, sell=False):
    return (
        (max(5, value * 0.0002) + value * (0.00051 + (0.0005 if sell else 0)))
        if value > 0
        else 0
    )


def pressure_limit(account, item, lot):
    """Unadjusted reference and loss including the residual position and modeled fees."""
    price, line, close = item["price"], item["line"], item["close"]
    if not all(positive(v) for v in (price, line, close)):
        return None
    spec = account.pressure
    raw = price * line / close
    target = raw * (1 - spec.gap)
    limit = spec.budget * account.assets

    def loss(buy):
        n = item["qty"] + buy
        return max(0, price - target) * n + fee(buy * price) + fee(target * n, True)

    low, high = 0, int(account.assets / price / 100) if raw < price else 0
    while low < high:
        mid = (low + high + 1) // 2
        if loss(mid * 100) <= limit:
            low = mid
        else:
            high = mid - 1
    n = low * 100 if low * 100 >= lot else 0
    return dict(
        raw_line=raw,
        stress_price=target,
        budget=limit,
        shares=n,
        existing_loss=loss(0),
        loss=loss(n),
    )


def scenarios(account, p, price, lot):
    """Shares are hypothetical until the caller can confirm sellable inventory."""
    rows = []
    for divisor, label in [(0, "不动"), (3, "减三分之一"), (2, "减半"), (1, "退出")]:
        sell = (
            p.qty if divisor == 1 else p.qty // (divisor * 100) * 100 if divisor else 0
        )
        n = p.qty - sell
        allowed = not divisor or (
            (divisor == 1 or min(sell, n) >= lot)
            and (p.sellable is None or sell <= p.sellable)
        )
        rows.append(
            dict(
                label=label,
                available=allowed,
                verified=p.sellable is not None,
                sell=sell if allowed else None,
                remaining=n if allowed else None,
                weight=n * price / account.assets if allowed else None,
                loss=n * price * 0.10 if allowed else None,
                after_cash=account.cash + sell * price - fee(sell * price, True)
                if allowed
                else None,
            )
        )
    return rows


def calculate(account, day, market, stocks, reversals):
    """Use raw closes for capital, adjusted prices for signals. Never finance orders from pending sales."""
    rules = account.rules
    if day != account.account_day.isoformat():
        raise HTTPException(409, "持仓估值日与所选完成周末交易日不一致")
    held = {p.symbol: p for p in account.positions}
    sectors = {}
    invested = 0
    for p in held.values():
        q = stocks.get(p.symbol, {})
        if not all(
            positive(q.get(k))
            for k in (
                "raw_close",
                "close",
                "m10",
                "m30",
                "prev_close",
                "prev_m10",
                "plan_ma",
                "plan_cycle",
            )
        ):
            raise HTTPException(422, "持仓缺少同周报价或均线，停止试算")
        value = p.qty * q["raw_close"]
        invested += value
        sector = q.get("l1_name")
        sectors[sector] = sectors.get(sector, 0) + value
    if abs(invested + account.cash - account.assets) > 0.01 * (len(held) + 1) + 1e-8:
        raise HTTPException(422, "按未复权周收计算的持仓市值与现金、总资产不一致")

    labels = dict(
        up="强市", dry="缩量下跌", down="下跌", transition="过渡", side="震荡"
    )
    state = market.get("state")
    if (
        market.get("day") != day
        or state not in labels
        or market.get("return4") is None
        or not all(
            positive(market.get(k))
            for k in ("close", "ma10", "ma20", "ma20_prev", "volume_ratio")
        )
    ):
        state = "missing"
    label = labels.get(state, "同周大盘数据不足")
    drawdown = 1 - account.assets / account.peak
    lock = account.locked or drawdown >= rules.lock - 1e-12
    trial = state == "transition" or state == "dry" and not rules.blockDry
    blocked = ""
    if lock:
        blocked = "回撤已锁定，暂停开仓和加仓"
    elif drawdown >= rules.pause - 1e-12:
        blocked = "达到暂停回撤线"
    elif trial and held:
        blocked = "试仓只适用于空仓"
    elif not trial and state != "up":
        blocked = label + "，暂停开仓和加仓"
    elif len(held) > rules.slots:
        blocked = "已超过持仓数量上限"
    free = max(0, rules.slots - len(held))
    budget = dict(
        marketLabel=label, state=state, free=free, lock=lock, drawdown=drawdown
    )
    available = account.cash
    room = account.assets * rules.totalCap - invested
    exposure = dict(
        sectors=[
            dict(name=k or "行业未知", value=v, weight=v / account.assets)
            for k, v in sorted(sectors.items(), key=lambda pair: -pair[1])
        ],
        shock=invested * 0.1,
    )
    items = []
    for symbol in dict.fromkeys([*held, *account.watch]):
        p = held.get(symbol)
        q = stocks.get(symbol, {})
        qty = p.qty if p else 0
        price = q.get("raw_close")
        value = qty * (price or 0)
        cycle = p.cycle if p else trial
        weeks = rules.cycleWeeks if cycle else rules.exitWeeks
        line = q.get("plan_cycle" if cycle else "plan_ma")
        prev = q.get("plan_prev_cycle" if cycle else "plan_prev_ma")
        close = q.get("close")
        below = positive(close) and positive(line) and close < line * (1 - 1e-12)
        twice = (
            below
            and positive(prev)
            and positive(q.get("prev_close"))
            and q["prev_close"] < prev * (1 - 1e-12)
        )
        sector = q.get("l1_name")
        lot = 200 if symbol.startswith(("688", "689")) else 100
        reversal = symbol in reversals and q.get("reclaim") is True
        trend = (
            q.get("plan_trend")
            and positive(q.get("h4"))
            and positive(close)
            and close > q["h4"]
        )
        item = dict(
            symbol=symbol,
            name=q.get("name") or symbol,
            qty=qty,
            value=value,
            price=price,
            cycle=cycle,
            weeks=weeks,
            line=line,
            prev=prev,
            twice=twice,
            close=close,
            action="持有" if p else "等待",
            limit=0,
            cap="",
            target=qty,
            sector=sector,
        )
        item["pressure"] = pressure_limit(account, item, lot)
        if p:
            item["scenarios"] = scenarios(account, p, price, lot)
            item["sellable"] = p.sellable
        if not all(map(positive, (price, close, line))):
            item.update(action="待核对", reason="周线、股数或估值不完整")
        elif p and below:
            item.update(
                action="退出",
                target=0,
                reason=f"连续两周收在 {weeks} 周线下方"
                if twice
                else f"周收跌破 {weeks} 周线",
            )
        elif p and not rules.letRun and value > account.assets * rules.stockCap + 0.001:
            sell = min(
                qty,
                max(
                    lot,
                    math.ceil(
                        (value - account.assets * rules.stockCap) / price / 100 - 1e-10
                    )
                    * 100,
                ),
            )
            item.update(
                action="退出" if sell == qty else "减仓",
                target=qty - sell,
                reason=f"超过单股 {rules.stockCap:.0%} 上限",
            )
        elif blocked:
            item.update(
                reason=f"守住 {weeks} 周线，暂不追加"
                if p
                else ("放量收复，" if reversal else "") + blocked
            )
        elif p and (not rules.allowAdd or cycle or not p.cost or p.cost >= value):
            item.update(
                reason="守住周期线，暂不追加"
                if cycle
                else "守住趋势线，未开启追加"
                if not rules.allowAdd
                else "仅对已核实的盈利仓追加"
            )
        elif not (reversal if trial else trend):
            item.update(
                reason="启动预警，等待确认"
                if q.get("alert")
                else "尚未确认放量收复"
                if trial
                else "放量收复，等待趋势确认"
                if reversal
                else "等待趋势突破"
            )
        elif (
            below
            or q.get("danger") is not False
            or q.get("twice") is not False
            or not positive(q.get("m30"))
            or close <= q["m30"]
            or re.match(r"^(\*?ST|退市)", q.get("name") or "", re.I)
        ):
            item.update(reason="存在转弱信号或风险依据不全")
        elif q.get("r13") is None or not positive(q.get("plan_adv20")):
            item.update(reason="涨幅或成交额待核对")
        elif q["r13"] > rules.maxGain + 1e-12:
            item.update(
                action="持有" if p else "不追高",
                reason=f"13 周涨幅 {q['r13']:+.1%}，超过上限",
            )
        elif not p and not free:
            item.update(
                reason="本次试仓名额已用" if trial else "没有空位，不预支卖出名额"
            )
        elif rules.sectorCap is not None and (
            not sector or None in sectors or "" in sectors
        ):
            item.update(reason="缺少行业，无法核对集中度")
        else:
            caps = [
                (
                    account.assets
                    * (rules.trial if trial else rules.add if p else rules.entry),
                    "试仓规模" if trial else "单次追加" if p else "首次开仓",
                ),
                (account.assets * rules.stockCap - value, "单股上限"),
                (room, "总仓上限"),
                (q["plan_adv20"] * 0.01, "日均成交额的 1%"),
                (
                    min((available - 5) / 1.0005, available / 1.0007),
                    "可用现金（预留费用）",
                ),
            ]
            if rules.sectorCap is not None:
                caps.append(
                    (
                        account.assets * rules.sectorCap - sectors.get(sector, 0),
                        "同行业上限",
                    )
                )
            if account.pressure.enabled:
                available_shares = item["pressure"]["shares"] if item["pressure"] else 0
                caps.append((price * available_shares, "压力上限"))
            limit, cap = min(caps, key=lambda pair: pair[0])
            shares = math.floor((limit + 1e-8) / price / 100) * 100
            if shares < lot or shares > 2**53 - 1:
                item.update(cap=cap, reason=f"{cap}限制，额度不足 {lot} 股")
            else:
                amount = shares * price
                available -= amount * 1.0005 + max(5, amount * 0.0002)
                room -= amount
                sectors[sector] = sectors.get(sector, 0) + amount
                if not p:
                    free = 0 if trial else free - 1
                item.update(
                    action="试仓" if trial else "加仓" if p else "买入",
                    target=qty + shares,
                    limit=limit,
                    cap=cap,
                    reason="空仓放量收复，仅试一只"
                    if trial
                    else "底仓盈利，再次突破四周高点"
                    if p
                    else "突破前四周高点，趋势确认",
                )
        item["delta"] = item["target"] - qty
        item["target_weight"] = item["target"] * (price or 0) / account.assets
        if item["pressure"]:
            target = item["pressure"]["stress_price"]
            item["pressure"]["after_loss"] = (
                max(0, price - target) * item["target"]
                + fee(item["target"] * target, True)
                + fee(abs(item["delta"]) * price, item["delta"] < 0)
            )
        items.append(item)
    reference = invested + sum(i["delta"] * (i["price"] or 0) for i in items)
    return dict(
        items=items,
        exposure=exposure,
        pressure=account.pressure.model_dump(),
        budget=budget,
        ready=True,
        assets=account.assets,
        cash=account.cash,
        blocked=blocked,
        trial=trial,
        invested=invested,
        reference=reference,
    )
