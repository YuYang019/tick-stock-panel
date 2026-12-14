import unittest

import polars as pl

from ma120_review import label


class TestCompletedBars(unittest.TestCase):
    def test_intraperiod_prices_cannot_change_label(self):
        dates = [
            "2026-01-30",
            "2026-02-06",
            "2026-02-13",
            "2026-02-20",
            "2026-02-27",
            "2026-03-02",
            "2026-03-04",
        ]
        data = pl.DataFrame(
            dict(
                symbol=["A"] * 7,
                date=dates,
                close=[10, 11, 12, 13, 14, 1, 0],
                low=[9, 10, 10, 11, 12, 1, 0],
            )
        ).with_columns(pl.col("date").str.to_date())
        result = label(data)
        self.assertIsNone(result["weekly"][-3])
        self.assertEqual(result["weekly"].tail(2).to_list(), [True, True])
        self.assertEqual(result["monthly"].tail(2).to_list(), [True, True])
        self.assertEqual(label(data.head(6)).tail(1).rows(), result.slice(5, 1).rows())

    def test_suspended_week_is_unknown(self):
        data = pl.DataFrame(
            dict(
                symbol=["A", "A", "B", "A", "A", "A"],
                date=[
                    "2026-01-09",
                    "2026-01-16",
                    "2026-01-23",
                    "2026-01-30",
                    "2026-02-06",
                    "2026-02-13",
                ],
                close=[10, 11, 12, 13, 14, 15],
                low=[9, 10, 10, 11, 12, 13],
            )
        ).with_columns(pl.col("date").str.to_date())
        self.assertIsNone(label(data).filter(pl.col("symbol") == "A")["weekly"][-1])

    def test_volume_through_two_lows_excludes_breakout(self):
        from ma120_review import contraction

        history = [(i, 10, 11, 100) for i in range(61)]
        history[40] = (40, 8, 10, 100)
        history[45] = (45, 10, 15, 100)
        history[55] = (55, 8, 9, 10)
        history[60] = (60, 12, 16, 10000)
        self.assertTrue(contraction(history, 60))
        self.assertIsNone(contraction(history, 59))
        history[55] = (55, 8, 9, 120)
        self.assertFalse(contraction(history, 60))
