"""Public and private direction research must have different audiences and clocks."""

import asyncio
from datetime import date
from hashlib import sha256
import json
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
import httpx
import pytest
from pydantic import ValidationError

from app.bootstrap.middleware import auth_middleware
from app.config import settings
from app.services import api_tokens
from examples.weekly_desk.backend import agent, extension, line_log, market_cycle
from examples.weekly_desk.backend import mainline_context as ctx
from examples.weekly_desk.backend import mainline_archive as lab

DAY = "2026-12-25"
AFTER = "2026-12-29"
A, B, C, D, E, F = [f"60000{i}.SH" for i in range(6)]
BASE = "/api/extensions/research.weekly-desk/"
PAIR = "pair:" + "a" * 64


def sample(root, monkeypatch):
    def group(name, keys, leaders, hits, kind="概念"):
        return dict(
            name=name,
            keys=keys,
            leaders=leaders,
            kind=kind,
            scope_id=PAIR
            if kind == "交集"
            else "dc:" + sha256(name.encode()).hexdigest(),
            member_version=sha256(str(keys).encode()).hexdigest(),
            gain=0.15,
            stats=dict(up=3, valid=len(keys), active=2, high=len(hits), week=3),
            joint=dict(
                hits=hits,
                comparable=keys,
                outside=[k for k in hits if k not in leaders],
                paired=keys,
                previous_hits=[A],
                added=[k for k in hits if k != A],
                previous="2026-12-28",
                exited=[],
            ),
            prior=[A, D],
            prior_unknown=[D],
            first_in_4w=None,
            weak=False,
            stage="扩散",
            past=dict(down_weeks=3, beat_weeks=2),
            private="never send",
        )

    bundle = [
        group("共同成分", [A, B, C], [A, B, C], [A, C], "交集"),
        group("甲", [A, B, C, F], [A, B, C], [A, C]),
        group("乙", [A, B, C, D], [A, D, B], [A, C, D]),
    ]
    peer = group("软件", [A, B, C, D, E], [A, B], [A, C, D], "三级行业")
    facts = {
        k: dict(
            price=10,
            average=9,
            level=11 if k in (B, E, F) else 9,
            change=0.04,
            gain=0.1,
            ratio=1.2,
            recent=1234,
            high=k in (A, C, D),
            streak=3,
            account="never send",
        )
        for k in (A, B, C, D, E, F)
    }
    p = dict(
        day=DAY,
        concept_day=DAY,
        follow=AFTER,
        saved=True,
        sessions=20,
        coverage={"status": "complete", "as_of": DAY},
        archive=[],
        stocks=facts,
        bundles=[bundle, [peer]],
    )
    stocks = {
        k: dict(
            name="样例" + k[:6],
            l3_name="软件",
            l2_name="软件开发",
            close=10,
            m10=9,
            notes="never send",
        )
        for k in facts
    }
    view = SimpleNamespace(
        root=root,
        day=DAY,
        cut=date.fromisoformat(DAY),
        request_day=date.fromisoformat(AFTER),
        source="weekly",
        snap=dict(quality_v1=dict(valuations={A: dict(total_mv=200.0, pe_ttm=40.0)})),
        stocks=stocks,
        meta=dict(market={"state": "up"}, source_id="weekly", day=DAY, as_of=DAY),
    )
    view.reply = lambda **body: dict(meta=view.meta, **body)
    monkeypatch.setattr(
        market_cycle, "read", lambda v: dict(day=v.day, state="mixed", indices=[])
    )
    monkeypatch.setattr(
        line_log, "read", lambda v, live=False: dict(day=v.day, pulse=p, cycles={})
    )
    return view, p, bundle, peer


def result(task):
    out = task["response_template"] | dict(
        thesis="共同客户新增采购仍需核实",
        change="订单未确认",
        counter="季末交付集中",
        invalidate="客户取消订单",
        next_check="下一份报告核对回款",
        missing="缺少原文",
        review_on="2027-01-10",
        pricing="利润弹性未证实",
        expectation="收入改善是待查假设",
    )
    out["companies"] = [
        dict(
            symbol=k,
            profit="业务占比未知",
            evidence="待查",
            risk="暂缺独立证据",
            source_no=None,
        )
        for k in task["symbols"]
    ]
    return out


