"""Known-as-of checks for supply observations and paper accounts."""

from datetime import timedelta
from dataclasses import replace

import numpy as np
import pytest

from examples.weekly_desk.backend import supply_signals as sig
from examples.weekly_desk.backend import supply
from examples.weekly_desk.backend import validation_engine as sim
from examples.weekly_desk.test_validation_engine import SYM, START, tape


def test_peers_exclude_stock_and_sparse_members():
    g = np.ones(12, dtype=int)
    g[-1] = 0
    a = sig.other_medians(g, np.arange(12, dtype=float))
    assert a[0] == 5.5 and a[10] == 4.5 and np.isnan(a[11])
    g[0] = 0
    assert np.isnan(sig.other_medians(g, np.arange(12, dtype=float))).all()


def test_recent_response_needs_both_directions_and_complete_amount():
    r = np.array([0.03, -0.01] * 20)[:, None]
    a = np.ones_like(r)
    p = np.array([0.02, -0.02] * 20)[:, None]
    x = sig.response(r, p, a)
    assert x["dual"][0] and x["impact"][0]
    assert x["won_down"][0] == x["up"][0] == 10
    a[0] = np.nan
    p[-1] = np.nan
    x = sig.response(r, p, a)
    assert not x["peer_ok"][0] and not x["impact_ok"][0]
    assert not sig.response(r, abs(r), a)["peer_ok"][0]


def test_failed_high_freezes_both_edges_until_resolution():
    c = np.full((40, 2), 10.0)
    c[26:] = 15
    hi = c + 0.5
    lo = c - 1
    hi[26:30] = np.arange(16, 20)[:, None]
    lo[27] = 14.7
    c[28] = 14.4
    c[29] = [13.8, 16.3]
    ok = np.ones_like(c, dtype=bool)
    x = sig.disputes(c, hi, lo, ok)
    # First eligible week must close BELOW the prior barrier.
    assert x["origin"][27, 0] and x["repeat"][28, 0]
    assert x["ref"][28, 0] == 27
    assert x["broken"][28, 0]
    assert x["broken"][28, 1]
    lo[27] = 14
    c[29, 1] = 17.1
    y = sig.disputes(c, hi, lo, ok)
    assert not y["broken"][28].any()
    assert y["broken"][29, 0] and y["relief"][29, 1]
    assert not y["origin"][29].any()
    ok[28, 0] = False
    z = sig.disputes(c, hi, lo, ok)
    assert z["cancel"][28, 0] and not z["broken"][29, 0]
    assert np.array_equal(
        sig.disputes(c[:29], hi[:29], lo[:29], ok[:29])["repeat"], z["repeat"][:29]
    )


def test_pre_is_not_fresh_and_rotation_does_not_reselect():
    c = np.full((40, 12), 10.0)
    c[-1, 0] = 12
    c[-1, 1] = 11
    h = np.full_like(c, 11.2)
    valid = np.ones_like(c, dtype=bool)
    z = sig.stages(c, h, valid)
    assert z["pre"][-1, 1] and not z["pre"][-1, 0]
    assert z["fresh"][-1, 0] and not z["fresh"][-1, 1]
    c[-4, 1] = 11.5
    assert not sig.stages(c, h, valid)["pre"][-1, 1]
    prev = [["A"], [], [], []]
    assert supply.pick(["A", "B"], prev) == ["B"]
    assert supply.pick(["A", "B"], prev + [[]]) == ["A", "B"]


