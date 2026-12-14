import unittest
import numpy as np
import pandas as pd
from weekly_climax import style, path_stats, select_first, trigger_exit, indicators


class WeeklyClimaxTests(unittest.TestCase):
    def test_empty_yield_is_not_zero(self):
        self.assertEqual(
            style(np.array([np.nan, 0.0, 0.99, 1.0, 3.0])).tolist(),
            ["缺失", "低", "低", "中", "高"],
        )

    def test_rally_precedes_crash(self):
        a = np.array([[100, 100], [140, 60], [110, 90], [115, 83]], float)
        self.assertEqual(path_stats(a)["both"].tolist(), [True, False])

    def test_spacing_tracks_symbols_separately(self):
        hit = select_first([3, 5, 15, 16, 17], [2, 3, 2, 2, 3])
        self.assertEqual(hit.tolist(), [True, True, False, True, False])

    def test_exit_after_signal(self):
        a = np.array([[8, 11, 9, 8], [11, 12, 13, 14]])
        self.assertEqual(trigger_exit(a, np.full_like(a, 10)).tolist(), [2, 3])

    def test_future_prices_cannot_change_flags(self):
        c = pd.DataFrame({"s": [100.0] * 26 + [140.0, 100.0, 210.0]})
        short = indicators(c.iloc[:27])
        full = indicators(c)
        for a, b in zip(short, full, strict=True):
            pd.testing.assert_frame_equal(a, b.iloc[:27])
        self.assertTrue(short[2].iloc[-1, 0] and short[3].iloc[-1, 0])
