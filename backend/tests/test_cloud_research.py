import json
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import polars as pl
import pytest

from app.services import cloud_research as research
from app.services import cloud_sync
from app.services.cloud_archive import encode, market, read, write

NOW = datetime(2026, 12, 19, 19, tzinfo=timezone(timedelta(hours=8)))
DAY = "2026-12-18"


class Store:
    def __init__(self):
        self.objects = {}

    def get(self, key):
        return self.objects[key]

    def put(self, key, blob):
        if self.objects.setdefault(key, blob) != blob:
            raise ValueError("occupied")

    def keys(self, prefix):
        return [k for k in self.objects if k.startswith(prefix)]


def validation_fixture(store):
    import io

    coverage = {"first": DAY, "through": DAY, "files": {}}
    objects = {}
    frames = {
        "cal.parquet": pl.DataFrame({"cal_date": ["20261218"], "is_open": [1]}),
        "stk_limit": pl.DataFrame(
            {
                "trade_date": ["20261218"],
                "ts_code": ["600000.SH"],
                "up_limit": [10],
                "down_limit": [8],
            }
        ),
        "suspend_d": pl.DataFrame(
            {
                "trade_date": ["20261218"],
                "ts_code": ["600001.SH"],
                "suspend_type": ["S"],
                "suspend_timing": [""],
            }
        ),
    }
    for name, frame in frames.items():
        stream = io.BytesIO()
        frame.write_parquet(stream)
        data = stream.getvalue()
        sha = market.digest(data)
        path = name if name.endswith(".parquet") else f"{name}/{sha[:20]}.parquet"
        coverage["files"][path] = sha
        objects[sha] = f"{research.PREFIX}objects/{sha}.parquet"
        store.put(objects[sha], data)
    rev = market.digest(json.dumps(coverage, sort_keys=True).encode())
    return {"revision": rev, "objects": objects, "coverage": coverage}


def test_claim_allows_failover_only_in_next_slot():
    store = Store()
    research._claim(store, DAY, "first", NOW)
    with pytest.raises(research.ResearchPendingError):
        research._claim(store, DAY, "second", NOW)
    research._claim(store, DAY, "second", NOW + timedelta(minutes=31))


def test_restore_validates_before_switch(tmp_path):
    store = Store()
    doc = validation_fixture(store)
    target = date.fromisoformat(DAY)
    pointer = tmp_path / "research/weekly-validation-inputs/current.json"
    key = next(iter(doc["objects"].values()))
    original = store.objects[key]
    store.objects[key] = b"broken"
    with pytest.raises(ValueError):
        research._activate(tmp_path, store, doc, target)
    assert not pointer.exists()
    store.objects[key] = original
    assert research._activate(tmp_path, store, doc, target) == DAY
    assert read(pointer, {})["revision"] == doc["revision"]
    with pytest.raises(ValueError):
        research._activate(tmp_path, store, doc, target + timedelta(days=1))
    assert read(pointer, {})["revision"] == doc["revision"]


def test_one_week_behind_rebuilds_once_and_peer_needs_no_token(tmp_path, monkeypatch):
    from _tsp_market_archive import market_p0 as p0
    from _tsp_market_archive import sync_market_archive as raw

    store = Store()
    stages = []
    panel = {"end": "20261211", "version": 2}
    monkeypatch.setattr(
        research,
        "check_ready",
        lambda *a, **kw: SimpleNamespace(ready=True, daily_latest=DAY, enriched_latest=DAY),
    )
    monkeypatch.setattr(research, "get_api_key", lambda: "fixture")
    monkeypatch.setattr(research, "cn_now", lambda: NOW)
    monkeypatch.setattr(raw, "Store", lambda **kw: object())
    monkeypatch.setattr(raw, "TushareClient", lambda token: SimpleNamespace(close=lambda: None))
    monkeypatch.setattr(p0, "load", lambda s: dict(panel))
    monkeypatch.setattr(p0, "latest", lambda s: panel["version"])
    monkeypatch.setattr(
        research,
        "restore_research",
        lambda s, r: dict(p0=panel["end"], p0_version=panel["version"]),
    )

    def collect(src, client, end, *, research_only):
        assert research_only and end == "20261218"
        stages.append("collect")
        return 0

    def prepare(*args):
        stages.append("validation")
        return validation_fixture(store)

    def build(s, src, client, dest, *, target, before_publish):
        before_publish({"end": target})
        stages.append("publish")
        panel.update(end=target, version=3)
        return dict(panel)

    monkeypatch.setattr(raw, "run", collect)
    monkeypatch.setattr(research, "_prepare_validation", prepare)
    monkeypatch.setattr(p0, "sync", build)
    result = research.refresh(tmp_path / "a", store, {}, "first", DAY, lambda _: None, now=NOW)
    assert result == {"p0": "20261218", "p0_version": 3, "validation_through": DAY}
    monkeypatch.setattr(research, "get_api_key", lambda: "")
    assert (
        research.refresh(tmp_path / "b", store, {}, "second", DAY, lambda _: None, now=NOW)
        == result
    )
    assert stages == ["collect", "validation", "publish"]


