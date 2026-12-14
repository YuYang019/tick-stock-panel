import unittest
from datetime import date, timedelta

import polars as pl
from ma120_rs_review import relative_windows


class TestRelativeWindows(unittest.TestCase):
    def test_no_breakout_or_future_price_in_label(self):
        d = [date(2026, 1, 1) + timedelta(i) for i in range(90)]
        bars = pl.DataFrame(
            dict(
                symbol=["s"] * 90,
                date=d,
                close=[100.0] * 40 + [120.0] * 40 + [115.0] * 10,
            )
        )
        b = pl.DataFrame(dict(date=d, bench_close=[100.0] * 90))
        a = relative_windows(bars, b)
        self.assertTrue(a["pre60"][-1] > 0)
        self.assertTrue(a["pre20"][-1] < 0)
        cut = bars.head(86).with_columns(
            pl.when(pl.col("date") == d[85])
            .then(500.0)
            .otherwise(pl.col("close"))
            .alias("close")
        )
        self.assertEqual(relative_windows(cut, b).tail(1).rows(), a.slice(85, 1).rows())
        self.assertIsNone(a["pre60"][60])

    def test_missing_benchmark_endpoint_does_not_forward_fill(self):
        d = [date(2026, 1, 1) + timedelta(i) for i in range(90)]
        bars = pl.DataFrame(dict(symbol=["s"] * 90, date=d, close=[10.0] * 90))
        b = pl.DataFrame(dict(date=d, bench_close=[20.0] * 90)).filter(
            pl.col("date") != d[-2]
        )
        self.assertIsNone(relative_windows(bars, b)["pre60"][-1])
