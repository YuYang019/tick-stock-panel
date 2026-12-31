"""Public close-only entry paths and holding checks. No account decisions."""

from math import isclose, isfinite
from statistics import median

from fastapi import HTTPException
import numpy as np
import polars as pl

from . import evidence, extension, guide_path_patterns as patterns
from .motion import number

VERSION = "guide-paths-1"
METHODS = {
    "breakout": "首次突破",
    "base": "横盘再突破",
    "pullback": "首次回踩",
    "staged": "分段观察",
}


def _peers(stocks, symbol):
    row = stocks[symbol]
    name = row.get("l3_name")
    if not name or name in ("未知", "行业未知", "未分类", "其他"):
        return dict(name=None, n=0, gain4=None, excess4=None, up=None)
    values = [
        x["r4"]
        for k, x in stocks.items()
        if k != symbol
        and x.get("l3_name") == name
        and x.get("r4") is not None
        and isfinite(x["r4"])
    ]
    n = len(values)
    if n < 5 or row.get("r4") is None or not isfinite(row["r4"]):
        return dict(name=name, n=n, gain4=None, excess4=None, up=None)
    return dict(
        name=name,
        n=n,
        gain4=median(values),
        excess4=row["r4"] - median(values),
        up=sum(v > 0 for v in values),
    )


def _empty(symbol, view, reason):
    return dict(
        version=VERSION,
        symbol=symbol,
        day=view.day,
        source_id=view.source,
        price_basis="qfq",
        ready=False,
        reason=reason,
        close=None,
        ma10=None,
        ma20=None,
        ma30=None,
        drawdown=None,
        trace=[],
        peers=_peers(view.stocks, symbol),
        entry=dict(
            stage="资料待补",
            summary=reason,
            next="补齐周收后再核对。",
            anchor=None,
            methods=[],
        ),
        hold=dict(
            stage="资料待补",
            summary=reason,
            next="补齐周收后再核对。",
            support=[],
            risks=[],
            core="",
            tactical="",
        ),
    )


def _holding(close, f, peer, stock):
    last = close[-1]
    ten, twenty = f["ma10"][-1], f["ma20"][-1]
    gap = not isfinite(ten)
    broken = not gap and extension.above(ten, last)
    lost = isfinite(twenty) and extension.above(twenty, last)
    volume = f["volume_ratio"][-1]
    support, risks = [], []
    if not gap:
        (risks if broken else support).append(
            "周收低于十周线" if broken else "周收守住十周线"
        )
    if lost:
        risks.append("周收也低于二十周线" if broken else "周收低于二十周线")
    if stock.get("danger"):
        risks.append("此前加速，本周收在五周线下")
    if isfinite(volume) and last < close[-2]:
        if volume > 1:
            risks.append("本周放量收低")
        elif volume < 1 and not broken and not gap:
            support.append("本周回落时成交缩量")
    if peer["excess4"] is not None:
        if peer["excess4"] > 0:
            support.append("近四周跑赢同行中位数")
        elif peer["excess4"] < 0:
            risks.append("近四周跑输同行中位数")
        if peer["up"] * 2 < peer["n"]:
            risks.append("同行近四周上涨不足一半")
    if gap:
        state, summary, check = (
            "十周线待补",
            "近期有缺价，不能确认是否守线。",
            "补齐连续报价后再核对。",
        )
    elif broken:
        state = "十周线失守"
        if extension.above(f["ma10"][-2], close[-2]):
            state = "连续两周失守"
        summary, check = (
            "价格结构转弱。已持仓先看自己的退出规则。",
            "观察后续周收能否重新站上十周线。",
        )
    elif extension.above(f["ma10"][-2], close[-2]) and extension.above(last, ten):
        state, summary, check = (
            "刚收复十周线",
            "价格初步修复，尚需看能否站稳。",
            "下次周收核对十周线和同行表现。",
        )
    elif risks:
        state, summary, check = (
            "守线但有分歧",
            "十周线暂时守住，仍有转弱迹象。",
            "下次周收看十周线能否守住、相对同行是否改善。",
        )
    else:
        state, summary, check = (
            "十周线仍守住",
            "当前周收未失守十周线，经营逻辑仍需核实。",
            "下次周收继续核对十周线和同行变化。",
        )
    if peer["excess4"] is None:
        summary += "同行可比资料不足。"
    core = (
        "二十周线资料不足"
        if not isfinite(twenty)
        else f"二十周线 {twenty:.2f} 元，{'已失守' if lost else '仍守住'}"
    )
    tactical = (
        "十周线资料不足"
        if gap
        else f"十周线 {ten:.2f} 元，{'已失守' if broken else '仍守住'}"
    )
    return dict(
        stage=state,
        summary=summary,
        next=check,
        support=support,
        risks=risks,
        core=core,
        tactical=tactical,
    )


