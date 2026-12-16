"""Optional weekly desk tools. The host gateway checks each exact route."""

from typing import Literal
from typing_extensions import Required, TypedDict


class Holding(TypedDict, total=False):
    symbol: Required[str]
    qty: Required[int]
    cost: float
    cycle: bool
    sellable: int


def register_weekly(mcp, has, call):
    prefix = "/api/extensions/research.weekly-desk/v1/"

    def read(endpoint, kwargs):
        params = {k: v for k, v in kwargs.items() if v is not None and k != "read"}
        return call("GET", prefix + endpoint, params=params, timeout=180)

    if has("read:weekly"):

        @mcp.tool()
        def get_weekly_candidates(
            as_of: str | None = None,
            route: Literal[
                "all", "trend", "reversal", "lead", "picks", "focus", "quality"
            ] = "all",
            q: str = "",
            industry: str = "",
            concept: str = "",
            page: int = 1,
            size: int = 15,
            include_context: bool | None = None,
            evidence: Literal["early", "reentry", "industry", "rs_lead"] | None = None,
            outside_picks: bool | None = None,
        ) -> str:
            """完整周线候选。as_of 为 YYYY-MM-DD 上限，默认最新完成周。q 搜代码或名称，行业与概念可模糊匹配。picks 最多三只，focus 独立筛选最多八只。每页 1 至 50 条。
            quality 为完整趋势质量榜，保留原始名次和量价证据。include_context 附趋势证据。all 或 trend 下，outside_picks 只看精选三只之外的趋势股，evidence 可选转强前入池 early、破位重入 reentry、同行较强 industry、相对强度领先 rs_lead，自动附证据。仅观察。"""
            return read("candidates", locals())

        @mcp.tool()
        def get_early_alerts(
            as_of: str | None = None,
            q: str = "",
            industry: str = "",
            concept: str = "",
            fresh: bool = False,
            alert_weeks: int = 2,
            trend_weeks: int = 13,
            page: int = 1,
            size: int = 15,
        ) -> str:
            """量价启动预警。fresh 仅看此前四周未触发的预警。预警不授予买入资格。"""
            return read("alerts", locals())

        @mcp.tool()
        def get_sector_rotation(
            as_of: str | None = None, industry: str = "", page: int = 1, size: int = 15
        ) -> str:
            """查看申万三级行业相对强度背离、成交额占比变化、当周集中触发。"""
            return read("sectors", locals())

        @mcp.tool()
        def get_stock_weekly_profile(
            symbol: str,
            as_of: str | None = None,
            weeks: int = 26,
            include_history: bool = True,
            include_evidence: bool | None = None,
            include_context: bool | None = None,
            include_lifecycle: bool | None = None,
            include_research: bool | None = None,
            mode: Literal[
                "auto", "discover", "entry", "conviction", "risk", "profit", "reentry", "compare", "update"
            ] | None = None,
            compare: str | None = None,
        ) -> str:
            """个股周线研究包。5.13 起用 include_research=true 生成含反证和回传格式的研究任务。默认自动选题；比较请用 mode=compare、compare 传 1–4 个逗号分隔的其他股票代码，仅传获准分享的标的。include_lifecycle 在 5.12 及以上版本返回公开的近 52 周启动、趋势、双均线、归档名次和覆盖状态，不含私人记录。使用 001309.SZ 格式。读取 1 至 104 周量价、概念、趋势排名、轮动、风险和可选的近期历史信号。include_evidence 在 5.6 及以上版本附日周阶段、评分、反证和确认日。include_context 附当周趋势池内的观察依据。"""
            return read("profile", locals())

        @mcp.tool()
        def get_signal_history(
            q: str = "",
            as_of: str | None = None,
            bucket: Literal["trend", "reversal", "picks", "focus", "lead"] = "trend",
            origin: Literal["rebuild", "archive"] = "rebuild",
            outcome: Literal[
                "all", "mature", "before", "risk", "neither", "pending"
            ] = "all",
            page: int = 1,
            size: int = 15,
        ) -> str:
            """用 q 搜股票代码、名称或日期。lead 须配 archive。summary 是原名单统计，total 和 rows 反映过滤结果。"""
            return read("history", locals())

        @mcp.tool()
        def get_concept_members(
            concept: str, as_of: str | None = None, page: int = 1, size: int = 15
        ) -> str:
            """按东财概念全名查当周上市非 ST 成分。注意核对 meta.coverage.concept_day 快照日。"""
            return read("concepts", locals())

        @mcp.tool()
        def get_weekly_risk(
            symbol: str,
            as_of: str | None = None,
            weeks: int = 13,
            peak_drop: float = 0.2,
            include_evidence: bool | None = None,
        ) -> str:
            """个股已完成周的十周线破位、连续确认及加速后回撤保护。peak_drop 为小数，默认 0.2。5.6 起可传 include_evidence 查询量价与分歧区。"""
            return read("risk", locals())

    if has("read:advice"):

        @mcp.tool()
        def get_trade_advice(
            account_day: str,
            assets: float,
            cash: float,
            peak: float,
            positions: list[Holding],
            watch: list[str],
            verified: bool,
            as_of: str | None = None,
            locked: bool = False,
            rules: dict | None = None,
            pressure: dict | None = None,
            source_id: str | None = None,
        ) -> str:
            """仅用用户已明确核对的账户或虚拟示例计算，无权读取真实账户或下单。account_day 是估值周末实际交易日，as_of 是查询截止日期。assets 含现金，peak 剔除出入金，单位元。持仓逐只提供 symbol、qty，可选 cost 为总成本、cycle 为周期仓。watch 按优先级列出关注代码。跨次调用需传回 budget.lock，未知不要猜测。"""
            data = dict(
                account_day=account_day,
                assets=assets,
                cash=cash,
                peak=peak,
                positions=positions,
                watch=watch,
                verified=verified,
                locked=locked,
                source_id=source_id,
            )
            if pressure is not None:
                data["pressure"] = pressure
            if rules is not None:
                data["rules"] = rules
            return call(
                "POST",
                prefix + "advice",
                params={"as_of": as_of} if as_of else {},
                json=data,
                timeout=180,
            )
