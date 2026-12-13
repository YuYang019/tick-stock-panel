"""In-memory checks for the standalone OSS archive job."""

import gzip
import json
import unittest
from unittest.mock import Mock, patch

import polars as pl

import sync_market_archive as sync


class MemoryStore:
    def __init__(self):
        self.data = {}
        self.head = "original"

    def latest(self):
        return self.head

    def put(self, key, data):
        self.data[key] = data

    def get(self, key):
        return self.data[key]


class ArchiveTest(unittest.TestCase):
    def test_schedule_gaps_and_closed_periods(self):
        days = ["20260930", "20261210", "20261211", "20261214"]
        files = {
            "old": {
                "api": "daily",
                "params": {"dates": days[2:]},
                "key": "tushare/a_share/daily/history/base.parquet",
            }
        }
        jobs = list(sync.jobs(files, days, "20261214", "20261210"))
        self.assertIn(("daily", "history", "20261210"), jobs)
        self.assertNotIn(("daily", "history", "20261211"), jobs)
        self.assertIn(("weekly", "week", "20261211"), jobs)
        self.assertNotIn(("weekly", "week", "20261214"), jobs)
        self.assertFalse(any(part == "month" or "min" in api for api, part, _ in jobs))
        self.assertIn(("income_vip", "quarter", "20260930"), jobs)
        self.assertNotIn(("income_vip", "quarter", "20261231"), jobs)

    def test_periods_and_indices(self):
        days = ["20261230", "20261231"]
        jobs = set(sync.jobs({}, days, "20270101", "20261229"))
        self.assertIn(("monthly", "month", "20261231"), jobs)
        self.assertIn(("index_weekly", "week", "20261231"), jobs)
        self.assertIn(("income_vip", "quarter", "20261231"), jobs)
        files = {
            s: dict(
                api="index_daily",
                params={"ts_code": s},
                key=f"tushare/index/index_daily/symbol/{s}.parquet",
            )
            for s in ["A", "B"]
        }
        job = ("index_daily", "symbol", "20261231")

        client = Mock()
        client.query_all.return_value = pl.DataFrame(
            {"trade_date": ["20261231"] * 3, "ts_code": ["A", "B", "C"]}
        )
        self.assertEqual(
            sync.read_job(client, files, job, "20270101")["ts_code"].to_list(),
            ["A", "B"],
        )
        client.query_all.return_value = client.query_all.return_value.tail(2)
        with self.assertRaises(ValueError):
            sync.read_job(client, files, job, "20270101")

    def test_invalid_days(self):
        cal = pl.DataFrame({"cal_date": ["20261211", "20261213"], "is_open": [1, 0]})
        with self.assertRaises(ValueError):
            sync.calendar_days(cal, "20261211", "20261213")
        for frame in [
            pl.DataFrame(),
            pl.DataFrame({"trade_date": ["20261210"], "ts_code": ["A"]}),
            pl.DataFrame({"trade_date": ["20261211"] * 2, "ts_code": ["A"] * 2}),
        ]:
            with self.assertRaises(ValueError):
                sync.validate("daily", "history", "20261211", frame)

    def test_rerun_and_publish(self):
        store = MemoryStore()
        catalog = {"files": {}, "coverage": {}, "total": {}, "asof": "20261213"}
        df = pl.DataFrame(
            {"ts_code": ["A"], "trade_date": ["20261214"], "close": [5.0]}
        )
        job = ("daily", "history", "20261214")
        self.assertTrue(sync.save(store, catalog["files"], job, df, "20261214"))
        self.assertFalse(sync.save(store, catalog["files"], job, df, "20261215"))
        self.assertEqual(len(store.data), 1)
        with self.assertRaises(RuntimeError):
            sync.publish(store, "stale", catalog, {"daily"}, "20261214")
        key = sync.publish(store, "original", catalog, {"daily"}, "20261214")
        result = json.loads(gzip.decompress(store.get(key)))
        self.assertEqual(result["coverage"]["daily"]["days"], 1)
        self.assertEqual(result["total"]["files"], 1)
        self.assertEqual(result["total"]["rows"], 1)

    def test_partial_failure_and_recovery(self):
        store = MemoryStore()
        files = {
            "old": dict(
                api="daily",
                key="tushare/a_share/daily/history/base.parquet",
                rows=2,
                bytes=100,
                params={"dates": ["20261211"]},
            )
        }
        seed = {"files": files, "asof": "20261211", "total": {}, "coverage": {}}
        data = gzip.compress(json.dumps(seed).encode())
        store.head = (
            "catalog/runs/20261211T140000Z-" + sync.digest(data)[:16] + ".json.gz"
        )
        store.data[store.head] = data
        client = Mock()
        client.query_all.return_value = pl.DataFrame(
            {
                "is_open": [1, 0, 0, 1],
                "cal_date": ["20261211", "20261212", "20261213", "20261214"],
            }
        )
        df = pl.DataFrame({"trade_date": ["20261214"], "ts_code": ["A"]})
        jobs = [("daily", "history", "20261214"), ("moneyflow", "history", "20261214")]
        with (
            patch.object(sync, "jobs", return_value=jobs),
            patch.object(sync, "read_job", side_effect=[df, TimeoutError()]),
        ):
            self.assertEqual(sync.run(store, client, "20261214"), 1)
        store.head = list(store.data)[-1]
        pending = json.loads(gzip.decompress(store.get(store.head)))
        self.assertEqual(
            pending["sync_pending"],
            [["moneyflow", "history", "20261214", "TimeoutError"]],
        )
        self.assertEqual(len(pending["files"]), 2)
        with (
            patch.object(sync, "jobs", return_value=jobs),
            patch.object(sync, "read_job", return_value=df),
        ):
            self.assertEqual(sync.run(store, client, "20261214"), 0)
        recovered = json.loads(gzip.decompress(list(store.data.values())[-1]))
        self.assertEqual(recovered["sync_pending"], [])
        self.assertEqual(len(recovered["files"]), 3)
        self.assertEqual(recovered["sync_baseline"], "20261211")

    def test_corrupt_upload_and_missing_credentials(self):
        files = {}
        df = pl.DataFrame({"ts_code": ["A"], "trade_date": ["20261214"]})
        store = MemoryStore()
        with (
            patch.object(store, "get", return_value=b"bad"),
            self.assertRaises(ValueError),
        ):
            sync.save(store, files, ("daily", "history", "20261214"), df, "20261214")
        self.assertFalse(files)
        with patch.dict(sync.os.environ, {}, clear=True), self.assertRaises(SystemExit):
            sync.main()


if __name__ == "__main__":
    unittest.main()
