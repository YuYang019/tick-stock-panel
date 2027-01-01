"""The replay and prospective records must never write to a personal account."""

from datetime import date, datetime, timedelta
import json
from types import SimpleNamespace

from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient
import pytest

from examples.weekly_desk.backend import validation as v, extension
from examples.weekly_desk.backend.validation_data import Session
from examples.weekly_desk.test_validation_engine import simulate, SYM


def test_renewed_is_review_only_even_after_multiple_signals():
    rows = [dict(week=0, trend=(SYM,)), dict(quote=dict(blade=True)), {}]
    rows.extend({} for _ in range(8))
    rows += [
        dict(week=1, quote=dict(close=11.0, gain13=0.66, overextended=True)),
        dict(week=2, trend=(SYM,), quote=dict(close=11.0, gain13=0.43)),
        dict(week=3, trend=(SYM,), quote=dict(close=11.0)),
    ]
    data = simulate(*rows)
    for a in data["accounts"]:
        notices = [r for r in a["events"] if r["action"] == "review"]
        if a["group"] == "C":
            assert [e["reason"] for e in notices] == ["overextended", "renewed"]
            assert all(r["qty"] == 0 and r["status"] == "watch" for r in notices)
            assert a["curve"][-1]["cash"] == a["curve"][3]["cash"]
        else:
            assert not notices


@pytest.fixture
def store(tmp_path, monkeypatch):
    day = date(2026, 3, 2)
    raw = v.raw_path(tmp_path)
    raw.mkdir(parents=True)
    (raw / "cal.parquet").write_bytes(b"calendar")
    (raw / "coverage.json").write_text('{"through":"20260306"}')
    p0 = tmp_path / "research/p0"
    p0.mkdir()
    (p0 / "current.json").write_text('{"end":"20260306"}')
    monkeypatch.setattr(
        extension,
        "calendar",
        lambda *args: [[(day - timedelta(weeks=w), None)] for w in range(48, -1, -1)],
    )

    def engine(root, cut, start, *, raw):
        return v.engine.replay(
            [
                Session(start + timedelta(days=i), None, "", (), (), lambda s: None)
                for i in range((cut - start).days + 1)
            ],
            start,
        )

    monkeypatch.setattr(v.engine, "run", engine)
    return tmp_path, datetime(2026, 3, 2, 17, tzinfo=v.ZONE)


def test_scheduler_immutable_forward_correction_and_gaps(store, monkeypatch):
    root, now = store
    v.run(root, now)
    old = v.summary(root, "forward")
    assert old["head"]["day"] == "2026-03-02"
    v.run(root, now)
    assert old == v.summary(root, "forward")
    v.run(root, now + timedelta(days=2))
    cur = v.summary(root, "forward")
    assert cur["head"]["gaps"] == ["2026-03-03"]
    assert old == v.summary(root, "forward", now.date())
    original = v.engine.run

    def corrected(*args, **kwargs):
        report = original(*args, **kwargs)
        report["accounts"][0]["curve"][0]["nav"] -= 1
        return report

    monkeypatch.setattr(v.engine, "run", corrected)
    v.run(root, now + timedelta(days=3))
    status = v.summary(root, "forward")
    assert status["error"] and status["head"] == cur["head"]
    assert not (root / "user_data").exists()
    monkeypatch.setattr(v.engine, "run", original)
    v.run(root, now + timedelta(days=3))
    assert not v.summary(root, "forward")["error"]


