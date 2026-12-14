import numpy as np
import pandas as pd
import pytest

from weekly_barrier_study import first_hit, false_break, forward, compare, read_picks


def test_binglun_does_not_clear_the_intraday_barrier():
    close = np.array(
        [40.99, 41.01, 40.1, 36.2, 37.05, 41.52, 39.45, 36.79, 34.04, 30.23]
    )
    high = np.array([44.4, 45.99, 43.92, 42, 39.09, 41.7, 42.28, 39.8, 37.98, 37.32])
    for rolling in (False, True):
        assert first_hit(close, close, rolling) == (1, 41.01)
        assert first_hit(close, high, rolling)[0] == 0
    assert false_break(close[6:], 41.01) == (True, True)


def test_rolling_high_can_expire_and_current_wick_does_not_set_its_own_gate():
    close = np.array([15.0, 11, 10, 10, 10, 13, 15, 17, 18])
    high = np.array([20.0, 12, 11, 12, 12, 21, 22, 23, 24])
    assert first_hit(close, high, False)[0] == 0
    assert first_hit(close, high, True) == (1, 12)
    assert first_hit(close, close, False) == (3, 15)
    assert first_hit(close[:6], high[:6], True) == (1, 12)
    assert first_hit(close[:6], high[:6], False)[0] is None
    close[5] = np.nan
    assert first_hit(close, close, False)[0] is None


def test_future_changes_never_shift_entry_and_missing_paths_are_not_losses():
    prices = np.arange(10, 31, dtype=float)
    before = first_hit(prices, prices, False)
    prices[6:] = 10
    assert first_hit(prices, prices, False) == before
    pnl = forward(prices, 5, 0.03)
    assert pnl["ret"] == pytest.approx(10 / 15 - 1)
    assert pnl["excess"] == pytest.approx(10 / 15 - 1 - 0.03)
    prices[7] = np.nan
    assert np.isnan(forward(prices, 5, 0.03)["worst"])
    assert np.isnan(forward(prices[:-3], 5, 0.03)["ret"])
    assert np.isnan(false_break(prices[6:10], 12.0)[0])


def test_same_clock_and_wait_cost():
    c = np.array([10.0, 10, 10, 10, 9, 11, 13, 14, 15] + [12.0] * 13)
    h = np.maximum(12, c)
    events = compare(c, h, False, np.zeros(len(c)))
    assert [r["delay"] for r in events] == [1, 2]
    assert events[1]["premium"] == pytest.approx(13 / 11 - 1)
    assert events[1]["equal_end_delta"] == pytest.approx(12 / 13 - 12 / 11)
    assert events[0]["decision_ret"] == pytest.approx(12 / 15 - 1)
    assert events[0]["ret"] == pytest.approx(12 / 11 - 1)
    assert events[0]["group"] == "strict"
    assert compare(c[:-1], h[:-1], False, np.zeros(len(c) - 1))[0]["mature"] is False


def test_read_picks_never_uses_outcomes_and_rejects_a_missing_rank(tmp_path):
    picks = tmp_path / "picks.csv"
    frame = pd.DataFrame(
        dict(
            day=["2020-06-19"] * 2,
            method=["both"] * 2,
            rank=[1, 2],
            symbol=["x", "y"],
            return13=[1, -1],
        )
    )
    frame.to_csv(picks, index=False)
    pd.DataFrame(dict(day=["2020-06-19"], mature=[True], budget=[2])).to_csv(
        tmp_path / "weekly.csv", index=False
    )
    first = read_picks(tmp_path)
    frame["return13"] = np.nan
    frame.to_csv(picks, index=False)
    assert first.equals(read_picks(tmp_path))
    frame.head(1).to_csv(picks, index=False)
    with pytest.raises(ValueError):
        read_picks(tmp_path)


def test_first_close_classification_survives_future_perturbation():
    c = np.array([10.0, 10, 10, 10, 9, 11, 13, 14, 15] + [12.0] * 13)
    current = compare(c, np.maximum(c, 12), False, np.zeros(len(c)))[0]
    c[6:] = 9
    changed = compare(c, np.maximum(c, 12), False, np.zeros(len(c)))[0]
    assert current["group"] == "strict" and changed["group"] == "close_only"
    assert current["at_first"] == changed["at_first"] == "under"
    assert current["entry"] == changed["entry"]
