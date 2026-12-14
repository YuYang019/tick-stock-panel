"""Signal-clock and missing-data checks for the optional phase_v1 payload."""

from datetime import date, timedelta
import json

import numpy as np
import pytest

from examples.weekly_desk.backend import phase


def panel(n=1, count=29):
    days = [(date(2026, 2, 27) + timedelta(weeks=i)).isoformat() for i in range(count)]
    # A holiday-shortened week ends on Thursday.
    days[-1] = (date.fromisoformat(days[-1]) - timedelta(days=1)).isoformat()
    return days, *(np.full((count, n), x, dtype=float) for x in (10, 12, 9, 100))


def test_separate_close_and_intraday_thresholds_and_ties():
    days, c, h, lows, v = panel(4)
    c[-1] = [10, 11, 12, 14]
    h[-1] = [12, 12, 13, 15]
    rows = phase.records(days, c, h, lows, v)
    assert [r["above_c4"] for r in rows] == [False, True, True, True]
    assert [r["h4_state"] for r in rows] == ["inside", "inside", "rejected", "above"]
    assert all(r["c4_week"] == days[-2] and r["h4_week"] == days[-2] for r in rows)
    assert rows[1]["up_to_h4"] == pytest.approx(12 / 11 - 1)
    assert rows[3]["up_to_h4"] < 0
    assert rows[0]["ma10_direction"] == "flat" and rows[3]["ma10_direction"] == "up"
    assert rows[3]["day"] == days[-1]
    json.dumps(rows, allow_nan=False)


def test_runup_uses_latest_peak_and_a_strictly_earlier_close():
    days, c, h, lows, v = panel(4)
    h[-27] = 22
    h[-10, :2] = 22
    c[-14] = 9
    c[-10] = 8
    c[-3] = 7
    h[-1] = 50
    h[-14, 3] = np.nan
    lows[-1, 1] = np.nan
    rows = phase.records(days, c, h, lows, v)
    assert rows[0]["prior_runup"] == pytest.approx(22 / 9 - 1)
    assert rows[0]["high_week"] == days[-10] and rows[0]["base_week"] == days[-14]
    assert rows[0]["run"] and not rows[0]["lower"] and not rows[0]["risk"]
    assert rows[1]["run"] and not rows[1]["complete"]
    assert rows[2]["complete"] and rows[2]["prior_runup"] is None
    assert rows[2]["base_week"] is None and rows[2]["run"] is None
    assert rows[3]["prior_runup"] is None and not rows[3]["complete"]
    assert all(r["sigma13"] is not None for r in rows)


def test_strict_confirmed_pivots_without_backfilling_a_future_week():
    days, c, h, lows, v = panel(4)
    h[-13] = 24
    h[-3] = [18, 26, 18, 18]
    h[-2, 3] = 18
    lows[-12] = 6
    lows[-6] = [7, 7, 5, 7]
    old = phase.records(days[:-1], c[:-1], h[:-1], lows[:-1], v[:-1])
    assert old[0]["last_peak"] == 24 and old[0]["prev_peak"] is None
    rows = phase.records(days, c, h, lows, v)
    assert [r["structure"] for r in rows] == ["mixed", "up", "down", "unknown"]
    a = rows[0]
    assert a["last_peak"] == 18 and a["prev_peak"] == 24
    assert a["peak_week"] == days[-3] and a["confirmed_on"] == days[-1]
    assert a["prev_peak_confirmed_on"] == days[-11]
    assert a["last_trough"] == 7 and a["trough_confirmed_on"] == days[-4]
    assert a["prev_trough"] == 6 and a["prev_trough_week"] == days[-12]
    assert a["prev_trough_confirmed_on"] == days[-10]
    assert a["risk"] and a["ma10_direction"] == "flat"


