"""Do not infer a story from a return or use an unfinished reaction window."""

from copy import deepcopy

import numpy as np
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from examples.weekly_desk.backend import narrative as n, research_archive as archive
from examples.weekly_desk.test_local_research import example


def test_relative_return_excludes_self_and_thin_groups():
    stocks = {str(i): dict(l3_name="A") for i in range(6)}
    prices = np.array([[10] * 6, [10] * 6, [20, 9, 10, 12, 16, np.nan]], float)
    result = n.compare(stocks, list(stocks), prices)
    assert result["0"]["median"] == pytest.approx(0.1)
    assert result["0"]["spread"] == pytest.approx(0.9)
    assert result["0"]["count"] == 4
    assert result["5"]["spread"] is None
    prices[1, 2] = np.nan
    assert n.compare(stocks, list(stocks), prices)["0"]["median"] is None


def test_market_close_weekend_and_unfinished_reaction():
    days = ["2026-04-03", "2026-04-07", "2026-04-08"]
    assert n.anchor(days, "2026-04-07T06:59:00Z") == 1
    assert n.anchor(days, "2026-04-07T07:00:00Z") == 2
    assert n.anchor(days, "2026-04-04T20:00:00+08:00") == 1
    assert n.anchor(days, "2026-04-08T15:00:00+08:00") == 3
    for bad in ("2026-04-09T12:00:00+08:00", "2026-04-07", "2026-04-07T12:00:00"):
        with pytest.raises(HTTPException):
            n.anchor(days, bad)
    window = n.windows(
        {"k": {"l3_name": None}}, ["k"], "k", days, np.array([[100], [102], [106]])
    )
    assert window[0]["gain"] == pytest.approx(0.02)
    assert window[1]["status"] == "pending" and "gain" not in window[1]


def test_evidence_required_for_phase_and_unique_routes():
    t, r = example()
    assert t["narrative_guide"]["role"] == "research_only"
    x = r["findings"][0]
    item = dict(
        story="公开线索",
        previous="未知",
        change="需求或提前",
        phase="扩散",
        leadership="可选标的少",
        substitute="新供应商",
        priced_in="无法核实",
        alternative="行业普涨",
        catalyst="交付披露",
        source_no=1,
        routes=[],
    )
    x["narrative"] = item
    with pytest.raises(ValidationError):
        archive.Submission(result=r)
    x["sources"] = [
        dict(
            title="演示", url="https://example.org", published_at="2026-04-03T01:00:00Z"
        )
    ]
    item["routes"] = [
        dict(
            name="路线甲",
            link="需求",
            product="待验证",
            company="可替代",
            profit="未知",
            bypass="客户自研",
        )
    ]
    accepted = archive.validate(t, archive.Submission(result=r))
    assert accepted["findings"][0]["narrative"] == item
    bad = deepcopy(item)
    bad["routes"] *= 2
    x["narrative"] = bad
    with pytest.raises(ValidationError):
        archive.Submission(result=r)
    x["narrative"] = dict(item, source_no=2)
    with pytest.raises(ValidationError):
        archive.Submission(result=r)
    x["narrative"] = item
    x["sources"][0]["published_at"] = "2026-04-10T07:00:01Z"
    with pytest.raises(HTTPException):
        archive.validate(t, archive.Submission(result=r))
