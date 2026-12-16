"""Private, stateless scenarios on raw weekly closes. No authority to size orders."""

from datetime import date
from math import fsum

from fastapi import HTTPException
from pydantic import Field, field_validator, model_validator

from . import advice


class Request(advice.StrictInput):
    account_day: date = Field(strict=False)
    source_id: str = Field(min_length=1, max_length=128)
    rules: advice.Rules = Field(default_factory=advice.Rules)
    positions: list[advice.Position] = Field(max_length=100)
    partial: bool = False
    assets: advice.Money | None = None
    peak: advice.Money | None = None
    locked: bool = False
    # A verified request must pass the original Portfolio contract again.
    verified: bool = False
    cash: advice.Money | None = None
    watch: list[advice.Symbol] = Field(default_factory=list, max_length=100)
    pressure: advice.Pressure = Field(default_factory=advice.Pressure)

    @field_validator("account_day", mode="before")
    @classmethod
    def check_day(cls, value):
        return advice.Portfolio.exact_day(value)

    @model_validator(mode="after")
    def check(self):
        if len({p.symbol for p in self.positions}) != len(self.positions):
            raise ValueError("请先合并同一股票")
        if (
            self.assets == 0
            or self.peak is not None
            and (not self.assets or self.peak < self.assets)
        ):
            raise ValueError("资产或高点缺失")
        if self.verified and (
            not self.assets or not self.peak or self.cash is None or self.partial
        ):
            raise ValueError("无法核对资金")
        return self


def breakdown(values, stocks, assets):
    total = fsum(values.values())
    rows = []
    groups = {"l1_name": {}, "l3_name": {}}

    def weights(value):
        return dict(
            value=value,
            share=value / total if total else None,
            weight=value / assets if assets else None,
        )

    for symbol, value in values.items():
        stock = stocks[symbol]
        rows.append(dict(symbol=symbol, **weights(value)))
        for field, sectors in groups.items():
            name = stock.get(field)
            # An absent industry is not a shared industry.
            key = (name, None if name else symbol)
            sectors.setdefault(key, []).append(symbol)
    result = {}
    for field, sectors in groups.items():
        result[field] = sorted(
            (
                dict(
                    name=name,
                    symbols=members,
                    repeated=bool(name and len(members) > 1),
                    **weights(fsum(values[k] for k in members)),
                )
                for (name, _), members in sectors.items()
            ),
            key=lambda x: -x["value"],
        )
    return dict(items=rows, groups=result)


def scenarios(value, assets, peak, rules):
    result = []
    for level in (5, 10, 15):
        loss = value * level / 100
        after = assets - loss if assets else None
        dd = 1 - after / peak if peak else None
        space = after - peak * (1 - rules.pause) if peak else None
        result.append(
            dict(
                level=level,
                loss=loss,
                weight=loss / assets if assets else None,
                drawdown=dd,
                space=space,
                paused=dd >= rules.pause - 1e-12 if peak else None,
                locked=dd >= rules.lock - 1e-12 if peak else None,
            )
        )
    return result


def calculate(data, stocks, plan=None):
    values = {}
    missing = []
    for p in data.positions:
        price = stocks.get(p.symbol, {}).get("raw_close")
        if advice.positive(price):
            values[p.symbol] = price * p.qty
        else:
            missing.append(p.symbol)
    partial = bool(data.partial or missing)
    assets = None if partial else data.assets
    peak = None if partial else data.peak
    invested = fsum(values.values())
    if assets and assets + 0.01 < invested:
        raise HTTPException(422, "总资产低于同周持仓市值")
    rules = data.rules
    dd = 1 - assets / peak if peak else None
    paused = dd >= rules.pause - 1e-12 if peak else None
    locked = data.locked or (dd >= rules.lock - 1e-12 if peak else None)
    space = assets - peak * (1 - rules.pause) if peak else None
    result = dict(
        basis="raw",
        missing=missing,
        partial=partial,
        invested=invested,
        assets=assets,
        peak=peak,
        cash=max(0, assets - invested) if assets else None,
        drawdown=dd,
        space=space,
        paused=paused,
        locked=locked,
        stranded=bool(not partial and not data.positions and (locked or paused)),
        scenarios=scenarios(invested, assets, peak, rules),
        proposed=None,
        **breakdown(values, stocks, assets),
    )
    from .lifecycle import pressure

    quantities = {p.symbol: p.qty for p in data.positions}
    for row in result["items"]:
        key = row["symbol"]
        row["ma20_stress"] = pressure(stocks[key], quantities[key], assets)

    # Independent full-target counterfactual, never consumed as buying power.
    if assets:
        notional = assets * rules.entry
        costs = advice.fee(notional)
        result["illustration"] = dict(
            gross=notional,
            fees=costs,
            shortfall=max(0, notional + costs - result["cash"]),
            scenarios=scenarios(invested + notional, assets - costs, peak, rules),
        )
    if plan is not None and not partial and data.verified:
        # Only funded buys count. Pending sales never create room or cash.
        buys = [i for i in plan["items"] if i["delta"] > 0]
        after = dict(values)
        gross = cost = 0.0
        for item in buys:
            value = item["delta"] * item["price"]
            after[item["symbol"]] = after.get(item["symbol"], 0) + value
            gross += value
            cost += advice.fee(value)
        funds = assets - cost
        result["proposed"] = dict(
            gross=gross,
            fees=cost,
            required=gross + cost,
            blocked=plan["blocked"],
            invested=invested + gross,
            cash=assets - invested - gross - cost,
            shortfall=max(0, gross + cost - (assets - invested)),
            drawdown=1 - funds / peak,
            space=funds - peak * (1 - rules.pause),
            scenarios=scenarios(invested + gross, funds, peak, rules),
            **breakdown(after, stocks, funds),
        )
    return result