def test_frozen_roles_contrast_and_clocks(tmp_path, monkeypatch):
    v, p, bs, peer = sample(tmp_path, monkeypatch)
    t = ctx.build(v, PAIR, "overview")
    assert (
        t["day"] == DAY
        and t["through"] == AFTER
        and t["cutoff"] == AFTER + "T15:00:00+08:00"
    )
    assert t["symbols"] == [A, C, D, B, E]
    assert t["subjects"][0]["valuation"]["total_mv"] == 200
    assert (
        t["contrast"]["inside"]["size"] == 4 and t["contrast"]["outside"]["size"] == 1
    )
    assert t["contrast"]["inside"]["hits"] == 3
    assert t["scope"]["joint"]["added"] == [C]
    assert "never send" not in json.dumps(t)
    assert len({ctx.build(v, PAIR, i)["task_id"] for i in ctx.LANES}) == 5
    p["bundles"].reverse()
    assert ctx.build(v, PAIR, "overview")["task_id"] == t["task_id"]
    p["follow"] = None
    x = ctx.build(v, PAIR, "overview")
    assert x["through"] == DAY and x["scope"]["joint"] is None
    assert all(r["change"] is None for r in x["members"])
    assert x["task_id"] != t["task_id"]
    p["follow"] = "2027-01-01"
    with pytest.raises(HTTPException):
        ctx.build(v, PAIR, "overview")


def test_scope_and_coverage_gaps(tmp_path, monkeypatch):
    v, p, bs, peer = sample(tmp_path, monkeypatch)
    p["coverage"]["status"] = "partial"
    with pytest.raises(HTTPException):
        ctx.build(v, PAIR, "overview")
    peer["leaders"] = []
    peer["joint"] = None
    a = ctx.build(v, peer["scope_id"], "overview")
    assert a["subjects"][0]["role"] == "成交活跃样本" and a["contrast"] is None
    assert all(q["scope_id"] != PAIR for q in ctx.directory(v)["items"])
    p["bundles"].append([peer])
    with pytest.raises(HTTPException):
        ctx.build(v, peer["scope_id"], "overview")


def test_citation_scope_clock_and_append(tmp_path, monkeypatch):
    v, p, bs, _ = sample(tmp_path, monkeypatch)
    t = ctx.build(v, PAIR, "overview")
    r = result(t)
    with pytest.raises((ValidationError, HTTPException)):
        lab.save(v, lab.Submission(result=r | dict(status="增强")))
    with pytest.raises(ValidationError):
        lab.Submission(result=r | dict(positions=[]))
    src = dict(
        title="测试公告",
        url="https://example.org/test",
        published_at=AFTER + "T07:00:01Z",
    )
    with pytest.raises((ValidationError, HTTPException)):
        lab.save(v, lab.Submission(result=r | dict(sources=[src])))
    one = lab.save(v, lab.Submission(result=r))
    assert lab.save(v, lab.Submission(result=r))["id"] == one["id"]
    assert lab.delta(v, PAIR)["total"] == 1
    p["follow"] = None
    v.request_day = v.cut
    assert lab.delta(v, PAIR)["total"] == 0
    p["follow"] = AFTER
    v.request_day = date.fromisoformat(AFTER)
    with pytest.raises(HTTPException):
        lab.save(v, lab.Submission(result=r | dict(task_id="0" * 64)))
    with pytest.raises(HTTPException):
        lab.save(v, lab.Submission(result=r | dict(companies=r["companies"][:-1])))
    bs[0]["member_version"] = "revised"
    with pytest.raises(HTTPException):
        lab.save(v, lab.Submission(result=r))
    assert lab.delta(v, PAIR)["items"][0]["delta"]["members_changed"]
    p["bundles"] = p["bundles"][1:]
    assert not lab.delta(v, PAIR)["items"][0]["delta"]["available"]
    assert lab.remove(tmp_path, one["id"])["deleted"]
    assert lab.delta(v, PAIR)["total"] == 0


