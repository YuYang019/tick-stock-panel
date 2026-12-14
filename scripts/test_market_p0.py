import unittest
import polars as pl

import market_p0 as p0


class TestP0(unittest.TestCase):
    def test_calendar(self):
        days = ["20241219", "20241220", "20241231", "20250102", "20250103", "20250106"]
        self.assertEqual(
            p0.concept_days(days, "20250102"),
            ["20241220", "20241231", "20250102", "20250103", "20250106"],
        )

    def test_wrong_day_duplicate_and_empty_are_rejected(self):
        df = pl.DataFrame(dict(trade_date=["20261211"], ts_code=["x"], con_code=["a"]))
        for bad in [
            df.clear(),
            df.vstack(df),
            df.with_columns(trade_date=pl.lit("20261212")),
        ]:
            with self.assertRaises(ValueError):
                p0.check_day(bad, "20261211", ["ts_code", "con_code"])

    def test_paging_boundary(self):
        class Client:
            def query(self, api, params, fields):
                return pl.DataFrame(
                    dict(
                        trade_date=["20261211"] * 2,
                        ts_code=["a", "b"],
                        con_code=["1", "2"],
                    )
                )

            def query_all(self, api, params, fields):
                code = params["ts_code"]
                return pl.DataFrame(
                    dict(
                        trade_date=["20261211"] * 2,
                        ts_code=[code, code],
                        con_code=["2", "3"],
                    )
                )

        res = p0.members(Client(), "20261211", ["a", "b", "c"], size=2, cap=0)
        self.assertEqual(
            res.rows(),
            [
                ("20261211", "a", "1"),
                ("20261211", "b", "2"),
                ("20261211", "b", "3"),
                ("20261211", "c", "2"),
                ("20261211", "c", "3"),
            ],
        )


class TestFeatures(unittest.TestCase):
    def test_old_membership_st_and_no_future_prices(self):
        days = ["20210104", "20210105", "20210106", "20210107"]
        a = pl.DataFrame(
            dict(
                ts_code=["x"] * 4,
                trade_date=days,
                pe_ttm=[3.0, 1.0, 2.0, -1.0],
                pb=[1.0, 3.0, 2.0, 9.0],
                total_mv=[3.0, 1.0, 2.0, 0.0],
            )
        )
        st = a.slice(1, 1).select("ts_code", "trade_date")
        sw = pl.DataFrame(
            dict(
                ts_code=["x", "x"],
                in_date=[days[1], days[3]],
                out_date=[days[1], None],
                l1_code=["old", "new"],
            )
        )
        stocks = pl.DataFrame(
            dict(ts_code=["x"], list_date=[days[1]], delist_date=[days[3]])
        )
        f = p0.features(a, st, sw, stocks, minimum=2)
        self.assertEqual(f["listed"].to_list(), [False, True, True, False])
        self.assertEqual(f["is_st"].to_list(), [False, True, False, False])
        self.assertEqual(f["l1_code"].to_list(), [None, "old", None, "new"])
        self.assertEqual(f["pe_ttm_pct"].to_list(), [None, None, 1.0, None])
        self.assertEqual(f["pb_pct"].to_list(), [None, None, 0.5, None])

    def test_no_future_filing(self):
        f = pl.DataFrame(
            dict(
                ann_date=["20190417", "20190506", "20190418"],
                f_ann_date=["20190506", "20190417", "20190418"],
                end_date=["20181231"] * 3,
            )
        )
        self.assertEqual(p0.visible(f, "20190506").height, 1)
        self.assertEqual(p0.visible(f, "20190507").height, 3)


class Memory:
    def __init__(self):
        self.data = {}

    def keys(self, prefix):
        return (key for key in self.data if key.startswith(prefix))

    def get(self, key):
        return self.data[key]

    def put(self, key, data):
        if key in self.data:
            raise ValueError("immutable")
        self.data[key] = data


class TestArchive(unittest.TestCase):
    def test_round_trip_replay_corruption_and_noop(self):
        from tempfile import TemporaryDirectory
        from pathlib import Path

        store = Memory()
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = {}
            p0.stage(root, files, "test/a", pl.DataFrame(dict(a=[1])))
            m = dict(files=files, end="20260101")
            v = p0.publish(store, root, m, None)
            self.assertEqual(v["version"], 1)
            self.assertEqual(p0.publish(store, root, m, v), v)
            dest = root / "copy"
            p0.restore(store, dest, p0.load(store, 1))
            self.assertEqual(
                p0.paths(dest, v)["test"][0].read_bytes(),
                p0.paths(root, v)["test"][0].read_bytes(),
            )
            p0.stage(root, files, "test/a", pl.DataFrame(dict(a=[2])))
            self.assertEqual(
                p0.publish(store, root, m, p0.load(store, 1))["version"], 2
            )
            self.assertEqual(p0.load(store, 1)["files"], v["files"])
            store.data[v["files"]["test/a"]["key"]] = b"bad"
            with self.assertRaises(ValueError):
                p0.restore(store, root / "bad", v)
            self.assertFalse((root / "bad" / "current.json").exists())


class TestRefresh(unittest.TestCase):
    def test_mutable_reference_or_late_price_correction(self):
        before = {"daily_basic/20260817": 1, "stock_st/20260922": 1, "stock_basic/L": 1}
        self.assertIsNone(p0.changed_month(before, dict(before)))
        after = {**before, "stock_st/20260922": 2, "daily_basic/20260817": 2}
        self.assertEqual(p0.changed_month(before, after), "202608")
        self.assertEqual(
            p0.changed_month(before, {**after, "stock_basic/L": 2}), "000000"
        )

    def test_incremental_month_retains_previous_year_warmup(self):
        from datetime import date, timedelta
        from pathlib import Path
        from tempfile import TemporaryDirectory

        dates = [
            (date(2026, 1, 1) - timedelta(days=i)).strftime("%Y%m%d")
            for i in range(120, -1, -1)
        ]
        with TemporaryDirectory() as tmp:

            def save(name, **kwargs):
                f = Path(tmp) / f"{name}.parquet"
                pl.DataFrame(kwargs).write_parquet(f)
                return [f]

            values = list(range(1, 122))
            inputs = dict(
                daily_basic=save(
                    "prices",
                    ts_code=["a"] * 121,
                    trade_date=dates,
                    pe_ttm=values,
                    pb=values,
                    total_mv=values,
                ),
                stock_st=save("st", ts_code=["a"], trade_date=[dates[-1]]),
                index_member_all=save(
                    "sw",
                    ts_code=["a"],
                    in_date=[dates[0]],
                    out_date=["20270101"],
                    l1_code=["s"],
                ),
                stock_basic=save(
                    "basic",
                    ts_code=["a"],
                    list_date=[dates[0]],
                    delist_date=["20270101"],
                ),
            )
            [(month, result)] = list(p0.derive(inputs, "202601"))
            self.assertEqual(month, "202601")
            self.assertEqual(result["total_mv_pct"].to_list(), [1.0])
            self.assertEqual(result["is_st"].to_list(), [True])
