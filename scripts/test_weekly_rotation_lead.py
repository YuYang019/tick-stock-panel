import json
from datetime import date, timedelta

import numpy as np
import pandas as pd
import polars as pl
import pytest

from examples.weekly_desk.backend import rotation
from weekly_rotation_lead import first_break, outcomes, pair, select


def frames():
    # A weakens less than the market between the two lows and then gains share.
    stock = [10.0, 9.0, 10.0, 10.0, 10.0, 10.0, 9.0, 8.8, 9.5, 10.5, 10.3, 9.9, 10.0]
    market = [10.0] * 13
    market[7] = 8.0
    return [
        pl.DataFrame(
            dict(
                day=[str(date(2025, 1, 3) + timedelta(weeks=i))] * 10,
                symbol=list("abcdefghij"),
                l3_code=["A"] * 3 + ["B"] * 7,
                l3_name=["one"] * 3 + ["two"] * 7,
                close=[stock[i]] * 3 + [market[i]] * 7,
                r13=[-0.1 if i < 9 else 0.1] * 3 + [0.0] * 7,
                r4=[10 / 9.5 - 1] * 3 + [0.0] * 7,
                amount=[1.0 if i < 9 else 2.0] * 3 + [1.0] * 7,
            )
        )
        for i in range(13)
    ]


def test_unbroken_dates_signs_and_structured_output():
    f = frames()
    r = rotation.report(f)
    json.dumps(r, allow_nan=False)
    assert r["counts"]["both"] == 1
    a = r["items"][0]
    assert a["code"] == "A" and a["route"] == "both"
    assert a["gap"] == pytest.approx(0.05)
    assert a["price_change"] < 0 < a["rs_change"]
    assert a["low1_day"] == f[1]["day"][0] and a["low2_day"] == f[7]["day"][0]
    assert r["strength"][0]["code"] == "A"
    f[-1] = f[-1].with_columns(close=pl.lit(12.0))
    assert rotation.report(f)["eligible"] == 0


def test_missing_price_amount_and_prior_membership_do_not_backfill():
    f = frames()
    f[1] = f[1].filter(pl.col("symbol") != "a")
    assert rotation.report(f)["items"][0]["route"] == "rotation"
    f[7] = f[7].with_columns(amount=pl.lit(None, dtype=pl.Float64))
    assert not rotation.report(f)["items"]
    f = frames()
    f[-5] = f[-5].with_columns(l3_code=pl.lit("B"))
    # Prior sector was absent, but prices still belong to the same symbols.
    assert rotation.report(f)["items"][0]["route"] == "divergence"
    f[1] = f[1].filter(pl.col("l3_code") == "A")
    assert not rotation.report(f)["items"]  # market coverage below 80%


def test_clock_and_cross_section_guards():
    f = frames()
    with pytest.raises(ValueError):
        rotation.report(f[:-1])
    with pytest.raises(ValueError):
        rotation.report(f[::-1])
    f[-1] = pl.concat([f[-1], f[-1].head(1)])
    with pytest.raises(pl.exceptions.PolarsError):
        rotation.report(f)


def test_rolling_high_can_expire_and_nonbreaks_stay_in_denominator():
    p = np.ones((5, 12))
    p[:, 0] = 1.2
    p[0, 5] = 1.1
    p[1, 4] = np.nan
    p[1, 6] = 1.5
    p[2, 4] = 1.5
    p[2, 5] = np.nan
    p[3, 10] = 1.3
    p[4, 6] = 1 + 1e-14
    result = first_break(p, p[:, 0])
    np.testing.assert_equal(result["break4"], [1, np.nan, 1, 0, 0])
    np.testing.assert_equal(result["fixed4"], [0, np.nan, 1, 0, 0])
    np.testing.assert_equal(result["break8"], [1, np.nan, 1, 1, 0])
    np.testing.assert_equal(result["lead"], [2, np.nan, 1, 7, np.nan])


def test_same_gap_control_without_replacement_and_route_budget():
    g = pl.DataFrame(
        dict(
            l3_code=list("ABCDE"),
            size=[10] * 5,
            trend=[3] * 5,
            reclaim=[0] * 5,
            r13=[0.1, 0.2, 0.5, 0.4, 0.3],
            valid=[10] * 5,
        )
    )
    rows = g.with_columns(
        rs_divergence=pl.Series([True, True, True, False, False]),
        rotation=pl.Series([True, True, False, False, True]),
        gap=pl.Series([0.1, 0.15, 0.2, 0.1, 0.1]),
    )
    picks = select(rows, g, [])
    assert picks["both"] == ["A", "B"]
    assert picks["matched"] == ["D", "E"]
    assert picks["strength"] == ["C", "D", "E"]
    assert picks["rotation"] == ["A", "B", "E"]


def test_future_outcomes_use_all_industries_even_if_already_strong():
    f = frames()
    rows = rotation.features(f).filter(pl.col("l3_code") == "A")
    close = np.ones((14, 10))
    close[1:, :3] = 1.2
    close[1:, 3:] = 1.5
    label, _ = outcomes(f[-1].with_row_index("j"), rows, close, 0)
    assert label["hit"][0] == 0
    assert label["break4"][0] == 1 and label["fixed4"][0] == 1
    close[3:, 0] = np.nan
    missing, _ = outcomes(f[-1].with_row_index("j"), rows, close, 0)
    assert np.isnan(missing["hit"][0]) and missing["break4"][0] == 1


def test_paired_metrics_share_the_same_observations():
    p = pd.DataFrame(
        dict(
            day=["a", "a", "b"],
            rank=[1, 2, 1],
            l3_code=list("ABC"),
            break4=[1, 0, 1],
            break8=[1, 1, 1],
            fixed4=[0, 0, 0],
            fixed8=[1, 1, 1],
            hit=[1, 0, 0],
            excess=[0.2, 0.1, -0.1],
            worst=[-0.2, -0.3, -0.4],
        )
    )
    b = p.head(2).copy()
    b.loc[0, "hit"] = np.nan
    b.loc[1, "excess"] = 0
    x = pair(p, b)
    assert x["weeks"] == 1 and x["slots"] == 2
    assert x["hit_n"] == 1 and x["hit_diff"] == 0
    assert x["excess_diff"] == pytest.approx(0.05)
