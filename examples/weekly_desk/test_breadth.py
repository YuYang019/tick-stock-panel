"""Historical peers and missing industry data in the public research score."""

import numpy as np
import pytest

from examples.weekly_desk.backend import scores


def stock(above=True, l3="洗护用品", l2="个护用品", l1="美容护理"):
    return dict(
        l3_name=l3,
        l2_name=l2,
        l1_name=l1,
        close=11 if above else 9,
        m10=10,
        m24=9,
        rps=95,
        r4=0.1,
        r13=0.33,
        vol=1.2,
        prev_close=10,
        reclaim=False,
    )


def test_four_stocks_keep_observations_and_only_fill_one_weight():
    rows = {i: stock(i < 2) for i in range(4)}
    rows.update({i: stock(i < 6, l3="其他") for i in range(4, 12)})
    # A missing price cannot be counted as a company on the losing side.
    rows[12] = dict(stock(), close=None)
    rows[13] = dict(stock(), m10=np.nan)
    f = scores.sectors(rows)
    x = f[0]
    assert (x["above"], x["peers"]) == (2, 4)
    assert x["breadth_source"] == "l2" and x["industry_breadth"] == pytest.approx(0.45)
    assert x["breadth_fill"] == dict(weight=0.2, reference=0.25, above=2, peers=8)
    assert f[4]["breadth_source"] == "l3" and f[4]["industry_breadth"] == 0.25
    assert "breadth_fill" not in f[4]
    # Do not change the observed industry ratio for other consumers.
    assert x["above"] / x["peers"] == 0.5
    x.update(
        daily=dict(stage="主升推进", red=0.1, green=0),
        signals=[],
        location=0.8,
        h4=10,
        from_high=0,
    )
    q = dict(score=87.77, strong_weeks=11)
    result = scores.calculate(rows[0], q, x, scores.WEIGHTS)
    assert result["general"]["coverage"] == 100
    assert result["general"]["parts"][4] == 6.8
    assert result["general"]["parts"][2] == 20
    assert sum(result["general"]["parts"]) == pytest.approx(result["general"]["total"])
    full = scores.calculate(rows[0], q, dict(x, industry_breadth=1), scores.WEIGHTS)
    assert result["risk"] == full["risk"]
    assert full["general"]["parts"][4] == 15


def test_level_one_fallback_and_neutral_do_not_pool_unrelated_names():
    stocks = {0: stock(), 1: stock(False), 2: stock(l2="不同", l3="同名")}
    stocks.update({i: stock(False, l2="另一类", l3="同名") for i in (3, 4)})
    stocks.update({5: stock(False, l1="其他"), 6: stock(l1=None, l2=None, l3=None)})
    rows = scores.sectors(stocks)
    assert rows[0]["breadth_source"] == "l1"
    assert rows[0]["breadth_fill"]["peers"] == 3
    assert rows[0]["industry_breadth"] == pytest.approx(0.4)
    assert rows[2]["peers"] == 1
    assert rows[5]["industry_breadth"] == pytest.approx(0.4)
    assert rows[6]["industry_breadth"] == 0.5 and rows[6]["peers"] == 0
    assert rows[6]["breadth_source"] == "neutral"


def test_five_valid_companies_switch_to_direct_observation():
    pool = {i: stock(i == 0) for i in range(5)}
    row = scores.sectors(pool)[0]
    assert row["industry_breadth"] == 0.2
    assert row["breadth_source"] == "l3"
    # No leaf classification. The known parent is the whole reference.
    pool[5] = stock(l3=None)
    x = scores.sectors(pool)[5]
    assert x["peers"] == 0 and x["breadth_fill"]["weight"] == 1
    assert x["industry_breadth"] == pytest.approx(2 / 6)
