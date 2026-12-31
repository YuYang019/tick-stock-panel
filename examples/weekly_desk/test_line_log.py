from datetime import datetime
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from examples.weekly_desk.backend import line_log as log

FRIDAY = "2025-06-27"
SECOND = "2025-07-04"
NEXT = "2025-07-11"
A = "300502.SZ"
B = "300308.SZ"


def view(tmp_path, day=FRIDAY):
    return SimpleNamespace(
        root=tmp_path, day=day, source="public", version=lambda: 1, stamp=1
    )


def frame(day, symbols, *, revision="one", above=True, leader=False):
    return {
        "day": day,
        "revision": revision,
        "queue_ready": True,
        "industries": [
            dict(
                name="通信",
                candidates=symbols,
                early=True,
                lasting=True,
                early_known=True,
                lasting_known=True,
                rank13=4,
                rank26=45,
            )
        ],
        "facts": {
            k: dict(
                industry="通信",
                name=k,
                above10=above,
                leader=leader,
                rank=symbols.index(k) + 1 if k in symbols else None,
                over=k == A,
                close=87.0,
                gain13=0.55 if k == A else 0.45,
                power=6,
                spread="broad" if leader else None,
            )
            for k in [A, B]
        },
    }


def stub(monkeypatch, frames):
    def data(v, count=13):
        return [x for x in frames if x["day"] <= v.day][-count:]

    monkeypatch.setattr(log.line_signals, "frames", data)
    monkeypatch.setattr(
        log.line_signals,
        "revisions",
        lambda v, count=13: {r["day"]: r["revision"] for r in data(v, count)},
    )


def test_no_future_no_writes_historical_and_retained_non_breakout(
    tmp_path, monkeypatch
):
    frames = [
        frame(FRIDAY, [A, B]),
        frame(SECOND, [B]),
        frame(NEXT, [B, A], leader=True),
    ]
    stub(monkeypatch, frames)
    first = log.read(view(tmp_path))
    assert len(first["history"]) == 1 and first["history"][0]["source"] == "rebuilt"
    now = log.read(view(tmp_path, SECOND))
    original, second = now["history"]
    assert original["groups"][0]["candidates"] == [A, B]
    assert original["facts"][A]["over"] is True
    assert second["facts"][A]["rank"] is None
    assert not any(tmp_path.iterdir())
    assert not log.read(view(tmp_path))["facts"][A]["leader"]


def test_scheduled_is_idempotent_and_corrected_quotes_never_rewrite_origin(
    tmp_path, monkeypatch
):
    frames = [frame(FRIDAY, [A, B]), frame(SECOND, [B])]
    stub(monkeypatch, frames)
    v = view(tmp_path)
    stamp = datetime.fromisoformat(FRIDAY + "T18:00:00+08:00")
    assert log.capture(v, stamp)
    (path,) = tmp_path.rglob("*.json")
    original = path.read_bytes()
    assert log.read(v)["history"][0]["source"] == "observed"
    frames[0] = frame(FRIDAY, [B], revision="two")
    log.capture(v, stamp)
    assert path.read_bytes() == original
    replay = log.read(view(tmp_path, SECOND))
    assert replay["history"][0]["source"] == "revised"
    assert replay["history"][0]["groups"][0]["candidates"] == [A, B]
    assert replay["history"][1]["source"] == "rebuilt"
    assert replay["facts"][A]["rank"] is None
    assert len(log.read(v)["history"]) == 1
    assert set(original.decode().split()).isdisjoint({"holdings", "account"})


def test_invalid_or_late_data_never_fabricate_live_week(tmp_path, monkeypatch):
    frames = [frame(FRIDAY, [A])]
    stub(monkeypatch, frames)
    v = view(tmp_path)
    assert not log.capture(v, datetime.fromisoformat(NEXT + "T17:30:00+08:00"))
    frames[0]["queue_ready"] = False
    assert not log.capture(v, datetime.fromisoformat(FRIDAY + "T18:00:00+08:00"))
    assert not list(tmp_path.rglob("*.json"))
    v.version = lambda: 2
    with pytest.raises(HTTPException) as changed:
        log.read(v)
    assert changed.value.status_code == 409


def test_missing_and_first_prices_do_not_fake_events(tmp_path, monkeypatch):
    frames = [
        frame(FRIDAY, [A, B]),
        frame(SECOND, [], leader=True, above=False),
        frame(NEXT, [A], leader=True),
    ]
    del frames[1]["facts"][B]
    stub(monkeypatch, frames)
    second = log.read(view(tmp_path, SECOND))
    assert second["events"][A]["kind"] == "risk"
    assert second["events"][B]["kind"] == "missing"
    assert log.read(view(tmp_path, NEXT))["events"].get(B, {}).get("kind") != "leader"


def test_scheduled_job_is_downstream_and_independent_of_private_visits(
    tmp_path, monkeypatch
):
    from examples.weekly_desk.backend import agent, reading_lab, priority_snapshot as ps

    from examples.weekly_desk.backend import supply

    root = tmp_path / "research/p0"
    root.mkdir(parents=True)
    (root / "current.json").write_text("{}")
    v = view(tmp_path)
    monkeypatch.setattr(agent, "View", lambda *a: v)
    monkeypatch.setattr(ps, "read", lambda *a, **kwargs: {"day": FRIDAY})
    stub(monkeypatch, [frame(FRIDAY, [B, A])])
    stamp = datetime.fromisoformat(FRIDAY + "T18:00:00+08:00")

    def fail(*args):
        raise OSError("locked")

    called = []
    monkeypatch.setattr(
        supply, "capture", lambda frame, now: called.append((frame, now))
    )
    monkeypatch.setattr(reading_lab, "capture", fail)
    assert ps.run(tmp_path, stamp) == FRIDAY
    assert log.read(v)["recorded"]
    original = log.read(v)["history"]
    monkeypatch.setattr(log, "capture", fail)
    assert ps.run(tmp_path, stamp) == FRIDAY
    assert log.read(v)["history"] == original
    assert called == [(v, stamp), (v, stamp)]


