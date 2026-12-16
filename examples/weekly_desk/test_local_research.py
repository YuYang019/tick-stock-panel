"""Contracts for optional local research, including companies not in a trend list."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
import json
import runpy

import pytest
from pydantic import ValidationError
from fastapi import HTTPException

from examples.weekly_desk.backend import (
    research_archive as archive,
    research_task,
    industries,
)
from examples.weekly_desk.test_research_task import source, CODE, OTHER

ROOT = Path(__file__).resolve().parents[2]
SKILLS = ROOT / ".agents/skills"


def example():
    v, s = source()
    task = research_task.build(v, CODE, "compare", OTHER, study=s)
    reply = json.loads(json.dumps(task["response_template"]))
    reply.update(conclusion="缺少原始资料")
    for f in reply["findings"]:
        f.update(
            thesis="验证交付",
            fact="仅有价格线索",
            counter="库存增加",
            invalidate="订单减少",
            next_check="核对销售",
            review_on="2026-05-01",
            missing="年报",
        )
    return task, reply


def test_separate_watch_and_idempotent_append(tmp_path):
    t, r = example()
    entry = archive.Submission(result=r, watch=[CODE])
    with ThreadPoolExecutor(3) as pool:
        ids = list(
            pool.map(lambda _: archive.append(tmp_path, t, entry)["id"], range(3))
        )
    assert len(set(ids)) == 1
    assert not list(archive.records(tmp_path, "2026-04-09"))
    (a,) = archive.records(tmp_path, t["day"])
    assert a["watch"] == [CODE]
    view = SimpleNamespace(stocks={CODE: dict(close=70, m10=95)}, day="2026-05-01")
    changed = archive.changes(view, a, a["result"]["findings"][0], None)
    assert changed["reasons"] == ["到复核日", "失守十周线"]
    r["conclusion"] = "更新"
    archive.append(tmp_path, t, archive.Submission(result=r, watch=[]))
    new, old = archive.records(tmp_path, t["day"])
    assert new["watch"] == [] and old["id"] == a["id"]


def test_untrusted_results_do_not_rewrite_original(tmp_path):
    task, r = example()
    with pytest.raises(HTTPException):
        archive.append(
            tmp_path, task, archive.Submission(result=r, watch=["600000.SH"])
        )
    with pytest.raises(ValidationError):
        archive.Submission(result=dict(r, positions=[]))
    a = r["findings"][0]
    a["priority"] = "重点研究"
    with pytest.raises(ValidationError):
        archive.Submission(result=r)
    a["sources"] = [
        dict(
            title="模拟",
            url="https://example.org/report",
            published_at="2026-04-10T07:00:01Z",
        )
    ]
    with pytest.raises(HTTPException):
        archive.append(tmp_path, task, archive.Submission(result=r))
    a["sources"][0]["published_at"] = "2026-04-10T07:00:00Z"
    archive.append(tmp_path, task, archive.Submission(result=r))
    a["symbol"] = OTHER
    with pytest.raises(HTTPException):
        archive.append(tmp_path, task, archive.Submission(result=r))
    assert len(list(archive.records(tmp_path, task["day"]))) == 1


def test_new_theme_has_no_dictionary_dependency():
    explore = runpy.run_path(str(ROOT / "mcp-server/src/tsp_mcp_server/theme.py"))[
        "explore"
    ]

    def read(path, params):
        assert path == "research-universe"
        q = params["q"]
        hits = [] if q == "未定义词" else [dict(symbol=CODE, name="示例", matched=[q])]
        return json.dumps(
            dict(
                meta=dict(
                    day="2026-04-10",
                    as_of="2026-04-10",
                    source_id="other" if q == "跨期" else "a",
                    p0_sha256="same",
                    coverage=dict(concept_day=None),
                ),
                items=hits,
                total=len(hits),
            )
        )

    results = json.loads(explore(read, "未定义词", ["配件", "配件", "服务"], None, 8))
    assert results["coverage"][0]["total"] == 0
    (row,) = results["candidates"]
    assert len(row["matches"]) == 2 and "待核实" in row["evidence"]
    assert "截面" in explore(read, "未定义词", ["跨期"], None, 8)
    assert json.loads(explore(read, "未定义词", [], None, 8))["candidates"] == []


def test_method_cards_and_industry_skills_stay_in_sync():
    pages = "".join(
        p.read_text(encoding="utf8")
        for p in SKILLS.glob("stock-*/references/methods.md")
    )
    for key, card in industries.CATALOG.items():
        assert pages.count(f"## {card['name']} · {key}\n") == 1
        for field in ("question", "checks", "reversal", "valuation"):
            assert card[field] in pages


def test_scenario_arithmetic_and_limits():
    calc = runpy.run_path(str(SKILLS / "stock-valuation-cases/scripts/scenarios.py"))[
        "calculate"
    ]
    assert (
        calc(
            "growth",
            dict(
                market_units=100,
                share=0.4,
                capacity=50,
                utilization=0.8,
                yield_rate=0.75,
                unit_price=2,
                net_margin=0.2,
            ),
        )["net_income"]
        == 12
    )
    assert (
        calc("resource", dict(equity_volume=20000, hedged=0.5, realized_delta=10000))[
            "gross_change"
        ]
        == 1e8
    )
    assert (
        calc("bank", dict(average_assets=1e12, nim_change_bp=-10))[
            "annual_interest_change"
        ]
        == -1e9
    )
    assert calc("tender", dict(old_price=100, new_price=60, variable_cost=30))[
        "volume_multiple"
    ] == pytest.approx(7 / 3)
    assert calc(
        "milestone",
        dict(
            years=1,
            discount=0.1,
            cash_flow=100,
            probability=0.5,
            rights=0.5,
            expected_cost=3,
        ),
    )["present_value"] == pytest.approx(20)
    assert calc(
        "reverse",
        dict(market_cap=300, terminal_pe=25, net_margin=0.2, return_rate=0.1, years=3),
    )["revenue_required"] == pytest.approx(79.86)
    with pytest.raises(ValueError):
        calc("tender", dict(old_price=100, new_price=20, variable_cost=30))
