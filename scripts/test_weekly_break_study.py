from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest

from weekly_break_study import block_range, episodes, grade, paired, signals


def test_earlier_signal_is_not_ranked_against_future_eligible_stocks():
    days = [date(2018, 1, 5) + timedelta(weeks=i) for i in range(52)]
    c = np.full((len(days), 3), 100.0)
    c[:, 0] += np.arange(len(days))
    c[:, 1] += 5 * np.arange(len(days))
    eligible = np.ones_like(c, dtype=bool)
    eligible[:-1, 1] = False
    flags = signals(days, eligible, [c, c, np.ones_like(c), c])
    assert flags["trend"][-2].tolist() == [True, False, False]
    assert flags["trend"][-1].tolist() == [False, True, False]


def case(close, levels, entries):
    c = np.array(close, dtype=float)[:, None]
    m = np.array(levels, dtype=float)[:, None]
    signal = np.zeros_like(c, dtype=bool)
    signal[entries] = True
    return episodes(c, m, signal)


def test_decision_uses_own_line_and_equality_counts_as_recovery():
    obs, audit = case([11, 9, 9, 11], [10, 10, 9, 10], [0, 2])
    assert obs.to_dict("records") == [dict(j=0, start=0, t=2, recovered=True)]
    assert audit["accepted"] == 1
    obs, _ = case([11, 9, 10], [10, 10, 11], [0])
    assert not obs.recovered.item()
    tiny = np.nextafter(10.0, 0)
    obs, _ = case([11, tiny, 9, tiny], [10] * 4, [0])
    assert obs.t.item() == 3 and obs.recovered.item()


def test_first_break_only_no_overlap_no_fill_no_future():
    prices = [11, 12, 8, 11, 8, 7] + [11] * 12 + [9, 7]
    entries = [0, 1, 3, 16, 17]
    prefix, _ = case(prices[:4], [10] * 4, entries[:3])
    obs, _ = case(prices, [10] * len(prices), entries)
    pd.testing.assert_frame_equal(obs.iloc[:1], prefix)
    assert obs.t.tolist() == [3, 19]
    assert obs.start.tolist() == [0, 17]
    obs, audit = case([11, np.nan, 7, 7, 11, 9, np.nan, 7], [10] * 8, [0, 4])
    assert obs.empty and audit["lost"] == 2
    obs, audit = case([11, 7], [10, 10], [0])
    assert obs.empty and audit["awaiting"] == 1


def test_forward_labels_begin_at_week_two_and_freeze_market():
    # Exclude stock C at the decision close, even though it later joins.
    prices = np.array(
        [
            [110, 100, 100],
            [60, 100, 100],
            [100, 100, 100],
            [90, 100, 100],
            [80, 100, 100],
            [110, 100, 100],
            [120, 90, 300],
        ],
        dtype=float,
    )
    days = [date(2020, 1, 3) + timedelta(weeks=i) for i in range(len(prices))]
    events, _ = case(prices[:, 0], [100] * 7, [0])
    eligible = np.ones_like(prices, dtype=bool)
    eligible[2, 2] = False

    def compute():
        return grade(events, prices, eligible, days, ["A", "B", "C"]).iloc[0]

    row = compute()
    assert row.ret4 == pytest.approx(0.2)
    assert row.excess4 == pytest.approx(0.15)
    assert row.worst4 == pytest.approx(-0.20)
    assert np.isnan(row.ret13) and not row.mature13
    prices[4, 0] = np.nan
    assert np.isnan(compute().worst4) and compute().ret4 == pytest.approx(0.2)


def test_paired_equal_weeks_exclude_unmatched_dates():
    df = pd.DataFrame(
        dict(
            t=[0, 0, 0, 1, 1, 2],
            recovered=[True, True, False, True, False, False],
            ret4=[0.2, 0.4, 0.1, 0.4, 0.4, -1.0],
            drop4=[0, 0, 1, 1, 1, 1],
        )
    )
    result = paired(df, 4)
    assert result["weeks"] == 2
    assert result["ret_gap"] == pytest.approx(0.1)
    assert result["drop_gap"] == pytest.approx(-0.5)
    constant = pd.Series(0.5, index=np.arange(0, 40, 2))
    np.testing.assert_allclose(block_range(constant), [0.5, 0.5])