def test_shadow_never_changes_base_and_trims_only_on_next_open():
    ticks = list(tape(dict(week=1), {}, dict(week=2), {}, dict(week=3), {}))
    ticks[0] = replace(ticks[0], expanded=(SYM,))
    for j in (2, 4):
        q = ticks[j].quote(SYM)
        ticks[j] = replace(ticks[j], quote=lambda k, q=q: replace(q, repeated=True))
    out = sim.replay(ticks, START)
    assert not out["accounts"][0]["events"]

    def pick(key):
        return next(
            x for x in out["parallel"] if x["variant"] == key and x["slots"] == 2
        )

    assert pick("tight")["opened"] == 1
    assert not pick("repeat")["events"]
    ticks[0] = replace(ticks[0], trend=(SYM,))
    out = sim.replay(ticks, START)
    assert pick("repeat")["halves"] == 1
    assert not out["accounts"][0]["halves"]
    sale = next(
        q
        for q in pick("repeat")["events"]
        if q["status"] == "filled" and q["action"] == "half"
    )
    assert sale["signal"] == str(START + timedelta(days=2)) and sale["day"] == str(
        START + timedelta(days=3)
    )
    out = sim.replay(ticks, START, parallel_start=ticks[1].day)
    assert all(
        not r["events"] and r["curve"][0]["day"] == str(ticks[1].day)
        for r in out["parallel"]
    )
    assert out["accounts"][0]["opened"] == 1


def test_role_snapshots_do_not_promote_replacements():
    c = np.ones((35, 16)) * 10
    c[-14:-4, :3] = 12
    c[-5, :3] = 15
    c[-1, :3] = [8, 17, 16]
    c[-1, 3:5] = 15
    tags = np.ones_like(c, dtype=int)
    tags[-1, 2] = 2
    candidates = np.zeros_like(c, dtype=bool)
    candidates[-2, :6] = True
    result = sig.roles(c, tags, candidates, [str(i) for i in range(16)], 34, 1)
    assert result["old_count"] == 3 and result["front"] == dict(n=2, yes=1)
    assert result["new"] == dict(n=3, yes=2)
    assert result["added"] == ["3", "4"]
    assert result["others"]["n"] == 10 and result["original"][2]["held"] is None


def test_cash_late_confirmations_cannot_change_disputed_week():
    from examples.weekly_desk.backend import validation

    rows = list(tape(dict(week=1, trend=(SYM,)), {}, dict(week=2), {}))
    base = sim.replay(rows, START)
    validation._check(base)
    old = {
        k: v
        for k, v in base.items()
        if not k.startswith("parallel") and k != "opportunities"
    }
    assert validation._consistent(old, base)
    q = rows[2].quote(SYM)
    rows[2] = replace(rows[2], quote=lambda s: replace(q, repeated=True))
    assert not validation._consistent(base, sim.replay(rows, START))
    with pytest.raises(ValueError):
        validation._check(dict(base, parallel=base["parallel"][:-1]))


def test_schedule_does_not_backfill_or_replace_on_read(tmp_path, monkeypatch):
    from datetime import datetime
    from types import SimpleNamespace

    day = "2026-12-25"
    view = SimpleNamespace(root=tmp_path, day=day, source="revision", stocks={SYM: {}})
    now = datetime.fromisoformat(day + "T18:00:00+08:00")
    original = dict(
        revision="v1",
        coverage=1,
        picks={k: [SYM] for k in supply.MODES},
        facts={SYM: {"gap": -0.01}},
    )
    monkeypatch.setattr(supply, "_data", lambda v: original)
    path = supply._file(tmp_path, day)
    assert not supply.capture(view, now + timedelta(weeks=1))
    assert not path.exists()
    assert supply.capture(view, now + timedelta(days=1))
    assert supply._prior(tmp_path, day, now.date()) is None
    before = path.read_bytes()
    original["facts"][SYM]["gap"] = -0.08
    assert supply.capture(view, now + timedelta(days=2))
    assert path.read_bytes() == before
    assert (
        supply._prior(tmp_path, day, now.date() + timedelta(days=2))["facts"][SYM][
            "gap"
        ]
        == -0.01
    )
    path.write_bytes(b"corrupt")
    with pytest.raises(ValueError):
        supply.capture(view, now + timedelta(days=3))
    assert path.read_bytes() == b"corrupt"