def _method(key, state, detail, level=None, day=None):
    return dict(
        id=key, label=METHODS[key], state=state, detail=detail, level=level, day=day
    )


def _idle(high):
    sufficient = np.isfinite(high[-30:]).all()
    stage = "起点待核" if not sufficient else "暂无新起点"
    detail = (
        "需核对完整历史报价。"
        if not sufficient
        else "八周内未见独立起点，连续创新高不反复重记。"
    )
    methods = [
        _method("breakout", stage, detail),
        _method("base", "等起点", "突破后先整理四周，再看能否放量越过平台。"),
        _method("pullback", "等起点", "首次回踩要缩量守线，次周还须收过回踩周高点。"),
        _method("staged", "等起点", "守住十周线，再看周收能否超过起点周高价。"),
    ]
    prospective = high[-13:].max()
    next_check = (
        f"下次周收先看能否越过 {prospective:.2f} 元，同时核对前八周是否已突破。"
        if isfinite(prospective)
        else "等待补齐历史报价。"
    )
    return dict(
        stage=stage, summary=detail, next=next_check, anchor=None, methods=methods
    )


def _entry(days, high, close, f):
    j = int(f["anchor"][-1])
    if j < 0:
        return _idle(high)
    age = len(days) - j - 1
    last = close[-1]
    stopped = f["broken"][-1] or f["gap"][-1] or age == patterns.WAIT
    valid = not f["gap"][-1]
    peak = float(close[j:].max()) if valid else None
    anchor = dict(
        day=days[j],
        age=age,
        close=float(close[j]),
        change=float(last / close[j] - 1),
        peak=peak,
        drawdown=float(last / peak - 1) if peak else None,
    )
    goal = number(f["high13"][j])
    methods = [
        _method(
            "breakout",
            "已出现",
            "周收越过此前十三周高点，之前八周未见同类突破。",
            goal,
            days[j],
        )
    ]
    state, reason = "等待", "本次观察期八周，周收跌破十周线即结束。"
    if not valid:
        state, reason = "资料中断", "缺少完整周报价，无法确认后续变化。"
    elif f["broken"][-1]:
        state, reason = "已停止", "曾失守十周线，不用后来的修复改写这次结果。"
    elif age == patterns.WAIT:
        state, reason = "已到期", "突破后的八周已经结束。"

    def event(key):
        idx = np.flatnonzero(f[key][j:])
        return j + int(idx[0]) if len(idx) else None

    base, step, visit, pull = map(event, ("base", "staged", "touch", "pullback"))
    ceiling = number(high[-4:].max())
    if base is not None:
        methods.append(
            _method(
                "base",
                "已出现",
                "四周整理后，周收放量越过前四周高点并站上十周和三十周线。",
                number(f["high4"][base]),
                days[base],
            )
        )
    elif stopped:
        methods.append(_method("base", state, reason))
    elif age >= 3 and f["tight_next"][-1]:
        methods.append(
            _method(
                "base",
                "等突破",
                "四周整理已形成，等放量突破并站上十周和三十周线。",
                ceiling,
            )
        )
    else:
        methods.append(
            _method(
                "base",
                "等整理",
                "先看四周收盘高低差能否收至两成内，守住十周线且至少一次缩量收低。",
            )
        )
    if pull is not None:
        methods.append(
            _method(
                "pullback",
                "已确认",
                "首次回踩缩量守线，次周收盘超过回踩周最高价。",
                number(high[visit]),
                days[pull],
            )
        )
    elif visit is not None and not f["held"][visit]:
        methods.append(
            _method(
                "pullback",
                "未守稳",
                "首次触及未同时满足缩量、收低和守线，不再改选下一次。",
                number(f["ma10"][visit - 1]),
                days[visit],
            )
        )
    elif stopped:
        methods.append(_method("pullback", state, reason))
    elif visit is None:
        methods.append(
            _method(
                "pullback",
                "等回踩",
                "等首次周低触及本周十周线上方 3% 以内，再看是否缩量守住。",
                number(f["ma10"][-1] * 1.03),
            )
        )
    elif visit == len(days) - 1:
        methods.append(
            _method(
                "pullback",
                "等次周确认",
                "已缩量收低并守线，等次周收盘超过本周高点。",
                number(high[visit]),
                days[visit],
            )
        )
    else:
        methods.append(
            _method(
                "pullback",
                "未确认",
                "次周未收复回踩周高点。",
                number(high[visit]),
                days[visit],
            )
        )
    if step is not None:
        methods.append(
            _method(
                "staged",
                "已越过",
                "首次收过起点周高价。分段试验另需核实首笔盈利和资金限制。",
                number(high[j]),
                days[step],
            )
        )
    else:
        methods.append(
            _method(
                "staged",
                state,
                reason if stopped else "先记录起点，等后续周收首次越过起点周高价。",
                None if stopped else number(high[j]),
            )
        )

    event_today = next(
        (
            m
            for m in methods[1:]
            if m["day"] == days[-1] and m["state"].startswith("已")
        ),
        None,
    )
    if event_today:
        stage, summary = event_today["label"], event_today["detail"]
    elif stopped:
        stage, summary = state, reason
    else:
        stage = "首次突破" if not age else "突破后第" + str(age) + "周"
        summary = "同一起点分别观察整理、回踩和再次走强。"
    if stopped:
        check = (
            "最后一周已核对，持仓仍按原规则复核。"
            if event_today
            else "等下一次独立起点，持仓仍按原规则复核。"
        )
    elif methods[2]["state"] == "等次周确认":
        check = f"下次周收核对能否越过回踩周高点 {high[-1]:.2f} 元。"
    elif methods[1]["state"] == "等突破" and ceiling:
        check = f"下次周收核对能否放量越过 {ceiling:.2f} 元。"
    else:
        check = f"下次周收先看十周线能否守住，还可观察 {patterns.WAIT - age} 周。"
    return dict(
        stage=stage, summary=summary, next=check, anchor=anchor, methods=methods
    )


