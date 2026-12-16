"""Price evidence for investigating a narrative, independent of recommendations."""

from bisect import bisect_right
from collections import defaultdict
from datetime import datetime, timedelta, timezone
import re
from typing import Annotated, Literal, get_args

from fastapi import HTTPException
import numpy as np
from pydantic import Field, StringConstraints, model_validator

from . import advice

Phase = Literal[
    "待核实", "萌芽", "形成", "扩散", "强化", "升级", "拥挤", "钝化", "破裂"
]
Note = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=280)
]
CN = timezone(timedelta(hours=8))


class Route(advice.StrictInput):
    name: Note
    link: Note
    product: Note
    company: Note
    profit: Note
    bypass: Note


class Narrative(advice.StrictInput):
    phase: Phase
    story: Note
    previous: Note
    change: Note
    leadership: Note
    substitute: Note
    priced_in: Note
    alternative: Note
    catalyst: Note
    source_no: Annotated[int, Field(ge=1, le=15)] | None = None
    routes: list[Route] = Field(default_factory=list, max_length=6)

    @model_validator(mode="after")
    def evidence(self):
        if self.phase != "待核实" and self.source_no is None:
            raise ValueError("标注阶段需要原始证据")
        if len({x.name.lower() for x in self.routes}) != len(self.routes):
            raise ValueError("路线重复")
        return self


GUIDE = dict(
    role="research_only",
    phases=list(get_args(Phase)),
    fields=dict(
        story="市场可能在交易什么",
        previous="此前预期及依据",
        change="新增信息改变了什么",
        leadership="为何资金可能选择它",
        substitute="可替代标的或第二来源",
        priced_in="当前市值隐含条件及失败代价",
        alternative="另一种解释",
        catalyst="下一件能区分解释的事与验证条件",
    ),
    routes=dict(
        name="技术路线或经营情景",
        link="哪些环节仍需要",
        product="该产品是否必要",
        company="公司能否替代",
        profit="利润归属",
        bypass="如何绕过",
    ),
    rules="每家公司可选填 narrative。phase 取 phases 之一，fields 各项是 narrative 的直接字段，各限 280 字。source_no 为 sources 从 1 开始的关键原文序号，缺失只能标待核实。routes 列最多六条不同路线，按字段名逐项填，少于两条不下跨路线结论。没有依据可留整个对象为空。",
)


def questions(key):
    if key in {"bank", "insurance", "broker", "power", "estate"}:
        stress = "对照降息、利率回升或资产质量变化，分别检验分红和盈利。还有哪些更直接的替代标的？"
    elif key in {
        "base",
        "gold",
        "lithium",
        "rare",
        "solar",
        "coal",
        "steel",
        "oil",
        "memory",
        "chemical",
        "farm",
    }:
        stress = "分别推演补库、真实需求扩张和供给恢复。谁能保住价差，谁会被挤压？"
    elif key in {"drug", "device", "generic", "cxo", "hospital", "pharmacy", "tcm"}:
        stress = "比较不同准入、支付和竞品情景，技术进展能否转为企业可保留的收入？"
    elif key in {
        "photon",
        "chip",
        "optics",
        "compute",
        "pcb",
        "ccl",
        "semi_tool",
        "robot",
        "electronics",
        "telecom",
        "battery",
        "software",
        "grid",
        "auto",
        "aero",
    }:
        stress = "至少对照两条技术路线和一个绕过方案。分开核实环节是否必需、具体产品需求、供应商替代和利润归属。"
    else:
        stress = "对照需求兑现和替代方案，谁能留下新增利润？若只是题材稀缺，还有哪些替代标的？"
    return [
        "市场可能在交易什么？按首发时间对照旧预期与新预期，分开说明经营变化、估值重估和仍待验证的推断。",
        stress,
        "对比同主题未领涨公司，核实资金为何可能选它、价格已计入多少乐观预期。给出另一种解释和下次能区分两者的事件。无证据不判断共识阶段。",
    ]


def compare(stocks, keys, prices):
    """Exclude the focal stock, require complete paths, count actual comparables."""
    valid = np.isfinite(prices).all(axis=0) & (prices > 0).all(axis=0)
    gains = {}
    groups = defaultdict(list)
    for j, k in enumerate(keys):
        if valid[j]:
            gain = float(prices[-1, j] / prices[0, j] - 1)
            gains[k] = gain
            label = stocks[k].get("l3_name")
            if label:
                groups[label].append(gain)
    for values in groups.values():
        values.sort()
    out = {}
    for k in keys:
        group = groups.get(stocks[k].get("l3_name"), [])
        gain = gains.get(k)
        pos = bisect_right(group, gain) - 1 if group and gain is not None else None
        size = len(group) - int(pos is not None)
        median = None
        if size >= 4:
            a, b = (size - 1) // 2, size // 2
            median = (
                group[a + int(pos is not None and a >= pos)]
                + group[b + int(pos is not None and b >= pos)]
            ) / 2
        out[k] = dict(
            gain=gain,
            count=size,
            median=median,
            spread=gain - median if gain is not None and median is not None else None,
        )
    return out


def anchor(days, published_at):
    if not re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)", published_at
    ):
        raise HTTPException(422, "需要带时区的首次公开时间")
    try:
        stamp = datetime.fromisoformat(published_at).astimezone(CN)
    except (ValueError, OverflowError) as exc:
        raise HTTPException(422, "请核对披露时间") from exc
    closes = [datetime.fromisoformat(d + "T15:00:00+08:00") for d in days]
    if stamp > closes[-1] or stamp < closes[0]:
        raise HTTPException(422, "披露超出可核对的行情区间")
    return bisect_right(closes, stamp)


def windows(stocks, keys, symbol, days, closes):
    results = []
    for horizon in (1, 5):
        if len(days) <= horizon:
            results.append(dict(sessions=horizon, status="pending"))
            continue
        row = compare(stocks, keys, closes[: horizon + 1])[symbol]
        results.append(
            dict(
                sessions=horizon,
                status="ok" if row["gain"] is not None else "missing",
                through=days[horizon],
                **row,
            )
        )
    return results


def reaction(v, symbol, published_at):
    from . import extension, evidence

    v.stock(symbol)
    weeks = extension.calendar(v.root, v.cut, 84)
    extension.check_dates(
        v.root, extension.archive_paths(v.root, v.day.replace("-", "")), weeks, v.cut
    )
    pairs = [x for w in weeks for x in w]
    days = [d.isoformat() for d, _ in pairs]
    if days[-1] != v.day:
        raise HTTPException(409, "交易日与观察周不一致")
    start = anchor(days, published_at)
    sample = pairs[start - 1 : start + 5]
    files = [p for _, p in sample]
    keys = list(v.stocks)
    stamp = extension._stamp(files)
    used, bars, _ = evidence.load([sample], keys)
    if stamp != extension._stamp(files):
        raise HTTPException(409, "行情已更新，请重新核对")
    return v.reply(
        symbol=symbol,
        published_at=published_at,
        baseline=used[0],
        industry=v.stocks[symbol].get("l3_name"),
        windows=windows(v.stocks, keys, symbol, used, bars[:, :, 3]),
        definition="以上次收盘为基准，取披露后第 1 和第 5 个市场收盘。盘中披露含当日较早波动。按观察周行业及股票池剔除自身，至少四家完整同行。仅描述相关性。",
    )
