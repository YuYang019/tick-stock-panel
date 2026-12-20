"""The public reading list is ranked before pagination and any private filters."""

import pytest
from fastapi import HTTPException

from examples.weekly_desk.backend import priority_snapshot as ps


def sample(n=150):
    stocks, study, quality, plans = {}, {}, {}, {}
    for i in range(1, n + 1):
        k = f"{i:06}.SZ"
        stocks[k] = dict(r13=0.50, close=16, prev_close=15, rps=90, vol=1.5, m10=15)
        plans[k] = dict(alert=False, alert_rps=90, h4=15, plan_trend=False)
        quality[k] = dict(rank=i, gap=0.02, top=True, intact=True)
        study[k] = dict(
            daily=dict(stage="主升推进"),
            signals=["wave"],
            scores=dict(
                general=dict(
                    total=100 - i / 10, coverage=100, parts=[25, 25, 20, 15, 15]
                )
            ),
        )
    return stocks, study, quality, plans


def test_rotate_uses_full_pool_and_only_independent_starts():
    stocks, study, quality, plans = sample()
    keys = list(stocks)
    for k in keys[5:10] + keys[102:106]:
        plans[k]["alert"] = True
    stocks[keys[7]]["r13"] = 0.501
    plans[keys[8]]["plan_trend"] = True
    rows = ps.order(stocks, study, quality, plans, ([keys[5]], [keys[6]], []))
    assert len(rows) == len(keys)
    picks = ps.choose(
        rows, [dict(day=f"2025-01-{d:02}", selected=[keys[9]]) for d in (3, 10, 17, 24)]
    )
    assert list(picks) == keys[:5] + keys[102:106] + [keys[5]]
    assert picks[keys[5]] == "fill"
    assert "alert" in rows[102]["ranks"]
    assert list(ps.choose(rows, [])) == keys[:5] + [keys[9]] + keys[102:106]
    assert list(
        ps.choose(
            rows,
            [dict(day="2024-12-27", selected=[keys[9]])]
            + [dict(day=str(n), selected=[]) for n in range(4)],
        )
    ) == list(ps.choose(rows, []))


def test_score_ties_gaps_sparse_and_repeated_sources():
    stocks, study, quality, plans = sample(8)
    keys = list(stocks)
    for k in keys:
        study[k]["scores"]["general"]["total"] = 80
    study[keys[1]]["scores"]["general"]["coverage"] = 79
    study[keys[3]]["scores"]["general"]["total"] = None
    rows = ps.order(stocks, study, quality, plans, ([keys[6], keys[0]], [], [keys[0]]))
    assert [r["symbol"] for r in rows] == [keys[i] for i in (0, 6, 2, 4, 5, 7)]
    assert rows[0]["ranks"]["picks"] == 1 and rows[0]["ranks"]["trend"] == 2
    chosen = ps.choose(rows, [dict(day="2025-01-31", selected=keys)])
    assert list(chosen) == [r["symbol"] for r in rows[:5]]


def test_change_history_shortage_and_paging():
    rows = ps.order(*sample(), ([], [], []))
    first = ps.compose(rows, "2025-01-03", "ref", [])
    assert not first["history_complete"] and not first["dropped"]
    newest = ps.compose(rows[1:], "2025-01-10", "next", [first])
    assert newest["dropped"] == ["000001.SZ"]
    assert newest["rows"][0]["previous"] == 2
    assert newest["rows"][0]["previous_score"] == first["rows"][1]["score"]
    assert newest["rows"][0]["previous_stage"] == "主升推进"
    assert first["rows"][0]["previous_score"] is None
    assert newest["rows"][99]["previous"] == 101
    view = ps.projection(newest, "scan", 2, 10)
    assert view["items"][0]["rank"] == 11 and view["total"] == 100
    assert ps.projection(first, "picks", 1, 10)["items"][5]["reason"] == "fill"
    with pytest.raises(HTTPException):
        ps.compose(rows, "2025-01-03", "bad", [first])


def test_publication_is_atomic_and_tamper_evident(tmp_path, monkeypatch):
    first = ps.compose(ps.order(*sample(), ([], [], [])), "2025-01-03", "ref", [])
    target = tmp_path / "priority.json"
    ps.publish(target, first)
    assert ps.load(target, "ref") == first
    assert ps.load(target, "changed") is None

    def fail(*_):
        raise OSError("full")

    monkeypatch.setattr(ps.os, "replace", fail)
    with pytest.raises(OSError):
        ps.publish(target, dict(first, day="2025-01-10"))
    assert ps.load(target, "ref") == first
    assert list(tmp_path.iterdir()) == [target]
    target.write_text("{}")
    assert ps.load(target, "ref") is None


def test_revisions_ignore_future_and_replay_corrections(tmp_path):
    from datetime import date, timedelta

    weeks = [
        [(date(2024, 1, 5) + timedelta(weeks=i), tmp_path / str(i))] for i in range(60)
    ]

    def version(limit=60, change=-1):
        part = weeks[:limit]
        stamp = [(w[0][1], i, 200 + int(i == change)) for i, w in enumerate(part)]
        return ps._revisions((part, [], stamp, []))

    initial = version()
    assert version(55) == dict(list(initial.items())[:3])
    assert list(version(change=55).values())[:3] == list(initial.values())[:3]
    assert set(list(version(change=55).values())[3:]).isdisjoint(initial.values())