def test_preserve_last_success_on_write_error_and_locked_input(store, monkeypatch):
    root, now = store
    v.run(root, now)
    head = v.summary(root, "historical")["head"]
    raw = v.raw_path(root)
    (raw / "coverage.json").write_text('{"through":"20260201"}')
    v.run(root, now)
    assert v.summary(root, "historical")["error"]
    (raw / "coverage.json").write_text('{"through":"20260306"}')
    saved = v._atomic

    def failed(path, data):
        if path.name.endswith(".gz"):
            raise OSError("disk full")
        saved(path, data)

    monkeypatch.setattr(v, "_atomic", failed)
    v.run(root, now + timedelta(days=1))
    assert v.summary(root, "historical")["head"] == head
    assert v.summary(root, "historical", date(2026, 1, 1))["head"] is None
    monkeypatch.setattr(v, "_atomic", saved)
    v.run(root, now + timedelta(days=1))
    assert v.summary(root, "historical")["head"]["day"] == "2026-03-03"


def test_versioned_events_limits_and_job_coalescing(store, monkeypatch):
    root, now = store
    v.run(root, now)
    app = FastAPI()
    api = APIRouter()
    v.register(api, lambda: SimpleNamespace(data_dir=root))
    app.include_router(api)
    requests = []
    monkeypatch.setattr(
        v,
        "Thread",
        lambda **kw: SimpleNamespace(start=lambda: requests.append(kw["args"])),
    )
    monkeypatch.setattr(v, "_now", lambda: now)
    with TestClient(app) as c:
        summary = c.get("/validation").json()
        assert len(summary["accounts"]) == 3
        p = dict(group="C", kind="historical", revision=summary["head"]["revision"])
        assert c.get("/validation/events", params=p).json()["items"] == []
        assert (
            c.get("/validation/events", params=dict(p, revision="0" * 64)).status_code
            == 409
        )
        assert c.get("/validation/events", params=dict(p, slots=4)).status_code == 422
        for h in (
            {"authorization": "Bearer example"},
            {"sec-fetch-site": "cross-site"},
        ):
            assert c.post("/validation/rebuild", json={}, headers=h).status_code == 403
        assert (
            c.post("/validation/rebuild", json={"kind": "forward"}).status_code == 422
        )
        a = c.post("/validation/rebuild", json={})
        b = c.post("/validation/rebuild", json={})
        assert a.status_code == 202 and a.json() == b.json() and len(requests) == 1
        v._work(*requests[0])
        assert not c.get("/validation").json()["busy"]
    assert "user_data" not in json.dumps(summary)


def test_attempt_history_keeps_failed_run_without_private_state_and_idle_polls(store):
    from examples.weekly_desk.backend import trialbook

    root, now = store
    v.run(root, now)
    v.run(root, now)
    seen = trialbook.recent(root, None)
    assert len(seen["entries"]) == 2
    assert all(row["state"] == "published" for row in seen["entries"])
    assert not trialbook.recent(root, now.date() - timedelta(days=1))["entries"]
    (v.raw_path(root) / "cal.parquet").unlink()
    v.run(root, now + timedelta(days=1))
    entries = trialbook.recent(root, None)["entries"]
    assert len(entries) == 4
    assert all(v["state"] == "failed" and v["error"] for v in entries[:2])
    assert all("trades" not in x and "cash" not in x for x in entries)


def test_close_only_extends_prospective_observations(tmp_path, monkeypatch):
    # Opening the simple desk must not require years of paper-account history.
    calls = []
    monkeypatch.setattr(
        v, "_begin", lambda root, kind, limit, now: calls.append((kind, limit))
    )
    jobs = {}
    context = SimpleNamespace(
        data_dir=tmp_path,
        register_interval=lambda name, minutes, action: jobs.update({name: action}),
    )
    from examples.weekly_desk.backend import priority_snapshot, daily_watch

    for module in (v, priority_snapshot, daily_watch):
        monkeypatch.setattr(module, "scheduled", False)
    extension.register_scheduled_jobs(context)
    close = jobs["research.weekly-desk.validation"]
    close(now=datetime(2026, 12, 25, 15, 30))
    close(now=datetime(2026, 12, 26, 18, 0))
    assert not calls
    close(now=datetime(2026, 12, 25, 16, 20))
    assert calls == [("forward", date(2026, 12, 25))]
