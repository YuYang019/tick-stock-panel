import numpy as np
import polars as pl

import weekly_stock_lead as lead
from examples.weekly_desk.backend import stock_lead


def test_two_lows_and_boundary_week():
    # Ignore the current week. Use the first minimum on ties, never the highest RS.
    c = np.array([14, 12, 10, 11, 13, 11, 12, 10, 9, 10, 11, 12, 10, 5.0])
    x = np.full((14,), 100.0)
    x[8] = 80
    assert stock_lead.divergent(c[:, None], x)[0]
    assert not stock_lead.divergent(c[:, None], np.ones_like(x))[0]
    c[6:8] = [8.8, 8.7]
    x[7] = 50
    assert not stock_lead.divergent(c[:, None], x)[0]  # only one week apart


def test_turnover_compares_disjoint_windows_and_demands_coverage():
    def snapshot(i):
        return pl.DataFrame(
            dict(
                l3_code=["A", "B"],
                excess4=[0.01, 0.01],
                excess13=[0.0 if i == 3 else 0.1, 0.1],
                share=[0.1 if i < 4 else 0.2, 0.1 if i < 4 else 0.2],
            )
        )

    history = list(map(snapshot, range(8)))
    assert stock_lead.rotating(history) == ["A"]
    history[0] = history[0].tail(1)
    assert not stock_lead.rotating(history)


def test_common_budget_and_rolling_thresholds():
    masks = stock_lead.lists(
        np.array([9, 8, 7, 6, 5, 4.0]),
        np.array([0, 1, 1, 1, 0, 0], bool),
        np.array([0, 0, 1, 1, 1, 0], bool),
    )
    assert {k: list(v) for k, v in masks.items()} == {
        "both": [2, 3],
        "strength": [0, 1],
        "divergence": [1, 2],
        "rotation": [2, 3],
    }
    # Price remains below the old peak, but rises after it rolls off.
    c = np.array([30.0, 13, 12, 11, 10, 14] + [12.0] * 12)[:, None]
    o = lead.outcomes(c, 4, np.array([0]), np.array([0]))
    assert o["break4"][0] and not o["fixed4"][0]
    assert o["excess13"][0] == 0 and o["worst13"][0] == 0
    c[5] = np.nan
    o = lead.outcomes(c, 4, np.array([0]), np.array([0]))
    assert np.isnan(o["break8"][0]) and np.isnan(o["worst13"][0])


def test_equal_strength_matching_is_deterministic_and_excludes_all_intersections():
    fields = pl.DataFrame(
        {
            "symbol": ["D", "C", "A", "B", "E"],
            "j": [3, 2, 0, 1, 4],
            "r13": [0.01, 0.0, 0.0, 0.0, 0.02],
            "rotation": [True, True, False, True, True],
            "divergence": [True, False, True, True, True],
        }
    )
    rows = [
        dict(method="both", rank=k, j=i, r13=r)
        for k, (i, r) in enumerate([(3, 0.01), (1, 0.0)], 1)
    ]
    assert [r["symbol"] for r in lead.match(fields, rows)] == ["A", "C"]
    gap = np.array([0.5, 0.1, 0.21, 0.2, 0.19])
    assert [r["symbol"] for r in lead.match(fields, rows, gap)] == ["C", "A"]


def test_shared_candidates_filter_before_ranking_and_ignore_future_quotes():
    hist = [
        pl.DataFrame(
            dict(
                l3_code=["X"],
                share=[0.1 if i < 4 else 0.15],
                excess4=[0.1],
                excess13=[-0.2],
            )
        )
        for i in range(8)
    ]
    path = np.array([14.0, 12, 10, 11, 13, 11, 12, 10, 9, 10, 11, 12, 10, 12])
    c = np.tile(path[:, None], (1, 4))
    c[-1, 1] = 13  # already above the four previous weekly closes
    c[2, 2] = np.nan
    index = np.full(14, 100.0)
    index[8] = 80.0
    pool = pl.DataFrame(
        dict(
            symbol=["A", "B", "C", "D"],
            j=list(range(4)),
            l3_code=["X", "X", "X", None],
            l3_name=["x"] * 4,
            r13=c[-1] / c[0] - 1,
        )
    )
    stats, rows = stock_lead.candidates(pool, hist, c, index)
    assert stats == dict(strength=1, divergence=1, rotation=1, both=1, budget=1)
    assert len(rows) == 4 and all(row["symbol"] == "A" for row in rows)
    future = np.vstack([c, np.full((13, 4), 1000.0)])
    lead.outcomes(future, 13, np.array([0]), np.arange(4))
    assert stock_lead.candidates(pool, hist, future[:14], index) == (stats, rows)
    assert stock_lead.candidates(pool, hist, c, np.ones(14))[1] == []


def test_pairing_keeps_equal_weeks_and_slots():
    import pandas as pd

    data = pd.DataFrame(
        [
            dict(
                day=day,
                rank=rank,
                method=m,
                excess13=v if not (m == "rotation" and v == 5) else np.nan,
            )
            for day, rank, v in [("a", 1, 1), ("a", 2, 5), ("b", 1, 2), ("b", 2, 4)]
            for m in stock_lead.METHODS
        ]
    )
    daily, slots = lead.common(data, "excess13")
    assert slots == 3 and daily["both"].mean() == 2