@pytest.mark.parametrize("local_mcp", [False, True])
def test_public_and_private_tools_are_not_interchangeable(tmp_path, monkeypatch, local_mcp):
    v, p, bs, _ = sample(tmp_path, monkeypatch)
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(agent, "View", lambda *args: v)
    monkeypatch.setattr(extension, "_context", SimpleNamespace(data_dir=tmp_path))
    app = FastAPI()
    app.middleware("http")(auth_middleware)
    extension.setup(app)

    def token(scope):
        _, value = api_tokens.create_token(tmp_path, "test", [scope], local_mcp=local_mcp)
        return {"Authorization": "Bearer " + value}

    week, history, submit = map(
        token, ("read:weekly", "read:research", "write:research")
    )

    async def verify():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:3018"
        ) as c:
            base = BASE + "v1/"
            url = base + "mainline-context"
            q = {"scope_id": PAIR, "as_of": AFTER}
            assert (await c.get(url, params=q, headers=history)).status_code == 403
            a = await c.get(url, params=q, headers=week)
            assert a.status_code == 200 and a.headers["cache-control"] == "no-store", (
                a.text
            )
            if local_mcp:
                # A loopback address reported by a proxy is not a direct connection.
                forwarded = week | {"X-Forwarded-For": "127.0.0.1"}
                assert (await c.get(url, params=q, headers=forwarded)).status_code == 403
            t = a.json()["research_task"]
            team = await c.get(url, params=q | {"team": True}, headers=week)
            assert team.status_code == 200 and len(team.json()["assignments"]) == 3
            assert team.json()["research_task"] == t
            assert (
                await c.get(BASE + "mainline-context", params=q, headers=week)
            ).status_code == 403
            data = {"result": result(t), "watch": []}
            assert (
                await c.post(
                    base + "research-result", params=q, json=data, headers=week
                )
            ).status_code == 403
            ok = await c.post(
                base + "research-result", params=q, json=data, headers=submit
            )
            assert ok.status_code == 200, ok.text
            for path in ["mainline-context", "mainline-changes"]:
                item = await c.get(base + path, headers=week, params=q)
                assert item.status_code == 200
                assert "共同客户新增采购" not in item.text
            assert (
                await c.get(base + "research-delta", headers=week, params=q)
            ).status_code == 403
            got = await c.get(base + "research-delta", headers=history, params=q)
            assert got.status_code == 200 and "共同客户新增采购" in got.text
            assert (
                await c.get(
                    base + "research-delta",
                    headers=history,
                    params=q | {"prior_to": AFTER},
                )
            ).json()["total"] == 0
            for path in ("mainline-result", "mainline-remove"):
                assert (
                    await c.post(BASE + path, params=q, headers=submit, json=data)
                ).status_code == 403

    asyncio.run(verify())


def test_same_evidence_three_roles_are_independently_replayable(tmp_path, monkeypatch):
    v, p, _, _ = sample(tmp_path, monkeypatch)
    t = ctx.build(v, PAIR, "overview")
    for lane in ("industry", "valuation", "challenge"):
        other = ctx.build(v, PAIR, lane)
        assert t | ctx.assignment(t, lane) == other
        assert other["response_template"]["task_id"] != t["task_id"]
        assert other["evidence_id"] == t["evidence_id"]
    p["stocks"][A]["price"] += 1
    revised = ctx.build(v, PAIR, "overview")
    assert revised["evidence_id"] != t["evidence_id"]
    with pytest.raises(HTTPException):
        lab.save(v, lab.Submission(result=result(t)))
    p["error"] = True
    unpriced = ctx.build(v, PAIR, "challenge")
    assert unpriced["scope"]["joint"] is None
    assert unpriced["scope"]["stats"]["up"] is None
    assert unpriced["contrast"]["inside"]["priced"] is None
    assert unpriced["scope"]["stats"]["week"] == 3
    assert unpriced["scope"]["hits"] is None
    assert not (tmp_path / "user_data").exists()


