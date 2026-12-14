"""Artificial markets for the weekly phase account contract."""

from copy import deepcopy

import numpy as np
import pandas as pd
import pytest

from weekly_lead_reconcile import Prices
from weekly_phase_account import audit_fills, calendar, rank_lists, simulate


def market(n=18):
    p = Prices.__new__(Prices)
    p.codes = ["000001.SZ", "000002.SZ"]
    p.days = (
        pd.date_range("2018-01-05", periods=n, freq="W-FRI")
        .strftime("%Y-%m-%d")
        .tolist()
    )
    p.due = calendar(p.days)
    for key in ("raw_open", "raw_close", "marks", "op", "high", "low"):
        setattr(p, key, np.full((n, 2), 10.0))
    p.st = np.zeros((n, 2), bool)
    p.amount = np.full((n, 2), 20e6)
    p.basis = p.amount.copy()
    p.volume = p.amount / 1000
    return p


def run(p, orders, cap=0.01):
    return simulate(p, np.ones(len(p.days) + 1), orders, "2018", "2018", cap)


def test_rank_after_filter_never_uses_outcomes_or_cooldown():
    rows = pd.DataFrame(
        {
            "day": "2018-01-05",
            "symbol": list("ABCDEFGHIJKLM"),
            "return_watch": True,
            "runup": 1.2,
            "risk": False,
            "strict": True,
            "r13": [10, 10, *range(9, -2, -1)],
            "mature": False,
            "keep_watch": False,
            "ret13": np.nan,
        }
    )
    rows.loc[0, ["risk", "strict"]] = [True, False]
    rows.loc[2, "strict"] = False
    rows.loc[3, "runup"] = np.nan
    rows.loc[4, "return_watch"] = False
    a = rank_lists(rows)
    b = rank_lists(rows.iloc[::-1].assign(mature=True, keep_watch=True, ret13=1.0))
    assert a["base"].symbol.tolist() == list("ABCFGHIJKL")
    assert a["exclude"].symbol.tolist() == list("BCFGHIJKLM")
    assert a["strict"].symbol.tolist() == list("BFGHIJKLM")
    for name in a:
        pd.testing.assert_frame_equal(a[name], b[name])


def test_market_weeks_use_holiday_close_and_tail_is_open():
    days = market().days
    days[0] = "2018-01-04"
    times = calendar(["2018-01-03", *days])
    assert 0 not in times and times[1] == 14 and times[15] == len(days) + 1
    p = market()
    stats, _, f = run(p, {16: [0], 17: [1]})
    assert stats["open_count"] == 1
    assert f.i.tolist() == [17] and f.t.tolist() == [16]


def test_amount_sort_uses_signal_day_and_all_eligible_names_before_cap():
    p = market()
    p.codes = list("ABCDEFGHIJK")
    p.basis = np.ones((18, 11))
    p.basis[1, -1] = 2
    frame = pd.DataFrame(
        dict(
            day=p.days[1],
            symbol=p.codes,
            r13=range(11, 0, -1),
            return_watch=True,
            runup=0.2,
            risk=False,
            strict=True,
        )
    )
    assert rank_lists(frame)["base"].symbol.tolist() == list("ABCDEFGHIJ")
    expected = list("KABCDEFGHI")
    assert rank_lists(frame, p)["base"].symbol.tolist() == expected
    p.basis[2:, 0] = 1e10
    assert rank_lists(frame.iloc[::-1], p)["base"].symbol.tolist() == expected


def test_next_open_not_signal_close_and_later_turnover_cannot_change_trade():
    p = market()
    p.raw_open[1, 0] = p.op[1, 0] = 10.2
    stats, v, f = run(p, {0: [0], 2: [0]})
    assert stats["open_count"] == 0
    assert f.i.tolist() == [1, 14] and f.t.tolist() == [0, 13]
    assert f.amount.tolist() == pytest.approx([102000.0, 100000.0])
    assert v.iloc[-1] == pytest.approx((1e6 - 102000 * 1.0007 + 100000 * 0.9988) / 1e6)
    p.amount[1, 0] = p.amount[14, 0] = 1
    _, changed, _ = run(p, {0: [0], 2: [0]})
    pd.testing.assert_series_equal(v, changed)


def test_prior_notional_limits_and_blocked_sell_leave_residual():
    p = market()
    p.raw_open[14, 0] = p.op[14, 0] = 9.0
    p.basis[14, 0] = 4e6
    p.raw_open[1, 1] = p.op[1, 1] = 11.0
    stats, _, f = run(p, {0: [0, 1]})
    assert f.i.tolist() == [1, 15, 16]
    assert f.amount.tolist() == [100000.0, 40000.0, 60000.0]
    assert stats["open_count"] == 0
    p.pools = {0: [0, 1]}
    p.basis[14, 0] = 1e6
    with pytest.raises(ValueError, match="capacity"):
        audit_fills(p, f, 0.01)
    _, _, tight = run(p, {0: [0]}, 0.001)
    assert tight.amount.iloc[0] == 18000


def test_future_calendar_extension_does_not_change_prior_nav_or_buys():
    p = market()
    part = deepcopy(p)
    part.days = p.days[:9]
    part.due = calendar(part.days)
    _, nav, f = run(p, {0: [0], 10: [1]})
    _, short, trades = run(part, {0: [0]})
    pd.testing.assert_series_equal(nav.iloc[:9], short)
    pd.testing.assert_frame_equal(f.iloc[:1], trades)