def test_within_week_effort_and_optional_inputs():
    days, c, h, lows, v = panel(4)
    v[-1] = [150, 149, 150, 150]
    c[-1] = [10.5, 10, 10, 11]
    h[-1, 2] = lows[-1, 2] = 10
    rows = phase.records(days, c, h, lows, v)
    assert rows[0]["close_position"] == 0.5 and rows[0]["volume_ratio10"] == 1.5
    assert [r["heavy_lower"] for r in rows] == [True, False, None, False]
    assert rows[2]["close_position"] is None
    short = phase.records(days[-5:], c[-5:], h[-5:], None, None)
    assert short[0]["above_c4"] and short[0]["prior_runup"] is None
    assert short[0]["ma10"] is None and short[0]["structure"] == "unknown"
    assert short[0]["volume_ratio10"] is None and short[0]["heavy_lower"] is None
    json.dumps(short, allow_nan=False)


def test_next_week_retest_uses_old_line_and_distinguishes_an_untouched_level():
    days, c, h, lows, v = panel(6)
    c[-2] = 13
    h[-2] = 15
    c[-1] = [13, 12, 14, 13, 13, 13]
    lows[-1] = [12, 11, 13, 11, np.nan, 11]
    h[-1] = 14
    v[-1] = [70, 70, 70, 100, 70, 0]
    before = phase.records(days[:-1], c[:-1], h[:-1], lows[:-1], v[:-1])
    assert before[0]["next_test"] is None
    rows = phase.records(days, c, h, lows, v)
    tests = [r["next_test"] for r in rows]
    assert rows[0]["h4"] == 15 and tests[0]["h4"] == 12
    assert tests[0]["breakout_week"] == days[-2] and tests[0]["volume_ratio"] == 0.7
    assert [x["held"] for x in tests] == [True, False, False, True, None, True]
    assert [x["shrinking"] for x in tests] == [True, True, True, False, True, None]
    assert tests[5]["volume_ratio"] is None


def test_percentiles_are_scoped_to_raw_members_and_ties_are_averaged():
    days, c, h, lows, v = panel(6)
    c[-1] = [10, 11, 12, 13, 12, 14]
    h[-1] = 15
    h[-27, 5] = 24
    routes = {
        "retry": np.ones(6, bool),
        "return_watch": np.array([True, True, True, True, False, True]),
        "trend": np.array([False, False, True, True, False, False]),
        "pull": np.ones(6, bool),
    }
    rows = phase.records(days, c, h, lows, v, routes)
    assert [r["sigma_percentile"] for r in rows[:4]] == [0.25, 0.5, 0.75, 1]
    assert not rows[2]["high_vol"] and rows[3]["high_vol"]
    a = rows[2]
    assert a["rank_scope"] == "return_watch" and a["rank_n"] == 4
    assert a["ranks"]["retry"]["sigma_percentile"] == 0.7
    assert a["ranks"]["trend"] == dict(rank_n=2, sigma_percentile=None, high_vol=None)
    assert "pull" not in a["ranks"]
    assert a["sigma13"] == pytest.approx(np.std([0.0] * 12 + [0.2], ddof=1))
    assert rows[5]["sigma13"] is not None and rows[5]["sigma_percentile"] is None
    plain = phase.unranked(a)
    assert plain["sigma13"] == a["sigma13"] and plain["ranks"] == {}
    assert all(
        plain[x] is None
        for x in ("rank_scope", "rank_n", "high_vol", "sigma_percentile")
    )
    assert a["ranks"] and phase.unranked(None) is None


def test_suspension_nonfinite_and_shape_validation():
    days, c, h, lows, v = panel()
    c[-1] = np.nan
    h[-1] = np.inf
    v[-1] = 0
    (row,) = phase.records(days, c, h, lows, v)
    assert row["h4"] == 12 and row["c4"] == 10
    assert row["above_c4"] is None and row["h4_state"] is None
    assert row["close"] is None and row["sigma13"] is None
    assert row["ma10_direction"] is None and row["risk"] is None
    json.dumps(row, allow_nan=False)
    with pytest.raises(ValueError):
        phase.records(days[::-1], c, h, lows, v)
    with pytest.raises(ValueError):
        phase.records(days, c, h[:-1], lows, v)
    with pytest.raises(ValueError):
        phase.records(days, c, h, lows, v, {"retry": [True, False]})
