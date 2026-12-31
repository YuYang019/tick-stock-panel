"""Public research questions and evidence. Never consume lots, account limits or notes."""

from datetime import date
from hashlib import sha256
import json
import re
from typing import Literal

from fastapi import HTTPException
import polars as pl

from . import evidence, advice, industries, narrative

Mode = Literal[
    "auto",
    "discover",
    "entry",
    "conviction",
    "risk",
    "profit",
    "reentry",
    "compare",
    "update",
]
MODES = {
    "discover": (
        "首次发现",
        "值得花时间深研吗？",
        "查清主要收入和毛利来自哪些产品，找出需求或订单正在变化的原始证据，区分产业趋势和短期补库存。",
    ),
    "entry": (
        "参与前复核",
        "突破有没有基本面支持？",
        "用订单兑现、客户认证转量产、产能利用率和同行交付数据核查突破，指出哪些假设已被定价。",
    ),
    "conviction": (
        "提高投入前",
        "凭什么提高确信度？",
        "验证技术壁垒、份额、客户集中与产能约束。给出保守、基准和乐观情景的利润与估值假设，说明哪些证据仍不足以增加风险。",
    ),
    "risk": (
        "转弱复核",
        "投资逻辑是否受损？",
        "对照近期公告、同业订单、价格和库存，区分全行业回撤、公司份额流失和盈利预期下修。列出足以推翻原假设的证据。",
    ),
    "profit": (
        "高位复核",
        "盈利兑现能否支撑当前预期？",
        "用当前可核实的利润、产能和可比估值倒推市场预期。检查扩产压价、需求放缓与应收增长，明确何时需要降低预期。",
    ),
    "reentry": (
        "重新走强",
        "原来的风险消除了吗？",
        "比较上次走弱前后订单、价格和盈利指引，区分新催化与技术反弹，说明原有风险是否真的消失。",
    ),
    "compare": (
        "同口径比较",
        "哪家公司更值得占用有限名额？",
        "逐家比较景气、行业地位、盈利弹性、估值、趋势、下行风险和催化剂。列出相同风险敞口，解释什么证据足以改变排序，也允许没有更优选择。",
    ),
    "update": (
        "跟踪更新",
        "哪些新证据改变了判断？",
        "按首次披露时间列出新事实，核对经营目标是否兑现。没有原判断时明确缺失，不推测用户观点。",
    ),
}


def drivers(stock, row):
    signals = set(row.get("signals", []))
    close = stock.get("close")
    ten = stock.get("m10")
    guard = []
    if close and ten and close < ten:
        guard.append("十周线失守")
    if close and row.get("ma20") and close < row["ma20"]:
        guard.append("二十周线失守")
    if stock.get("r13") is not None and stock["r13"] > 0.50:
        guard.append("13 周涨幅超过默认新增上限 50%")
    caution = {
        "down",
        "failure",
        "dowrisk",
        "lowerhigh",
        "blade",
        "climax",
        "high",
        "stall",
        "upthrust",
        "wk",
        "weekhigh",
    }
    positive = {"leader", "breakout", "retest", "up", "recover", "retry"}
    guard.extend(evidence.LABELS[t] for t in sorted(signals & caution))
    return dict(
        support=[evidence.LABELS[t] for t in sorted(signals & positive)],
        counter=guard,
        role="research_only",
        review_next="核对关键价格、同业变化、订单兑现和最新公开披露，写明会推翻判断的条件。",
    )


def scenario(stock, row, alert, trend):
    tags = set(row.get("signals", []))
    if (
        stock.get("close") and stock.get("m10") and stock["close"] < stock["m10"]
    ) or tags & {"blade", "stall", "failure", "dowrisk", "high", "upthrust"}:
        return "risk"
    if (stock.get("r13") or 0) > 0.5 or tags & {"climax", "weekhigh"}:
        return "profit"
    if tags & {"recover", "retry"}:
        return "reentry"
    if trend and not alert:
        return "entry"
    return "discover"


