import numpy as np
import pandas as pd
from weekly_phase import phase, outcomes, cooldown


def test_future_prices_and_within_week_order_are_not_in_inputs():
    c = np.full((27, 3), 10.0)
    h = c.copy()
    v = np.full_like(c, 10.0)
    h[15] = 25
    h[23] = 18
    h[-1] = 16
    c[-1] = 15
    c[15] = 5
    h[0, 1] = 30
    h[2, 2] = np.nan
    p = phase(c, h, v)
    assert p["runup"][0] == 1.5 and p["risk"][0] and not p["strict"][0]
    assert np.isnan(p["runup"][1:]).all() and not p["risk"][1:].any()
    h[-1, 0] = 18
    assert not phase(c, h, v)["lower"][0]


def test_cooldown_by_name_not_row_number():
    df = pd.DataFrame({"week": [1, 2, 14, 15, 16], "symbol": ["a", "b", "a", "a", "a"]})
    assert cooldown(df, np.ones(5, bool)).tolist() == [True, True, False, True, False]


def test_unknown_path_keeps_endpoint_and_unmatured_is_unknown():
    c = np.full((14, 3), 10.0)
    c[3, 0] = np.nan
    c[8, 1] = 8.0
    c[13, 0] = 12.0
    df = pd.DataFrame({"week": [0, 0, 1], "j": [0, 1, 0]})
    out = outcomes(df, c, np.ones_like(c, bool), 13)
    assert np.isnan(out["loss20"][0]) and out["win20"][0] == 1
    assert out["loss20"][1] == 1 and np.isnan(out["ret13"][2])


def test_peak_precedes_later_low_and_highest_price_is_not_highest_close():
    c = np.ones((27, 1)) * 10
    c[12:18] = 5
    h = np.ones_like(c) * 11
    h[3] = 19
    h[15] = 16
    h[23] = 14
    h[-1] = 13
    c[-1] = 12
    v = np.ones_like(c)
    p = phase(c, h, v)
    assert p["lower"][0] and not p["strict"][0]
    assert not p["run"][0] and np.isclose(p["runup"][0], 0.9)
    h[22] = 19
    assert phase(c, h, v)["run"][0]


def test_omit_unknown_outcomes_and_pair_weeks_not_event_counts():
    from weekly_phase import METRICS, compare

    raw = pd.DataFrame({k: [0.25, 0.25, 0.75, 1.0, 0.0, 0.5] for k in METRICS})
    raw["week"] = [1, 1, 1, 2, 2, 4]
    groups = pd.Series([True, True, False, True, False, True])
    rows = compare(raw, groups, list(range(30)))
    assert len(rows) == len(METRICS)
    assert all(r["weeks"] == 2 and r["delta"] == 0.25 for r in rows)
