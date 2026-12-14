from collections import deque
from datetime import date

import numpy as np
import polars as pl
import pytest

from weekly_discovery_replay import OFFSETS, industry_table, lead_weeks, lists, outcomes


def groups():
    return pl.DataFrame(
        {
            "l3_code": ["B", "A", "C", "D", "E", "F"],
            "size": [12, 12, 8, 10, 16, 10],
            "trend": [3, 3, 2, 4, 3, 4],
            "reclaim": [3, 0, 0, 5, 0, 0],
            "r13": [0.2, 0.2, 0.3, 0.5, 0.1, 0.4],
            "valid": [12, 12, 8, 7, 16, 8],
        }
    )


def test_ranking_and_concentration_are_route_specific_and_budgeted():
    prior = deque([{("D", "reclaim"), ("A", "trend")}], maxlen=4)
    picks, active = lists(groups(), prior)
    assert list(picks["board"].items()) == [
        ("D", "reclaim"),
        ("F", "trend"),
        ("A", "trend"),
    ]
    assert list(picks["first"].items()) == [
        ("D", "trend"),
        ("F", "trend"),
        ("B", "reclaim"),
    ]
    assert list(picks["rps"]) == ["F", "C", "A"]
    assert ("B", "trend") in active  # beyond the old top three
    assert ("C", "trend") not in active and ("E", "trend") not in active
    prior.append(active)
    for _ in range(3):
        prior.append(set())
    assert not lists(groups(), prior)[0]["first"]
    prior.append(set())
    assert lists(groups(), prior)[0]["first"] == picks["board"]


def test_repeated_reclaim_excluded_but_missing_price_stays_in_denominator(monkeypatch):
    import weekly_discovery_replay as replay

    vals = dict(
        trend=np.array([True, False, False]),
        reclaim=np.array([True, True, False]),
        repeated=np.array([False, True, False]),
        r13=np.array([0.10, 0.20, np.nan]),
        close=np.array([11.0, 12.0, np.nan]),
    )
    monkeypatch.setattr(replay.desk, "indicators", lambda *args: vals)
    g, diag = industry_table(
        pl.DataFrame(
            {"symbol": ["a", "b", "c"], "l3_code": ["A"] * 3, "l3_name": ["Group"] * 3}
        ),
        [],
    )
    assert g["reclaim"][0] == 1 and g["size"][0] == 3 and g["valid"][0] == 2
    assert diag["missing_close"] == 1 and diag["stage"] == "up"
    assert not lists(g, [])[0]["rps"]


def test_price_breakout_lead_signed_with_ties_and_missing_prior_weeks():
    c = np.zeros((4, len(OFFSETS)))
    c[0, OFFSETS == 1] = 1
    c[1, OFFSETS == 0] = 1
    c[2, OFFSETS == -1] = 1
    c[2, OFFSETS == 1] = 2
    c[3, OFFSETS == -3] = np.nan
    c[3, OFFSETS == 0] = 1
    np.testing.assert_equal(lead_weeks(c), [1, 0, -1, np.nan])


def test_frozen_membership_unknown_is_not_a_loss_and_valid_ranking():
    n = 30
    p = pl.DataFrame({"l3_code": np.repeat(list("ABCDEF"), 5), "j": np.arange(n)})
    g = p.group_by("l3_code").len("size").sort("l3_code")
    c = np.ones((31, n))
    c[18:, :5] = 1.3
    c[18, :5] = 0.9
    c[18:, 5:10] = 1.2
    c[-1, 4] = np.nan
    c[-1, 5:7] = np.nan
    label, counts = outcomes(p, g, c, 17, np.arange(n) == 4)
    assert counts["targets"] == 1 and counts["eligible"] == 5
    assert counts["delisted"] == 1 and counts["missing13"] == 3
    assert label.iloc[0].hit == 1 and label.iloc[0].stand4 == 1
    assert np.isnan(label.iloc[1].hit) and np.isnan(label.iloc[1].worst13)
    np.testing.assert_allclose(
        label.iloc[0][["excess13", "worst13"]].values, [0.30, -0.10]
    )


def test_report_does_not_credit_missing_returns_or_fill_empty_weeks():
    import pandas as pd
    from weekly_discovery_replay import report

    weekly = pd.DataFrame(
        dict(
            day=["2025-01-03", "2025-01-10", "2025-01-17"],
            mature=[True, True, False],
            stage=["up"] * 3,
            targets=[5, 5, None],
            board=[2, 0, 2],
            first=[2, 0, 2],
            rps=[2, 0, 2],
        )
    )
    picks = pd.DataFrame(
        [
            dict(
                day=day,
                method=method,
                initial=True,
                lead=0,
                hit=hit,
                stand4=1,
                excess13=0.1,
                worst13=-0.1,
            )
            for method in ["board", "first", "rps"]
            for day in ["2025-01-03", "2025-01-17"]
            for hit in [1, np.nan]
        ]
    )
    s = report(weekly, picks).iloc[0]
    assert s.weeks == 2 and s.per_week == 1 and s["empty"] == 0.5
    assert s.hits == 1 and s.usable == 1 and s.missing == 1
    assert s.coverage == 0.1 and s.hit_rate == 1 and s.hits_per_slot == 1 / 6


def test_replay_rejects_an_incomplete_or_inverted_range(tmp_path):
    from weekly_discovery_replay import replay

    with pytest.raises(ValueError, match="completed trading week"):
        replay(tmp_path, date(2025, 1, 1), date(2099, 1, 2))
    with pytest.raises(ValueError, match="completed trading week"):
        replay(tmp_path, date(2026, 1, 1), date(2025, 6, 27))
    with pytest.raises(ValueError, match="Friday"):
        replay(tmp_path, date(2025, 1, 1), date(2025, 6, 26))
