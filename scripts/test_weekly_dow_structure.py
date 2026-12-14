import numpy as np
import pandas as pd
import pytest

from weekly_dow_structure import (
    METRICS,
    extrema,
    matched_indices,
    structure,
    weekly_pairs,
)


def test_strict_pivots_and_when_the_second_high_becomes_known():
    hi = np.full((1, 30), 10.0)
    lo = np.full((1, 30), 8.0)
    hi[0, [7, 27]] = [12, 13]
    lo[0, [8, 18]] = [5, 6]
    before, _ = structure(hi[:, :29], lo[:, :29])
    after, indices = structure(hi[:, 1:], lo[:, 1:])
    assert before[0] == "unknown"
    assert after[0] == "up" and indices["high2"][0] == 26
    hi[0, -1] = 14
    assert structure(hi[:, 1:], lo[:, 1:])[0][0] == "unknown"


def test_left_edge_ties_missing_quotes_and_last_pair_only():
    h = np.ones((4, 29))
    h[:, [2, 14]] = [3, 2]
    h[1, 13] = 2
    h[2, 0] = np.nan
    h[3, 23] = 5
    a, b = extrema(h, True)
    np.testing.assert_equal(a, [2, -1, -1, 14])
    np.testing.assert_equal(b, [14, 2, 14, 23])
    with pytest.raises(ValueError):
        structure(h, h[:, 1:])


def test_intraday_peaks_and_troughs_can_disagree():
    high = np.full((4, 29), 10.0)
    low = np.full((4, 29), 8.0)
    high[:, 4] = 13
    high[:, 20] = [14, 12, 13, 12]
    low[:, 9] = 5
    low[:, 24] = [6, 4, 6, 6]
    states, _ = structure(high, low)
    np.testing.assert_equal(states, ["up", "down", "mixed", "mixed"])


def test_exact_matching_strata_and_missing_pair_do_not_change_selection():
    events = pd.DataFrame(
        dict(
            week=[1, 1, 1, 1, 1, 1, 2],
            symbol=list("ABCDEFG"),
            hl=["down", "unknown", "mixed", "up", "up", "up", "mixed"],
            run=[True, True, True, False, True, True, True],
            lower=[False, False, False, False, True, False, False],
            r13=[0.1, 0.1, 0.1, 0.1, 0.1, 0.5, 0.1],
            sigma=[0.2, 0.2, 0.2, 0.2, 0.2, 0.6, 0.2],
            **{name: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7] for name in METRICS},
        ),
        index=range(10, 17),
    )
    result = matched_indices(events, "hl")
    assert result[["case", "control"]].values.tolist() == [[10, 12]]
    events.loc[12, "ret13"] = np.nan
    pd.testing.assert_frame_equal(matched_indices(events, "hl"), result)
    a, b = weekly_pairs(events, "hl", result)
    assert np.isnan(a.at[1, "ret13"]) and np.isnan(b.at[1, "ret13"])
    assert a.at[1, "ret4"] == 0.1 and b.at[1, "ret4"] == 0.3


def test_quotes_extrema_use_all_sessions_and_close_requires_last_session(
    tmp_path, monkeypatch
):
    from datetime import date
    import polars as pl
    from weekly_dow_structure import desk, quotes

    days = [date(2026, 12, 10), date(2026, 12, 11)]
    batch = []
    for i, d in enumerate(days):
        p = tmp_path / f"{d}.parquet"
        pl.DataFrame(
            dict(
                date=[d, d],
                symbol=["a", "b"],
                high=[14 - i, 13],
                low=[6 + i, 7],
                close=[9 + i, 9],
                volume=[1 + i * 2, 1 - i],
            )
        ).write_parquet(p)
        batch.append((d, p))
    monkeypatch.setattr(desk, "calendar", lambda *a, **kw: [batch])
    monkeypatch.setattr(desk, "archive_paths", lambda *a: [])
    monkeypatch.setattr(desk, "check_dates", lambda *a: None)
    observed, panels = quotes(tmp_path, ["b", "a"], include_volume=True)
    assert observed.tolist() == ["2026-12-11"]
    np.testing.assert_equal(np.asarray(panels)[:, 0, 1], [14, 6, 10, 2])
    assert np.isnan(np.asarray(panels)[:, 0, 0]).all()
    assert len(quotes(tmp_path, ["a"])[1]) == 3
