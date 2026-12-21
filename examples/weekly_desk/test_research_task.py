from datetime import date
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import HTTPException

from examples.weekly_desk.backend import research_task as lab

CODE = "301377.SZ"
OTHER = "300476.SZ"


def source():
    stock = dict(
        name="演示样本",
        l3_name="机械",
        close=213.7,
        r13=0.5436,
        m10=185.46,
        m30=133.94,
        rps=95.71,
        vol=0.89,
        personal="不得导出",
    )
    item = dict(
        weekly={"stage": "主升推进"},
        daily={"stage": "主升推进"},
        signals=["leader"],
        h4=200.62,
        ma20=156.37,
        ma20_prior=140.0,
    )
    stocks = {x: stock.copy() for x in [CODE, OTHER]}
    view = SimpleNamespace(
        stocks=stocks,
        stock=stocks.get,
        source="rev",
        day="2026-04-10",
        base={"market": {"state": "up"}},
        concepts=None,
        concepts_for=lambda k: [],
        plans=lambda _: {
            k: dict(plan_trend=True, plan_adv20=1230000.0) for k in stocks
        },
        ranked=lambda k: dict(
            trend_rank=3, pick=True, focus=True, first_trend="2025-02-21"
        ),
        snap={
            "quality_v1": {
                "rows": {
                    k: dict(candle={"heavy": False, "long_upper": False})
                    for k in stocks
                }
            }
        },
    )
    study = dict(
        day=view.day, source_id=view.source, rows={x: item.copy() for x in stocks}
    )
    return view, study


def test_public_comparison_includes_point_in_time_valuation_and_industry_evidence():
    view, study = source()
    quality = view.snap["quality_v1"]
    quality["valuations"] = {CODE: {"total_mv": 100, "pe_ttm": 25}}
    quality["directions"] = [{"name": "机械", "advancing": 4, "peers": 6}]
    task = lab.build(view, CODE, "compare", OTHER, study=study)
    first, second = task["subjects"]
    assert first["valuation"]["total_mv"] == 100 and second["valuation"] is None
    assert first["direction"]["advancing"] == 4
    assert "不得导出" not in str(task)
    quality["valuations"][CODE] = {"total_mv": 110, "pe_ttm": 27.5}
    assert (
        lab.build(view, CODE, "compare", OTHER, study=study)["task_id"]
        != task["task_id"]
    )


def test_canonical_task_is_dated_and_never_invents_upper_shadow():
    v, s = source()
    r = lab.build(v, CODE, study=s)
    assert r["mode"] == "profit" and r["cutoff"] == "2026-04-10T15:00:00+08:00"
    assert not any("上影" in question for question in r["questions"])
    assert "50%" in r["subjects"][0]["counter"][0]
    assert "不得导出" not in str(r)
    assert r["task_id"] == lab.build(v, CODE, "profit", study=s)["task_id"]
    v.snap["quality_v1"]["rows"][CODE]["candle"] = dict(heavy=True, long_upper=True)
    alt = lab.build(v, CODE, study=s)
    assert any("长上影" in q for q in alt["questions"])
    assert alt["task_id"] != r["task_id"]
    with pytest.raises(HTTPException):
        lab.build(v, CODE, study=dict(s, day="2026-04-17"))


def test_weakening_overrides_a_high_gain_and_is_separate_from_regaining_strength():
    v, s = source()
    v.stocks[CODE]["close"] = 175.0
    v.plans = lambda _: {CODE: dict(plan_trend=False)}
    r = lab.build(v, CODE, study=s)
    assert r["mode"] == "risk"
    assert any("十周线失守而二十周线仍在" in q for q in r["questions"])
    assert (
        lab.scenario(
            dict(close=190.0, m10=185.0), dict(signals=["retry"]), False, False
        )
        == "reentry"
    )
    assert (
        lab.scenario(dict(close=190.0, m10=185.0), dict(signals=[]), True, False)
        == "discover"
    )


def test_comparison_requires_distinct_explicit_symbols():
    v, s = source()
    r = lab.build(v, CODE, "compare", OTHER, study=s)
    assert r["symbols"] == [CODE, OTHER]
    assert [p["symbol"] for p in r["response_template"]["findings"]] == r["symbols"]
    for wrong in [CODE, OTHER + "," + OTHER, "300476", ",", ",".join([OTHER] * 5)]:
        with pytest.raises(HTTPException):
            lab.request_codes(CODE, wrong)
    with pytest.raises(HTTPException):
        lab.build(v, CODE, "compare", study=s)


def test_disclosure_calendar_excludes_same_day_future_and_missing(tmp_path):
    part = tmp_path / "financials" / "metrics" / "part.parquet"
    part.parent.mkdir(parents=True)
    pl.DataFrame(
        dict(
            symbol=[CODE] * 4,
            period_end=[date(2025, 12, 31)] * 4,
            announce_date=[
                date(2026, 4, 2),
                date(2026, 4, 10),
                date(2026, 4, 11),
                None,
            ],
            earnings=[1, 2, 3, 4],
        )
    ).write_parquet(part)
    v = lab.calendar(tmp_path, "2026-04-10")
    assert v["reports"] == {CODE: "2026-04-02"}
    assert v["coverage"]["income"] == "missing"
    assert "earnings" not in str(v)


def test_research_task_has_one_score_and_preserves_horizon_evidence():
    view, study = source()
    study["rows"][CODE]["scores"] = {"general": {"total": 73.1}, "push": {"total": 88}}
    view.snap["quality_v1"]["rows"][CODE].update(
        score=80,
        legacy_score=85,
        legacy_rank=9,
        residual=0.1,
        burst={"score": 98, "gain1": 0.13, "gain4": 0.21, "pct1": 98},
    )
    subject = lab.build(view, CODE, study=study)["subjects"][0]
    assert subject["research_score"] == 73.1
    assert "quality_score" not in subject
    path = subject["quality_path"]
    assert {"score", "legacy_score", "legacy_rank", "residual"}.isdisjoint(path)
    assert "score" not in path["burst"]
    assert path["burst"]["gain4"] == 0.21
