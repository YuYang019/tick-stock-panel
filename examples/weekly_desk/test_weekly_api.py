"""The browser and the MCP bridge must agree on sizing and on the observation week."""

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from pydantic import ValidationError

from app.bootstrap.middleware import auth_middleware
from app.config import settings
from app.services import api_tokens
from examples.weekly_desk.backend import (
    advice,
    agent,
    changes,
    extension,
    history,
    swing,
)

A, B, C = "300308.SZ", "300502.SZ", "688498.SH"
DAY = "2025-06-27"
BASE = "/api/extensions/research.weekly-desk/"
MARKET = dict(
    day=DAY,
    state="up",
    close=99,
    ma10=80,
    ma20=70,
    ma20_prev=64,
    return4=0.2,
    volume_ratio=1.3,
)
QUOTE = dict(
    l1_name="通信",
    close=99,
    raw_close=100,
    r13=0.4,
    plan_trend=True,
    prev_close=85,
    prev_m10=82,
    m10=84,
    plan_ma=84,
    plan_prev_ma=80,
    plan_cycle=75,
    plan_prev_cycle=70,
    h4=90,
    plan_adv20=100000000,
    danger=False,
    twice=False,
    m30=74,
    alert=False,
)
EMPTY = dict(
    account_day=DAY,
    assets=100000,
    peak=100000,
    cash=100000,
    watch=[A, B],
    positions=[],
    verified=True,
)


def plan(
    *,
    qty=0,
    cycle=False,
    cost=8000,
    watch=(A, B),
    state="up",
    rules=None,
    quotes=None,
    **params,
):
    account = dict(EMPTY, watch=list(watch), rules=rules or {})
    if qty:
        account.update(
            cash=account["assets"] - 100 * qty,
            positions=[dict(symbol=A, qty=qty, cost=cost, cycle=cycle)],
        )
    stocks = {k: dict(QUOTE, **(quotes or {}).get(k, {})) for k in (A, B, C)}
    return advice.calculate(
        advice.Portfolio(**{**account, **params}),
        DAY,
        dict(MARKET, state=state),
        stocks,
        {B},
    )


def orders(**kwargs):
    return [(r["action"], r["target"]) for r in plan(**kwargs)["items"]]


def test_custom_entry_and_slots_respect_shared_portfolio_limits():
    rules = dict(slots=5, entry=0.5, stockCap=0.5, totalCap=0.8)
    result = plan(rules=rules)
    assert result["budget"]["free"] == 5
    assert [(item["target"], item["cap"]) for item in result["items"]] == [
        (500, "首次开仓"),
        (300, "总仓上限"),
    ]
    with pytest.raises(ValidationError, match="交易规则上限不一致"):
        plan(rules={**rules, "stockCap": 0.3})


def test_shared_capital_and_instrument_limits():
    assert orders(watch=[]) == []
    assert orders() == [("买入", 200), ("买入", 200)]
    for rules in [
        dict(slots=1),
        dict(sectorCap=0.25),
        dict(totalCap=0.25, stockCap=0.25),
    ]:
        assert orders(rules=rules) == [("买入", 200), ("等待", 0)]
    assert orders(
        watch=[C],
        cash=19999,
        assets=19999,
        peak=19999,
        rules=dict(entry=1.0, stockCap=1.0, totalCap=1.0),
    ) == [("等待", 0)]
    assert orders(quotes={A: dict(plan_adv20=1000000), B: dict(r13=0.51)}) == [
        ("买入", 100),
        ("不追高", 0),
    ]
    assert orders(rules=dict(sectorCap=0.3), quotes={A: dict(l1_name=None)}) == [
        ("等待", 0),
        ("买入", 200),
    ]
    # The second order has no funds after fees, even at a 100% portfolio cap.
    assert orders(
        rules=dict(totalCap=1.0, entry=0.5, stockCap=0.5),
        assets=40000,
        peak=40000,
        cash=40000,
        watch=[A, C],
    ) == [("买入", 200), ("等待", 0)]


