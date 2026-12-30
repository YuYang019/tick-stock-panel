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

    if has("read:research"):

        @mcp.tool()
        def get_research_delta(
            scope_id: str | None = None, symbol: str | None = None,
            as_of: str | None = None, prior_to: str | None = None,
            offset: int = 0, limit: int = 20,
        ) -> str:
            """敏感。仅在授权复核时读取已存主线、增量和失效条件。可用 scope_id 查方向，或用 symbol 查个股。
            未指定对象时列出方向档案。指定方向时可用 prior_to 只取该日之前的综合和更新记录。
            检查 through、when、backfilled，后填不能当作事前证据。反方独立研究禁用。"""
            return read("research-delta", locals())

        @mcp.tool()
        def get_research_history(
            symbol: str | None = None, as_of: str | None = None, limit: int = 5, offset: int = 0
        ) -> str:
            """可信本地 Agent 调取已归档报告，含同一比较任务的其他公司。仅在用户允许时读取。历史回填看 when。"""
            return read("research-history", locals())

        @mcp.tool()
        def get_research_changes(
            symbol: str | None = None, as_of: str | None = None, limit: int = 30, offset: int = 0
        ) -> str:
            """按截止周复核上次判断、价格、行业广度和已披露报表。检查 coverage，另查同期公告。"""
            return read("research-changes", locals())

        @mcp.tool()
        def get_research_watchlist(as_of: str | None = None, limit: int = 30, offset: int = 0) -> str:
            """仅列出最新研究版本明确跟踪的公司与到期原因。不会读取账户。"""
            return read("research-watchlist", locals())

    if has("write:research"):

        @mcp.tool()
        def save_research_result(result: dict, as_of: str, watch: list[str]) -> str:
            """仅按用户授权追加本机研究。result 填完整 response_template。不得含账户或交易记录。
            个股任务用 meta.as_of，watch 列出跟踪代码，空列表移出这些股票。
            主线任务用 research_task.as_of，watch 必须为空，独立留存，不改变个股列表。"""
            return call("POST", prefix + "research-result", params={"as_of": as_of},
                        json={"result": result, "watch": watch}, timeout=180)

    if has("read:weekly"):

        @mcp.tool()
        def get_mainline_context(
            scope_id: str | None = None, as_of: str | None = None, q: str | None = None,
            lane: Literal["overview", "industry", "valuation", "challenge", "update"] = "overview",
            offset: int = 0, limit: int = 40,
        ) -> str:
            """5.40 公开主线。先用 q 搜索目录，再以 scope_id 和同一 as_of 取任务与回传模板。
            区分周收 day 和盘后 through。产业、估值、独立反方和更新各自取任务，反方不读取已有判断。
            仅价格与标签，不代表真实需求、资金主体或交易信号。"""
            return read("mainline-context", locals())

        @mcp.tool()
        def get_mainline_changes(
            scope_id: str | None = None, as_of: str | None = None,
            offset: int = 0, limit: int = 40,
        ) -> str:
            """5.40 公开变化。看周收领先股变动、相邻盘后交易日的同股新增和退出。空值不能推断为零。"""
            return read("mainline-changes", locals())

        @mcp.tool()
        def explore_research_theme(
            theme: str, clues: list[str], as_of: str | None = None, limit: int = 8
        ) -> str:
            """探查任意新概念。先查公开资料，clues 传最多八个别名、产品、工艺或已披露公司代码。
            不依赖固定行业字典。逐词保留零命中和截断，字段命中不证明业务关系。"""
            from .theme import explore

            return explore(read, theme, clues, as_of, limit)

        @mcp.tool()
        def get_research_universe(
            q: str, as_of: str | None = None, limit: int = 20, offset: int = 0
        ) -> str:
            """从行业、概念、名称或代码反查当周完整股票池，含趋势榜外。按相对强度列出命中理由，须再核实业务。"""
            return read("research-universe", locals())

        @mcp.tool()
        def get_catalyst_reaction(
            symbol: str, event_at: str, as_of: str | None = None
        ) -> str:
            """5.15 按原文首次公开时间（带时区 ISO）核对随后 1 / 5 个交易日相对同行的表现。
            基准为披露前最后收盘。须先核实事件和预期。pending、missing 或同行不足均不可推断共识。"""
            return read("research-context", locals())

        @mcp.tool()
        def get_research_context(
            symbol: str, as_of: str | None = None, mode: str = "auto", compare: str | None = None
        ) -> str:
            """按周读标的研究方法、公开证据与回传模板。5.15 先读 narrative_questions 和同行证据，核实主营后选择 methods，可用 compare 模式和逗号分隔的对照代码。"""
            return read("research-context", locals())


        @mcp.tool()
        def get_weekly_candidates(
            as_of: str | None = None,
            route: Literal[
                "all", "trend", "reversal", "lead", "picks", "focus", "quality", "burst"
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
            burst 为正涨幅爆发力榜，quality 为完整趋势质量榜，保留原始名次和量价证据。include_context 附趋势证据。all 或 trend 下，outside_picks 只看精选三只之外的趋势股，evidence 可选转强前入池 early、破位重入 reentry、同行较强 industry、相对强度领先 rs_lead，自动附证据。仅观察。"""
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
        def get_market_mainlines(
            as_of: str | None = None, industry: str = "", page: int = 1, size: int = 15
        ) -> str:
            """5.23 起按 13 周强度分页取行业全榜。必须核对 scope=mainlines，旧端无此标记。event 追踪首次走强后的三周，涨跌为小数，不能证明产业因果。"""
            return read("sectors", dict(locals(), mainlines=True))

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
