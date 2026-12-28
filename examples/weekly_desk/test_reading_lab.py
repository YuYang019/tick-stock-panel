from datetime import date, timedelta
import json

import numpy as np

from .backend import continuity, reading_lab as lab, priority_snapshot as ps


def sample(i, *, recorded=True):
    names = [f"{n:06d}.SZ" for n in range(72)]
    return dict(
        version=ps.VERSION,
        revision=f"input-{i}",
        source_id=f"source-{i}",
        ranks={k: j + 1 for j, k in enumerate(names)},
        selected=tuple(names[:10]),
        leaders=(names[24], names[31], names[42]),
        alerts=(names[8], names[31]),
        recorded=recorded,
    )


def keys(days=9):
    return [str(date(2026, 12, 25) + timedelta(weeks=n)) for n in range(days)]


def test_shadow_keeps_top_five_and_prioritizes_alerts_within_leaders():
    snap = sample(0)
    original = snap["selected"]
    seen = set(original)
    chosen = lab.select(snap, seen)
    assert chosen[:5] == list(original[:5])
    assert chosen[5:8] == ["000031.SZ", "000024.SZ", "000042.SZ"]
    assert not set(chosen[5:]) & seen
    assert original == snap["selected"]


def test_order_compares_on_equal_fresh_budget_and_keeps_gaps(tmp_path):
    days = keys()
    archive = {d: sample(i) for i, d in enumerate(days)}
    for i, d in enumerate(days):
        syms = list(archive[d]["ranks"])
        archive[d]["selected"] = tuple(syms[:5] + syms[6 + i * 5 : 11 + i * 5])
    v = lab.choices(tmp_path, archive, days[-1])
    assert len(v["boards"]["S10"]) == 10
    assert v["fresh"]["S1"] == []
    assert len(v["fresh"]["S10"]) == 3
    assert v["boards"]["S0"] == list(archive[days[-1]]["selected"])
    g = dict(archive)
    g[days[-2]] = None
    missing = lab.choices(tmp_path, g, days[-1])
    assert "S10" not in missing["boards"] and missing["fresh"] == {}
    g[days[-2]] = {**archive[days[-2]], "version": "priority-2"}
    assert "S10" not in lab.choices(tmp_path, g, days[-1])["boards"]
    assert not list(tmp_path.iterdir())


def test_record_is_separate_idempotent_and_newer_data_does_not_rewrite_it(tmp_path):
    days = keys()
    now = days[-1] + "T17:00:00+08:00"
    archive = {d: sample(i) for i, d in enumerate(days)}
    early = lab.choices(tmp_path, archive, days[-1])
    assert early["source"] == "replay"
    rec = lab.freeze(tmp_path, archive, days[-1], now)
    assert rec["source"] == "observed"
    files = list(tmp_path.rglob("*.json"))
    assert len(files) == 1
    snapshot = files[0].read_bytes()
    later = days[-1] + "T18:00:00+08:00"
    assert lab.freeze(tmp_path, archive, days[-1], later) == rec
    assert files[0].read_bytes() == snapshot
    assert lab.choices(tmp_path, archive, days[-1]) == rec
    revised = dict(archive)
    revised[days[-1]] = dict(archive[days[-1]], revision="repaired")
    back = lab.freeze(tmp_path, revised, days[-1], "2027-07-02T17:00:00+08:00")
    assert back["source"] == "replay" and len(list(tmp_path.rglob("*.json"))) == 2
    assert files[0].read_bytes() == snapshot
    corrupted = json.loads(snapshot)
    corrupted["frame"]["sample"]["boards"]["S10"] = []
    files[0].write_text(json.dumps(corrupted))
    assert lab.choices(tmp_path, archive, days[-1])["source"] == "replay"


def test_lower_limit_first_wins_over_later_rebound_and_missing_is_unknown():
    days = keys(4)
    p = np.array(
        [[10, 10, 10, 10], [8, 15, 10, 15], [15, 8, 11, np.nan], [12, 9, 10, 14]]
    )
    rows = continuity.outcomes(days, p, {k: j for j, k in enumerate("ABCD")}, {})
    assert [rows[k]["verdict"] for k in "ABCD"] == ["loss", "win", "neither", "missing"]
    assert rows["A"]["dip"] == days[1] and rows["A"]["hit"] == days[2]
    assert rows["B"]["dip"] == days[2] and rows["B"]["hit"] == days[1]
    assert rows["D"]["dip"] is None and rows["D"]["hit"] is None


