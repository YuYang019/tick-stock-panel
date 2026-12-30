"""Append-only revisions of human-approved external direction studies.

Use the same local service database and research permissions as stock reports.
Never feed the reports back to a public projector or a selection rule.
"""

from datetime import date, datetime, timezone, timedelta
from hashlib import sha256
from pathlib import Path
import json
import re
from typing import Annotated, Literal

from fastapi import Depends, HTTPException, Query
from pydantic import Field, model_validator

from . import advice, mainline_context as brief, research_task
from .research_archive import Digest, Source, Text, database, review

Scope = Annotated[
    str, Field(pattern=r"^(?:legacy-)?(?:sw3|dc|pair|group):[a-f0-9]{64}$")
]
Day = Annotated[str, Field(pattern=r"^\d{4}-\d\d-\d\d$")]
CN = timezone(timedelta(hours=8))


class Company(advice.StrictInput):
    symbol: advice.Symbol
    profit: Text
    evidence: Text
    risk: Text
    source_no: Annotated[int, Field(ge=1, le=15)] | None = None


class Result(advice.StrictInput):
    schema_id: Literal["weekly.mainline.finding.v1"] = Field(alias="schema")
    task_id: Digest
    scope_id: Scope
    lane: brief.Lane
    as_of: Day
    through: Day
    status: Literal["待核实", "初步支持", "增强", "不变", "削弱", "失效"]
    earnings: Literal["未知", "上调", "持平", "下调"]
    thesis: Text
    expectation: Text
    pricing: Text
    change: Text
    counter: Text
    invalidate: Text
    next_check: Text
    review_on: Day | None = None
    missing: Annotated[str, Field(max_length=700)] = ""
    sources: list[Source] = Field(max_length=15)
    companies: list[Company] = Field(min_length=1, max_length=5)

    @model_validator(mode="after")
    def evidence(self):
        date.fromisoformat(self.as_of)
        cutoff = datetime.combine(
            date.fromisoformat(self.through), datetime.min.time(), CN
        ) + timedelta(hours=15)
        if self.review_on and date.fromisoformat(self.review_on) <= cutoff.date():
            raise ValueError("复核日期必须在观察截止日之后")
        if any(datetime.fromisoformat(s.published_at) > cutoff for s in self.sources):
            raise ValueError("来源晚于截止时间")
        n = len(self.sources)
        if not n and (
            not self.missing.strip()
            or self.status != "待核实"
            or self.earnings != "未知"
        ):
            raise ValueError("资料不足时写明缺口")
        if len({c.symbol for c in self.companies}) != len(self.companies):
            raise ValueError("请勿重复公司")
        if any((c.source_no or 0) > n for c in self.companies):
            raise ValueError("引文序号不存在")
        if any(not c.source_no for c in self.companies) and not self.missing.strip():
            raise ValueError("缺来源时应列出缺口")
        for field in [
            self.thesis,
            self.expectation,
            self.pricing,
            self.change,
            self.counter,
            self.invalidate,
            self.next_check,
            self.missing,
            *(text for c in self.companies for text in (c.profit, c.evidence, c.risk)),
        ]:
            for i in re.findall(r"\[(\d+)\]", field):
                if not 1 <= int(i) <= n:
                    raise ValueError("引文序号不存在")
        if self.status != "待核实" and not re.search(
            r"\[\d+\]", self.thesis + self.change
        ):
            raise ValueError("结论需标注关键来源")
        if self.earnings != "未知" and not re.search(r"\[\d+\]", self.expectation):
            raise ValueError("预期变化需提供当时依据")
        return self


class Submission(advice.StrictInput):
    result: Result
    # Direction tasks track their public cohort, never alter a stock watchlist.
    watch: list[advice.Symbol] = Field(default_factory=list, max_length=0)