def test_source_required_for_each_claim_and_no_watch_side_effect(tmp_path, monkeypatch):
    v, _, _, _ = sample(tmp_path, monkeypatch)
    t = ctx.build(v, PAIR, "overview")
    statement = result(t)
    for extra in (dict(watch=[A]), dict(orders=[A])):
        with pytest.raises(ValidationError):
            lab.Submission(result=statement, **extra)
    original = dict(
        title="测试原文",
        url="https://example.org/filing",
        published_at=AFTER + "T07:00:00Z",
    )
    cited = statement | dict(
        status="初步支持",
        thesis="测试原文给出采购额 [1]",
        earnings="上调",
        expectation="测试原文披露可比预期 [1]",
        sources=[original],
        missing="",
        companies=[c | dict(source_no=1) for c in statement["companies"]],
    )
    for bad in [
        dict(thesis="缺引文"),
        dict(expectation="缺引文"),
        dict(pricing="不存在 [2]"),
        dict(sources=[original | dict(url="javascript:alert(1)")]),
        dict(sources=[original | dict(published_at=AFTER + "T15:00:01+08:00")]),
        dict(review_on=AFTER),
        dict(companies=[c | dict(evidence="[0]") for c in cited["companies"]]),
        dict(companies=[c | dict(source_no=2) for c in cited["companies"]]),
    ]:
        with pytest.raises(ValidationError):
            lab.Submission(result=cited | bad)
    first = lab.save(v, lab.Submission(result=cited))
    assert first["status"] == "saved"
    assert (
        lab.save(
            v,
            lab.Submission(
                result=cited | dict(companies=list(reversed(cited["companies"])))
            ),
        )["status"]
        == "unchanged"
    )
    later = lab.save(v, lab.Submission(result=cited | dict(counter="测试反例修订")))
    assert first["id"] != later["id"]
    assert lab.delta(v)["items"][0]["id"] == later["id"]
    lab.remove(v.root, later["id"])
    assert lab.delta(v)["items"][0]["id"] == first["id"]
    with lab.database(v.root) as con:
        assert con.execute("SELECT COUNT(*) FROM reports").fetchone()[0] == 0


def test_review_same_pairs_dates_independent_roles_and_broken_comparison(
    tmp_path, monkeypatch
):
    v, p, groups, _ = sample(tmp_path, monkeypatch)
    g = groups[0]
    p["follow"] = "2026-12-28"
    old = ctx.build(v, PAIR, "overview")
    lab.save(v, lab.Submission(result=result(old) | dict(review_on=AFTER)))
    contra = ctx.build(v, PAIR, "challenge")
    lab.save(v, lab.Submission(result=result(contra)))
    assert lab.delta(v, PAIR, prior_to="2026-12-28")["total"] == 0
    assert lab.delta(v)["total"] == 2
    p["follow"] = AFTER
    p["stocks"][B]["lost"] = True
    g["joint"] = g["joint"] | dict(hits=[B], comparable=[A, B])
    g["stage"] = "分化"
    monkeypatch.setattr(
        lab.research_task,
        "calendar",
        lambda root, d: {
            "reports": {A: "2026-12-28", B: AFTER, C: "2026-12-27"},
            "coverage": {"metrics": "local"},
        },
    )
    page = lab.delta(v, PAIR, prior_to=AFTER)
    assert page["total"] == 1
    assert page["items"][0]["result"]["lane"] == "overview"
    d = page["items"][0]["delta"]
    assert d["reported"] == [dict(symbol=A, day="2026-12-28")]
    assert d["paired"] == 2 and d["added"] == [B] and d["exited"] == [A]
    assert "已到复核日" in d["reasons"] and "原样本有股票跌回前高" in d["reasons"]
    assert "方向状态变化" in d["reasons"]
    # A week later an old leader is no longer comparable. Do not count an exit.
    p["day"] = p["concept_day"] = v.day = "2027-01-01"
    v.request_day = v.cut = date.fromisoformat(v.day)
    p["follow"] = None
    g.update(leaders=[B, D], member_version="changed", prior_unknown=[A])
    d = lab.delta(v, PAIR, prior_to=AFTER)["items"][0]["delta"]
    assert d["members_changed"] and d["leaders_unknown"] == [A]
    assert d["leaders_out"] == [C] and d["leaders_in"] == [D]
    assert d["added"] is None and d["exited"] is None
    assert d["paired"] is None
    p["coverage"]["status"] = "partial"
    assert not lab.delta(v, PAIR)["items"][0]["delta"]["available"]
