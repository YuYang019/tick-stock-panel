from __future__ import annotations

import numpy as np

from .backend import participation


def test_changes_require_prior_complete_weeks_and_a_fresh_cross():
    prices = np.full((40, 9), 10.0)
    prices[-2, 1] = 15.2
    prices[-2, 6] = 15
    active = np.ones_like(prices, dtype=bool)
    active[-3, 5] = False
    active[-2, 4] = False
    eligible = np.zeros_like(prices, dtype=bool)
    eligible[-1, :3] = True
    eligible[-4, 2] = True
    eligible[-2, 3] = True
    eligible[-1, 4:8] = True
    eligible[-2, 7] = True
    eligible[-2, 8] = True
    high = prices.copy()
    high[-2, 8] = np.nan
    markets = ["up"] * len(prices)
    result = participation.changes(prices, high, active, prices, markets, eligible)
    assert result == [
        "first",
        "cooled",
        "again",
        "lost",
        None,
        "new",
        "first",
        None,
        None,
    ]
    # A suspended/missing week is not evidence of a previous failure.
    markets[-2] = "missing"
    assert not any(
        participation.changes(prices, high, active, prices, markets, eligible)
    )


def test_pause_is_not_a_stock_breakdown_or_a_new_trade():
    price = np.ones((44, 1))
    valid = np.ones_like(price, dtype=bool)
    permit = valid.copy()
    permit[-1] = False
    state = ["up"] * 43 + ["side"]
    assert participation.changes(price, price, valid, price, state, permit) == [
        "paused"
    ]
    # Truncating at the previous close must not see a later release.
    state[-1] = "up"
    assert participation.changes(price, price, valid, price, state, permit) == ["lost"]
    for n in (5, 12, 29):
        assert participation.changes(
            price[:n], price[:n], valid[:n], price[:n], state[:n], permit[:n]
        ) == [None]


def test_transitions_use_the_same_completed_prefix_as_the_default_gate():
    from .backend import lifecycle, risk

    end = 48
    c = np.arange(100.0, 100.0 + end)[:, None]
    v = np.full_like(c, 100)
    valid = np.ones_like(c, dtype=bool)
    rps = np.full_like(c, 95)
    states = ["up"] * end
    ten, thirty = (risk.aligned_mean(c, period) for period in (10, 30))

    def scan(n):
        tags = lifecycle.events(
            c[:n],
            c[:n],
            v[:n],
            valid[:n],
            rps[:n],
            states[:n],
            ten[:n],
            thirty[:n],
            ~valid[:n],
        )
        return participation.changes(
            c[:n], c[:n], valid[:n], rps[:n], states[:n], tags["eligible"]
        )

    # Weeks before lifecycle's warm-up cannot prove a first crossing.
    assert scan(36) == [None]
    rps[35] = 85
    assert scan(37) == ["new"]
    assert scan(38) == [None]
    rps[40:44] = 85
    assert scan(41) == ["lost"]
    assert scan(45) == ["first"]
    rps[45] = 85
    assert scan(47) == ["again"]
    c[45:] = np.nan
    assert scan(45) == ["first"]
    assert scan(47) == [None]