@pytest.mark.parametrize(
    "change",
    [
        dict(verified=False),
        dict(cash=100001),
        dict(peak=90000),
        dict(account_day="20250627"),
        dict(watch=[A, A]),
        dict(positions=[dict(symbol=A, qty=100)] * 2),
        dict(watch=["abc"]),
        dict(positions=[dict(symbol=A, qty=-1)]),
        dict(rules={"stockCap": 0.1}),
        dict(rules={"lock": 0.2}),
        dict(rules={"slots": 0}),
        dict(rules={"entry": 0.155}),
        dict(assets=float("nan")),
        dict(broker="sensitive"),
    ],
)
def test_invalid_account_and_rules(change):
    with pytest.raises(ValidationError):
        advice.Portfolio(**{**EMPTY, **change})


def test_reconcile_and_protect_existing_capital():
    for params in (
        dict(cash=30000),
        dict(qty=100, quotes={A: dict(m10=None)}),
        dict(account_day="2025-06-20"),
    ):
        with pytest.raises(HTTPException):
            plan(**params)
    for v in [
        dict(locked=True),
        dict(peak=150000),
        dict(state="side"),
        dict(state="dry"),
        dict(state="down"),
        dict(state="missing"),
        dict(peak=110000, rules=dict(pause=0.08)),
    ]:
        assert not any(i["delta"] for i in plan(**v)["items"])
    assert plan(peak=200000)["budget"]["lock"]
    for q in [
        dict(plan_adv20=None),
        dict(plan_ma=110),
        dict(plan_trend=False, alert=True),
        dict(danger=True),
        dict(r13=None),
        dict(raw_close=None),
    ]:
        assert plan(quotes={A: q})["items"][0]["delta"] == 0
    quotes = {B: dict(reclaim=True, plan_trend=False)}
    assert orders(state="transition", quotes=quotes) == [("等待", 0), ("试仓", 100)]
    assert plan(qty=100, state="transition", quotes=quotes)["items"][1]["delta"] == 0
    assert (
        plan(state="dry", rules=dict(blockDry=False), quotes=quotes)["items"][1][
            "delta"
        ]
        == 100
    )


def test_exit_priority_no_reuse_and_profit_only_additions():
    assert orders(qty=400) == [("持有", 400), ("买入", 200)]
    assert orders(qty=400, rules=dict(letRun=False)) == [("减仓", 300), ("买入", 200)]
    quotes = {A: dict(plan_ma=100)}
    rules = dict(slots=1, letRun=False)
    assert orders(qty=400, quotes=quotes, rules=rules) == [("退出", 0), ("等待", 0)]
    assert orders(qty=1000, quotes=quotes) == [("退出", 0), ("等待", 0)]
    assert orders(qty=400, quotes=quotes, rules=rules, cycle=True)[0] == ("减仓", 300)
    assert orders(qty=400, quotes=quotes, locked=True)[0] == ("退出", 0)
    add = dict(slots=1, allowAdd=True)
    assert orders(qty=100, rules=add) == [("加仓", 200), ("等待", 0)]
    for cost in (None, 10500):
        assert plan(qty=100, rules=add, cost=cost)["items"][0]["delta"] == 0


def table(rows):
    return dict(columns=list(rows[0]), rows=[list(row.values()) for row in rows])


