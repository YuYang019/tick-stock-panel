"""Boundaries between market evidence, user observations and account replay."""

from types import SimpleNamespace
from datetime import date, timedelta
import numpy as np
import pytest
from examples.weekly_desk.backend import (
    lifecycle as life,
    risk,
    validation,
    validation_engine as engine,
)
from examples.weekly_desk.backend.validation_data import Quote, Session


def test_twenty_uses_present_and_preceding_nineteen_closes():
    c = np.arange(1.0, 51.0)[:, None]
    now, prior = life.structure(c)
    assert now[0] == 40.5 and prior[0] == 36.5
    assert life.pressure(
        dict(close=50.0, raw_close=100.0, ma20=40.0), 500, 200000
    ) == pytest.approx(
        dict(line=40.0, raw_line=80.0, below=False, loss=10000.0, weight=0.05)
    )
    assert (
        life.pressure(dict(close=50.0, raw_close=100.0, ma20=40.0), 500, None)["weight"]
        is None
    )
    assert life.pressure(dict(close=35.0, raw_close=100.0, ma20=40.0), 500, None)[
        "below"
    ]
    c[-8] = np.nan
    assert life.number(life.structure(c)[0][0]) is None
    assert life.pressure(dict(close=10.0, raw_close=10.0), 100, 2000) is None


def test_sparse_signals_ignore_later_quotes_and_suspension():
    c = np.tile(np.arange(67.0, 150.0)[:, None], (1, 3))
    c[-4:, 0] = [118, 117, 159, 155]

    def project(c):
        n = len(c)
        active = np.ones_like(c, bool)
        active[:, 2] = False
        return life.events(
            c,
            c,
            c * 10,
            active,
            np.full_like(c, 95),
            ["up"] * n,
            risk.aligned_mean(c, 10),
            risk.aligned_mean(c, 30),
            np.zeros_like(active),
        )

    a = project(c)
    assert a["lost10"][-4, 0] and a["lost20"][-4, 0] and a["recover"][-2, 0]
    assert not a["trend"][:, 2].any()
    b = project(c[:-1])
    c[-1] = 1e6
    z = project(c)
    for k in a:
        assert np.array_equal(a[k][40:-1], b[k][40:])
        assert np.array_equal(a[k][40:-1], z[k][40:-1])


def test_repeat_switch_never_drops_existing_alerts_or_changes_ranks():
    original = list("abcdefghij")
    rows = [dict(symbol=s, alert=s >= "f") for s in original + list("klm")]
    fresh = life.rotate(rows, original, set("bdek"))
    assert fresh["selected"] == list("abcmlfghij")
    assert original == list("abcdefghij")
    assert life.rotate(rows, original, [])["changes"] == []
    assert life.rotate(rows[:10], original, set(original))["selected"] == original


def test_verified_prior_membership_is_reused_without_positions_or_returns(tmp_path):
    day = "2026-11-27"
    current = dict(day="2026-12-04", previous_day=day)
    path = tmp_path / "week.json"
    codes = ["600011.SH", "600012.SH"]
    data = dict(
        revision="signed",
        source_id="nov",
        version=life.priority.VERSION,
        day=day,
        selected=codes[::-1],
        rows=[
            dict(symbol=k, rank=i, alert=False, score=85, future=0.9, private=True)
            for i, k in enumerate(codes, 1)
        ],
    )
    life.priority.publish(path, data)
    prior = life.compact(str(path), "signed", 1, day)
    membership = life._previous_picks(current, {day: prior})
    assert membership["selected"] == codes[::-1]
    assert membership["items"] == [
        dict(symbol=codes[1], rank=2),
        dict(symbol=codes[0], rank=1),
    ]
    assert membership["source_id"] == "nov"
    assert membership["revision"] == "signed"
    assert life.compact(str(path), "changed", 1, day) is None
    for invalid in (
        None,
        dict(prior, version="priority-2"),
        dict(prior, source_id=None),
        dict(prior, ranks={}),
    ):
        assert life._previous_picks(current, {day: invalid}) is None
    assert life._previous_picks(current, {}) is None
    assert life._previous_picks(dict(current, day=day), {day: prior}) is None


