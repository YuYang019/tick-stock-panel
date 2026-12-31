"""Small versioned projections of the desk. Only market calculations are cached."""

import json
from datetime import date
from functools import cached_property
from hashlib import sha256
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
import polars as pl

from . import attribution, daily_watch, evidence, scores, research_task, journey
from . import advice, changes, extension, history, quality, review, swing

VERSION = "5.42.0"
Page = Annotated[int, Query(ge=1, le=1000000)]
Size = Annotated[int, Query(ge=1, le=50)]
Search = Annotated[str, Query(max_length=64)]
Window = Annotated[int, Query(ge=1, le=104)]
Bucket = Literal["trend", "reversal", "picks", "focus", "lead"]


class WeeklyRoute(APIRoute):
    """Do not echo portfolio inputs in validation errors or cache responses."""

    def get_route_handler(self):
        base = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await base(request)
            except RequestValidationError as exc:
                # Filter locations too: unknown field names can be user supplied.
                known = (
                    set(advice.Portfolio.model_fields)
                    | set(advice.Rules.model_fields)
                    | set(advice.Position.model_fields)
                )
                fields = sorted(
                    {
                        str(p)
                        for e in exc.errors()
                        for p in e["loc"]
                        if p in known or e["loc"][0] == "query"
                    }
                )
                detail = "请核对参数和范围。"
                if request.url.path.endswith("/advice"):
                    detail += "账户须已核对、无重复持仓、净值不高于历史高点。"
                raise HTTPException(422, detail + " ".join(fields)) from exc
            except (OSError, ValueError, KeyError, pl.exceptions.PolarsError) as exc:
                raise HTTPException(
                    422, "无法核对周线数据，请检查行情、P0 归档和日期"
                ) from exc
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


def records(data):
    items = [dict(zip(data["columns"], row, strict=True)) for row in data["rows"]]
    result = {row["symbol"]: row for row in items}
    if len(result) != len(items):
        raise HTTPException(409, "周线截面中股票代码重复")
    return result


def page_of(items, page, size):
    offset = (page - 1) * size
    return dict(
        total=len(items), page=page, size=size, items=items[offset : offset + size]
    )


def select(row, fields):
    return {key: row.get(key) for key in fields.split()}


def same_week(day, payload, source=None):
    if payload["day"] != day or (source and payload["source_id"] != source):
        raise HTTPException(409, "周线数据日期或版本不一致，请重新查询")