def test_background_job_and_snapshot_recovery(monkeypatch, tmp_path):
    from datetime import date, timedelta
    from examples.weekly_desk.backend import agent

    days = [str(date(2025, 1, 3) + timedelta(weeks=i)) for i in range(13)]

    class View:
        def __init__(self, root, cut):
            self.root = root
            self.day = str(cut)
            self.cut = cut
            self.source = self.day
            self.stamp = self.version()

        def version(self):
            return 1

    calls = []

    def build(v, revision, routes, prev):
        calls.append(v.day)
        frame = ps.compose(ps.order(*sample(50), ([], [], [])), v.day, revision, prev)
        return dict(frame, source_id=v.source)

    monkeypatch.setattr(agent, "View", View)
    monkeypatch.setattr(ps, "_build", build)
    monkeypatch.setattr(ps, "_inputs", lambda root, cut: (str(cut), [], (), []))
    monkeypatch.setattr(
        ps, "_revisions", lambda inputs: {d: d for d in days if d <= inputs[0]}
    )
    monkeypatch.setattr(ps, "_routes", lambda _, missing: {d: () for d in missing})
    a = View(tmp_path, days[4])
    first = ps.read(a, scheduled=True)
    assert calls == days[:5]
    assert first == ps.read(a)
    assert calls == days[:5]
    assert first["history_complete"]
    assert ps.read(View(tmp_path, days[12]), scheduled=True)["history"] == days[-5:-1]
    assert calls == days
    assert ps.read(a) == first
    current = ps._folder(tmp_path) / (days[-1] + ".json")
    current.write_text("partial")
    again = ps.read(View(tmp_path, days[12]))
    assert again["history"] == days[-5:-1]
    assert calls == days + [days[-1]]


def test_priority_route_checks_source_and_page(monkeypatch):
    from types import SimpleNamespace
    from fastapi import APIRouter

    v = SimpleNamespace(source="market", version=lambda: "stamp", stamp="stamp")
    frame = ps.compose(ps.order(*sample(), ([], [], [])), "2026-12-11", "v1", [])
    monkeypatch.setattr(ps, "read", lambda _: frame)
    monkeypatch.setattr(ps, "scheduled", False)
    router = APIRouter()
    ps.register(router, lambda: v, lambda: None)
    endpoint = router.routes[0].endpoint
    assert not router.routes[0].include_in_schema
    body = endpoint(v, "all", 2, 10, "market", "v1")
    assert body["items"][0]["rank"] == 11 and not body["scheduled"]
    monkeypatch.setattr(ps, "scheduled", True)
    assert endpoint(v, "desk", 1, 10000, "market", "v1")["scheduled"]
    for source, version in [("stale", "v1"), ("market", "old")]:
        with pytest.raises(HTTPException) as err:
            endpoint(v, "scan", 1, 10, source, version)
        assert err.value.status_code == 409


def test_concurrent_read_defers_job_and_unblocks_after_exception(tmp_path, monkeypatch):
    from types import SimpleNamespace

    v = SimpleNamespace(root=tmp_path)

    def busy(current, scheduled):
        assert ps.read(v, scheduled=True) is None
        raise OSError("disk full")

    monkeypatch.setattr(ps, "_read", busy)
    with pytest.raises(OSError):
        ps.read(v)
    monkeypatch.setattr(ps, "_read", lambda current, scheduled: current.root)
    assert ps.read(v, scheduled=True) == tmp_path


def test_previous_archive_is_read_only_and_never_supplies_current_scores(
    tmp_path, monkeypatch
):
    from types import SimpleNamespace
    from examples.weekly_desk.backend import lifecycle

    dates = ["2026-12-04", "2026-12-11"]

    def revisions(inputs, version=ps.VERSION):
        return {day: day + version for day in dates}

    monkeypatch.setattr(ps, "_inputs", lambda *_: ())
    monkeypatch.setattr(ps, "_revisions", revisions)
    for day in dates:
        old = ps.compose(ps.order(*sample(8), ([], [], [])), day, day + ps.LEGACY, [])
        old["version"] = ps.LEGACY
        path = ps._folder(tmp_path).parent / (day + ".json")
        ps.publish(path, old)
        assert ps.load(path, day + ps.LEGACY) is None
    v = SimpleNamespace(root=tmp_path, day=dates[1], cut=None)
    history = lifecycle.archive(v)
    assert history[dates[0]]["version"] == ps.LEGACY
    assert history[dates[1]] is None
    for stamp in dates:
        previous = ps.compose(
            ps.order(*sample(8), ([], [], [])), stamp, stamp + "priority-2", []
        )
        previous["version"] = "priority-2"
        ps.publish(
            ps._folder(tmp_path).parent / "priority-2" / (stamp + ".json"), previous
        )
    history = lifecycle.archive(v)
    assert history[dates[0]]["version"] == "priority-2"
    assert history[dates[1]] is None
    ps.publish(
        ps._folder(tmp_path) / (dates[0] + ".json"),
        ps.compose(
            ps.order(*sample(8), ([], [], [])), dates[0], dates[0] + ps.VERSION, []
        ),
    )
    assert lifecycle.archive(v)[dates[0]]["version"] == ps.VERSION
    assert ps.load(path, day + ps.LEGACY, ps.LEGACY) == old
