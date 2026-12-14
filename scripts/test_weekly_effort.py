import numpy as np
from weekly_effort import current, retest


def test_thresholds_have_three_exclusive_states_and_no_volume_shortcut():
    h = np.full((11, 4), 10.0)
    h[-1] = [10, 12, 12, 11]
    v = np.ones_like(h)
    v[-1] = [1.5, 1.5, 1, 1.5]
    p = current(h, np.array([8, 8, 9, 11.0]), np.array([9, 10, 11, 11.0]), v)
    assert p["state"].tolist() == ["inside", "rejected", "cleared", "cleared"]
    assert p["effort"].tolist() == [True, True, False, False]
    assert not p["valid_effort"][-1]
    v[0, 0] = np.nan
    assert not current(h, np.full(4, 7.0), np.full(4, 8.0), v)["valid_effort"][0]


def test_retest_requires_an_actual_touch_close_above_and_smaller_volume():
    result = retest(
        np.full(5, 10.0),
        np.array([10.0, 9.0, 9.0, 10.5, 9.0]),
        np.array([11.0, 11.0, 10.0, 11.0, 11.0]),
        np.ones(5),
        np.array([0.9, 1.0, 0.8, 0.8, np.nan]),
    )
    assert result.tolist() == ["dry", "other", "failed", "untouched", "unknown"]


def test_next_week_cannot_backdate_the_retest_or_earn_its_initial_bounce():
    import pandas as pd
    from weekly_effort import follow

    bars = np.full((15, 1), 11.0)
    lows = bars.copy()
    lows[1, 0] = 9.0
    volume = bars.copy()
    volume[1, 0] = 5.0
    bars[1:, 0] = 12.0
    frame = pd.DataFrame(dict(week=[0], symbol=["a"], strict=[True], threshold=[10.0]))
    later = follow(frame, np.arange(15), [bars, lows, bars, volume], {"a": 0})
    assert later.retest.tolist() == ["dry"]
    assert (later.week == 1).all() and (later.ret13 == 0).all()