def test_weekly_projection_with_host_authorization(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(extension, "_context", SimpleNamespace(data_dir=tmp_path))
    manifest = tmp_path / "research/p0/current.json"
    manifest.parent.mkdir(parents=True)
    manifest.write_text("{}")
    base = dict(day=DAY, source_id="source", market=MARKET, version="test", ready=True)
    board = dict(
        base,
        revision="one",
        candidates=[dict(symbol=A, trend_rank=10)],
        picks=[],
        focus_picks=[A],
        reversal=[],
    )
    rows = [
        dict(symbol=k, name=name, alert_fresh=False, alert_rps=90, **QUOTE)
        for k, name in [(A, "中际旭创"), (B, "新易盛")]
    ]
    rows[1].update(alert=True, alert_fresh=True, alert_rps=98, plan_trend=False)
    snap = dict(
        day=DAY,
        swing=base,
        total=2,
        valid=2,
        **table(rows),
        concepts=dict(day="2025-06-01", names=["光模块"], members={A: [0], B: [0]}),
    )
    snap["quality_v1"] = dict(
        version="quality-v2",
        day=DAY,
        total=2,
        watch_only=True,
        rows={
            B: dict(rank=1, score=99),
            A: dict(rank=2, score=85, burst=dict(rank=1, score=98)),
        },
        directions=[dict(name="软件", rank=1), dict(name="金属", rank=2)],
    )
    monkeypatch.setattr(extension, "snapshot", lambda root, day: json.dumps(snap))

    def selection(root, day, *, include_context=False):
        if not include_context:
            return json.dumps(board)
        return json.dumps(
            dict(
                board,
                context=dict(
                    ready=True,
                    watch_only=True,
                    revision="revision",
                    version="v1",
                    rows={
                        A: dict(
                            reentry=dict(seen=True),
                            rs_lead=dict(seen=None),
                            industry=dict(stronger=False),
                        )
                    },
                ),
            )
        )

    monkeypatch.setattr(swing, "read", selection)
    monkeypatch.setattr(
        history,
        "plans",
        lambda root, day, **kw: json.dumps(dict(base, settings=kw, **table(rows))),
    )

    def rotation(root, day, *, persist):
        assert not persist
        return json.dumps(dict(day=DAY, revision="two", events=[], lead=None))

    monkeypatch.setattr(changes, "read", rotation)
    app = FastAPI()
    app.middleware("http")(auth_middleware)
    extension.setup(app)

    def token(scope):
        _, value = api_tokens.create_token(tmp_path, "weekly test", [scope])
        return {"Authorization": "Bearer " + value}

    research, private = token("read:weekly"), token("read:advice")

    async def verify():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test" + BASE + "v1/",
        ) as http:
            assert (await http.get("candidates")).status_code == 401
            for path in (
                "../insights",
                "../missed",
                "../attribution",
                "../after-close",
            ):
                assert (
                    await http.post(path, headers=research, json={})
                ).status_code == 403
            for path in (
                "../timeline",
                "../after-close",
                "../reading-review",
                "../journey",
                "../journey-summary",
                "../daily-repair",
                "../daily-repair-list",
                "../daily-patterns",
            ):
                assert (await http.get(path, headers=research)).status_code == 403
            monkeypatch.setattr(agent.View, "risk", lambda *a, **kw: {})
            monkeypatch.setattr(
                agent.evidence, "public", lambda v, k: dict(day=v.day, symbol=k)
            )
            data = (await http.get("risk?symbol=" + A, headers=research)).json()
            assert "evidence_v2" not in data
            res = await http.get(
                "risk?symbol=" + A + "&include_evidence=true", headers=research
            )
            assert res.json()["evidence_v2"] == {"day": DAY, "symbol": A}

            assert (await http.get("candidates", headers=private)).status_code == 403
            burst = await http.get("candidates?route=burst", headers=research)
            assert (
                burst.json()["ranking"] == "burst" and burst.json()["ranked_count"] == 1
            )
            assert burst.json()["items"][0]["symbol"] == A
            sectors = await http.get(
                "sectors?mainlines=true&industry=金属", headers=research
            )
            assert (
                sectors.json()["scope"] == "mainlines"
                and sectors.json()["eligible"] == 2
            )
            assert sectors.json()["items"] == [dict(name="金属", rank=2)]
            result = await http.get("candidates?route=quality&size=1", headers=research)
            assert result.status_code == 200
            assert result.json()["items"][0]["symbol"] == B
            assert result.json()["items"][0]["trend_rank"] is None
            result = await http.get("candidates?route=quality&q=中际", headers=research)
            assert result.json()["quality"]["total"] == 2
            assert result.json()["items"][0]["quality"]["rank"] == 2
            invalid = await http.get(
                "candidates?route=quality&outside_picks=true", headers=research
            )
            assert invalid.status_code == 422
            assert (
                await http.post("advice", headers=research, json=EMPTY)
            ).status_code == 403
            assert (
                await http.post("../advice", headers=private, json=EMPTY)
            ).status_code == 403
            assert (
                await http.get("profile?symbol=bad", headers=research)
            ).status_code == 422
            assert (
                await http.get("candidates?size=51", headers=research)
            ).status_code == 422
            assert (
                await http.get("candidates?route=lead", headers=research)
            ).status_code == 422
            result = await http.get(
                "candidates",
                params=dict(
                    as_of="2025-06-30", q="中际", concept="光", industry="通信"
                ),
                headers=research,
            )
            assert result.status_code == 200, result.text
            assert result.headers["Cache-Control"] == "no-store"
            data = result.json()
            assert (
                data["meta"]["as_of"] == DAY
                and data["meta"]["coverage"]["lead_available"] is False
            )
            assert (
                data["items"][0]["trend_rank"] == 10
                and data["items"][0]["focus"]
                and not data["items"][0]["pick"]
            )
            assert "context" not in data["items"][0] and "context" not in data["meta"]
            for evidence, count in [("reentry", 1), ("rs_lead", 0), ("industry", 0)]:
                response = await http.get(
                    "candidates",
                    params=dict(route="trend", outside_picks=True, evidence=evidence),
                    headers=research,
                )
                assert response.status_code == 200
                result = response.json()
                assert (
                    result["total"] == count and result["meta"]["context"]["watch_only"]
                )
                if count:
                    assert result["items"][0]["trend_rank"] == 10
                    assert result["items"][0]["context"]["reentry"]["seen"]
            assert (
                await http.get(
                    "candidates?route=reversal&evidence=reentry", headers=research
                )
            ).status_code == 422
            assert (
                await http.get(
                    "candidates?route=trend&evidence=other", headers=research
                )
            ).status_code == 422
            result = await http.get(
                "concepts",
                params=dict(concept="光模块", page=2, size=1),
                headers=research,
            )
            assert result.json()["items"][0]["symbol"] == B
            result = await http.get("alerts?fresh=true", headers=research)
            assert result.json()["items"][0]["symbol"] == B
            api = await http.post("advice", headers=private, json=EMPTY)
            ui = await http.post("../advice", json=EMPTY)
            assert api.status_code == 200 and api.json() == ui.json()
            assert api.json()["items"][0]["target"] == 200
            for update, status in [
                (dict(source_id="old"), 409),
                (dict(account_day="2025-06-20"), 409),
                (dict(verified=False), 422),
                (dict(private_note="do-not-echo"), 422),
            ]:
                result = await http.post(
                    "advice", headers=private, json=dict(EMPTY, **update)
                )
                assert (
                    result.status_code == status
                    and "do-not-echo" not in result.text
                    and "private_note" not in result.text
                )
            board["source_id"] = "stale"
            assert (
                await http.get("candidates?route=trend", headers=research)
            ).status_code == 409
            board["source_id"] = base["source_id"]
            snap["concepts"] = None
            assert (
                await http.get("candidates?concept=x&route=picks", headers=research)
            ).status_code == 422
            snap["concepts"] = dict(day="2025-07-01")
            assert (await http.get("alerts", headers=research)).status_code == 409

    asyncio.run(verify())


