from datetime import date, timedelta
from types import SimpleNamespace

import numpy as np

from examples.weekly_desk.backend import waves
from examples.weekly_desk.backend import validation_engine as engine
from examples.weekly_desk.backend.validation_data import Quote, Session


def test_congestion_requires_prior_bars_and_declining_light_volume():
    close = np.full((34, 2), 10.0)
    close[-5:, 0] = [10, 12, 11, 12, 18]
    close[-5:, 1] = [10, 12, 11, 12, 18]
    vol = np.full_like(close, 100)
    vol[-3, 0] = 70
    line = close * 0 + 10
    tight, cross, _ = waves.setup_flags(close, vol, close, line, line)
    assert tight[-1].tolist() == [True, False]
    assert cross[-1].all()
    # Editing the breakout bar itself does not manufacture a preceding consolidation.
    close[-1] = 2
    later, failed, _ = waves.setup_flags(close, vol, close, line, line)
    assert later[-1].tolist() == tight[-1].tolist()
    assert not failed[-1].any()
    close[-3, 0] = np.nan
    assert not waves.setup_flags(close, vol, close, line, line)[0][-1, 0]


def test_market_round_waits_for_tradable_open_without_lookahead():
    c = np.full((33, 3), 10.0)
    c[22, :] = 15
    c[23, 1] = 8
    c[2, 2] = np.nan
    c[22, 1] = 14.9
    rs = np.full_like(c, 90)
    failed = np.zeros_like(c, bool)
    failed[26] = True
    cross = np.zeros_like(failed)
    cross[27:] = True
    weeks = [[(i, None)] for i in range(33)]
    rounds = waves.public_rounds(weeks, c, rs, failed, cross, lambda day, j: day >= 29)
    assert set(rounds) == {0}
    assert rounds[0]["start"] == 29
    assert rounds[0]["reported"] == "29"
    assert not waves.public_rounds(
        weeks[:29], c, rs, failed, cross, lambda day, j: day >= 29
    )


def test_private_cycle_demands_prior_peak_and_a_complete_sale():
    days = [str(i) for i in range(15)]
    prices = {"s": [10.0] * 11 + [12.0, 8.0, 7.0, 6.0]}
    entries = [SimpleNamespace(symbol="s", day="10", qty=100)]
    row = dict(symbol="s", start="10", exit="13")
    result = waves.qualified(entries, [row], days, prices, list(range(15)))
    assert result == [dict(symbol="s", sale="13", peak=12.0, origin="成交复核")]
    assert not waves.qualified(entries, [], days, prices, list(range(15)))
    prices["s"][11] = 11.99
    assert not waves.qualified(entries, [row], days, prices, list(range(15)))


def test_old_stock_can_return_outside_original_rank_and_expires():
    symbol = "600001.SH"
    start = date(2024, 1, 5)

    def run(delay):
        rows = []
        for i in range(delay + 5):
            q = Quote(
                "示例",
                12.0 if i == 1 else 10.0,
                10.0,
                1.0,
                14.0,
                8.0,
                1e9,
                ma10=11.0 if i == 2 else 9.0,
                rebreak=i == 3 + delay,
            )
            rows.append(
                Session(
                    start + timedelta(weeks=i),
                    i,
                    "up",
                    (symbol,) if i == 0 else (),
                    (),
                    lambda s, q=q: q,
                )
            )
        return engine.replay(rows, start)

    result = run(51)
    assert len(result["accounts"]) == 6 and len(result["experiments"]) == 18
    assert all(a["closed"] == 1 and not a["opened"] for a in result["accounts"])
    for a in result["experiments"]:
        assert a["opened"] == int(a["variant"] in ("sold", "both"))
    assert all(not a["opened"] for a in run(52)["experiments"])


def test_reset_never_changes_regular_trend_account():
    start = date(2025, 1, 3)
    quote = Quote("示例", 10.0, 10.0, 1.0, 11.0, 9.0, 1e9)
    rows = [
        Session(
            start + timedelta(days=i),
            0 if i == 0 else None,
            "up",
            (),
            (),
            lambda s: quote,
            ("600001.SH",),
        )
        for i in range(2)
    ]
    result = engine.replay(rows, start)
    assert all(not a["opened"] for a in result["accounts"])
    assert all(
        a["opened"] == int(a["variant"] in ("reset", "both"))
        for a in result["experiments"]
    )


def test_stress_recalculates_cash_without_touching_reference():
    start = date(2025, 1, 3)
    quote = Quote("示例", 10.0, 10.0, 1.0, 11.0, 9.0, 1e9)
    tape = [
        Session(start, 0, "up", ("600001.SH",), (), lambda s: quote),
        Session(start + timedelta(days=3), None, "", (), (), lambda s: quote),
    ]
    row = engine.replay(tape, start)["accounts"][0]
    assert row["stress"]["fees"]["cagr"] < row["cagr"]
    assert row["stress"]["thin"]["cagr"] == row["cagr"]
