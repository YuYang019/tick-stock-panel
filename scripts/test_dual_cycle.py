import unittest
import numpy as np
import pandas as pd
import polars as pl
from dual_cases import illustrative_trades
from dual_cycle import cycle, reclaim
from dual_portfolio import clustered


class CycleTests(unittest.TestCase):
    def setUp(self):
        dates = pd.date_range("2020-01-03", periods=70, freq="W-FRI")
        self.price = pd.DataFrame(
            {"x": np.r_[np.linspace(100, 30, 50), np.linspace(29, 25, 19), 80.0]},
            index=dates,
        )
        self.volume = self.price * 0 + 10.0
        self.volume.iloc[-1, 0] = 15.0
        self.ok = self.price > 0

    def test_uses_prior_volume_excludes_current_week(self):
        self.assertTrue(reclaim(self.price, self.volume, self.ok)[0].iloc[-1, 0])
        self.volume.iloc[-1, 0] = 14.99
        self.assertFalse(reclaim(self.price, self.volume, self.ok)[0].iloc[-1, 0])

    def test_missing_or_ineligible_rejected(self):
        self.ok.iloc[-1, 0] = False
        self.assertFalse(reclaim(self.price, self.volume, self.ok)[0].iloc[-1, 0])
        self.price.iloc[-2, 0] = np.nan
        self.assertFalse(
            reclaim(self.price, self.volume, self.price > 0)[0].iloc[-1, 0]
        )

    def test_prefix(self):
        direct = cycle(self.price, self.price, self.ok, self.volume)
        more = pd.concat(
            [
                self.price,
                pd.DataFrame(
                    {"x": [200.0]}, index=[self.price.index[-1] + pd.Timedelta(days=7)]
                ),
            ]
        )
        full = cycle(more, more, more > 0, self.volume.reindex_like(more).fillna(30))
        self.assertGreater(len(direct), 0)
        pd.testing.assert_frame_equal(
            direct.reset_index(drop=True),
            full[full.day <= str(self.price.index[-1].date())].reset_index(drop=True),
        )

    def test_cluster_minimum_and_denominator(self):
        df = pl.DataFrame(
            dict(
                l3_code=["a", "b", "c", None],
                fine_hits=[3, 3, 2, 4],
                fine_n=[12, 13, 5, 8],
            )
        )
        self.assertEqual(clustered(df)["l3_code"].to_list(), ["a"])

    def test_next_session_no_lookahead(self):
        bars = pd.DataFrame(
            dict(
                day=list("abcde"),
                symbol=["x"] * 5,
                week_end=[True, False, True, False, True],
                close=[5, 4, 3, 2, 3],
                ma10=[4, 4, 4, 4, 4],
                open=[5, 4, 3, 2, 3],
                volume=[10] * 5,
                high=[6] * 5,
                low=[1] * 5,
            )
        )
        signals = pd.DataFrame(dict(day=["a", "c"], symbol=["x", "x"], case=["B", "B"]))
        trades = illustrative_trades(bars, signals)
        self.assertEqual(len(trades), 1)
        self.assertEqual((trades.buy.iloc[0], trades.sell.iloc[0]), ("b", "d"))
        self.assertLess(trades.net.iloc[0], -0.50)