def test_reject_duplicate_plan_symbols():
    with pytest.raises(HTTPException):
        agent.records({"columns": ["symbol"], "rows": [[A], [A]]})


def test_past_labels_do_not_apply_future_risk_warning(tmp_path):
    import polars as pl
    from hashlib import sha256

    root = tmp_path / "research/p0"
    (root / "objects").mkdir(parents=True)
    periods = pl.DataFrame(
        dict(
            ts_code=[A, A],
            name=["旧名", "*ST新名"],
            start_date=["20200101", "20260430"],
            end_date=["20260429", None],
            ann_date=[None, "20260429"],
        )
    )
    file = root / "tmp.parquet"
    periods.write_parquet(file)
    digest = sha256(file.read_bytes()).hexdigest()
    file.rename(root / "objects" / (digest + ".parquet"))
    (root / "current.json").write_text(
        json.dumps({"files": {"namechange/all": {"sha256": digest}}})
    )
    pool = pl.DataFrame(dict(symbol=[B, A], name=["保持", "*ST新名"]))
    labels = extension.name_periods(tmp_path)
    assert extension.dated_labels(pool, labels, "20251226")["name"].to_list() == [
        "保持",
        "旧名",
    ]
    assert extension.dated_labels(pool, labels, "20260430")["name"].to_list() == [
        "保持",
        "*ST新名",
    ]