def comparison(close, ten, thirty):
    return {
        "close": close[-1],
        "m10": ten,
        "m30": thirty,
        "r4": close[-1] / close[-5] - 1,
        "r13": close[-1] / close[-14] - 1,
    }


def check_current(row, expected):
    if any(
        isfinite(x)
        and row.get(k) is not None
        and not isclose(x, row[k], rel_tol=1e-8, abs_tol=1e-8)
        for k, x in expected.items()
    ):
        raise HTTPException(409, "行情或均线与所选交易周不符，请刷新。")


def _build(view, symbol, weeks):
    dates, bars, ends = evidence.load(weeks, [symbol])
    block = patterns.weekly(bars, ends)
    row = view.stocks[symbol]
    close = block[:, 0, 3]
    if not isfinite(close[-1]) or not row.get("close"):
        return _empty(symbol, view, "最新周行情不全，等待有效收盘和成交量。")
    f = {k: a[:, 0] for k, a in patterns.flags(block).items()}
    check_current(row, comparison(close, f["ma10"][-1], f["ma30"][-1]))
    days = [dates[i] for i in ends]
    out = _empty(symbol, view, None)
    trace = []
    for i in range(len(days) - 13, len(days)):
        trace.append(
            dict(
                day=days[i],
                close=number(close[i]),
                ma10=number(f["ma10"][i]),
                high4=number(f["high4"][i]),
                volume_ratio=number(f["volume_ratio"][i]),
                drawdown=number(f["drawdown"][i]),
                change=number(close[i] / close[i - 1] - 1)
                if isfinite(close[i - 1])
                else None,
            )
        )
    out.update(
        ready=True,
        close=number(close[-1]),
        ma10=number(f["ma10"][-1]),
        ma20=number(f["ma20"][-1]),
        ma30=number(f["ma30"][-1]),
        drawdown=number(f["drawdown"][-1]),
        trace=trace,
        entry=_entry(days, block[:, 0, 1], close, f),
        hold=_holding(close, f, out["peers"], row),
    )
    return out


def read(view, symbol):
    """Select one completed-week path. The surrounding View owns the dated universe."""
    if symbol not in view.stocks:
        raise HTTPException(404, "该股未进入所选周股票池。")
    try:
        weeks = extension.calendar(view.root, view.cut, count=40)
        if str(weeks[-1][-1][0]) != view.day:
            raise HTTPException(409, "观察起点与已选交易周不符，请刷新。")
        files = [p for week in weeks for _, p in week]
        stamp = extension._stamp(files)
        out = _build(view, symbol, weeks)
        if (
            stamp != extension._stamp(files)
            or extension.calendar(view.root, view.cut, count=40) != weeks
        ):
            raise HTTPException(409, "历史报价已更新，请刷新后再核对。")
        return out
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
        return _empty(symbol, view, "历史周线不足或尚未同步。")
    except (OSError, ValueError, pl.exceptions.PolarsError):
        return _empty(symbol, view, "价格、日期或成交资料不完整。")
