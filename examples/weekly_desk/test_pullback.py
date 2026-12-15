"""Observation study checks. Synthetic quotes need no live market or account."""

import numpy as np

from examples.weekly_desk.study_pullback import observations, select


def test_selection_keeps_the_full_cohort_and_locks_the_closest_before_outcomes():
    rows = {
        k: dict(rank=i, top=True, intact=True, gap=gap)
        for i, (k, gap) in enumerate(
            zip(
                "ABCDEFGH",
                [0.03, 0.01, 0.05, 0.01, 0.009, 0.007, 0.002, 0.001],
                strict=True,
            ),
            1,
        )
    }
    rows["G"]["intact"] = False
    rows["H"]["top"] = False
    previous = dict.fromkeys(rows, 100)
    current = {**dict.fromkeys(rows, 99), "E": 100}
    base, down, one, three, five, closest = select(rows, {"F"}, previous, current)
    assert base == list("ABCDEF")
    assert down == five == list("BDAC")
    assert one == ["B", "D"]
    assert three == ["B", "D", "A"]
    assert closest == ["B"]


def test_weekly_exit_waits_for_next_open_and_handles_missing_quotes():
    close = np.full((15, 5), 100.0)
    close[11:, 0] = [90, 110, 120, 130]
    close[12, 1] = np.nan
    close[14, 2] = 95  # Breach at horizon cannot use a future open.
    close[11:, 4] = [99, 110, 110, 110]
    opens = np.full_like(close, 100)
    opens[11, 0], opens[12, 0] = 105, 86
    opens[11, 3], opens[12, 4] = np.nan, np.nan
    ok, data = observations(close, opens, 10, [2, 1, 0, 3, 4], 4)
    assert ok.tolist() == [True, False, True, True, True]
    assert data["lost"].tolist() == [True, True, False, True]
    assert data["rally"].tolist() == [False, True, False, False]
    np.testing.assert_allclose(data["drawdown"], [-0.05, -0.10, 0, -0.01])
    np.testing.assert_allclose(data["from_open"], [-0.05, 130 / 105 - 1, np.nan, 0.10])
    np.testing.assert_allclose(
        data["early_exit"], [-0.05, 86 / 105 - 1, np.nan, np.nan]
    )


def test_ma_crosses_use_only_the_latest_ten_closes():
    rng = np.random.default_rng(55)
    prices = rng.uniform(40, 60, (24, 20)).cumsum(0)
    prices[:, :10] = prices[::-1, :10].copy()
    prices[20, 10:15] = 1
    _, data = observations(prices, prices, 10, list(range(20)), 13)
    for j, lost in enumerate(data["lost"]):
        assert lost == any(
            prices[i, j] < np.mean(prices[i - 9 : i + 1, j]) for i in range(11, 24)
        )


def test_wait_confirmation_uses_the_second_open_even_after_a_gap():
    close = np.full((15, 3), 100.0)
    close[11, :] = [108, 100, 98]
    close[14, :] = 120
    opened = np.full_like(close, 100)
    opened[12, :] = [125, 105, 96]
    _, data = observations(close, opened, 10, [0, 1, 2], 4)
    assert data["confirm"].tolist() == [True, False, False]
    np.testing.assert_allclose(data["wait"], [120 / 125 - 1, 120 / 105 - 1, 0.25])
