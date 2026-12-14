import unittest
import numpy as np
import polars as pl
from dual_portfolio import rank_signals, combine, market_gate, metrics


class DualTests(unittest.TestCase):
    def test_interleave_and_dedup(self):
        a = pl.DataFrame(dict(day=["d", "d"], symbol=["x", "y"], score=[9, 8]))
        b = pl.DataFrame(dict(day=["d"] * 3, symbol=["z", "x", "s"], score=[2, 1, 0]))
        m = combine(a, b)
        self.assertEqual(m["symbol"].to_list(), ["x", "z", "y", "s"])
        self.assertEqual(rank_signals(b)["rank"].to_list(), [1, 2, 3])

    def test_gate_does_not_use_next_week(self):
        prices = np.arange(1, 31, dtype=float)
        ends = np.arange(30)
        old = market_gate(prices, ends)
        prices[-1] = 0.1
        self.assertTrue(np.array_equal(old[:-1], market_gate(prices, ends)[:-1]))
        self.assertFalse(market_gate(prices, ends)[-1])

    def test_cumulative_and_dd(self):
        days = ["2018-01-02", "2018-01-03", "2019-01-02"]
        v = metrics(days, np.array([0.9, 1.2, 0.96]), np.ones(3))
        self.assertAlmostEqual(v["total"], -0.04)
        self.assertAlmostEqual(v["dd"], -0.2)
