"""Synthetic clocks: one bar per decision week except where explicitly delayed."""

import numpy as np
import pandas as pd
from weekly_risk_replay import Tape, limits, open_gates, simulate


def tape(n=18):
    x = np.full((n, 1), 10.0)
    mask = np.zeros((n, 1), bool)
    return Tape(
        [
            "2017-12-29",
            *pd.date_range("2018-01-05", periods=n - 1, freq="7D").strftime("%Y-%m-%d"),
        ],
        ["000001.SZ"],
        dict(enumerate(range(n))),
        x,
        x.copy(),
        x.copy(),
        ~mask,
        ~mask,
        np.ones(n),
        np.ones(n, bool),
        mask.copy(),
        mask.copy(),
        mask.copy(),
        mask.copy(),
        x.copy(),
        {("B", "cap"): {0: [0]}},
        x.copy(),
    )


def test_open_only_no_future_high_low_and_board_rules():
    rates = limits(
        ["000001.SZ", "300001.SZ", "688001.SH", "830001.BJ"],
        ["2020-08-21", "2020-08-24"],
        np.zeros((2, 4), bool),
    )
    np.testing.assert_allclose(rates, [[0.1, 0.1, 0.2, 0.3], [0.1, 0.2, 0.2, 0.3]])
    raw = np.array([11, 9, 10.99, 9.01, 0, np.nan])
    buy, sell = open_gates(raw / 2, raw, np.full(6, 5.0), 0.10)
    assert buy.tolist() == [False, True, True, True, False, False]
    assert sell.tolist() == [True, False, True, True, False, False]


def test_lots_non_fill_delay_and_cash():
    t = tape()
    t.buyable[1] = False
    assert simulate(t, "B", "first")[2].empty
    t.buyable[1] = True
    t.below[2] = True
    t.sellable[3] = False
    t.raw[:] = 20
    t.raw_close[:] = 20
    t.px[3] = 8
    _, curve, trades = simulate(t, "B", "first", slots=1, capital=3000)
    assert trades.amount.tolist() == [2000, 2000]
    assert trades.day.tolist() == [t.days[1], t.days[4]]
    assert trades.signal.tolist() == [t.days[0], t.days[2]]
    assert np.isclose(curve.nav.iloc[-1], (3000 - 5 - 1 - 5 - 2) / 3000)
    assert curve.nav.iloc[2] < 0.9
    t.symbols = ["688001.SH"]
    assert simulate(t, "B", "first", slots=1, capital=3000)[2].empty


def test_once_only_guard_pending_exit_priority_and_preserved_peak():
    t = tape()
    t.hot[[0, 2]] = True
    t.px[1:4, 0] = [15, 14, 12]
    t.twice[6] = True
    _, _, f = simulate(t, "B", "guard")
    assert f.action.tolist() == ["enter", "trim", "exit"]
    assert f.signal.tolist() == [t.days[0], t.days[3], t.days[6]]
    assert np.isclose(f.amount.iloc[0], f.amount.iloc[1:].sum())
    t.sellable[4:7] = False
    assert simulate(t, "B", "guard")[2].action.tolist() == ["enter", "exit"]
    t.sellable[:] = True
    t.twice[3] = True
    assert simulate(t, "B", "guard")[2].action.tolist() == ["enter", "exit"]


def test_reentry_counts_from_actual_sale_week_and_stops_at_thirteen():
    t = tape(20)
    t.twice[2] = True
    t.sellable[3] = False
    t.retry[16] = True
    assert simulate(t, "B", "twice", "retry")[2].action.tolist() == [
        "enter",
        "exit",
        "retry",
    ]
    t.retry[16] = False
    t.retry[17] = True
    assert simulate(t, "B", "twice", "retry")[2].action.tolist() == ["enter", "exit"]
    t.pools["B", "cap"][16] = [0]
    assert simulate(t, "B", "twice", "cool")[2].action.tolist() == ["enter", "exit"]
    assert simulate(t, "B", "twice")[2].action.tolist() == ["enter", "exit", "again"]


def test_reserved_slots_cannot_spend_the_same_open_sale():
    t = tape()
    for k in [
        "raw",
        "op",
        "raw_close",
        "px",
        "buyable",
        "sellable",
        "hot",
        "below",
        "twice",
        "retry",
        "cap",
    ]:
        setattr(t, k, np.repeat(getattr(t, k), 2, axis=1))
    t.symbols.append("000002.SZ")
    t.twice[2, 0] = True
    t.pools["B", "cap"][2] = [1]
    assert simulate(t, "B", "twice", slots=1)[2].action.tolist() == ["enter", "exit"]
    assert simulate(t, "B", "twice", slots=1, reserve=False)[2].action.tolist() == [
        "enter",
        "exit",
        "enter",
    ]
    t.pools["B", "cap"] = {0: [0, 1]}
    t.buyable[1, 0] = False
    assert simulate(t, "B", "twice", slots=1)[2].empty
    t.buyable[1, 0] = True
    # Changing the next open inside the reserved range cannot change ordered lots.
    a = simulate(t, "B", "twice", slots=1)[2].iloc[0]
    t.op[1, 0] = t.raw[1, 0] = 10.99
    b = simulate(t, "B", "twice", slots=1)[2].iloc[0]
    assert np.isclose(a.amount / a.raw_open, b.amount / b.raw_open)
