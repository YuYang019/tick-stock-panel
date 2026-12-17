"""Research priority only. These scores never enter official selection or sizing."""

from collections import defaultdict
from typing import Annotated
from pydantic import Field, field_validator
from .advice import StrictInput
from .extension import percentile
from .motion import number
import numpy as np

WEIGHTS = {
    "general": [25, 25, 20, 15, 15],
    "push": [25, 30, 20, 15, 10],
    "start": [25, 10, 30, 20, 15],
    "pull": [15, 30, 25, 15, 15],
    "repair": [25, 10, 30, 20, 15],
    "risk": [30, 25, 20, 15, 10],
}


class Settings(StrictInput):
    weights: dict[str, list[Annotated[int, Field(ge=0, le=100)]]] = Field(
        default_factory=dict
    )
    volume: float = Field(default=1.5, gt=0, le=100)
    daily_move: float = Field(default=0.08, gt=0, le=5)
    weekly_move: float = Field(default=0.10, gt=0, le=5)

    @field_validator("weights")
    @classmethod
    def validate_weights(cls, v):
        if any(k not in WEIGHTS or len(w) != 5 or sum(w) != 100 for k, w in v.items()):
            raise ValueError("每组五项权重合计须为 100")
        return v


def clamp(x):
    return min(1.0, max(0.0, x))


def aggregate(values, weights):
    coverage = sum(w for v, w in zip(values, weights, strict=True) if v is not None)
    parts = [
        round(clamp(v) * w * 100 / coverage, 1)
        if v is not None and coverage >= 80
        else None
        for v, w in zip(values, weights, strict=True)
    ]
    total = None
    if coverage >= 80:
        total = round(
            sum(
                clamp(v) * w * 100 / coverage
                for v, w in zip(values, weights, strict=True)
                if v is not None
            ),
            1,
        )
        # Keep rounded points additive by assigning the residual to the largest part.
        index = max(range(5), key=lambda j: parts[j] or 0)
        parts[index] = (
            round(parts[index] + total - sum(v or 0 for v in parts), 1)
            if total
            else parts[index]
        )
    return dict(total=total, coverage=coverage, parts=parts)


MIN_INDUSTRY = 5


def _path(s):
    return tuple(s.get(f"l{i}_name") or None for i in (1, 2, 3))


def _breadth(s, totals):
    """Keep real leaf counts. Borrow only the missing weight from other companies."""
    path = _path(s)
    above, count = totals.get(path, (0, 0))
    if count >= MIN_INDUSTRY:
        return dict(
            above=above,
            peers=count,
            industry_breadth=above / count,
            breadth_source="l3",
        )
    needed = MIN_INDUSTRY - count
    level, rate, n, hits = "neutral", 0.5, 0, 0
    for depth in (2, 1):
        parent = path[:depth]
        if not parent[-1]:
            continue
        up, total = totals.get(parent, (0, 0))
        if total >= MIN_INDUSTRY and total > count:
            n, hits = total - count, up - above
            rate, level = hits / n, f"l{depth}"
            break
    return dict(
        above=above,
        peers=count,
        industry_breadth=(above + needed * rate) / MIN_INDUSTRY,
        breadth_source=level,
        breadth_fill=dict(
            weight=needed / MIN_INDUSTRY, reference=rate, peers=n, above=hits
        ),
    )


def sectors(stocks):
    # Use the complete time-specific universe before category, industry or search filters.
    large = defaultdict(list)
    totals = defaultdict(lambda: [0, 0])
    for k, s in stocks.items():
        if s["l1_name"] and s["r13"] is not None:
            large[s["l1_name"]].append(k)
        if all(
            v is not None and np.isfinite(v) and v > 0 for v in (s["close"], s["m10"])
        ):
            path = _path(s)
            for depth, name in enumerate(path, 1):
                if name:
                    counts = totals[path[:depth]]
                    counts[0] += int(s["close"] > s["m10"])
                    counts[1] += 1
    ranks = {}
    for group in large.values():
        if len(group) < 10:
            continue
        x = np.array([stocks[k]["r13"] for k in group])
        order = np.sort(-x)
        p = (
            np.searchsorted(order, -x) + np.searchsorted(order, -x, side="right") + 1
        ) / (2 * len(x))
        ranks.update(zip(group, map(float, p), strict=True))
    short = percentile(np.array([s["r4"] for s in stocks.values()], dtype=float))
    result = {}
    for (k, s), r4 in zip(stocks.items(), short, strict=True):
        result[k] = dict(peer=ranks.get(k), **_breadth(s, totals), rps4=number(r4))
    return result