def save(view, submission):
    r = submission.result
    task = brief.build(view, r.scope_id, r.lane)
    if (
        r.task_id != task["task_id"]
        or r.through != task["through"]
        or r.as_of != task["as_of"]
        or set(task["symbols"]) != {c.symbol for c in r.companies}
    ):
        raise HTTPException(409, "原任务、截止时间或固定样本已变化，请重新取任务")
    view.reply()
    record = r.model_dump(by_alias=True)
    record["companies"].sort(key=lambda x: task["symbols"].index(x["symbol"]))
    # Retain the public comparison baseline, not every company's quote history.
    row = dict(
        result=record,
        day=task["day"],
        title=task["scope"]["name"],
        scope=task["scope"],
        subjects=task["subjects"],
        coverage=task["coverage"],
        source_id=task["source_id"],
        evidence_id=task["evidence_id"],
        origin=task["origin"],
        symbols=task["symbols"],
    )
    body = json.dumps(row, ensure_ascii=False, allow_nan=False, sort_keys=True)
    ident = sha256(body.encode()).hexdigest()
    with database(view.root) as con:
        con.execute("""CREATE TABLE IF NOT EXISTS mainline_reports (
        id TEXT UNIQUE NOT NULL, scope TEXT NOT NULL, through TEXT NOT NULL,
        saved TEXT NOT NULL, body TEXT NOT NULL)""")
        con.execute(
            """CREATE INDEX IF NOT EXISTS direction_dates ON mainline_reports(scope, through)"""
        )
        changed = con.execute(
            "INSERT OR IGNORE INTO mainline_reports VALUES(?,?,?,?,?)",
            (
                ident,
                r.scope_id,
                r.through,
                datetime.now(timezone.utc).isoformat(),
                body,
            ),
        ).rowcount
    return view.reply(
        id=ident, through=r.through, status="saved" if changed else "unchanged"
    )


def remove(root, record):
    with database(root) as con:
        if (
            not _exists(con)
            or not con.execute(
                "DELETE FROM mainline_reports WHERE id=?", (record,)
            ).rowcount
        ):
            raise HTTPException(404, "该版本已不存在，请刷新")
    return dict(deleted=True)


def _exists(con):
    return con.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='mainline_reports'"
    ).fetchone()


def _records(view, scope, offset, limit, prior_to=None):
    if not (view.root / "user_data/weekly-research/archive.sqlite3").is_file():
        return 0, []
    # Only include the selected session's observation horizon; saved_at remains
    # visible so later backfills cannot be mistaken for an original forecast.
    where = "through<=?"
    args = [view.request_day.isoformat()]
    if scope:
        where += " AND scope=?"
        args.append(scope)
    if prior_to:
        where += " AND through < ? AND json_extract(body, '$.result.lane') IN ('overview', 'update')"
        args.append(prior_to)
    with database(view.root) as con:
        if not _exists(con):
            return 0, []
        total = con.execute(
            "SELECT count(*) FROM mainline_reports WHERE " + where, args
        ).fetchone()[0]
        data = con.execute(
            "SELECT id,saved,body FROM mainline_reports WHERE "
            + where
            + " ORDER BY through DESC,rowid DESC LIMIT ? OFFSET ?",
            (*args, limit, offset),
        )
        return total, [
            dict(id=k, when=saved, **json.loads(raw)) for k, saved, raw in data
        ]


def _delta(row, p, cal):
    r = row["result"]
    end = p.get("follow") or p["day"]
    reasons = []
    result = dict(
        from_day=r["through"],
        through=end,
        available=False,
        reasons=reasons,
        members_changed=None,
        leaders_in=None,
        leaders_out=None,
        leaders_unknown=None,
        added=None,
        exited=None,
        paired=None,
        stage=None,
        reported=[],
        previous_stage=row["scope"]["stage"],
        quotes=[],
    )
    if end < r["through"]:
        reasons.append("最新可核行情早于已存判断")
        return result
    if r["review_on"] and r["review_on"] <= end:
        reasons.append("已到复核日")
    for subject in row["subjects"]:
        k = subject["symbol"]
        report = cal.get("reports", {}).get(k)
        if report and r["through"] <= report < end:
            result["reported"].append(dict(symbol=k, day=report))
        q = p["stocks"].get(k)
        result["quotes"].append(
            dict(
                symbol=k,
                name=subject["name"],
                before=subject["close"],
                now=q.get("price") if q else None,
                lost=q.get("lost") if q and end > r["through"] else None,
            )
        )
    if result["reported"]:
        reasons.append("有新披露日期，需核原文")
    if any(i["lost"] for i in result["quotes"]):
        reasons.append("原样本有股票跌回前高")
    found = brief.locate(p, r["scope_id"])
    if not found or not brief.current(p, found[0]):
        reasons.append("原方向未入围或成分未核对")
        return result
    _, g = found
    old = row["scope"]
    result.update(
        available=True,
        stage=g["stage"],
        members_changed=old["member_version"] != g["member_version"],
    )
    if result["members_changed"]:
        reasons.append("成员有变化")
    if old["stage"] != g["stage"]:
        reasons.append("方向状态变化")
    if result["members_changed"] and row["day"] == p["day"]:
        result["available"] = False
        reasons.append("同周资料修订，暂停比较")
        return result
    leaders = set(g["leaders"])
    before = set(old["leaders"])
    result["leaders_in"] = sorted(leaders - before)
    unknown = (before - leaders) & (
        set(g.get("prior_unknown") or []) | (before - set(g["keys"]))
    )
    result["leaders_unknown"] = sorted(unknown)
    result["leaders_out"] = sorted(before - leaders - unknown)
    if unknown:
        reasons.append("原领先股有成员不可比")
    if result["leaders_out"] or result["leaders_in"]:
        reasons.append("周收领先名单变化")
    new = brief.movement(p, g)
    if row["day"] == p["day"] and new and old["joint"] and end > r["through"]:
        paired = set(old["joint"]["comparable"]) & set(new["comparable"])
        result["paired"] = len(paired)
        if paired:
            x, y = set(old["joint"]["hits"]), set(new["hits"])
            result["added"] = sorted(paired & (y - x))
            result["exited"] = sorted(paired & (x - y))
            if result["added"] or result["exited"]:
                reasons.append("放量突破名单变化")
    return result


