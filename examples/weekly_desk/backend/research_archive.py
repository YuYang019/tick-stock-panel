"""Local Agent research. Append versions separately from the browser journal and orders."""

from contextlib import contextmanager, closing
from datetime import date, datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import Depends, HTTPException, Query
from pydantic import ConfigDict, Field, StringConstraints, model_validator

from . import advice, industries, research_task, narrative as narratives

Text = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=700)
]
Digest = Annotated[str, Field(pattern="^[a-f0-9]{64}$")]
Limit = Annotated[int, Query(ge=1, le=100)]


class Source(advice.StrictInput):
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)
    ]
    url: Annotated[str, Field(min_length=10, max_length=1024)]
    published_at: Annotated[
        str, Field(pattern=r"^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$")
    ]

    @model_validator(mode="after")
    def public_link(self):
        u = urlsplit(self.url)
        if (
            u.scheme not in ("https", "http")
            or not u.hostname
            or u.username is not None
            or u.password
            or re.search(r"[\s\\]", self.url)
        ):
            raise ValueError("invalid public URL")
        _ = u.port
        datetime.fromisoformat(self.published_at)
        return self


class Finding(advice.StrictInput):
    model_config = ConfigDict(str_strip_whitespace=True)
    symbol: advice.Symbol
    priority: Literal["重点研究", "继续跟踪", "待核实", "暂缓"]
    thesis: Text
    narrative: narratives.Narrative | None = None
    fact: Text
    counter: Text
    invalidate: Text
    next_check: Text
    missing: Annotated[str, Field(max_length=700)] = ""
    sources: list[Source] = Field(max_length=15)
    price_above: Annotated[float, Field(gt=0)] | None = None
    price_below: Annotated[float, Field(gt=0)] | None = None
    review_on: Annotated[str, Field(pattern=r"^\d{4}-\d\d-\d\d$")] | None = None

    @model_validator(mode="after")
    def qualified(self):
        if self.narrative and (self.narrative.source_no or 0) > len(self.sources):
            raise ValueError("叙事引用序号错误")
        if not self.sources and (not self.missing.strip() or self.priority != "待核实"):
            raise ValueError("missing sources")
        if (
            self.price_above
            and self.price_below
            and self.price_above <= self.price_below
        ):
            raise ValueError("invalid price interval")
        if self.review_on:
            date.fromisoformat(self.review_on)
        return self


class Result(advice.StrictInput):
    schema_id: Literal["weekly.finding.v1"] = Field(alias="schema")
    task_id: Digest
    symbol: advice.Symbol
    mode: research_task.Mode
    as_of: Annotated[str, Field(pattern=r"^\d{4}-\d\d-\d\d$")]
    conclusion: Text
    findings: list[Finding] = Field(min_length=1, max_length=5)


class Submission(advice.StrictInput):
    result: Result
    watch: list[advice.Symbol] = Field(default_factory=list, max_length=5)


def validate(task, payload):
    r = payload.result
    rows = {x.symbol: x for x in r.findings}
    if (
        r.task_id != task["task_id"]
        or r.as_of != task["day"]
        or r.symbol != task["symbol"]
        or r.mode != task["mode"]
        or len(rows) != len(r.findings)
        or set(rows) != set(task["symbols"])
        or not set(payload.watch) <= set(rows)
    ):
        raise HTTPException(409, "公司、目的、研究版本或截止时间不一致，请重新取任务")
    cutoff = datetime.fromisoformat(task["cutoff"])
    blank = task["response_template"]
    if r.conclusion == blank["conclusion"]:
        raise HTTPException(422, "请填写结论")
    for x in rows.values():
        if any(
            getattr(x, k) == blank["findings"][0][k]
            for k in (
                "thesis",
                "fact",
                "counter",
                "invalidate",
                "next_check",
                "missing",
            )
        ):
            raise HTTPException(422, "不能保存模板原文")
        if x.review_on and x.review_on <= r.as_of:
            raise HTTPException(422, "复核日须晚于观察周")
        if any(datetime.fromisoformat(src.published_at) > cutoff for src in x.sources):
            raise HTTPException(422, "来源超出研究截止时间")
    body = r.model_dump(by_alias=True)
    body["findings"] = [rows[k].model_dump() for k in task["symbols"]]
    return body


