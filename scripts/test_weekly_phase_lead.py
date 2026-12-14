import numpy as np
import pytest

from weekly_phase_lead import snapshot


def test_early_list_uses_no_confirmation_or_future_bars():
    price = np.arange(1.0, 33.0).reshape(-1, 1)
    bars = [price + 1, price - 1, price, np.ones_like(price)]
    t, j = np.array([28]), np.array([0])
    now = snapshot(t, j, bars)
    assert now["c4"][0] == 28 and now["h4"][0] == 29
    assert np.isclose(now["runup"][0], 29 / 3 - 1)
    assert not now["strict"][0]
    for x in bars:
        x[29:] = 999
    after = snapshot(t, j, bars)
    for key in now:
        np.testing.assert_array_equal(now[key], after[key])
    with pytest.raises(ValueError):
        snapshot(t - 1, j, bars)


def test_exclusion_is_local_to_day_and_preserves_unknowns():
    import pandas as pd
    from weekly_phase_lead import exclusions

    d = pd.DataFrame(
        dict(day=["a", "b", "b"], symbol=["x", "x", "y"], runup=[1, 0.9, np.nan])
    )
    assert exclusions(d) == {("a", "x")}
