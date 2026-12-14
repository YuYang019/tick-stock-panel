import unittest
from types import SimpleNamespace

import numpy as np
import pandas as pd

from weekly_lead_audit import block_interval, leave_years, overlap, paired, validate
from weekly_lead_reconcile import replay, trailing_amount


class LeadAuditTests(unittest.TestCase):
    def test_prior_turnover_includes_signal_day_and_never_future_day(self):
        amount = np.full((21, 1), 100.0)
        amount[0, 0] = np.nan
        amount[19, 0] = 300
        self.assertEqual(trailing_amount(amount)[19, 0], 105)
        amount[20, 0] = 1e8
        self.assertEqual(trailing_amount(amount)[19, 0], 105)

    def test_sale_uses_previous_close_capacity_and_carries_residual(self):
        price = np.full((5, 1), 10.0)
        p = SimpleNamespace(
            days=list("abcde"),
            codes=["000001.SZ"],
            pools={0: [0]},
            due={0: 2},
            marks=price,
            op=price,
            raw_open=price,
            raw_close=price,
            amount=np.full_like(price, 1e6),
            volume=np.full_like(price, 1000),
            low=price,
            high=price,
            st=np.zeros_like(price, dtype=bool),
            basis=np.array([20e6, 0, 4e6, 10e6, 0])[:, None],
            fillable=lambda i, j, side: True,
            rate=lambda j, i: 0.1,
        )
        nav, fills, left = replay(p, capacity=0.01)
        self.assertEqual(left, 0)
        self.assertEqual(fills.day.tolist(), ["b", "d", "e"])
        self.assertEqual(fills.amount.tolist(), [100000, 40000, 60000])
        p.amount[1, 0] = 2000
        altered, other, _ = replay(p, capacity=0.01)
        np.testing.assert_array_equal(nav, altered)
        self.assertGreater(other.fraction.iloc[0], 1)

    def test_pair_before_filtering_and_equal_weight_weeks(self):
        x = pd.DataFrame(
            dict(
                day=["a"] * 6 + ["b"] * 2,
                method=["both"] * 3 + ["strength"] * 3 + ["both", "strength"],
                rank=[1, 2, 3, 1, 2, 3, 1, 1],
                score=[np.nan, 5, 6, 99, 1, 2, 2, 4],
            )
        )
        w, n, m = paired(x, "strength", "score", ["a", "b", "c"])
        self.assertEqual((n, m), (4, 3))
        self.assertEqual((w.both - w.control).mean(), 1)
        self.assertTrue(w.loc["c"].isna().all())

    def test_block_includes_blank_weeks_and_truncates(self):
        x = np.array([0, np.nan, np.nan, 1, 5, 2, 0.0])
        rng = np.random.default_rng(33)
        pos = rng.integers(len(x), size=(123, 3))
        raw = (pos[:, :, None] + np.arange(3)).reshape(123, -1)[:, : len(x)] % len(x)
        direct = np.nanmean(x[raw], axis=1)
        np.testing.assert_allclose(
            block_interval(x, 3, 123, 33), np.quantile(direct, [0.025, 0.975])
        )
        self.assertTrue(np.isnan(block_interval(np.full(30, np.nan))).all())

    def test_omitted_year_also_removes_last_year_labels(self):
        days = (
            pd.date_range("2019-01-04", periods=140, freq="W-FRI")
            .strftime("%Y-%m-%d")
            .tolist()
        )
        x = np.ones(127)
        x[39:104] = 100
        cut = next(r for r in leave_years(x, days) if r["omitted"] == 2020)
        self.assertEqual(cut["difference"], 1)
        self.assertEqual(cut["weeks"], 62)

    def test_counts_rank_and_budget(self):
        methods = ["strength", "divergence", "rotation", "matched", "both"]
        days = (
            pd.date_range("2020-01-03", periods=15, freq="W-FRI")
            .strftime("%Y-%m-%d")
            .tolist()
        )
        w = pd.DataFrame(
            dict(day=days[:2], budget=[1, 0], **{m: [1, 0] for m in methods})
        )
        p = pd.DataFrame(dict(day=days[0], method=methods, rank=1, symbol="A"))
        self.assertEqual(len(validate(w, p, days, "symbol", 10)), 5)
        for w1, p1 in [
            (w.iloc[:1], p),
            (w, p.assign(rank=2)),
            (w, p.iloc[:-1]),
            (w.assign(budget=0), p),
        ]:
            with self.assertRaises(ValueError):
                validate(w1, p1, days, "symbol", 10)

    def test_partial_overlap_and_invalid_matched_control(self):
        p = pd.DataFrame(
            dict(
                day="a",
                method=["both", "both", "divergence", "divergence"],
                rank=[1, 2, 1, 2],
                symbol=["a", "b", "b", "c"],
                r13=[3, 2, 2, 1],
                rotation=False,
                divergence=True,
            )
        )
        common = overlap(p, "divergence", "symbol", "r13")
        self.assertEqual(
            (common["pairs"], common["in_both"], common["same_rank"]), (2, 1, 0)
        )
        with self.assertRaises(ValueError):
            overlap(
                p.replace({"method": {"divergence": "matched"}}),
                "matched",
                "symbol",
                "r13",
            )
