"""Weekly closing evidence and newer daily changes remain independent."""

from datetime import date, timedelta
from fastapi import Depends, HTTPException
from pydantic import Field, field_validator, model_validator
from . import advice, daily_watch, evidence, extension, portfolio_risk


class Holding(advice.StrictInput):
    symbol: advice.Symbol
    cycle: bool | None = None


class Request(advice.StrictInput):
    account_day: date = Field(strict=False)
    source_id: str = Field(min_length=1, max_length=128)
    positions: list[Holding] = Field(max_length=100)
    rules: advice.Rules = Field(default_factory=advice.Rules)

    @field_validator("account_day", mode="before")
    @classmethod
    def check_day(cls, value):
        return advice.Portfolio.exact_day(value)

    @model_validator(mode="after")
    def check(self):
        if len({p.symbol for p in self.positions}) != len(self.positions):
            raise ValueError("请先合并同一股票")
        return self


def require_current(v, data):
    if (
        v.source != data.source_id
        or v.day != str(data.account_day)
        or v.cut != extension.complete_friday()
        or (v.cut - data.account_day).days not in range(5)
    ):
        raise HTTPException(409, "仅限同源最新周，请核对持仓日期和行情版本")


def observation(tape, day, symbol, close):
    tracking = tape.get("tracking") or {}
    dates = tracking.get("days") or []
    last = tracking.get("day", "")
    item = tracking.get("rows", {}).get(symbol, {})
    if not last or last <= day:
        return None, "暂无周收后的日线"
    if (
        not dates
        or dates[-1] != last
        or day not in dates
        or len(item.get("recent", [])) != len(dates)
        or not advice.positive(close)
    ):
        return None, "缺少同周复权锚点"
    anchor = item["recent"][dates.index(day)]
    ma = item.get("ma", [])
    if not advice.positive(anchor) or abs(anchor - close) > 0.005:
        return None, "日线复权锚点与周收不符"
    if len(ma) != 3 or not all(advice.positive(n) for n in [*ma, item.get("close")]):
        return None, "日线价格或均线不完整"
    facts = {
        k: item.get(k)
        for k in ("close", "ma", "state", "ratio", "ratio5", "change", "two")
    }
    stale = bool(tracking.get("stale", True) or tracking.get("error"))
    return dict(day=last, stale=stale, **facts), "个股日收滞后" if stale else ""


def decision(p, rules, day, stock, info, tape):
    close = stock.get("close")
    trend = stock.get("plan_ma", stock.get("m10") if rules.exitWeeks == 10 else None)
    cycle = stock.get(
        "plan_cycle", stock.get("m24") if rules.cycleWeeks == 24 else None
    )
    line = cycle if p.cycle else trend
    weeks = rules.cycleWeeks if p.cycle else rules.exitWeeks
    missing = []
    if not advice.positive(close):
        missing.append("周收")
    if p.cycle is None:
        missing.append("仓位类型")
    if not advice.positive(line):
        missing.append("退出均线")
    broken = None if missing else close < line * (1 - 1e-12)
    if not advice.positive(stock.get("raw_close")):
        missing.append("估值原价")
    daily, issue = observation(tape, day, p.symbol, close)
    signals = info.get("signals", [])
    watch = p.cycle is False and "wk" in signals
    status = tape.get("day") or ""
    recent = [
        dict(type=e["type"], observed_on=e.get("observed_on"), confirmed_on=status)
        for e in tape.get("events", [])
        if e.get("symbol") == p.symbol
        and status > day
        and e.get("confirmed_on") == status
        and e.get("type") in {"blade", "high", "lost"}
    ]
    stale = bool(tape.get("stale", True) or tape.get("error") or not status)
    # A daily signal is actionable as a reminder only at its confirmation close.
    # Once a newer session is visible, do not replay last Friday's signal.
    newer = (tape.get("tracking") or {}).get("day") or day
    latest = max(day, status or day, newer)
    current = (
        recent
        if daily and not stale and not issue and status == daily["day"] == latest
        else info.get("events", [])
        if latest == day
        else []
    )
    daily_warning = next(
        (
            dict(type=e["type"], confirmed_on=latest)
            for e in current
            if p.cycle is False
            and e.get("confirmed_on") == latest
            and e.get("type") in {"high", "blade"}
        ),
        None,
    )
    weak = bool(
        (daily and not issue and daily["state"] == "日线转弱")
        or (recent and not stale and daily and not issue and daily["day"] == status)
    )
    stage = (
        "exit"
        if broken
        else "check"
        if missing
        else "protect"
        if watch or daily_warning
        else "warn"
        if weak or stock.get("danger")
        else "hold"
    )
    return dict(
        symbol=p.symbol,
        cycle=p.cycle,
        stage=stage,
        missing=missing,
        close=close,
        volume=stock.get("vol"),
        ma20=info.get("ma20"),
        ma20_prior=info.get("ma20_prior"),
        trend=trend,
        cycle_line=cycle,
        line=line if p.cycle is not None else None,
        weeks=weeks if p.cycle is not None else None,
        broken=broken,
        protect=watch if info else None,
        daily_warning=daily_warning,
        danger=stock.get("danger"),
        high=info.get("h4"),
        daily=daily,
        issue=issue,
        alerts=recent,
        counter=[
            x
            for x in signals
            if x in {"dowrisk", "weak5", "cSell", "blade", "high", "lowerhigh"}
        ],
    )


def register(internal, view, context):
    @internal.post("/decision-review", include_in_schema=False)
    def review(data: Request, v=Depends(view)):
        require_current(v, data)
        tape = daily_watch.status(v.root)
        plans = v.plans(data.rules)
        info = (
            evidence.analysis(v)["rows"]
            if v.snap.get("quality_v1") and data.positions
            else {}
        )
        rows = [
            decision(
                p,
                data.rules,
                v.day,
                {**v.stocks.get(p.symbol, {}), **plans.get(p.symbol, {})},
                info.get(p.symbol, {}),
                tape,
            )
            for p in data.positions
        ]
        return v.reply(
            items=rows,
            next_week=str(v.cut + timedelta(days=7)),
            market_day=tape.get("day"),
            market_stale=bool(tape.get("stale", True) or tape.get("error")),
            prices_day=tape.get("tracking", {}).get("day"),
        )

    @internal.post("/portfolio-risk", include_in_schema=False)
    def risk(data: portfolio_risk.Request, v=Depends(view)):
        require_current(v, data)
        plan = None
        if data.verified:
            from .agent import size_portfolio

            account = advice.Portfolio.model_validate(
                data.model_dump(mode="json", exclude={"partial"})
            )
            plan = size_portfolio(v, account)
        quality = v.snap.get("quality_v1", {}).get("rows", {})
        stocks = {
            p.symbol: {
                **v.stocks.get(p.symbol, {}),
                "ma20": quality.get(p.symbol, {}).get("ma20"),
            }
            for p in data.positions
        }
        return v.reply(**portfolio_risk.calculate(data, {**v.stocks, **stocks}, plan))