class View:
    """Resolve a single completed Friday for all projections in this request."""

    def __init__(self, root, as_of):
        self.include_context = False
        self.root = root
        self.cut = extension.complete_friday(as_of)
        limit = daily_watch.latest_day()
        self.request_day = min(as_of or limit, limit)
        self.manifest = root / "research/p0/current.json"
        self.stamp = self.version()
        self.snap = json.loads(extension.snapshot(root, self.cut))
        self.day = self.snap["day"]
        self.base = self.snap["swing"]
        self.source = self.base["source_id"]
        self.concepts = self.snap.get("concepts")
        if not self.base["ready"] or self.day > self.cut.isoformat():
            raise HTTPException(422, "所选周缺少完整市场行情或历史股票池")
        if self.concepts and self.concepts["day"] > self.day:
            raise HTTPException(409, "概念快照晚于行情日")
        self.meta = dict(
            schema="weekly-desk.v1",
            version=VERSION,
            day=self.day,
            as_of=self.cut.isoformat(),
            price_basis="qfq",
            source_id=self.source,
            p0_sha256=sha256(self.manifest.read_bytes()).hexdigest(),
            rule=self.base["version"],
            market=select(
                self.base["market"], "state reason close return4 volume_ratio"
            ),
            coverage=dict(
                universe=self.snap["total"],
                name_history=self.snap.get("name_history", False),
                valid_13w=self.snap["valid"],
                concept_day=self.concepts["day"] if self.concepts else None,
            ),
        )

    def version(self):
        if not self.manifest.is_file():
            raise HTTPException(422, "请先同步周线 P0 归档")
        return extension._stamp([self.manifest])

    def reply(self, **body):
        if self.version() != self.stamp:
            raise HTTPException(409, "归档刚更新，请重新查询")
        return dict(meta=self.meta, **body)

    @cached_property
    def stocks(self):
        return records(self.snap)

    def concepts_for(self, symbol):
        if not self.concepts:
            return None
        return [
            self.concepts["names"][i] for i in self.concepts["members"].get(symbol, [])
        ]

    @cached_property
    def board(self):
        board = json.loads(
            swing.read(self.root, self.cut, include_context=self.include_context)
        )
        same_week(self.day, board, self.source)
        if not board["ready"]:
            raise HTTPException(422, "历史股票池或市值不足，无法还原名单")
        self.meta["selection_revision"] = board["revision"]
        if self.include_context:
            ctx = board["context"]
            self.meta["context"] = select(
                ctx, "ready version revision watch_only reason"
            )
        return board

    @cached_property
    def candidates(self):
        return {r["symbol"]: r for r in self.board["candidates"]}

    @cached_property
    def rotation(self):
        result = json.loads(changes.read(self.root, self.cut, persist=False))
        same_week(self.day, result)
        self.meta["rotation_revision"] = result["revision"]
        lead = result.get("lead") or {}
        if lead:
            same_week(self.day, lead)
        return result

    @cached_property
    def leads(self):
        group = (self.rotation.get("lead") or {}).get("stocks")
        self.meta["coverage"]["lead_available"] = group is not None
        if group is None:
            return {}
        same_week(self.day, group)
        result = {}
        for row in group["items"]:
            code = row["symbol"]
            close = self.stocks.get(code, {}).get("close")
            if close is None or abs(close - row["close"]) > 0.005 or code in result:
                raise HTTPException(409, "背离名单与当周行情不一致")
            result[code] = row
        return result

    def plans(self, rules):
        windows = rules.windows()
        reply = json.loads(history.plans(self.root, self.cut, **windows))
        same_week(self.day, reply, self.source)
        result = records(reply)
        if reply["settings"] != windows or result.keys() != self.stocks.keys():
            raise HTTPException(409, "窗口或股票池与行情不一致")
        self.meta["windows"] = windows
        return result

    def stock(self, symbol):
        if symbol not in self.stocks:
            raise HTTPException(404, "所选周上市非 ST 股票池中没有该代码")
        row = select(
            self.stocks[symbol],
            "symbol name l1_name l2_name l3_name close raw_close m10 m24 m30 r4 r13 r26 rps vol danger twice accelerated reclaim",
        )
        row["concepts"] = self.concepts_for(symbol)
        quality = self.snap.get("quality_v1")
        if quality:
            row["quality"] = quality["rows"][symbol]
        return row

    def ranked(self, symbol):
        row = self.stock(symbol)
        row.update(trend_rank=None, reversal_rank=None)
        row.update(self.candidates.get(symbol, {}))
        row["pick"] = symbol in self.board["picks"]
        row["focus"] = symbol in self.board["focus_picks"]
        if self.include_context:
            row["context"] = self.board["context"]["rows"].get(symbol)
        return row

    def sector_rows(self):
        result = self.rotation
        lead = result.get("lead") or {}
        self.meta["coverage"]["rotation_available"] = bool(lead)
        rows = {r["code"]: {**r, "events": []} for r in lead.get("items", [])}
        for e in result["events"]:
            if e["age"] == 0:
                row = rows.setdefault(
                    e["code"],
                    dict(code=e["code"], name=e["industry"], route="none", events=[]),
                )
                row["events"].append(
                    dict(
                        route=e["route"],
                        count=len(e["stocks"]),
                        current=e["then"],
                        before=e["before"],
                    )
                )
        return list(rows.values())

    def risk(self, symbol, window, drop=0.2, bars=False):
        result = extension.risk_history(
            self.root, symbol, self.cut, peak_drop=drop, include_bars=bars
        )
        if (
            result["last"] != self.day
            or result["weeks"][-1]["close"] != self.stocks[symbol]["close"]
        ):
            raise HTTPException(409, "风险记录与所选周不一致")
        rows = result["weeks"][-window:]
        return dict(
            peak_drop=drop,
            weeks=rows,
            missing_weeks=[r["day"] for r in rows if r["close"] is None],
            missing_sessions=[d for d in result["missing"] if d >= rows[0]["day"]],
            phase=result.get("phase_v1"),
        )

    def past(self, bucket, origin, q, page, size, outcome="all"):
        result = review.read(
            self.root,
            self.cut,
            bucket=bucket,
            origin=origin,
            q=q,
            page=page,
            size=size,
            outcome=outcome,
        )
        same_week(self.day, result)
        return result


