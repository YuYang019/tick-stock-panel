"""Weekly selection, maturity and execution tests using artificial data only."""

from dataclasses import replace

import numpy as np
import pandas as pd
import pytest

from test_weekly_risk_replay import tape
from weekly_lead_account import (
    SCENARIOS,
    ThirteenWeeks,
    check_exits,
    concentration,
    execute,
    match_audit,
    phase_checks,
    rank_pools,
    verdicts,
)
from weekly_risk_replay import simulate


def test_13_full_weeks_order_carries_and_fresh_purchase_resets_clock():
    t = tape(32)
    t.sellable[14, 0] = False
    t.pools["B", "cap"] = {w: [0] for w in (0, 7, 13, 14, 15, 29)}
    active = replace(t, twice=ThirteenWeeks())
    _, _, trades = simulate(active, "B", "twice", slots=1)
    assert trades.signal.tolist() == [t.days[i] for i in (0, 13, 15, 28, 29)]
    assert trades.day.tolist() == [t.days[i] for i in (1, 15, 16, 29, 30)]
    check_exits(t, trades, t.days[-1], "hold13", "B")
    with pytest.raises(ValueError, match="Missing executable"):
        check_exits(t, trades.iloc[:1], t.days[-1], "hold13", "B")
    trades.loc[1, "signal"] = t.days[12]
    with pytest.raises(ValueError, match="Wrong exit"):
        check_exits(t, trades, t.days[-1], "hold13", "B")


def test_future_prices_do_not_advance_or_cancel_maturity():
    t = tape(20)
    _, c, f = simulate(replace(t, twice=ThirteenWeeks()), "B", "twice")
    t.px[14:] = 2
    t.pools["B", "cap"][16] = [0]
    _, changed, trades = simulate(replace(t, twice=ThirteenWeeks()), "B", "twice")
    pd.testing.assert_frame_equal(f, trades.iloc[: len(f)])
    pd.testing.assert_frame_equal(c.iloc[:13], changed.iloc[:13])
    assert f.signal.iloc[-1] == t.days[13]


def test_calendar_budgets_include_empty_weeks_and_missing_labels():
    t = tape(3)
    d = t.days
    t.symbols = ["A", "B", "C", "D"]
    rows = pd.DataFrame(
        [
            dict(day=day, method=method, symbol=s, rank=i + 1, return13=np.nan)
            for day in (d[0], d[2])
            for method, names in [("both", "BA"), ("strength", "AC"), ("matched", "DC")]
            for i, s in enumerate(names)
        ]
    )
    schedule = pd.DataFrame(dict(day=d, both=[2, 0, 2], budget=[2, 0, 2]))

    def ranked(x):
        return rank_pools(t, x, schedule, d[0], d[-1])

    baseline = ranked(rows.iloc[::-1])
    assert baseline["both", "cap"] == {0: [1, 0], 2: [1, 0]}
    assert baseline == ranked(rows.assign(return13=123.0))
    with pytest.raises(ValueError, match="budget"):
        ranked(rows.iloc[:-1])
    wrong = rows.copy()
    wrong.loc[wrong.symbol == "D", "symbol"] = "B"
    with pytest.raises(ValueError, match="intersection"):
        ranked(wrong)
    with pytest.raises(ValueError, match="Missing selection week"):
        rank_pools(t, rows, schedule.drop(1), d[0], d[-1])


def test_match_is_same_week_rank_and_outside_intersection(tmp_path):
    df = pd.DataFrame(
        [
            dict(
                day="2020-01-03",
                rank=1,
                r13=0.2,
                method="both",
                divergence=True,
                rotation=True,
            )
        ]
    )
    df.to_csv(tmp_path / "picks.csv", index=False)
    other = df.assign(method="matched", rotation=False, r13=0.18)
    other.to_csv(tmp_path / "matched.csv", index=False)
    assert match_audit(tmp_path)["median_gap"] == pytest.approx(0.02)
    other.assign(rotation=True).to_csv(tmp_path / "matched.csv", index=False)
    with pytest.raises(ValueError, match="pair"):
        match_audit(tmp_path)


def test_profitable_account_still_fails_drawdown_gate():
    stats = pd.DataFrame(
        [
            dict(
                scenario=s,
                route="both",
                rule="hold13",
                total=0.95,
                index=0.02,
                dd=-0.38,
            )
            for s in SCENARIOS
        ]
    )
    assert not verdicts(stats).accepted.any()
    stats.loc[stats.scenario == "main", "dd"] = -0.30
    assert verdicts(stats).accepted.all()
    stats.loc[stats.scenario == "fee2", "total"] = 0
    assert not verdicts(stats).accepted.any()


def test_phase_offsets_shift_the_first_allowed_week_only():
    t = tape(34)
    t.op[18, 0] = t.raw[18, 0] = 10.5
    t.pools = {(key, "cap"): {0: [0], 4: [0], 16: [0]} for key in ("both", "matched")}
    baseline = pd.DataFrame(
        [
            dict(scenario="main", **execute(t, key, "hold13")[0])
            for key in ("both", "matched")
        ]
    )
    paths = phase_checks(t, 0, baseline)
    assert paths.allow_from.tolist() == t.days[:13]
    assert (paths.difference == 0).all()
    assert paths.both[1] == paths.both[4]
    assert paths.both[5] != paths.both[4]


def test_concentration_gross_and_net_are_distinct():
    trips = pd.DataFrame({"pnl": [1, 2, 3, 4, 5, 6, -11]})
    summary = concentration(trips)
    assert summary["top5"] == 20 and summary["closed"] == 7
    assert summary["gross_share"] == pytest.approx(20 / 21)
    assert summary["net_share"] == pytest.approx(2.0)