def subject(v, k, study, plan, ranked):
    s = v.stocks[k]
    row = study["rows"][k]
    quality = v.snap["quality_v1"]["rows"][k]
    candle = quality.get("candle", {})
    facts = drivers(s, row)
    market = v.base["market"]["state"]
    trigger = bool(plan.get("plan_trend"))
    alert = bool(plan.get("alert"))
    risks = []
    if market != "up":
        risks.append("市场不允许新增趋势仓")
    if not trigger:
        risks.append("原趋势突破未确认")
    if s.get("r13") is None or not plan.get("plan_adv20") and trigger:
        risks.append("价格或成交额资料不全")
    if s.get("danger") or s.get("twice"):
        risks.append("转弱风险")
    if (s.get("r13") or 0) > 0.50:
        risks.append("13 周涨幅超过 50%")
    if not (s.get("close") and s.get("m10") and s.get("m30")):
        risks.append("均线资料不全")
    elif s["close"] < s["m10"] or s["close"] <= s["m30"]:
        risks.append("支撑条件未满足")
    facts.update(
        symbol=k,
        valuation=v.snap["quality_v1"].get("valuations", {}).get(k),
        direction=next(
            (
                g
                for g in v.snap["quality_v1"].get("directions", [])
                if g["name"] == s.get("l3_name")
            ),
            None,
        ),
        name=s.get("name") or k,
        industry=s.get("l3_name"),
        sector=s.get("l1_name"),
        concepts=(v.concepts_for(k) or [])[:8],
        methods=industries.methods(industries.match(s, v.concepts_for(k) or [])),
        relative_windows=row.get("relative_windows"),
        concept_day=(v.concepts or {}).get("day"),
        close=s.get("close"),
        ma10=s.get("m10"),
        ma20=row.get("ma20"),
        ma30=s.get("m30"),
        ma20_prior=row.get("ma20_prior"),
        prior_high=row.get("h4"),
        gain13=s.get("r13"),
        rps=s.get("rps"),
        volume_ratio=s.get("vol"),
        strength_weeks=row.get("power"),
        weekly_position=row.get("position"),
        industry_above=row.get("above"),
        industry_total=row.get("peers"),
        industry_breadth=row.get("industry_breadth"),
        breadth_source=row.get("breadth_source"),
        breadth_fill=row.get("breadth_fill"),
        research_score=row.get("scores", {}).get("general", {}).get("total"),
        quality_path={
            name: quality.get(name)
            for name in (
                "consecutive",
                "drawdown",
                "weekly_rate",
                "gain26",
                "reading",
                "best_weeks",
            )
        }
        | {
            "burst": {
                name: quality["burst"].get(name)
                for name in ("gain1", "gain4", "pct1", "pct4", "total")
            }
            if quality.get("burst")
            else None
        },
        peer=row.get("peer"),
        weekly=row["weekly"]["stage"],
        daily_at_week_close=row["daily"]["stage"],
        trend_rank=ranked.get("trend_rank"),
        first_trend=ranked.get("first_trend"),
        trend_pick=ranked.get("pick"),
        focus_eight=ranked.get("focus"),
        trend_signal=trigger,
        early_alert=alert,
        suggested_mode=scenario(s, row, alert, trigger),
        data_complete=row.get("complete"),
        default_trend_checks="需复核" if risks else "价格与市场通过，另核对名额及现金",
        restrictions=risks,
        heavy_upper=bool(candle.get("heavy") and candle.get("long_upper")),
    )
    from . import momentum

    signal = momentum.public(getattr(v, "root", None), k, v.day)
    if signal:
        facts["sustained_strength"] = signal
    return facts


def questions(mode, primary):
    name = primary["name"]
    lens = primary["methods"][0]
    q = [lens["question"], lens["checks"] + "。核对主营后再采用该方法。"]
    if mode == "compare":
        q.insert(0, MODES[mode][2])
    elif mode == "update":
        q.insert(0, MODES[mode][2])
    else:
        q.append(
            {
                "risk": "区分行业共同调整和公司逻辑失效，找出首次可以确认的证据。",
                "reentry": "对照上次转弱的原因，区分新的经营催化与价格反弹。",
                "entry": "列出突破前已公开的经营变化和仍待验证的条件。",
                "conviction": "拆解保守、基准和乐观情景，说明哪些风险仍未定价。",
                "profit": "倒推价格隐含的经营目标，找出预期最可能落空的环节。",
                "discover": "判断变化来自长期需求、供给约束还是一次性事件。",
            }[mode]
        )
    q.append("估值可用" + lens["valuation"] + "。重点排查" + lens["reversal"] + "。")
    if primary.get("heavy_upper"):
        q.append(
            "当周放量且有长上影。核查同期披露与同行表现，出现什么变化会否定供给压力的解释？"
        )
    if primary.get("gain13") is not None and primary["gain13"] > 0.5:
        q.append(
            f"{name}近 13 周上涨 {primary['gain13']:.2%}，默认趋势新增受限。验证盈利增长能否消化涨幅，不将整理信号解释成交易许可。"
        )
    if primary.get("close") and primary.get("prior_high"):
        gap = primary["close"] / primary["prior_high"] - 1
        if 0 < gap <= 0.03:
            q.append(
                f"周收仅高于前四周高点 {gap:.2%}。检查放量与交付、收入或行业景气变化能否相互印证。"
            )
    if (
        primary.get("ma10")
        and primary.get("ma20")
        and primary.get("close")
        and primary["ma20"] <= primary["close"] < primary["ma10"]
    ):
        q.append(
            "十周线失守而二十周线仍在。查证公司特有的负面变化，不能仅凭缩量认定是洗盘。"
        )
    q.extend(
        [
            "用原始披露和独立的上下游证据核实利润归属，概念标签只作线索。标明报告期、单位和可比口径。价格领先不等于经营领先。",
            "提供至少一条最强反证和一个可检验的失效条件。列出下次披露需核实的指标、日期和量价观察位。资料不足就标明缺口。",
        ]
    )
    return q


