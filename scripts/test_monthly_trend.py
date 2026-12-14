import unittest
import numpy as np
import pandas as pd
from monthly_trend import simulate, decisions


class TestMonthly(unittest.TestCase):
    def test_trade_at_next_open_and_missing_bar(self):
        days = pd.to_datetime(
            [
                "2017-11-30",
                "2017-12-29",
                "2018-01-02",
                "2018-01-03",
                "2018-01-31",
                "2018-02-01",
            ]
        )
        close = pd.Series([10.0, 12.0, np.nan, 13.0, 11.0, 15.0], index=days)
        op = pd.Series([10.0, 12.0, np.nan, 12.0, 12.0, 15.0], index=days)
        x = simulate(close, op, decisions(close, 2), 0.0)
        self.assertEqual(x.exposure.tolist(), [0, 1, 1, 0])
        self.assertAlmostEqual(x.nav.iloc[-1], 15 / 12)

    def test_same_rule_each_month_does_not_churn(self):
        days = pd.to_datetime(
            ["2017-11-30", "2017-12-29", "2018-01-02", "2018-01-31", "2018-02-01"]
        )
        close = pd.Series([1.0, 2.0, 3.0, 4.0, 5.0], index=days)
        x = simulate(close, close, decisions(close, 2), 0.001)
        self.assertEqual(x.switches.sum(), 1)
        self.assertAlmostEqual(x.nav.iloc[-1], 5 / 3 / 1.001)