STAGE = {
    "主升推进": 1,
    "再突破": 1,
    "突破启动": 0.9,
    "连续上攻": 0.75,
    "反弹上攻": 0.55,
    "短线上攻": 0.5,
    "高位分歧": 0.45,
    "收复失地": 0.55,
    "区间整理": 0.4,
    "跌破前低": 0,
    "震荡回落": 0.2,
    "突破后整理": 0.5,
    "突破位失守": 0,
    "分歧下沿失守": 0,
}


def calculate(s, q, x, weights):
    d = x["daily"]
    stage = d["stage"]
    flags = set(x["signals"])
    c = s["close"]

    def relative(r):
        if r is None:
            return None
        return r / 100 if x["peer"] is None else 0.65 * r / 100 + 0.35 * (1 - x["peer"])

    strength = relative(s["rps"])
    fast = relative(x["rps4"])
    quality = 0 if q.get("reason") == "direction" else q.get("score")
    power = q.get("strong_weeks")
    trend = (
        0.7 * quality / 100 + 0.3 * power / 13
        if quality is not None and power is not None
        else None
    )
    broad = x["industry_breadth"]
    m, m24 = s["m10"], s["m24"]
    v = s["vol"]
    loc = x["location"]
    gap = c / m - 1 if c and m else None
    pos = None
    if gap is not None and stage in STAGE and x["h4"]:
        pos = 0.5 * STAGE[stage] + 0.3 * (c > x["h4"]) + 0.2 * (gap >= 0)
    body = None
    if d.get("red", 0) + d.get("green", 0) > 0:
        body = d["red"] / (d["red"] + d["green"])
    flow = (
        0.5 + (loc - 0.5) * clamp(v / 1.5) if loc is not None and v and v > 0 else None
    )
    effect = 0.6 * flow + 0.4 * body if flow is not None and body is not None else None
    support = (1 - gap / 0.06 if gap >= 0 else 0) if gap is not None else None
    shrink = 0.6 * clamp(1.5 - v) + 0.4 * loc if v and loc is not None else None
    repair = None
    if c and m and m24 and s["prev_close"]:
        repair = (
            0.25 * (c >= m)
            + 0.25 * (c >= m24)
            + 0.3
            * bool(
                flags & {"spring", "retest", "c2", "rebound", "weeklow"} or s["reclaim"]
            )
            + 0.2 * (c > s["prev_close"])
        )
    damage = None
    if (
        "失守" in stage
        or stage == "跌破前低"
        or flags & {"blade", "failure", "dowrisk"}
    ):
        damage = 1
    elif flags & {"upthrust", "stall"}:
        damage = 0.85
    elif stage == "高位分歧" or flags & {"high", "weekhigh"}:
        damage = 0.65
    elif flags & {"climax", "cSell", "weak5"}:
        damage = 0.35
    elif stage in STAGE:
        damage = 0
    basic = [strength, trend, pos, effect, broad]
    values = dict(
        general=basic,
        push=basic,
        start=[fast, trend, pos, effect, broad],
        pull=[strength, trend, support, shrink, broad],
        repair=[fast, trend, repair, effect, broad],
        risk=[
            damage,
            0.6 * (c < m) + 0.4 * (c < m24) if c and m and m24 else None,
            1 - flow if flow is not None else None,
            -x["from_high"] / 0.3 if x["from_high"] is not None else None,
            1 - s["rps"] / 100 if s["rps"] is not None else None,
        ],
    )
    return {
        key: aggregate(vals if c else [None] * 5, weights[key])
        for key, vals in values.items()
    }