@contextmanager
def database(root):
    path = root / "user_data" / "weekly-research"
    try:
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
        with closing(sqlite3.connect(path / "archive.sqlite3", timeout=8)) as con, con:
            con.execute("""CREATE TABLE IF NOT EXISTS reports (
                id TEXT UNIQUE NOT NULL, day TEXT NOT NULL, saved TEXT NOT NULL, body TEXT NOT NULL)""")
            yield con
    except (sqlite3.Error, OSError) as exc:
        raise HTTPException(503, "投研档案不可用，请检查本机存储") from exc


def append(root, task, submission):
    result = validate(task, submission)
    entry = dict(task=task, result=result, watch=sorted(set(submission.watch)))
    body = json.dumps(entry, ensure_ascii=False, sort_keys=True, allow_nan=False)
    ident = hashlib.sha256(body.encode()).hexdigest()
    with database(root) as con:
        con.execute(
            "INSERT OR IGNORE INTO reports VALUES(?,?,?,?)",
            (ident, task["day"], datetime.now(timezone.utc).isoformat(), body),
        )
    return dict(id=ident, day=task["day"], status="saved")


def records(root, day):
    with database(root) as con:
        for ident, saved, body in con.execute(
            "SELECT id,saved,body FROM reports WHERE day<=? ORDER BY day DESC,rowid DESC",
            (day,),
        ):
            yield dict(id=ident, when=saved, server=True, **json.loads(body))


def changes(view, row, finding, study):
    k = finding["symbol"]
    day = row["task"]["day"]
    old = next(s for s in row["task"]["subjects"] if s["symbol"] == k)
    q = view.stocks.get(k)
    reasons = []
    if finding["review_on"] and finding["review_on"] <= view.day:
        reasons.append("到复核日")
    if not q:
        reasons.append("标的已不在当前股票池，请核实状态")
    else:
        price = q.get("close")
        ten = q.get("m10")
        if day < view.day and price:
            if finding["price_above"] and price >= finding["price_above"]:
                reasons.append("触及上观察价")
            if finding["price_below"] and price <= finding["price_below"]:
                reasons.append("触及下观察价")
            if (
                ten
                and old["ma10"]
                and old["close"]
                and (price >= ten) != (old["close"] >= old["ma10"])
            ):
                reasons.append("收复十周线" if price >= ten else "失守十周线")
            if study and k in study["rows"]:
                x = study["rows"][k]
                if (
                    q.get("l3_name")
                    and q["l3_name"] == old["industry"]
                    and (x.get("peers") or 0) >= 5
                    and (old["industry_total"] or 0) >= 5
                ):
                    delta = (
                        x["above"] / x["peers"]
                        - old["industry_above"] / old["industry_total"]
                    )
                    if abs(delta) >= 0.2 - 1e-9:
                        reasons.append(f"同行站上十周线占比变化 {delta:+.0%}")
    return dict(
        symbol=k,
        name=old["name"],
        as_of=day,
        id=row["id"],
        watch=k in row["watch"],
        priority=finding["priority"],
        narrative=finding.get("narrative"),
        relative_windows=study["rows"][k].get("relative_windows")
        if study and k in study["rows"]
        else None,
        thesis=finding["thesis"],
        counter=finding["counter"],
        invalidate=finding["invalidate"],
        next_check=finding["next_check"],
        reasons=reasons,
        previous_close=old["close"],
        close=q.get("close") if q else None,
    )


def review(view, symbol=None, watched=False):
    from . import evidence

    latest = {}
    for row in records(view.root, view.day):
        for f in row["result"]["findings"]:
            k = f["symbol"]
            if k not in latest and (not symbol or k == symbol):
                latest[k] = (row, f)
    if watched:
        latest = {k: v for k, v in latest.items() if k in v[0]["watch"]}
    calendar = research_task.calendar(view.root, view.day) if latest else {}
    study = evidence.analysis(view) if latest else None
    items = []
    for k, (r, f) in latest.items():
        item = changes(view, r, f, study)
        announced = calendar.get("reports", {}).get(k)
        if announced and r["task"]["day"] <= announced < view.day:
            item["reasons"].append("财报披露 " + announced)
        items.append(item)
    items.sort(key=lambda x: not x["reasons"])
    return items, calendar.get("coverage", {})