def test_weekly_check_rejects_missing_index(monkeypatch, tmp_path):
    from app.jobs import daily_pipeline

    board = {"ready": True, "day": DAY, "source_id": "same", "market": {"state": "missing"}}
    mod = SimpleNamespace(
        complete_friday=lambda now: date.fromisoformat(DAY),
        snapshot=lambda *args: encode({"day": DAY, "swing": board}),
        swing=SimpleNamespace(read=lambda *args: board),
    )
    state = SimpleNamespace(managed_data_checks={"research.weekly-desk": mod})
    monkeypatch.setattr(daily_pipeline, "_get_app_state", lambda: state)
    with pytest.raises(research.ResearchPendingError):
        research.verify_desk(tmp_path, date.fromisoformat(DAY), NOW)
    board["market"]["state"] = "side"
    assert research.verify_desk(tmp_path, date.fromisoformat(DAY), NOW) == DAY


def test_research_retry_does_not_stop_other_tasks(tmp_path, monkeypatch):
    repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    engine = cloud_sync.CloudSync(repo)
    cfg = dict(device="test", enabled=True, personal=False, research=True)
    write(engine.dir / "config.json", cfg)
    state = {
        "version": 0,
        "dates": {"kline_daily": DAY},
        "scan": NOW.timestamp() + 10**9,
        "p0": "20261211",
    }
    write(engine.dir / "status.json", state)
    stores = dict(market=Store(), devices=Store(), research=Store())
    monkeypatch.setattr(cloud_sync, "connect", lambda _: stores)
    monkeypatch.setattr(cloud_sync, "credentials", lambda _: {})
    monkeypatch.setattr(cloud_sync.pipeline_jobs.job_store, "list_recent", lambda limit: [])
    monkeypatch.setattr(research, "catch_up", lambda *a: False)

    def fail(*a, **k):
        raise OSError("sensitive message")

    monkeypatch.setattr(research, "refresh", fail)
    engine.tick()
    status = engine.status()
    assert status["research_retry"] and not status["retry"] and status["p0"] == "20261211"
    assert status["devices"] == 1 and "sensitive message" not in str(status)


def test_startup_catches_up_after_missing_friday(tmp_path, monkeypatch):
    from app.jobs import daily_pipeline, post_close
    from app.plugins.tushare import client

    calls = []
    repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    monkeypatch.setattr(post_close, "_repo", repo)
    monkeypatch.setattr(post_close, "_pipeline_fn", lambda: None)
    monkeypatch.setattr(research, "get_api_key", lambda: "fixture")
    monkeypatch.setattr(research, "check_ready", lambda *a: SimpleNamespace(ready=True))
    monkeypatch.setattr(daily_pipeline, "_run_tracked", lambda fn, name: calls.append(name) or True)
    cal = pl.DataFrame({"cal_date": ["20261218"], "is_open": [1]})
    monkeypatch.setattr(
        client,
        "TushareClient",
        lambda token: SimpleNamespace(query_all=lambda *a: cal, close=lambda: None),
    )
    assert research.catch_up(repo, "2026-12-17", NOW)
    assert not research.catch_up(repo, DAY, NOW)
    assert calls == ["cloud_close_recovery"]