def request_codes(symbol, compare):
    parts = [s.strip().upper() for s in compare.split(",")] if compare else []
    if len(parts) > 4 or any(
        not re.fullmatch(r"[0-9]{6}\.(SH|SZ|BJ)", k) for k in parts
    ):
        raise HTTPException(422, "最多选四家比较公司，请用完整股票代码")
    if len(set([symbol, *parts])) != len(parts) + 1:
        raise HTTPException(422, "比较公司不可重复")
    return [symbol, *sorted(parts)]


def build(view, symbol, mode="auto", compare="", *, study=None):
    codes = request_codes(symbol, compare)
    if (mode == "compare") != (len(codes) > 1):
        raise HTTPException(422, "比较任务需要至少两家不同的公司")
    for k in codes:
        view.stock(k)
    study = study or evidence.analysis(view)
    if study["source_id"] != view.source or study["day"] != view.day:
        raise HTTPException(409, "研究版本已更新，请重新读取")
    plans = view.plans(advice.Rules())
    members = [subject(view, k, study, plans[k], view.ranked(k)) for k in codes]
    if hasattr(view, "manifest"):
        from . import waves

        try:
            track = waves.projection(view)
        except (OSError, ValueError, pl.exceptions.PolarsError, HTTPException):
            track = None
        if track and track["ends"][-1] == view.day:
            for item in members:
                row = track["rows"].get(item["symbol"], {})
                item.update(
                    leadership=row.get("leadership"),
                    companions=row.get("companions"),
                    shift=row.get("shift"),
                )
    main = members[0]
    if mode == "auto":
        mode = main["suggested_mode"]
    day = view.day
    identity = dict(
        symbol=symbol,
        day=day,
        source_id=view.source,
        mode=mode,
        symbols=codes,
        schema="weekly.research.v1",
        price_basis="qfq",
        cutoff=day + "T15:00:00+08:00",
    )
    content = dict(
        **identity,
        market=view.base["market"]["state"],
        title=MODES[mode][1],
        mode_label=MODES[mode][0],
        subjects=members,
        narrative_guide=narrative.GUIDE,
        narrative_questions=narrative.questions(main["methods"][0]["id"]),
        questions=questions(mode, main),
        instructions=[
            "仅使用截止时点已公开的资料。优先交易所、巨潮资讯、定期报告原文，列出处、首次公开时间及链接。无法确认同日发布时间时不采用。",
            "严格区分事实、推断与待核实事项。找不到可信来源时返回证据不足，不编造数字或引用。不可用事后涨跌证明当初判断。",
            "只给研究优先级，不下单、不改变正式规则。按返回模板仅输出一个 JSON 对象，覆盖全部标的。",
        ],
        definitions="industry_breadth 为用于评分的行业广度，少于五家时按 breadth_fill 的比例补入上级行业其余股票或中性值。quality_path.reading 仅供研究，rank 是流畅度与上行守线等权的路径名次，er 是 26 周方向效率，er_pct 仅比较净上涨样本，high52 为含本周的 52 周最高价，up/peers 为同业剔除自身本周上涨家数/有效家数。research_score 是综合研究分。burst 分列本周和四周涨跌及各自分位。relative_windows 对照最近和此前各四周，gain 为个股涨幅，median 为当周同一细分行业剔除自身后完整周收盘路径的中位涨幅，至少四家，spread 为两者之差，均为小数。只描述价格。强度、综合研究分按 0–100，涨幅及同行分位为小数。trend_pick 是趋势精选三只，focus_eight 是独立八只，都不等同首页十只。首个趋势日按当时可重建范围计算。市场及个股限制使用默认规则，不含私人账户。",
    )
    content["definitions"] += (
        " valuation 取观察日估值，total_mv、circ_mv 单位为亿元，pe 静态，pe_ttm、ps_ttm 为滚动口径，dv_ttm 单位为百分数。"
        " direction.event 为近期首次进入周涨幅前 10% 且上涨并跑赢指数的事件，此前四周未触发。follow.gain 从启动周收起算，跟踪至多三周，缺价不确认。"
        " direction 为当周三级行业可比样本，gain13、gain4 为涨跌幅中位数（小数），advancing 为剔除13周涨幅第一后近4周上涨家数，resilient 为近13周中证全指下跌时跑赢指数的周数。"
    )
    content["questions"].extend(
        [
            "核查产业主线：区分共同订单增长、供给收缩和风格共振。列出终端需求、瓶颈、替代路线，以及利润最终由谁获得。",
            "用同日市值反推合理估值区间要求的利润，注明假设；亏损或缺数据时不用市盈率硬推。比较同业现金流和产能兑现。",
            "给出支持与反对各一条一手证据、最可能推翻判断的指标和下一核实日期。允许结论为暂缓。",
        ]
    )
    if any(item.get("sustained_strength") for item in members):
        content["definitions"] += (
            " sustained_strength 为周收前最近一次连续五日走强且日均成交额居筛选前二的公开记录，日期见 day，涨幅与分位为小数，不代表交易许可。"
        )
        content["questions"].append(
            "逐日跑赢市场的原因有哪些？核实订单、业务环节及同行变化，检验市场风格和高位波动等反证。"
        )
    if any(item.get("shift") for item in members):
        content["definitions"] += (
            " shift 为周收突破此前26周高点、强度跃升且近四周放量上涨的观察。platform 是旧高，floor 是旧高和突破周收九成中的较高值。三周内以周收验证，volume_after 为后续各周日均量均值相对突破周的倍数。"
        )
        content["questions"] = [
            *content["questions"],
            "对照转强前后可见的公告、产业预期与同行走势，核实是否存在足以改变长期定价的新事实，并列出短期资金推动的反证。",
        ]
    if any(item.get("companions") for item in members):
        content["questions"] = [
            *content["questions"],
            "跨行业同步走强的公司是否共享订单、客户或产能瓶颈？列出原始来源，并检验市场风格共振等其他解释。",
        ]
        content["definitions"] += (
            " companions 为不同一级行业的强势股，此前13周扣除行业中位涨跌后相关系数至少0.60，且同伴本周上涨并跑赢行业。只列相关性最高三家，不能证明存在产业关系。"
        )
    task_id = sha256(
        json.dumps(
            content, ensure_ascii=False, sort_keys=True, allow_nan=False
        ).encode()
    ).hexdigest()
    template = dict(
        schema="weekly.finding.v1",
        task_id=task_id,
        as_of=day,
        symbol=symbol,
        mode=mode,
        conclusion="一句话说明最值得研究的公司和原因，也可判断暂无更优选择",
        findings=[
            dict(
                symbol=k,
                priority="待核实",
                thesis="一句可证伪的产业假设",
                narrative=None,
                fact="已证实事实或暂无可核实资料",
                counter="最强反证",
                invalidate="改变判断的条件",
                next_check="下次查的指标或事件",
                review_on=None,
                price_above=None,
                price_below=None,
                sources=[],
                missing="仍缺的材料",
            )
            for k in codes
        ],
    )
    return dict(
        **content,
        task_id=task_id,
        response_template=template,
        response_rules="研究市场叙事时按 narrative_guide 填各公司的 narrative，无法核实时填 null。priority 取 重点研究、继续跟踪、暂缓、待核实。sources 每项包含 title、url、published_at（带时区 ISO 时间）。缺来源只能待核实并填写 missing。review_on 填后续 YYYY-MM-DD 日期或 null；price_above、price_below 为前复权价格或 null。",
    )


