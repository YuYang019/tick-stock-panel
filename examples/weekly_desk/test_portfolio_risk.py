"""Risk scenarios must never authorize a buy or hide a confirmed exit."""

from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from examples.weekly_desk.backend import (
    agent,
    advice,
    portfolio_risk as risk,
    review_decision as decision,
)
from examples.weekly_desk.test_weekly_api import A, B, C, DAY, QUOTE, MARKET


def request(**kwargs):
    return risk.Request(account_day=DAY, source_id="v", **kwargs)


def position(symbol, qty=100):
    return {"symbol": symbol, "qty": qty}


def test_stress_is_independent_from_pause_and_lock():
    data = request(
        positions=[position(A, 1200), position(B, 1200)], assets=300000, peak=415000
    )
    raw = {
        A: dict(raw_close=32.49, close=21.0, l3_name="行业甲"),
        B: dict(raw_close=98.47, l3_name="行业甲"),
    }
    result = risk.calculate(data, raw)
    assert result["invested"] == 157152
    assert result["cash"] == 142848
    assert result["space"] == pytest.approx(9500)
    assert result["groups"]["l3_name"][0]["repeated"]
    assert result["groups"]["l3_name"][0]["symbols"] == [A, B]
    assert not result["paused"] and not result["locked"]
    five, ten, fifteen = result["scenarios"]
    assert not five["paused"] and ten["paused"] and fifteen["paused"]
    assert ten["space"] == pytest.approx(-6215.2)
    assert ten["drawdown"] == pytest.approx(1 - 284284.8 / 415000)
    assert result["proposed"] is None
    preview = result["illustration"]
    assert preview["gross"] == 60000
    assert preview["scenarios"][1]["loss"] == pytest.approx(21715.2)
    assert preview["scenarios"][1]["drawdown"] > ten["drawdown"]
    assert all(not g["repeated"] for g in result["groups"]["l1_name"])


@pytest.mark.parametrize("assets,peak", [(None, None), (10000, None)])
def test_optional_assets(assets, peak):
    p = request(positions=[position(A)], assets=assets, peak=peak)
    r = risk.calculate(p, {A: dict(raw_close=80)})
    assert r["cash"] == (2000 if assets else None)
    assert r["scenarios"][1]["loss"] == 800
    assert r["space"] is r["paused"] is r["drawdown"] is None
    assert r["groups"]["l3_name"][0]["share"] == 1
    partial = risk.calculate(p, {})
    assert partial["missing"] == [A]
    assert partial["partial"] and partial["cash"] is None


def test_threshold_equality_partial_and_stranded():
    r = risk.calculate(
        request(positions=[position(A)], assets=7500, peak=10000),
        {A: dict(raw_close=50)},
    )
    assert r["scenarios"][1]["paused"] and not r["paused"]
    r = risk.calculate(request(positions=[], assets=7000, peak=10000), {})
    assert r["stranded"] and r["paused"] and not r["locked"]
    r = risk.calculate(request(positions=[], locked=True), {})
    assert r["stranded"] and r["locked"]
    r = risk.calculate(request(positions=[], assets=6000, peak=10000), {})
    assert r["locked"]
    r = risk.calculate(request(positions=[], assets=6000, peak=10000, partial=True), {})
    assert not r["stranded"] and r["assets"] is None


@pytest.mark.parametrize(
    "params",
    [
        dict(positions=[position(A), position(A)]),
        dict(positions=[], assets=10, peak=9),
        dict(positions=[], peak=100),
        dict(positions=[], verified=True),
        dict(positions=[position(A, -100)]),
        dict(positions=[dict(symbol=A, qty=100, price=100)]),
    ],
)
def test_invalid_input(params):
    with pytest.raises(ValidationError):
        request(**params)