def filter_stocks(view, keys, q, industry, concept):
    if concept and not view.concepts:
        raise HTTPException(422, "没有当时的东财概念快照，不能按概念筛选")
    for k in keys:
        stock = view.stocks[k]
        if q and q.casefold() not in (k + " " + (stock.get("name") or "")).casefold():
            continue
        if industry and not any(
            industry in (stock.get(f) or "") for f in ("l1_name", "l2_name", "l3_name")
        ):
            continue
        if concept and not any(
            concept.casefold() in n.casefold() for n in view.concepts_for(k)
        ):
            continue
        yield k


def size_portfolio(view, account):
    if account.source_id and account.source_id != view.source:
        raise HTTPException(409, "报价版本已更新，请重新核对账户")
    plans = view.plans(account.rules)
    keys = set(account.watch) | {p.symbol for p in account.positions}
    stocks = {k: {**view.stocks[k], **plans[k]} for k in keys if k in plans}
    # The context is assembled from the same source as the board. Require the
    # full board to confirm eligibility even if a personal window is in use.
    result = advice.calculate(
        account, view.day, view.board["market"], stocks, set(view.board["reversal"])
    )
    return view.reply(
        **result, rules=account.rules.model_dump(), execution="next_open_review_only"
    )


def register(parent, context):
    def view(as_of: date | None = None):
        ctx = context()
        if ctx is None:
            raise HTTPException(503, "周线观察台尚未启动")
        return View(Path(ctx.data_dir), as_of)

    def token(request: Request):
        # Host middleware is the sole verifier. Do not let the passwordless
        # local UI fallback act as an external API client.
        if not request.headers.get("authorization", "").startswith("Bearer "):
            raise HTTPException(401, "请使用已授权的开放接口 Token")

    # A separate internal alias keeps browser sessions on the host UI channel.
    internal = APIRouter(route_class=WeeklyRoute)
    api = APIRouter(
        prefix="/v1",
        route_class=WeeklyRoute,
        dependencies=[Depends(token)],
        tags=["Weekly Desk v1"],
    )

    @internal.post("/insights", include_in_schema=False)
    def insights(settings: scores.Settings, v: View = Depends(view)):
        result = evidence.analysis(v, settings)
        return Response(
            json.dumps(
                result, ensure_ascii=False, allow_nan=False, separators=(",", ":")
            ),
            media_type="application/json",
        )

    def observation(v, source_id, read, field):
        if source_id and source_id != v.source:
            raise HTTPException(409, "周收版本已更新，请重新扫描")
        evidence = read(v)
        if evidence["day"] != v.day:
            raise HTTPException(409, "观察周已变化，请重新核对")
        return v.reply(**{field: evidence})

    @internal.get("/market-cycle", include_in_schema=False)
    def cycle_evidence(
        v: View = Depends(view), source_id: str | None = Query(None, max_length=128)
    ):
        from . import market_cycle

        return observation(v, source_id, market_cycle.read, "cycle")

    @internal.get("/mainline-tracking", include_in_schema=False)
    def line_tracking(
        v: View = Depends(view),
        source_id: str | None = Query(None, max_length=128),
        live: bool = False,
    ):
        from . import line_log

        return observation(
            v,
            source_id,
            (lambda current: line_log.read(current, live=True))
            if live
            else line_log.read,
            "lines",
        )

    @internal.get("/reading-review", include_in_schema=False)
    def reading_review(v: View = Depends(view)):
        from . import reading

        return reading.forward(v)

    @internal.get("/recent-picks", include_in_schema=False)
    def recent_picks(v: View = Depends(view)):
        from . import lifecycle

        return v.reply(recent_picks=lifecycle.fill_recent(v))

    @internal.get("/reading-tests", include_in_schema=False)
    def reading_tests(as_of: date | None = None, v: View = Depends(view)):
        from . import trialbook

        return trialbook.report(v, as_of)

    @internal.get("/cohort-review", include_in_schema=False)
    def cohort_review(
        weeks: int,
        rebuild: bool = False,
        v: View = Depends(view),
        lens: Literal["base", "compare", "path"] = "base",
    ):
        from . import continuity

        return continuity.report(v, weeks, rebuild, lens=lens)

    @internal.get("/journey", include_in_schema=False)
    def stock_journey(symbol: advice.Symbol, through: date, v: View = Depends(view)):
        return journey.read(v, symbol, through)

    @internal.get("/daily-patterns", include_in_schema=False)
    def daily_patterns(
        through: date, symbol: advice.Symbol | None = None, v: View = Depends(view)
    ):
        from . import patterns

        return patterns.read(v, through, symbol)

    @internal.get("/daily-repair-list", include_in_schema=False)
    def daily_repair_list(through: date, v: View = Depends(view)):
        from . import daily_repair

        return daily_repair.summary(v, through)

    @internal.get("/daily-repair", include_in_schema=False)
    def daily_repair_view(
        symbol: advice.Symbol, through: date, v: View = Depends(view)
    ):
        from . import daily_repair

        return daily_repair.read(v, symbol, through)

    @internal.get("/journey-summary", include_in_schema=False)
    def journey_summary(
        symbols: Annotated[list[advice.Symbol], Query(min_length=1, max_length=10)],
        through: date,
        v: View = Depends(view),
    ):
        return journey.summary(v, symbols, through)

    @internal.get("/timeline", include_in_schema=False)
    def timeline(symbol: advice.Symbol, v: View = Depends(view)):
        return evidence.history_for(v, symbol)

    @internal.get("/after-close", include_in_schema=False)
    def after_close():
        return daily_watch.status(Path(context().data_dir))

    @internal.post("/after-close", include_in_schema=False)
    def rerun():
        root = Path(context().data_dir)
        daily_watch.run(root, manual=True)
        return daily_watch.status(root)

    @internal.get("/waves", include_in_schema=False)
    def wave_evidence(v: View = Depends(view)):
        from . import waves

        return v.reply(
            **{k: value for k, value in waves.projection(v).items() if k != "trace"}
        )

    @internal.get("/research-task", include_in_schema=False)
    def study(
        symbol: advice.Symbol,
        mode: research_task.Mode = "auto",
        compare: str = Query("", max_length=48),
        v: View = Depends(view),
    ):
        return v.reply(research_task=research_task.build(v, symbol, mode, compare))

    @internal.get("/research-calendar", include_in_schema=False)
    def catalysts(v: View = Depends(view)):
        return v.reply(**research_task.calendar(v.root, v.day))

    @internal.get("/review-path", include_in_schema=False)
    def path_review(
        symbol: advice.Symbol,
        slots: int = Query(2, ge=2, le=3),
        v: View = Depends(view),
    ):
        from . import lifecycle

        return lifecycle.review(v, symbol, slots)

    @internal.get("/lifecycle", include_in_schema=False)
    def trace(symbol: advice.Symbol, v: View = Depends(view)):
        from . import lifecycle

        return v.reply(lifecycle=lifecycle.profile(v, symbol))

    @internal.post("/attribution", include_in_schema=False)
    def summarize(ledger: attribution.Ledger, v: View = Depends(view)):
        if str(ledger.trades[-1].day) > v.day:
            raise HTTPException(422, "流水晚于所选周")
        try:
            result = attribution.calculate(ledger)
            attribution.review_exits(v, result)
            result["rounds"] = attribution.watch_rounds(v, ledger, result)
        except ValueError as exc:
            raise HTTPException(
                422, "流水不完整，请从首次买入开始，核对数量和交割"
            ) from exc
        latest = {
            r["symbol"]: r["exit"]
            for r in result["cycles"]
            if r["symbol"] not in result["open_symbols"]
        }
        weeks = extension.calendar(v.root, v.cut, 13)
        closes = [str(w[-1][0]) for w in weeks]
        result["watch"] = [
            dict(
                symbol=k,
                exit=d,
                left=13 - sum(t < closes[-1] and t >= d for t in closes),
            )
            for k, d in latest.items()
            if d >= str(weeks[0][0][0])
        ]
        return v.reply(**result)

    @internal.post("/missed", include_in_schema=False)
    def missed(ledger: attribution.Ledger, v: View = Depends(view)):
        if str(ledger.trades[-1].day) > v.day:
            raise HTTPException(422, "流水晚于所选周")
        return attribution.missed(v, ledger)

    @internal.get("/quality-review")
    def historical_quality(
        as_of: date, symbol: advice.Symbol | None = None, reveal: bool = False
    ):
        ctx = context()
        if ctx is None:
            raise HTTPException(503, "观察台尚未启动")
        return quality.review(
            Path(ctx.data_dir), extension.complete_friday(as_of), symbol, reveal
        )

    @api.get("/candidates")
    def candidates(
        route: Literal[
            "all", "trend", "reversal", "lead", "picks", "focus", "quality", "burst"
        ] = "all",
        q: Search = "",
        industry: Search = "",
        concept: Search = "",
        page: Page = 1,
        size: Size = 15,
        include_context: bool = False,
        evidence: Literal["early", "reentry", "industry", "rs_lead"] | None = None,
        outside_picks: bool = False,
        v: View = Depends(view),
    ):
        """趋势线索可选，筛选只影响可见行，保留原始名次。"""
        if (outside_picks or evidence) and route not in ("all", "trend"):
            raise HTTPException(422, "前三之外及趋势线索筛选仅支持 all 或 trend")
        v.include_context = include_context or evidence is not None
        if route == "all" and (evidence or outside_picks):
            route = "trend"
        if route in ("quality", "burst"):
            quality = v.snap.get("quality_v1")
            if not quality:
                raise HTTPException(422, "质量排名需要当周 P0 历史股票池")

            def rank(row):
                return (
                    (row.get("burst") or {}).get("rank")
                    if route == "burst"
                    else row["rank"]
                )

            keys = [k for k, r in quality["rows"].items() if rank(r)]
            keys.sort(key=lambda k: rank(quality["rows"][k]))
            visible = list(filter_stocks(v, keys, q, industry, concept))
            result = page_of(visible, page, size)
            result["items"] = [v.ranked(k) for k in result["items"]]
            return v.reply(
                quality=select(quality, "version watch_only total days industries"),
                ranking=route,
                ranked_count=len(keys),
                **result,
            )
        if route in ("all", "lead"):
            leads = v.leads
            if route == "lead" and not v.meta["coverage"]["lead_available"]:
                raise HTTPException(422, "缺少当周背离观测或基准指数")
        else:
            leads = {}
        if route == "all":
            keys = dict.fromkeys([*v.candidates, *leads])
        elif route == "trend":
            keys = [k for k, row in v.candidates.items() if row["trend_rank"]]
        elif route == "lead":
            keys = leads
        else:
            keys = v.board["focus_picks" if route == "focus" else route]
        if outside_picks:
            keys = [k for k in keys if k not in v.board["picks"]]
        if evidence:
            ctx = v.board["context"]
            if not ctx["ready"]:
                raise HTTPException(422, ctx["reason"])
            field = {"early": "recorded", "industry": "stronger"}.get(evidence, "seen")
            keys = [k for k in keys if ctx["rows"][k][evidence][field] is True]
        rows = [
            dict(v.ranked(k), lead_rank=leads.get(k, {}).get("rank"))
            for k in filter_stocks(v, keys, q, industry, concept)
        ]
        return v.reply(**page_of(rows, page, size))

    @api.get("/alerts")
    def alerts(
        q: Search = "",
        industry: Search = "",
        concept: Search = "",
        fresh: bool = False,
        alert_weeks: Annotated[int, Query(ge=2, le=8)] = 2,
        trend_weeks: Annotated[int, Query(ge=4, le=26)] = 13,
        page: Page = 1,
        size: Size = 15,
        v: View = Depends(view),
    ):
        """完成周的量价启动预警。fresh 限定前四周未触发。"""
        plans = v.plans(advice.Rules(alertWeeks=alert_weeks, trendWeeks=trend_weeks))
        keys = [
            s
            for s, r in plans.items()
            if r["alert"]
            and not r["plan_trend"]
            and (not fresh or r["alert_fresh"])
            and s not in v.candidates
        ]
        keys.sort(key=lambda k: (-plans[k]["alert_rps"], k))
        rows = [
            dict(
                v.stock(k), **select(plans[k], "alert_fresh alert_rps alert_return h4")
            )
            for k in filter_stocks(v, keys, q, industry, concept)
        ]
        return v.reply(**page_of(rows, page, size))

    @api.get("/sectors")
    def sectors(
        industry: Search = "",
        page: Page = 1,
        size: Size = 15,
        v: View = Depends(view),
        mainlines: bool = False,
    ):
        """申万三级轮动，或同周完整的产业主线与跟踪证据。"""
        if mainlines:
            directions = v.snap.get("quality_v1", {}).get("directions", [])
            return v.reply(
                **page_of([r for r in directions if industry in r["name"]], page, size),
                scope="mainlines",
                tracking_only=[
                    r
                    for r in v.snap.get("quality_v1", {}).get("tracking_only", [])
                    if industry in r["name"]
                ]
                if page == 1
                else [],
                unit="ratio",
                eligible=len(directions),
            )
        rows = [
            r for r in v.sector_rows() if industry in r["name"] or industry in r["code"]
        ]
        return v.reply(**page_of(rows, page, size))

    @api.get("/concepts")
    def concepts(
        concept: Annotated[str, Query(min_length=1, max_length=64)],
        page: Page = 1,
        size: Size = 15,
        v: View = Depends(view),
    ):
        """东财概念成分，限定当周研究股票池，按概念名精确匹配。"""
        if not v.concepts:
            raise HTTPException(422, "没有当时的东财概念快照")
        matches = [
            i
            for i, name in enumerate(v.concepts["names"])
            if name.casefold() == concept.strip().casefold()
        ]
        if not matches:
            raise HTTPException(404, "该快照无此概念，请核对完整概念名称")
        keys = sorted(
            k
            for k, ids in v.concepts["members"].items()
            if matches[0] in ids and k in v.stocks
        )
        rows = [select(v.stocks[k], "symbol name l3_name close r13 rps") for k in keys]
        return v.reply(
            concept=v.concepts["names"][matches[0]], **page_of(rows, page, size)
        )

    @api.get("/history")
    def signals(
        bucket: Bucket = "trend",
        origin: Literal["rebuild", "archive"] = "rebuild",
        q: Search = "",
        outcome: Literal[
            "all", "mature", "before", "risk", "neither", "pending"
        ] = "all",
        page: Page = 1,
        size: Size = 15,
        v: View = Depends(view),
    ):
        """与往期追踪同口径，summary 为原名单统计，q 仅过滤明细。"""
        return v.reply(**v.past(bucket, origin, q, page, size, outcome))

    @api.get("/risk")
    def risk(
        symbol: advice.Symbol,
        weeks: Window = 13,
        peak_drop: Annotated[float, Query(ge=0.05, le=0.5)] = 0.2,
        include_evidence: bool = False,
        v: View = Depends(view),
    ):
        """完成周的破位、连续确认和加速后回撤。"""
        return v.reply(
            stock=v.stock(symbol),
            risk=v.risk(symbol, weeks, peak_drop),
            **({"evidence_v2": evidence.public(v, symbol)} if include_evidence else {}),
        )

    @api.get("/profile")
    def profile(
        symbol: advice.Symbol,
        weeks: Window = 26,
        include_history: bool = True,
        include_evidence: bool = False,
        include_context: bool = False,
        include_lifecycle: bool = False,
        include_research: bool = False,
        mode: research_task.Mode = "auto",
        compare: str = Query("", max_length=48),
        v: View = Depends(view),
    ):
        """单股研究包，可查询本周未入选标的。"""
        v.include_context = include_context
        from . import lifecycle

        stock = v.ranked(symbol)
        stock["valuation"] = (
            v.snap.get("quality_v1", {}).get("valuations", {}).get(symbol)
        )
        stock.update(v.plans(advice.Rules())[symbol])
        sector = next(
            (
                r
                for r in v.sector_rows()
                if r["code"] == v.stocks[symbol].get("l3_code")
            ),
            None,
        )
        past = None
        if include_history:
            past = {
                key: select(v.past(key, "rebuild", symbol, 1, 5), "total rows")
                for key in ("trend", "reversal")
            }
        return v.reply(
            stock=stock,
            **(
                {
                    "sustained_strength": daily_watch.momentum.public(
                        getattr(v, "root", None),
                        symbol,
                        getattr(v, "request_day", None) or v.day,
                    )
                }
                if include_evidence
                else {}
            ),
            lead=v.leads.get(symbol),
            **(
                {"research_task": research_task.build(v, symbol, mode, compare)}
                if include_research
                else {}
            ),
            sector=sector,
            history=past,
            risk=v.risk(symbol, weeks, bars=True),
            **(
                {"lifecycle": lifecycle.profile(v, symbol)} if include_lifecycle else {}
            ),
            **({"evidence_v2": evidence.public(v, symbol)} if include_evidence else {}),
        )

    @internal.post("/advice", include_in_schema=False)
    @api.post("/advice")
    def advice_for(account: advice.Portfolio, v: View = Depends(view)):
        """按请求中的已核对账户试算，未复权价格估值。无账户访问、下单或持久化。"""
        return size_portfolio(v, account)

    from . import (
        guide,
        priority_snapshot,
        research_archive,
        review_decision,
        validation,
    )

    guide.register(internal, view)
    research_archive.register(internal, api, view, context)
    priority_snapshot.register(internal, view, context)
    review_decision.register(internal, view, context)
    validation.register(internal, context)
    parent.include_router(internal)
    parent.include_router(api)
