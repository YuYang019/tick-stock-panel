"""Offline, unit-preserving scenario arithmetic. Supply observations or explicit assumptions."""

import json
import math
import sys


def calculate(method, args):
    if any(type(x) not in (int, float) or not math.isfinite(x) for x in args.values()):
        raise ValueError("参数必须是有限数值")

    def positive(key, low=0, high=math.inf):
        value = args[key]
        if not low <= value <= high:
            raise ValueError(f"{key} 超出范围")
        return value

    def fraction(key):
        return positive(key, high=1)

    if method == "growth":
        units = min(
            positive("market_units") * fraction("share"),
            positive("capacity") * fraction("utilization") * fraction("yield_rate"),
        )
        revenue = units * positive("unit_price")
        return {
            "units": units,
            "revenue": revenue,
            "net_income": revenue * args["net_margin"],
        }
    if method == "reverse":
        years = positive("years", 1, 50)
        profit = (
            positive("market_cap")
            * (1 + positive("return_rate")) ** years
            / positive("terminal_pe", 1e-9)
        )
        return {
            "profit_required": profit,
            "revenue_required": profit / positive("net_margin", 1e-9, 1),
        }
    if method == "resource":
        return {
            "gross_change": positive("equity_volume")
            * (1 - fraction("hedged"))
            * args["realized_delta"]
        }
    if method == "bank":
        return {
            "annual_interest_change": positive("average_assets")
            * args["nim_change_bp"]
            / 10000
        }
    if method == "tender":
        new = positive("new_price") - positive("variable_cost")
        previous = positive("old_price") - args["variable_cost"]
        if new <= 0 or previous <= 0:
            raise ValueError("单位贡献非正，不适用销量持平法")
        return {"volume_multiple": previous / new}
    if method == "milestone":
        return {
            "present_value": (
                args["cash_flow"] * fraction("probability") * fraction("rights")
                - positive("expected_cost")
            )
            / (1 + positive("discount")) ** positive("years", 0, 80)
        }
    raise ValueError("未支持的情景方法")


if __name__ == "__main__":
    data = json.load(sys.stdin)
    print(
        json.dumps(
            {
                case: calculate(data["method"], args)
                for case, args in data["cases"].items()
            },
            ensure_ascii=False,
            allow_nan=False,
        )
    )