def delta(view, scope_id=None, offset=0, limit=20, prior_to=None):
    total, items = _records(view, scope_id, offset, limit, prior_to)
    if not items:
        return view.reply(total=total, items=[], offset=offset, coverage={})
    try:
        _, p = brief.project(view)
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
        p = dict(day=view.day, follow=None, bundles=[], stocks={})
    cal = research_task.calendar(view.root, p.get("follow") or view.day)
    for row in items:
        d = row["delta"] = _delta(row, p, cal)
        d["names"] = {
            k: view.stocks.get(k, {}).get("name") or k
            for field in (
                "leaders_in",
                "leaders_out",
                "leaders_unknown",
                "added",
                "exited",
            )
            for k in d[field] or ()
        }
        row["backfilled"] = (
            datetime.fromisoformat(row["when"]).astimezone(CN).date().isoformat()
            > row["result"]["through"]
        )
    return view.reply(total=total, items=items, offset=offset, coverage=cal["coverage"])


def register(internal, api, view, context):
    @internal.get("/mainline-context", include_in_schema=False)
    @api.get("/mainline-context")
    def mainline_context(
        scope_id: Scope | None = None,
        lane: brief.Lane = "overview",
        team: bool = False,
        q: str = Query("", max_length=64),
        offset: int = Query(0, ge=0),
        limit: int = Query(40, ge=1, le=100),
        v=Depends(view),
    ):
        """获取可研究的原组、交集和一份可复核的固定样本任务。"""
        if not scope_id:
            return brief.directory(v, q, offset, limit)
        if q:
            raise HTTPException(422, "请选择目录检索或指定方向")
        task = brief.build(v, scope_id, lane)
        if team and lane == "overview":
            return v.reply(
                research_task=task,
                assignments=[
                    brief.assignment(task, role)
                    for role in ("industry", "valuation", "challenge")
                ],
            )
        return v.reply(research_task=task)

    @api.get("/mainline-changes")
    def mainline_changes(
        scope_id: Scope | None = None,
        offset: int = Query(0, ge=0),
        limit: int = Query(40, ge=1, le=100),
        v=Depends(view),
    ):
        """公开周收前排与相邻跟进日的增减，不读取研究档案。"""
        return brief.directory(
            v, offset=offset, limit=limit, changes=True, key=scope_id
        )

    @internal.get("/research-delta", include_in_schema=False)
    @api.get("/research-delta")
    def research_delta(
        scope_id: Scope | None = None,
        symbol: advice.Symbol | None = None,
        prior_to: date | None = None,
        offset: int = Query(0, ge=0),
        limit: int = Query(20, ge=1, le=50),
        v=Depends(view),
    ):
        """授权后比较已存方向假设与今日事实，或按证券代码读取旧个股判断变化。"""
        if prior_to and not scope_id:
            raise HTTPException(422, "取上次综合判断时请指定方向")
        if symbol:
            if scope_id:
                raise HTTPException(422, "请选择方向或股票之一")
            rows, coverage = review(v, symbol)
            return v.reply(
                items=rows[offset : offset + limit],
                total=len(rows),
                offset=offset,
                coverage=coverage,
            )
        return delta(
            v, scope_id, offset, limit, prior_to.isoformat() if prior_to else None
        )

    @internal.post("/mainline-result", include_in_schema=False)
    def archive_mainline(payload: Submission, v=Depends(view)):
        return save(v, payload)

    @internal.post("/mainline-remove", include_in_schema=False)
    def remove_mainline(record: Digest = Query(...)):
        return remove(Path(context().data_dir), record)