def test_origin_close_is_not_a_fill_and_last_week_stays_pending():
    from types import SimpleNamespace
    from .backend import validation_data as vd

    days = keys(3)

    def quote(k):
        return vd.Quote(
            k, 10, 11 if k == "B" else 10, 1, 11, 9, 1e7, suspended=k == "C"
        )

    def frame(day, trends, market="up", weekly=1):
        return SimpleNamespace(
            day=day, week=weekly, trend=trends, state=market, quote=quote
        )

    tape = [
        frame(days[0], ["A", "B", "C", "Z"]),
        frame(str(date.fromisoformat(days[0]) + timedelta(days=3)), [], "", None),
        frame(days[1], ["A", "D"], "down"),
        frame(days[2], ["D", "A"]),
        frame("2030-01-01", []),
    ]
    result = lab.active_dates(days, tape, set("ABCD"))
    seen = result["signals"]
    assert list(seen) == list("ABCD")
    assert seen["A"]["day"] == days[0] and seen["A"]["status"] == "open"
    assert seen["B"]["status"] == "limit_up"
    assert seen["C"]["status"] == "suspension"
    assert seen["D"]["status"] == "pending" and seen["D"]["next_day"] is None


def test_returns_cannot_move_the_frozen_comparator(tmp_path):
    # Reading a later historical cohort never puts a future high into the earlier score.
    days = keys(12)
    archive = {d: sample(i) for i, d in enumerate(days)}
    original = lab.choices(tmp_path, archive, days[8])
    for d in days[9:]:
        archive[d] = {"version": "bad"}
    assert lab.choices(tmp_path, archive, days[8]) == original


def test_frozen_results_are_unavailable_before_cutoff_and_not_a_score(
    monkeypatch, tmp_path
):
    from types import SimpleNamespace
    from .backend import trialbook

    monkeypatch.setattr(trialbook, "progress", lambda view: None)
    view = SimpleNamespace(
        day="2026-12-11", root=tmp_path, reply=lambda **kwargs: kwargs
    )
    assert trialbook.report(view, None)["study"] is None
    view.day = "2026-12-18"
    study = trialbook.report(view, None)["study"]
    assert len(study["rows"]) == 29
    assert all(r["adjusted"] > 0.05 and r["end"] <= view.day for r in study["rows"])
    assert {r["id"] for r in study["rows"] if r["verdict"] == "并行观察"} == {"S10"}


def test_forward_counts_only_after_full_horizon_and_only_first_boundary():
    from .backend import trialbook

    days = keys(15)
    signals = dict(
        fresh=dict(S0=["A"], S10=["B"]), boards=dict(S0=["A", "C"], S10=["B", "C"])
    )
    prices = np.full((15, 3), 10.0)
    prices[1] = [8, 15, np.nan]
    prices[2] = [15, 8, 10]
    rows = trialbook.tally(
        prices, {"A": 0, "B": 1, "C": 2}, days, [(0, signals), (2, signals)]
    )
    assert len(rows) == 1 and rows[0]["due"] == days[13]
    groups = rows[0]["groups"]
    assert groups["3"] == dict(n=1, added=1, wins=1, losses=-1, missing=0)
    assert groups["10"] == dict(n=2, added=1, wins=1, losses=-1, missing=2)
    assert not trialbook.tally(
        prices[:13], {"A": 0, "B": 1, "C": 2}, days[:13], [(0, signals)]
    )


def test_live_and_reconstructed_samples_cannot_mix(tmp_path, monkeypatch):
    from .backend import trialbook
    from types import SimpleNamespace

    days = keys(11)
    frames = {d: sample(i) for i, d in enumerate(days)}
    view = SimpleNamespace(
        root=tmp_path,
        cut=date.fromisoformat(days[-1]),
        day=days[-1],
        stocks={k: {"name": k} for k in sample(0)["ranks"]},
    )
    lab.freeze(tmp_path, frames, days[-3], days[-3] + "T17:00:00+08:00")
    # A job that ran late must remain historical even if a list was available.
    lab.freeze(tmp_path, frames, days[-2], days[-1] + "T18:00:00+08:00")
    monkeypatch.setattr(lab.lifecycle, "archive", lambda v, n: frames)
    monkeypatch.setattr(
        trialbook.extension,
        "calendar",
        lambda *a, **kw: [[(date.fromisoformat(d), None)] for d in days],
    )
    result = trialbook.progress(view)
    assert result["observed"] == 1 and result["pending"] == 1
    assert result["current"]["source"] == "replay"
    frames[days[-3]]["revision"] = "source-correction"
    assert trialbook.progress(view)["observed"] == 0


def test_sufficient_recent_rows_but_earlier_gap_is_replay_only(tmp_path):
    # Nine recent frames are enough to compute a provisional three-seat
    # comparison, but a gap earlier in the same year can still change it.
    days = keys(13)
    history = {d: sample(i) for i, d in enumerate(days)}
    history[days[3]] = None
    at = days[-1] + "T17:05:00+08:00"
    short = lab.freeze(tmp_path, history, days[-1], at)
    assert "S10" in short["fresh"]
    assert not short["history_complete"] and short["covered"] == 9
    assert short["source"] == "replay"
    history[days[3]] = sample(3)
    filled = lab.freeze(tmp_path, history, days[-1], days[-1] + "T17:20:00+08:00")
    assert filled["source"] == "observed" and filled["history_complete"]