def calendar(root, day):
    """Expose dates only to the internal UI. No external lookup or personal watchlist."""
    try:
        from app.services.financial_versions import report_day
    except ImportError:
        # Compatibility with hosts predating the shared disclosure selector.
        def report_day(column):
            text = pl.col(column).cast(pl.String)
            return pl.coalesce(
                text.str.slice(0, 10).str.to_date("%Y-%m-%d", strict=False),
                text.str.to_date("%Y%m%d", strict=False),
            )

    cutoff = date.fromisoformat(day)
    found = {}
    coverage = {}
    for table in ("metrics", "income", "balance_sheet", "cash_flow"):
        path = root / "financials" / table / "part.parquet"
        if not path.is_file():
            coverage[table] = "missing"
            continue
        try:
            df = (
                pl.scan_parquet(path)
                .select(
                    "symbol",
                    report_day("announce_date").alias("announce_date"),
                    report_day("period_end").alias("period_end"),
                )
                .filter(
                    (pl.col("announce_date") < cutoff)
                    & (pl.col("announce_date") >= pl.col("period_end"))
                )
                .group_by("symbol")
                .agg(pl.col("announce_date").max())
                .collect()
            )
            coverage[table] = "local"
            for k, d in df.iter_rows():
                found[k] = max(found.get(k, ""), str(d))
        except (pl.exceptions.PolarsError, OSError):
            coverage[table] = "unavailable"
    return dict(reports=found, coverage=coverage)
