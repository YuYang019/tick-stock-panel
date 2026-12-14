import json
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
import polars as pl
from polars.testing import assert_frame_equal

from dual_trend import read_panels, signals


class WeeklyTrendTests(unittest.TestCase):
    def setUp(self):
        idx = pd.date_range("2022-01-07", periods=30, freq="W-FRI")
        t = np.arange(len(idx))
        self.close = pd.DataFrame(
            {
                "steady": 100 * 1.02**t,
                "choppy": 100 * 1.04**t * np.where(t % 2, 1.05, 0.95),
                **{str(i): 100 * 1.01**t for i in range(9)},
            },
            index=idx,
        )
        self.high = self.close + 0.2
        self.ok = self.close.notna()
        self.start = idx[-1].date()

    def test_ordering_same_universe_and_inclusive_90(self):
        result, latest = signals(self.close, self.high, self.ok, self.start)
        self.assertEqual(latest["symbol"].to_list(), ["choppy", "steady"])
        self.assertEqual(latest["rps"].to_list(), [100, 90])
        self.assertEqual(latest["total"].to_list(), [11, 11])
        smooth = result.filter(pl.col("case") == "B_smooth")
        self.assertEqual(smooth["symbol"].to_list(), ["steady", "choppy"])
        self.assertAlmostEqual(smooth["score"][0], 100)
        self.assertLess(smooth["score"][1], 100)
        self.assertEqual(result.filter(pl.col("case") == "B_simple").height, 11)

    def test_strict_breakout_and_declining_ma_excluded_only_from_trend(self):
        self.high.loc[self.high.index[-5], "choppy"] = self.close["choppy"].iloc[-1]
        self.close.loc[self.close.index[-24:-20], "steady"] = 500
        result, latest = signals(self.close, self.high, self.ok, self.start)
        self.assertNotIn("choppy", result["symbol"])
        self.assertIn("steady", result["symbol"])
        self.assertTrue(latest.is_empty())

    def test_missing_week_and_eligibility(self):
        self.close.loc[self.close.index[-7], "steady"] = np.nan
        self.ok.loc[self.ok.index[-1], "choppy"] = False
        result, latest = signals(self.close, self.high, self.ok, self.start)
        self.assertNotIn("choppy", result["symbol"])
        self.assertTrue(latest.is_empty())
        self.assertEqual(
            result.filter(pl.col("symbol") == "steady")["case"].item(), "B_simple"
        )

    def test_truncating_later_weeks_preserves_scores(self):
        start = self.close.index[5].date()
        result, _ = signals(self.close, self.high, self.ok, start)
        prefix, _ = signals(self.close[:-3], self.high[:-3], self.ok[:-3], start)
        assert_frame_equal(
            prefix,
            result.filter(pl.col("day") < str(self.close.index[-3].date())),
            check_exact=True,
        )

    def test_market_week_boundary_and_point_in_time_universe(self):
        with TemporaryDirectory() as tmp:
            directory = Path(tmp)
            days = [date(2024, 9, 27), date(2024, 9, 30), date(2024, 10, 11)]
            symbols = ["active", "suspended", "unlisted", "st", "zero"]
            # The first week includes a Thursday high and a missing Friday close.
            for i, day in enumerate([date(2024, 9, 26), *days]):
                folder = directory / "kline_daily_enriched" / f"date={day}"
                folder.mkdir(parents=True)
                bars = pl.DataFrame(
                    dict(
                        symbol=symbols,
                        date=[day] * 5,
                        close=[10.0 + i] * 5,
                        high=[20.0 if i == 0 else 11.0 + i] * 5,
                        volume=[1, 1, 1, 1, 0],
                    )
                )
                if i == 1:
                    bars = bars.filter(pl.col("symbol") != "suspended")
                bars.write_parquet(folder / "part.parquet")
            (directory / "objects").mkdir()
            features = pl.DataFrame(
                dict(
                    trade_date=[d.strftime("%Y%m%d") for d in days for _ in symbols],
                    ts_code=symbols * 3,
                    listed=[True, True, False, True, True] * 3,
                    is_st=[False, False, False, True, False] * 2 + [False] * 5,
                )
            )
            features.write_parquet(directory / "objects/example.parquet")
            (directory / "current.json").write_text(
                json.dumps({"files": {"features/sample": {"sha256": "example"}}})
            )
            with self.assertRaisesRegex(ValueError, "completed market week"):
                read_panels(directory, directory, date(2024, 9, 26))
            close, high, ok = read_panels(directory, directory, days[-1])
            self.assertEqual(close.index.date.tolist(), days)
            self.assertEqual(high["active"].iloc[0], 20)
            self.assertEqual(close["active"].iloc[0], 11)
            self.assertTrue(np.isnan(close["suspended"].iloc[0]))
            self.assertEqual(ok.iloc[0].sum(), 1)
            self.assertTrue(ok["active"].iloc[0])
            self.assertTrue(ok["st"].iloc[2])
