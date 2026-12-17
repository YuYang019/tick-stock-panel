"""Observed breakout and subsequent closes must use different clocks."""

import numpy as np
import pytest

from examples.weekly_desk.backend.shift import detect


def sample():
    close = np.full((31, 1), 100.0)
    close[26:, 0] = [120, 125, 117, 115, 109]
    high = close + 1
    volume = np.full_like(close, 100)
    volume[26] = 200
    ratio = np.ones_like(close)
    ratio[26] = 1.5
    strength = np.full_like(close, 70)
    strength[26:] = 90
    return (
        close,
        high,
        volume,
        ratio,
        strength,
        np.full_like(close, 100),
        np.ones_like(close, dtype=bool),
    )


def read(s, n):
    return detect([str(i) for i in range(n)], *(a[:n] for a in s))


def test_shift_freezes_signal_and_only_confirms_after_three_closes():
    data = sample()
    current, all_events = read(data, 31)
    assert not current
    assert np.flatnonzero(all_events["shift"][:, 0]).tolist() == [26]
    assert np.flatnonzero(all_events["shift_held"][:, 0]).tolist() == [29]
    for n, state in [(27, "new"), (28, "watch"), (29, "watch"), (30, "held")]:
        rows, events = read(data, n)
        signal = rows[0]
        assert signal["signal"] == "26" and signal["as_of"] == str(n - 1)
        assert signal["quiet"] and signal["rps_before"] == 70
        assert signal["floor"] == 108 and signal["platform"] == 101
        assert signal["state"] == state
        assert signal["volume_after"] == (None if n == 27 else 0.5)
        for label in all_events:
            np.testing.assert_array_equal(events[label], all_events[label][:n])
    assert read(data, 27)[0][0]["min_close"] is None


@pytest.mark.parametrize(
    "end,state", [(100, "lost"), (101, "shaken"), (107, "shaken"), (108, "held")]
)
def test_support_platform_and_ninety_percent_are_different(end, state):
    data = sample()
    data[0][29] = end
    row, events = read(data, 30)
    assert row[0]["state"] == state
    assert events["shift_" + state][29, 0]
    data[0][28] = 99
    assert read(data, 30)[0][0]["state"] == ("lost" if end == 100 else "shaken")
    data[-1][28] = False
    row, events = read(data, 30)
    assert row[0]["state"] == "incomplete" and row[0]["min_close"] is None
    assert not any(m[29, 0] for m in events.values())


@pytest.mark.parametrize(
    "field,t,value",
    [
        (0, 26, 119.9),
        (1, 15, 120),
        (1, 14, np.nan),
        (3, 26, 1.49),
        (4, 22, 80),
        (4, 26, 89.9),
        (-1, 22, False),
    ],
)
def test_near_miss_and_missing_history_do_not_trigger(field, t, value):
    data = sample()
    data[field][t] = value
    assert not read(data, 27)[0]


def test_break_from_a_high_platform_keeps_the_higher_reference():
    data = sample()
    data[1][18] = 115
    data[4][15] = np.nan
    row = read(data, 27)[0][0]
    assert row["floor"] == 115 and row["quiet"] is None
    assert row["gain4"] == pytest.approx(0.2)
