import unittest
import pandas as pd
import numpy as np
from weekly_etf_trend import weekly_target


class WeeklyETFTest(unittest.TestCase):
    def test_next_week_and_no_reentry_without_high(self):
        idx = pd.date_range("2022-01-07", periods=15, freq="W-FRI")
        a = np.array([10.0] * 9 + [12.0, 8.0, 9.0, 10.0, 13.0, 14.0])
        d = pd.DataFrame({"high": a + 0.1, "low": a - 0.1, "close": a}, index=idx)
        one = weekly_target(d, "w10")
        two = weekly_target(d, "w10x2")
        self.assertEqual(
            one.iloc[9:].tolist(), [False, True, False, False, False, True]
        )
        self.assertEqual(two.iloc[9:].tolist(), [False, True, True, False, False, True])
        self.assertTrue(one.head(12).equals(weekly_target(d.head(12), "w10")))


class LeaderTest(unittest.TestCase):
    def test_todays_high_is_not_a_prior_high(self):
        from weekly_leaders import screener

        c = pd.DataFrame({"leader": np.arange(30.0) + 20, "other": np.ones(30) * 10})
        high = c + 0.5
        high.loc[28, "leader"] = 200
        valid = c > 0
        _, screen, _, _, _ = screener(c, high, valid)
        self.assertTrue(screen.loc[28, "leader"])
        self.assertFalse(screen.loc[29, "leader"])
        self.assertTrue(screener(c[:29], high[:29], valid[:29])[1].equals(screen[:29]))
