"""Executable invariants for the fixed-policy weekly holding study."""

import numpy as np
import pandas as pd
import pytest

from test_weekly_risk_replay import tape
from weekly_hold_validation import entry_spacing, exit_tape, recoveries, tenure
from weekly_risk_replay import simulate


@pytest.mark.parametrize("period", [24, 30])
def test_weekly_closes_no_forward_fill_or_future_effect(period):
    t = tape(42)
    t.sellable[32] = False
    px = pd.DataFrame(10.0, index=pd.to_datetime(t.days), columns=t.symbols)
    px.iloc[30:32] = 9
    px.iloc[32] = np.nan
    px.iloc[33] = 8
    alt, _ = exit_tape(t, px, period)
    assert alt.below[29:34, 0].tolist() == [False, True, True, False, False]
    assert alt.twice[29:34, 0].tolist() == [False, False, True, False, False]
    assert not t.below.any()
    short, _ = exit_tape(t, px.iloc[:32], period)
    changed = px.copy()
    changed.iloc[32:] = 100
    perturbed, _ = exit_tape(t, changed, period)
    np.testing.assert_array_equal(short.twice, alt.twice[:32])
    np.testing.assert_array_equal(perturbed.twice[:32], short.twice)
    # Orders are scheduled after the qualifying close, then executed on a later open.
    first = simulate(alt, "B", "first")[2].iloc[-1]
    second = simulate(alt, "B", "twice")[2].iloc[-1]
    assert (first.signal, first.day) == (t.days[30], t.days[31])
    assert (second.signal, second.day) == (t.days[31], t.days[33])


def test_slow_line_can_be_closer_after_a_decline():
    days = pd.date_range("2021-01-01", periods=31, freq="7D")
    px = pd.DataFrame({"A": [9.0] * 20 + [8.0] * 9 + [10.0, 50.0]}, index=days)
    f = pd.DataFrame(dict(action=["enter"], symbol=["A"], signal=[days[29]]))
    result = entry_spacing(px, f)
    assert result["closer30"] == 1
    assert result["cushion30"] < result["cushion10"]


def test_recovery_uses_own_week_mean_and_complete_follow_up_only():
    days = pd.date_range("2021-01-01", periods=6, freq="7D")
    px = pd.DataFrame(
        {
            "A": [9, 10, 8, 8, 8, 9],
            "B": [9, 9, 10, 9, 11, 10],
            "C": [9, 10, 11, np.nan, 11, 10],
        },
        index=days,
    )
    mean = np.full(px.shape, 10.0)
    mean[1, 0] = 9.5
    fills = pd.DataFrame(
        {
            "action": ["exit"] * 4 + ["enter"],
            "signal": [days[0]] * 3 + [days[-1], days[0]],
            "symbol": list("ABCAA"),
        }
    )
    result = recoveries(px, mean, fills)
    assert result == dict(
        exits=4,
        truncated=1,
        missing=1,
        full=2,
        next_recovered=1,
        any_recovered=2,
        still_above=1,
        above_and_higher=1,
    )
    fills.loc[0, "signal"] = days[1]
    with pytest.raises(ValueError, match="without a break"):
        recoveries(px, mean, fills)


def test_holding_span_uses_actual_fills_not_signals():
    trips = pd.DataFrame(
        {
            "policy": ["first"] * 2,
            "bought": ["2020-01-03"] * 2,
            "sold": ["2020-01-31", "2020-04-03"],
            "ret": [0.1, -0.05],
        }
    )
    x = tenure(trips).iloc[0]
    assert (x.weeks, x.short4, x.long13, x.long26, x.win) == (8.5, 0.5, 0.5, 0, 0.5)