def test_unknown_history_is_not_a_rejection(monkeypatch):
    from examples.weekly_desk.backend import waves

    dates = [str(date(2025, 1, 3) + timedelta(weeks=i)) for i in range(95)]
    view = SimpleNamespace(day=dates[-1], source="test", stock=lambda k: True)
    frame = dict(
        ends=dates,
        regimes=["up"] * 95,
        rows={"600001.SH": dict(events={"alert": [52]}, ma20=15, ma20_prior=12)},
    )
    monkeypatch.setattr(waves, "projection", lambda v: frame)
    monkeypatch.setattr(
        life,
        "archive",
        lambda v, n: {dates[-1]: dict(ranks={"600001.SH": 35}, selected=[])},
    )
    result = life.profile(view, "600001.SH")
    assert len(result["weeks"]) == 52 and result["archive_weeks"] == 1
    assert result["weeks"][-1]["events"] == ["top100"]
    assert (
        result["weeks"][9]["events"] == ["alert"] and not result["weeks"][9]["archived"]
    )


def test_cash_conservation_and_cycle_isolation():
    start = date(2025, 1, 3)

    def trial(cycle):
        sessions = []
        s = "600001.SH"
        for i in range(7):
            q = Quote(
                s,
                10 if i != 1 else 13,
                10,
                1,
                15,
                6,
                1e9,
                ma10=11 if i == 2 else 9,
                ma20=11 if i >= 5 else 8,
                ma24=11 if i >= 4 else 9,
                recovered=i == 3,
            )
            sessions.append(
                Session(
                    start + timedelta(days=i),
                    i,
                    "transition" if cycle else "up",
                    (s,) if i == 0 and not cycle else (),
                    (s,) if i == 0 and cycle else (),
                    lambda k, q=q: q,
                )
            )
        report = engine.replay(sessions, start)
        validation._check(report)
        assert len(validation.compare_paths(report, 2)) == 5
        return {r["variant"]: r for r in report["comparisons"] if r["slots"] == 2}

    arms = trial(False)
    assert arms["twenty"]["trades"][0]["reason"] == "ma20"
    assert arms["half20"]["halves"] == 1
    assert arms["recover13"]["opened"] == 1 and arms["recover13"]["closed"] == 1
    assert arms["recover13"]["trades"][1]["entry"] == "reentry"
    for row in trial(True).values():
        assert row["trades"][0]["reason"] == "ma24" and row["halves"] == 0


def test_following_purchase_comes_from_same_account_and_same_symbol():
    from examples.weekly_desk.backend.attribution import annotate_cycles

    closed = [
        dict(symbol="600000.SH", start="2025-01-03", exit="2025-02-14"),
        dict(symbol="600001.SH", start="2025-02-21", exit="2025-02-28"),
        dict(symbol="600000.SH", start="2025-03-14", exit="2025-03-21"),
    ]
    annotate_cycles(closed, {"600000.SH": dict(start="2025-04-11")})
    assert closed[0]["next_entry"] == "2025-03-14"
    assert closed[0]["next_exit"] == "2025-03-21"
    assert "next_entry" not in closed[1]
    assert closed[2]["next_entry"] == "2025-04-11" and closed[2]["next_exit"] is None


def test_historical_reason_does_not_expose_later_fill_or_personal_balance():
    day = "2025-07-04"
    a = dict(
        group="A",
        slots=2,
        curve=[dict(day=day, count=2, cash=1000, paused=False)],
        trades=[dict(symbol="600001.SH", buy="2025-07-07", exit=None)],
        events=[
            dict(day="2025-07-07", symbol="600001.SH", status="filled", action="buy")
        ],
    )
    assert life.holding_path({"accounts": [a]}, "600001.SH", [day], 2) == [
        dict(day=day, count=2, slots=2, reason="full")
    ]
    assert life.holding_path(None, "600001.SH", [day], 2) == []


def test_monday_fill_is_visible_only_in_its_own_completed_week():
    code = "600001.SH"
    days = ["2025-07-04", "2025-07-11"]
    account = dict(
        group="A",
        slots=2,
        curve=[dict(day=d, count=i, cash=1000, paused=False) for i, d in enumerate(days)],
        trades=[dict(symbol=code, buy="2025-07-07", exit=None)],
        events=[
            dict(day="2025-07-07", symbol=code, status="filled", action="buy", qty=100),
            dict(day="2025-07-14", symbol=code, status="filled", action="exit"),
        ],
    )
    first, last = life.holding_path({"accounts": [account]}, code, days, 2)
    assert "orders" not in first
    assert last["reason"] == "owned"
    assert last["orders"] == [dict(day="2025-07-07", status="filled", action="buy")]
