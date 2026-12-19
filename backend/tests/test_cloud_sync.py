import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Barrier
from types import SimpleNamespace

import polars as pl
import pytest

from app.config import settings
from app.services import cloud_sync, preferences, watchlist
from app.services.cloud_archive import market, reconcile_market, write
from app.services.cloud_personal import merge, sync_personal
from app.services.trade_review_store import Ledger


class Memory:
    def __init__(self):
        self.data = {}

    def get(self, key):
        return self.data[key]

    def keys(self, prefix):
        return [k for k in list(self.data) if k.startswith(prefix)]

    def put(self, key, data):
        if self.data.setdefault(key, data) != data:
            raise ValueError("occupied")


def day(root, when, price=5):
    for directory in ("kline_daily", "kline_daily_enriched"):
        path = root / directory / f"date={when}/part.parquet"
        path.parent.mkdir(parents=True, exist_ok=True)
        pl.DataFrame(
            {
                "symbol": ["000001.SZ"],
                "date": [date.fromisoformat(when)],
                **{
                    k: [price]
                    for k in ("open", "close", "low", "high", "volume", "amount", "raw_close")
                },
            }
        ).write_parquet(path)


def test_parallel_publish_then_reconcile(tmp_path):
    store = Memory()
    a, b = tmp_path / "a", tmp_path / "b"
    day(a, "2025-01-02")
    reconcile_market(store, a)
    b.mkdir()
    reconcile_market(store, b)
    day(a, "2025-01-03")
    day(b, "2025-01-06")
    barrier = Barrier(2)
    put = store.put

    def simultaneous(key, data):
        if key == market.commit_key(2):
            barrier.wait(10)
        put(key, data)

    store.put = simultaneous
    with ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(reconcile_market, store, r) for r in (a, b)]
        assert sum(f.exception() is not None for f in futures) == 1
    store.put = put
    for root in (a, b, a, b):
        reconcile_market(store, root)
    assert market.versions(store) == [1, 2, 3]
    assert len(market.inventory(a)) == 6
    assert market.inventory(a) == market.inventory(b)
    day(a, "2025-01-02", 9)
    day(b, "2025-01-02", 7)
    reconcile_market(store, a)
    prior = market.inventory(b)
    with pytest.raises(ValueError, match="独立修改"):
        reconcile_market(store, b)
    assert market.inventory(b) == prior


def test_delete_conflict_and_stale_choice():
    base = {"pref/a": 1, "pref/b": 2}
    remote = {"pref/a": 3, "pref/b": 2, "pref/c": 9}
    merged, conflicts = merge(base, {}, remote)
    assert merged == {"pref/a": 3, "pref/c": 9}
    choices = {conflicts["pref/a"]: "local"}
    assert merge(base, {}, remote, choices) == ({"pref/c": 9}, {})
    assert merge(base, {}, dict(remote, **{"pref/a": 4}), choices)[1]


def test_empty_ledger_and_two_device_watchlist(tmp_path, monkeypatch):
    store = Memory()
    a, b = tmp_path / "first", tmp_path / "second"

    def select(root):
        monkeypatch.setattr(settings, "data_dir", root)
        preferences._invalidate_cache()

    def sync(root):
        select(root)
        return sync_personal(store, root, root / ".cloud-sync", root.name)

    select(a)
    ledger = Ledger(a)
    aid = ledger.create_account("Test")["id"]
    data = (
        "证券代码\t证券名称\t操作\t成交数量\t成交均价\t成交金额\t股票余额\t发生金额\t合同编号\t交收日期\n"
        "600000\t测试证券\t证券买入\t10\t10\t100\t10\t-101\tB1\t20250203"
    ).encode("gb18030")
    ledger.ingest(aid, "test.tsv", data, commit=True)
    watchlist.add("000001.SZ")
    sync(a)
    restored = sync(b)
    assert restored["statements"] == 1
    assert restored["pending_review"] == {}
    assert sync(b)["pending_files"] == 0
    assert len(Ledger(b).batches()) == 1
    watchlist.add("600000.SH")
    select(a)
    watchlist.add("000002.SZ")
    sync(a)
    sync(b)
    sync(a)
    assert len(watchlist.list_symbols()) == 3
    assert len(store.keys("statements/")) == 1
    assert len(Ledger(a).batches()) == 1
    assert len(store.keys("sync/commits/")) == 3


def test_retry_survives_restart(tmp_path, monkeypatch):
    repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    engine = cloud_sync.CloudSync(repo)
    write(
        engine.dir / "config.json",
        dict(enabled=True, personal=False, research=False, device="test"),
    )

    def offline(_):
        raise OSError("not for logs")

    monkeypatch.setattr(cloud_sync, "connect", offline)
    engine.tick()
    engine = cloud_sync.CloudSync(repo)
    engine.tick()
    assert engine.status()["attempts"] == 1
    assert "not for logs" not in json.dumps(engine.status())
    monkeypatch.setattr(cloud_sync, "connect", lambda _: dict(market=Memory(), devices=Memory()))
    monkeypatch.setattr(cloud_sync.pipeline_jobs.job_store, "list_recent", lambda limit: [])
    engine.tick(force=True)
    assert engine.status()["attempts"] == 0


def test_cleanup_keeps_offline_device_and_ignores_non_heartbeat_keys():
    from app.services.cloud_maintenance import obsolete

    device = "a" * 32
    keys = [
        f"{device}/2025-01-01.json",
        f"{device}/2025-01-02.json",
        "private-ledger/v1/original.tsv",
        "market-data/v2/backup/objects/unused",
        f"{device}/2025-02-03.json.bak",
    ]
    assert list(obsolete(keys, {device: "2025-01-02"}, date(2026, 1, 1))) == [keys[0]]
    assert not list(obsolete(keys, {device: "2025-01-02"}, date(2025, 1, 15)))


def test_missing_file_restores_but_explicit_removal_blocks_stale_device(tmp_path, monkeypatch):
    store = Memory()
    a, b = tmp_path / "a", tmp_path / "b"

    def select(root):
        monkeypatch.setattr(settings, "data_dir", root)
        preferences._invalidate_cache()

    def sync(root):
        return sync_personal(store, root, root / ".cloud-sync", root.name)

    select(a)
    watchlist.add("000001.SZ")
    sync(a)
    (a / "user_data/watchlist.parquet").unlink()
    assert sync(a)["symbols"] == 1
    assert len(watchlist.list_symbols()) == 1
    watchlist.remove("000001.SZ")
    assert sync(a)["symbols"] == 0
    select(b)
    watchlist.add("000001.SZ")
    assert sync(b)["conflicts"]
    assert len(store.keys("sync/commits/")) == 2
