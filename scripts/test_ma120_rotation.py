import unittest
import numpy as np
from ma120_rotation import divergence, peer_stats, early_high


class FormationTest(unittest.TestCase):
    def test_same_two_weeks_define_price_and_rs(self):
        close = np.array([10, 8, 12, 11, 10, 9, 7, 8.0])
        bm = np.array([10, 10, 10, 10, 10, 9, 8, 7.0])
        self.assertTrue(divergence(close, bm, 4))
        self.assertFalse(divergence(close, np.ones(8), 4))
        self.assertIsNone(divergence(close[:6], bm[:6], 4))

    def test_no_adjacent_trough_and_missing_week(self):
        c = np.array([10, 9, 8, 7, 6, 9, 10, 10.0])
        self.assertFalse(divergence(c, c**2, 4))
        c[3] = np.nan
        self.assertIsNone(divergence(c, c**2, 4))

    def test_no_signal_day_or_unfinished_week(self):
        c = np.ones(81)
        c[80] = 5
        self.assertFalse(early_high(c[:80], np.ones(80)))
        self.assertTrue(early_high(c, np.ones(81)))

    def test_remove_own_contribution(self):
        r = np.array([0.1, 2.0, 0.3])
        money = np.array([1.0, 20.0, 2.0])
        a = peer_stats(r, money, np.array([1, 1, 2]), 3)
        self.assertAlmostEqual(a[0][1], 2.1)
        self.assertEqual(a[1][1], 2)
        self.assertEqual(a[2][1], 21)

    def test_confirmation_uses_last_finished_week_only(self):
        from ma120_rotation import week_ends

        days = ["2024-12-27", "2024-12-30", "2024-12-31", "2025-01-03", "2025-01-06"]
        ends = week_ends(days)
        self.assertEqual(ends.tolist(), [0, 3])
        self.assertEqual(ends[ends < 3].tolist(), [0])

    def test_peer_confirmation_is_independent_of_own_jump(self):
        from types import SimpleNamespace
        from ma120_rotation import sector_history, sector_signal

        market = SimpleNamespace(shape=(122, 11))
        markets = np.ones((122, 11))
        markets[1:101] = 0.999
        markets[101:] = 1.002
        market.close = markets.cumprod(axis=0)
        amount = np.ones(market.shape)
        market.fields = {"amount": amount}
        ids = np.ones(market.shape, dtype=int)

        def result():
            return sector_signal(
                market, 121, 0, np.ones(122), ids, sector_history(market, ids)
            )

        x = result()
        market.close[120, 0] *= 5
        amount[120, 0] = 1000
        y = result()
        self.assertAlmostEqual(x["peer20"], y["peer20"])
        self.assertAlmostEqual(x["share_ratio"], y["share_ratio"])
        self.assertFalse(x["rotation"])
        self.assertTrue(y["turn"])
        self.assertTrue(y["chain"])
        self.assertFalse(y["rotation"])


class TestCloseStop(unittest.TestCase):
    def test_stop_first_live_close_and_ignore_prices_after_sale(self):
        from ma120_exits import confirmation

        trades = [dict(symbol="x", entry_price=100, entry_date="b", exit_date="e")]
        days = {k: i for i, k in enumerate("abcdef")}
        c = np.array([55, 98, 94, 90, 86, 77])[:, None]
        self.assertEqual(confirmation(days, {"x": 0}, c, trades, 0.06), {(2, 0)})
        self.assertEqual(confirmation(days, {"x": 0}, c, trades, 0.12), set())