def test_rebound_never_retracts_break_or_changes_cycle_line():
    q = dict(QUOTE, close=80)
    tape = dict(
        day=DAY,
        stale=True,
        tracking=dict(
            stale=False,
            day="2025-07-01",
            days=[DAY, "2025-07-01"],
            rows={
                A: dict(close=90, ma=[82, 85, 88], state="日线修复", recent=[80, 90])
            },
        ),
    )

    def read(cycle):
        return decision.decision(
            decision.Holding(symbol=A, cycle=cycle),
            advice.Rules(),
            DAY,
            q,
            {"signals": ["wk"]},
            tape,
        )

    assert (
        read(False)["stage"] == "exit" and read(False)["daily"]["state"] == "日线修复"
    )
    assert not read(True)["broken"] and read(True)["line"] == 75
    assert read(None)["stage"] == "check" and read(None)["line"] is None
    q["close"] = q["plan_ma"]
    equal = read(False)
    assert not equal["broken"] and equal["issue"] and equal["daily"] is None
    assert equal["stage"] == "protect"


def test_private_route_reuses_strict_sizing_and_no_sale_proceeds(monkeypatch, tmp_path):
    cut = date.fromisoformat(DAY)
    holdings = [position(A)]
    stocks = {k: dict(QUOTE, l3_name="细分行业") for k in [A, B, C]}
    stocks[A]["close"] = 75
    v = SimpleNamespace(
        day=DAY,
        source="v",
        root=tmp_path,
        cut=cut,
        stocks=stocks,
        snap={},
        plans=lambda rules: stocks,
        board=dict(market=MARKET, reversal=[]),
        reply=lambda **kw: dict(meta=dict(day=DAY, source_id="v"), **kw),
    )
    monkeypatch.setattr(decision.extension, "complete_friday", lambda: cut)
    app = FastAPI()
    router = APIRouter(route_class=agent.WeeklyRoute)
    decision.register(router, lambda: v, None)
    app.include_router(router)
    body = dict(
        source_id="v",
        account_day=DAY,
        positions=holdings,
        watch=[B, C],
        assets=100000,
        cash=90000,
        peak=100000,
        verified=True,
    )
    with TestClient(app) as client:
        path = "/portfolio-risk"
        reply = client.post(path, json=body)
        assert reply.status_code == 200, reply.text
        assert reply.headers["cache-control"] == "no-store"
        assert path not in app.openapi()["paths"]
        r = reply.json()
        p = r["proposed"]
        assert p["gross"] == 20000 and p["invested"] == 30000
        assert p["cash"] == 90000 - 20000 - advice.fee(20000)
        assert p["groups"]["l3_name"][0]["repeated"]
        assert p["scenarios"][1]["loss"] == 3000
        assert client.post(path, json=dict(body, cash=50000)).status_code == 422
        assert (
            client.post(path, json=dict(body, source_id="changed")).status_code == 409
        )
        bad = client.post(path, json=dict(body, private="do-not-echo"))
        assert bad.status_code == 422 and "do-not-echo" not in bad.text
        item = dict(
            source_id="v", account_day=DAY, positions=[dict(symbol=A, cycle=False)]
        )
        assert client.post("/decision-review", json=item).json()["items"][0]["broken"]
        v.cut = date(2025, 6, 20)
        assert client.post("/decision-review", json=item).status_code == 409


def test_only_same_close_daily_signal_warns_on_trend():
    def read(cycle=False, tape=None, close=100):
        return decision.decision(
            decision.Holding(symbol=A, cycle=cycle),
            advice.Rules(),
            DAY,
            dict(QUOTE, close=close, plan_ma=90),
            {"events": [dict(type="high", confirmed_on=DAY)]},
            tape or {},
        )

    assert read()["daily_warning"]["type"] == "high"
    assert read()["stage"] == "protect"
    assert read(cycle=True)["daily_warning"] is None
    assert read(close=80)["stage"] == "exit"
    assert read(tape=dict(day="2025-07-01", stale=True))["daily_warning"] is None
