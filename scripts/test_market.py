"""Offline checks for versioned panel snapshots. No real OSS or market keys."""

import io
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import polars as pl

import market


class Memory:
    def __init__(self):
        self.data = {}
        self.reads = []

    def keys(self, prefix):
        return [k for k in self.data if k.startswith(prefix)]

    def get(self, key):
        self.reads.append(key)
        return self.data[key]

    def put(self, key, data):
        if self.data.setdefault(key, data) != data:
            raise ValueError("conflict")


def write(root, path, **cols):
    p = root / path
    p.parent.mkdir(parents=True, exist_ok=True)
    pl.DataFrame(cols).write_parquet(p)
    return p


def day(root, value, price=5.0):
    cols = dict(
        symbol=["000001.SZ"],
        date=[date.fromisoformat(value)],
        close=[price],
        open=[price],
        high=[price],
        low=[price],
        volume=[100],
        amount=[50000.0],
    )
    p = write(root, f"kline_daily/date={value}/part.parquet", **cols)
    write(root, f"kline_daily_enriched/date={value}/part.parquet", **cols, raw_close=[price])
    return p


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src = Path(tmp.name) / "source"
        self.dest = self.src.parent / "dest"
        self.store = Memory()
        self.p = day(self.src, "2025-01-02")
        self.rel = self.p.relative_to(self.src)
        self.old = self.p.read_bytes()

    def publish(self):
        return market.publish(self.store, self.src)

    def test_roundtrip_increment_and_history(self):
        write(self.src, "user_data/private.parquet", secret=["test"])
        write(self.src, "ext_data/unrelated/part.parquet", symbol=["A"])
        day(self.src, "2025-01-03")
        v1 = self.publish()
        before = set(self.store.data)
        self.assertEqual(self.publish(), v1)
        self.assertEqual(set(self.store.data), before)
        keys = market.query_keys(v1, {"kline_daily"})
        self.assertEqual(len(keys), 1)
        self.assertEqual(pl.read_parquet(io.BytesIO(self.store.get(keys[0]))).height, 2)
        market.restore(self.store, v1, self.dest, "init")
        self.assertEqual((self.dest / self.rel).read_bytes(), self.old)
        self.assertFalse((self.dest / "user_data").exists())
        self.assertFalse((self.dest / "ext_data").exists())
        self.assertEqual(market.verify(v1, self.dest), [])
        added = day(self.src, "2025-02-03")
        v2 = self.publish()
        self.assertEqual(v2["version"], 2)
        self.assertEqual(market.load(self.store, 1), v1)
        self.store.reads.clear()
        market.restore(self.store, v2, self.dest, "sync")
        self.assertNotIn(keys[0], self.store.reads)
        self.assertEqual((self.dest / added.relative_to(self.src)).read_bytes(), added.read_bytes())
        self.assertEqual(market.verify(v2, self.dest), [])
        self.assertTrue(market.verify(v1, self.dest))
        with self.assertRaises(ValueError):
            market.restore(self.store, v1, self.dest, "restore")

    def test_corruption_repair_and_failed_download(self):
        v1 = self.publish()
        market.restore(self.store, v1, self.dest, "init")
        target = self.dest / self.rel
        target.write_bytes(b"damaged")
        self.assertTrue(market.verify(v1, self.dest))
        with self.assertRaises(ValueError):
            market.restore(self.store, v1, self.dest, "sync")
        market.restore(self.store, v1, self.dest, "repair")
        self.assertEqual(target.read_bytes(), self.old)
        day(self.src, "2025-01-02", 9.0)
        day(self.src, "2025-02-03")
        v2 = self.publish()
        key = market.query_keys(v2, {"kline_daily"})[-1]
        good = self.store.data[key]
        self.store.data[key] = b"bad"
        with self.assertRaises(ValueError):
            market.restore(self.store, v2, self.dest, "sync")
        self.assertEqual(target.read_bytes(), self.old)
        self.store.data[key] = good
        market.restore(self.store, v2, self.dest, "sync")
        self.assertEqual(target.read_bytes(), self.p.read_bytes())

    def test_extension_only_restore_and_bad_path(self):
        path = "ext_data/ext_gn_ths/part.parquet"
        write(self.src, path, symbol=["A"], 所属概念=["B"])
        v = self.publish()
        market.restore(self.store, v, self.dest, "restore", {"concept"})
        self.assertTrue((self.dest / path).exists())
        self.assertFalse((self.dest / self.rel).exists())
        with self.assertRaises(ValueError):
            market.restore(self.store, v, self.dest, "sync", {"typo"})
        for name in (
            "../part.parquet",
            "user_data/x.parquet",
            "kline_daily/date=2026-13-31/part.parquet",
            "ext_data/ext_gn_ths/../../secrets.json",
            "cache/fuyao/snapshot_x.parquet",
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                market.dataset(name)

    def test_reject_empty_date_mismatch_and_disappearing_history(self):
        self.publish()
        self.p.unlink()
        with self.assertRaises(ValueError):
            self.publish()
        self.p.write_bytes(self.old)
        extra = day(self.src, "2025-01-03")
        extra.write_bytes(self.old)
        with self.assertRaises(ValueError):
            self.publish()
        self.assertEqual(market.load(self.store)["version"], 1)

    def test_links_refused(self):
        v = self.publish()
        self.dest.mkdir()
        (self.dest / "kline_daily").symlink_to(self.src / "kline_daily", target_is_directory=True)
        with self.assertRaises(ValueError):
            market.restore(self.store, v, self.dest, "sync")
        self.p.rename(self.p.with_suffix(".saved"))
        self.p.symlink_to(self.p.with_suffix(".saved"))
        with self.assertRaises(ValueError):
            self.publish()

    def test_bad_upload_does_not_advance(self):
        first = self.publish()
        day(self.src, "2025-02-03")
        get = self.store.get
        with patch.object(
            self.store, "get", side_effect=lambda k: b"bad" if "2025/month=02" in k else get(k)
        ):
            with self.assertRaises(ValueError):
                self.publish()
        self.assertEqual(first, market.load(self.store))

    def test_interrupted_init_resumes_only_missing_objects(self):
        day(self.src, "2025-02-03")
        v = self.publish()
        keys = market.query_keys(v)
        missing = keys[-1]
        original = self.store.data.pop(missing)
        with self.assertRaises(KeyError):
            market.restore(self.store, v, self.dest, "init", workers=1)
        self.assertFalse(self.dest.exists())
        self.store.data[missing] = original
        self.store.reads.clear()
        market.restore(self.store, v, self.dest, "init")
        self.assertEqual(self.store.reads, [missing])
        self.assertEqual(market.restore(self.store, v, self.dest, "sync"), 0)

    def test_install_error_rolls_back(self):
        first = self.publish()
        market.restore(self.store, first, self.dest, "init")
        day(self.src, "2025-01-02", 8.0)
        new = self.publish()
        write_original = market.atomic_write

        def failing_marker(p, data):
            if p.name == market.STATE:
                raise OSError("unwritable version marker")
            write_original(p, data)

        with (
            patch.object(market, "atomic_write", side_effect=failing_marker),
            self.assertRaises(OSError),
        ):
            market.restore(self.store, new, self.dest, "sync")
        self.assertEqual(market.verify(first, self.dest), [])
        self.assertEqual(set(market.local_versions(self.dest).values()), {1})
        market.restore(self.store, new, self.dest, "sync")
        self.assertEqual(market.verify(new, self.dest), [])

    def test_do_not_install_unlisted_files_from_staging(self):
        v = self.publish()
        with (
            patch.object(market, "unpack", side_effect=TimeoutError),
            self.assertRaises(TimeoutError),
        ):
            market.restore(self.store, v, self.dest, "init")
        stage = next(self.dest.parent.glob(".dest.market-*"))
        (stage / "surprise.txt").write_text("not a market file")
        with self.assertRaises(ValueError):
            market.restore(self.store, v, self.dest, "init")
        self.assertFalse(self.dest.exists())

    def test_bad_manifest_and_unsafe_legacy_overwrite(self):
        v = self.publish()
        initial = day(self.dest, "2025-01-02", 9.0)
        with self.assertRaises(ValueError):
            market.restore(self.store, v, self.dest, "sync")
        self.assertNotEqual(self.old, initial.read_bytes())
        (key,) = self.store.keys("backup/manifests/")
        self.store.data[key] = b"bad"
        with self.assertRaises(ValueError):
            market.load(self.store)

    def test_no_duplicate_release_after_concurrent_write(self):
        first = self.publish()
        day(self.src, "2025-02-03")
        get_versions = market.versions
        with patch.object(market, "versions", return_value=[1]):
            second = self.publish()
            day(self.src, "2025-02-04")
            with self.assertRaises(ValueError):
                self.publish()
        self.assertEqual(get_versions(self.store), [1, 2])
        self.assertEqual(market.load(self.store), second)
        self.assertEqual(market.load(self.store, 1), first)

    def test_mismatched_snapshot_timestamp_rejected(self):
        write(
            self.src,
            "cache/fuyao/snapshot_1797181020000.parquet",
            symbol=["A"],
            timestamp=[123],
            last_price=[1.0],
        )
        with self.assertRaises(ValueError):
            self.publish()

    def test_financial_history_shrink_does_not_advance(self):
        path = "financials/metrics/part.parquet"
        write(
            self.src,
            path,
            symbol=["A", "A"],
            period_end=["2025-03-31", "2025-06-30"],
            announce_date=["2025-04-20", "2025-08-22"],
        )
        first = self.publish()
        write(self.src, path, symbol=["A"], period_end=["2025-06-30"], announce_date=["2025-08-22"])
        with self.assertRaisesRegex(ValueError, "财务历史"):
            self.publish()
        self.assertEqual(market.load(self.store), first)

    def test_multiblock_restore_and_remote_check(self):
        day(self.src, "2025-01-03")
        day(self.src, "2025-01-06")
        with patch.object(market, "BLOCK", len(self.old) + 1024):
            m = self.publish()
            self.assertGreater(len(self.store.keys("backup/objects/")), 1)
            market.restore(self.store, m, self.dest, "init")
            self.assertEqual(market.verify(m, self.dest), [])
            market.verify_remote(self.store, m)
            self.store.data[self.store.keys("backup/objects/")[0]] = b"corrupt"
            with self.assertRaises(ValueError):
                market.verify_remote(self.store, m)