def test_wait_confirm_expire_and_gap_are_distinct():
    from types import SimpleNamespace

    dates = ["w0", "w1", "w2", "w3", "w4"]
    m = SimpleNamespace(
        days=dates,
        close=np.full((5, 3), 12.0),
        active=np.ones((5, 3), bool),
        stages={"fresh": np.zeros((5, 3), bool)},
    )
    m.active[2, 2] = False
    m.stages["fresh"][3, [0, 2]] = True
    batch = [
        dict(
            day="w0",
            picks={"pre": ["x", "y", "z"], "dual": ["x"]},
            source="saved",
            facts={"x": dict(gap=-0.01)},
        )
    ]
    where = {"x": 0, "y": 1, "z": 2}
    rows = supply._track(m, batch, where)
    assert [r["status"] for r in rows] == ["confirmed", "expired", "missing"]
    assert rows[0]["original"]["gap"] == -0.01 and rows[0]["views"] == ["pre", "dual"]
    m.days = dates[:2]
    assert all(
        x["status"] == "waiting" and not x["confirmed"]
        for x in supply._track(m, batch, where)
    )


def test_actual_announcements_only(tmp_path):
    import json
    from datetime import date
    from hashlib import sha256
    import polars as pl
    from examples.weekly_desk.backend import supply_reports as sr

    path = tmp_path / "research/p0"
    (path / "objects").mkdir(parents=True)

    def write(dates):
        df = pl.DataFrame(
            dict(
                ts_code=[SYM] * len(dates),
                end_date=["20250930"] * len(dates),
                actual_date=dates,
            )
        )
        tmp = tmp_path / "raw"
        df.write_parquet(tmp)
        digest = sha256(tmp.read_bytes()).hexdigest()
        tmp.replace(path / "objects" / (digest + ".parquet"))
        (path / "current.json").write_text(
            json.dumps(dict(files={"disclosure_date/20250930": {"sha256": digest}}))
        )

    write([None, "20251020", "20251020", "20261031"])
    assert sr._announcement(tmp_path, SYM, date(2025, 10, 19)) is None
    assert sr._announcement(tmp_path, SYM, date(2025, 10, 20)) == (
        date(2025, 10, 20),
        "2025-09-30",
    )
    write(["20251020", "20251021"])
    with pytest.raises(ValueError):
        sr._announcement(tmp_path, SYM, date(2025, 10, 23))


def test_disclosure_gap_is_not_a_flat_return():
    from examples.weekly_desk.backend import supply_reports as sr

    prices = {str(i): [100, 101, 100, 102] for i in range(10)}
    prices[SYM] = [100, 99, 104, 110]
    assert sr._point(prices, SYM, 3, START)["relative"] == pytest.approx(0.08)
    assert sr._point(prices, SYM, 5, None)["state"] == "pending"
    prices["0"][1] = None
    assert sr._point(prices, SYM, 3, START)["relative"] is None
    prices[SYM][2] = None
    assert sr._point(prices, SYM, 3, START)["state"] == "missing"


def test_attribution_distinguishes_no_signal_from_no_fill():
    from examples.weekly_desk.backend import supply_review

    rows = list(tape(dict(week=1, trend=(SYM,)), {}, dict(week=2), {}))

    def reason(frames):
        replay = sim.replay(frames, START)
        return supply_review.explain(replay, str(START), SYM, 2)["reason"]

    assert reason(rows) == "filled"
    quote = rows[1].quote(SYM)
    rows[1] = replace(rows[1], quote=lambda s: replace(quote, suspended=True))
    assert reason(rows) == "rejected"
    rows[0] = replace(rows[0], trend=(), over=(SYM,))
    assert reason(rows) == "over"
    rows[0] = replace(rows[0], over=())
    assert reason(rows) == "criteria"
    rows[0] = replace(rows[0], state="down")
    assert reason(rows) == "market"


def test_opportunity_changes_reconcile_to_equity_and_preserve_missing_winners():
    from examples.weekly_desk.backend import supply_review

    def trade(code, amount):
        return dict(symbol=code, signal=str(START), pnl=amount, name=code)

    original = dict(
        variant="reference", slots=2, nav=120, trades=[trade("a", 15), trade("b", 5)]
    )
    branch = dict(
        variant="tight", slots=2, nav=112, trades=[trade("b", 9), trade("c", 3)]
    )
    result = supply_review.compare([original, branch], 2)[0]
    assert {r["kind"]: r["diff"] for r in result["rows"]} == {
        "extra": 3,
        "absent": -15,
        "changed": 4,
    }
    with pytest.raises(ValueError):
        supply_review.compare([original, dict(branch, nav=114)], 2)