def test_internal_routes_guard_origin_and_hide_input_failures(tmp_path, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from examples.weekly_desk.backend import agent, market_cycle

    v = view(tmp_path)
    v.reply = lambda **kw: dict(meta={"day": v.day, "source_id": v.source}, **kw)
    monkeypatch.setattr(agent, "View", lambda *args: v)
    monkeypatch.setattr(market_cycle, "read", lambda v: dict(day=v.day, state="up"))
    stub(monkeypatch, [frame(FRIDAY, [A, B])])
    app = FastAPI()
    agent.register(app, lambda: SimpleNamespace(data_dir=tmp_path))
    client = TestClient(app)
    for key in ("market-cycle", "mainline-tracking"):
        assert "/" + key not in app.openapi()["paths"]
        assert client.get("/" + key + "?source_id=obsolete").status_code == 409
    assert client.get("/market-cycle").json()["cycle"]["state"] == "up"
    good = client.get("/mainline-tracking?source_id=public")
    assert good.status_code == 200
    assert good.json()["lines"]["facts"][A]["over"]
    assert "no-store" in good.headers["cache-control"]

    def fail(*a):
        raise ValueError("unclean details")

    monkeypatch.setattr(log, "read", fail)
    error = client.get("/mainline-tracking")
    assert error.status_code == 422 and "unclean" not in error.text
    assert client.get("/market-cycle").status_code == 200


def test_corrected_signal_and_trajectory_match_while_original_survives(
    tmp_path, monkeypatch
):
    before = frame(FRIDAY, [A, B], leader=True)
    frames = [before, frame(SECOND, [A], leader=True)]
    stub(monkeypatch, frames)
    v = view(tmp_path)
    assert log.capture(v, datetime.fromisoformat(FRIDAY + "T18:00:00+08:00"))
    # A refreshed monthly source alone need not have changed this observation.
    frames[0] = frame(FRIDAY, [A, B], revision="refreshed", leader=True)
    assert log.read(v)["history"][0]["source"] == "observed"
    frames[0] = frame(FRIDAY, [B], revision="correction", leader=False)
    revised = log.read(view(tmp_path, SECOND))
    old, new = revised["history"]
    assert old["source"] == "revised"
    assert old["groups"][0]["candidates"] == [A, B]
    assert old["origin_facts"][A]["leader"] is True
    assert old["origin_facts"][A]["rank"] == 1
    assert old["facts"][A]["leader"] is False
    assert old["facts"][A]["rank"] is None
    assert new["facts"][A]["leader"] is True
    assert revised["events"][A]["kind"] == "leader"
    del frames[0]["facts"][A]
    frames[0]["revision"] = "missing-prior"
    revised = log.read(view(tmp_path, SECOND))
    assert A not in revised["events"]
    assert A not in revised["history"][0]["facts"]
    assert A in revised["history"][0]["origin_facts"]
    # A frozen observation older than the rolling calculation has no recent facts.
    frames.pop(0)
    old = log.read(view(tmp_path, SECOND))["history"][0]
    assert not old["recent"] and old["origin_facts"][A]["leader"] and not old["facts"]


def test_read_rechecks_newly_sealed_and_removed_origins(tmp_path, monkeypatch):
    v = view(tmp_path)
    frames = [frame(FRIDAY, [A])]
    stub(monkeypatch, frames)
    call = log.line_signals.frames
    stamp = datetime.fromisoformat(FRIDAY + "T18:00:00+08:00")

    def during_scan(v, count):
        if count == log.WINDOW:
            assert log.capture(v, stamp)
        return call(v, count)

    monkeypatch.setattr(log.line_signals, "frames", during_scan)
    assert log.read(v)["recorded"]
    monkeypatch.setattr(log.line_signals, "frames", call)
    path = next(tmp_path.rglob("*.json"))
    path.unlink()
    assert not log.read(v)["recorded"]


def test_corrupt_or_incomplete_saved_data_is_not_replaced(tmp_path, monkeypatch):
    v = view(tmp_path)
    stub(monkeypatch, [frame(FRIDAY, [A])])
    stamp = datetime.fromisoformat(FRIDAY + "T18:00:00+08:00")
    assert log.capture(v, stamp)
    path = next(tmp_path.rglob("*.json"))
    path.write_text("incomplete")
    assert log.read(v)["invalid"] == 1 and not log.read(v)["recorded"]
    assert not log.capture(v, stamp)
    assert path.read_text() == "incomplete"
    # Even a valid outer checksum cannot supply missing industry facts.
    log.journal.publish(
        path,
        dict(
            version=log.VERSION,
            day=FRIDAY,
            revision=FRIDAY,
            created_at=stamp.isoformat(),
            input_id="prev",
            groups=[dict(name="通信", candidates=[A])],
            facts={},
        ),
    )
    data = log.read(v)
    assert data["invalid"] == 1 and data["history"][0]["source"] == "rebuilt"


def test_earlier_leadership_reasons_keep_the_actual_strong_week_count(
    tmp_path, monkeypatch
):
    first = frame(FRIDAY, [A, B])
    first["facts"][A]["power"] = 5
    now = frame(SECOND, [B], leader=True)
    stub(monkeypatch, [first, now])
    result = log.read(view(tmp_path, SECOND))
    initial = result["history"][0]
    assert initial["facts"][A]["power"] == 5
    assert initial["origin_facts"][A]["power"] == 5