def register(internal, api, view, context):
    from . import mainline_archive

    mainline_archive.register(internal, api, view, context)

    @api.get("/research-universe")
    def universe(
        q: Annotated[str, Query(min_length=1, max_length=64)],
        limit: Limit = 20,
        offset: int = Query(0, ge=0),
        v=Depends(view),
    ):
        """由产业假设找候选，涵盖原趋势榜外公司。仅检索公开标签。"""
        query = q.strip().casefold()
        if not query:
            raise HTTPException(422, "请输入产业、产品、行业或名称")
        rows = []
        for k, s in v.stocks.items():
            concepts = v.concepts_for(k) or []
            labels = [
                k,
                s.get("name"),
                s.get("l1_name"),
                s.get("l2_name"),
                s.get("l3_name"),
                *concepts,
            ]
            hits = list(dict.fromkeys(t for t in labels if t and query in t.casefold()))
            if hits:
                rows.append(
                    dict(
                        symbol=k,
                        name=s.get("name"),
                        matched=hits,
                        industry=s.get("l3_name"),
                        rps=s.get("rps"),
                        gain13=s.get("r13"),
                        methods=industries.match(s, concepts),
                    )
                )
        rows.sort(key=lambda r: (-(r["rps"] or 0), r["symbol"]))
        return v.reply(
            items=rows[offset : offset + limit],
            total=len(rows),
            note="按周线相对强度排列。命中标签不代表实际收入、供给瓶颈或可交易。",
        )

    @api.get("/research-context")
    def brief(
        symbol: advice.Symbol,
        mode: research_task.Mode = "auto",
        compare: str = Query("", max_length=48),
        event_at: str | None = Query(None, max_length=40),
        v=Depends(view),
    ):
        """同周行业研究、反证、估值方法与可选归档格式。"""
        if event_at is not None:
            return narratives.reaction(v, symbol, event_at)
        return v.reply(research_task=research_task.build(v, symbol, mode, compare))

    @internal.get("/catalyst-reaction", include_in_schema=False)
    def reaction(
        symbol: advice.Symbol,
        event_at: str = Query(..., max_length=40),
        v=Depends(view),
    ):
        return narratives.reaction(v, symbol, event_at)

    @api.post("/research-result")
    def save(payload: Submission | mainline_archive.Submission, v=Depends(view)):
        """追加研究版本。仅跟踪 watch 指定公司，重复发送相同结果不会生成副本。"""
        if isinstance(payload, mainline_archive.Submission):
            return mainline_archive.save(v, payload)
        r = payload.result
        peers = ",".join(x.symbol for x in r.findings if x.symbol != r.symbol)
        task = research_task.build(v, r.symbol, r.mode, peers)
        v.reply()
        return append(v.root, task, payload)

    @api.get("/research-history")
    @internal.get("/research-history", include_in_schema=False)
    def history(
        symbol: advice.Symbol | None = None,
        limit: Limit = 50,
        offset: int = Query(0, ge=0),
        v=Depends(view),
    ):
        rows = []
        for row in records(v.root, v.day):
            if symbol and symbol not in row["task"]["symbols"]:
                continue
            if offset:
                offset -= 1
            else:
                rows.append(row)
            if len(rows) > limit:
                break
        return v.reply(records=rows[:limit], more=len(rows) > limit)

    @api.get("/research-changes")
    def updates(
        symbol: advice.Symbol | None = None,
        limit: Limit = 50,
        offset: int = Query(0, ge=0),
        v=Depends(view),
    ):
        items, coverage = review(v, symbol)
        return v.reply(
            items=items[offset : offset + limit], total=len(items), coverage=coverage
        )

    @api.get("/research-watchlist")
    def following(limit: Limit = 50, offset: int = Query(0, ge=0), v=Depends(view)):
        items, coverage = review(v, watched=True)
        return v.reply(
            items=items[offset : offset + limit], total=len(items), coverage=coverage
        )

    @internal.post("/research-remove", include_in_schema=False)
    def remove(record: Digest = Query(...)):
        with database(Path(context().data_dir)) as con:
            if not con.execute("DELETE FROM reports WHERE id=?", (record,)).rowcount:
                raise HTTPException(404, "已删除，请刷新")
        return dict(deleted=True)
