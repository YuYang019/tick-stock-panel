import unittest
from datetime import date, timedelta

import polars as pl

from dual_reversal import candidates, week_ends


class WeeklyReversalTest(unittest.TestCase):
    start = date(2024, 1, 5)

    def run_case(self, closes, missing=(), warmup=119):
        # Friday-only fixtures model the exchange calendar. The trigger high is 12.
        weeks = [self.start + timedelta(weeks=i) for i in range(-warmup, len(closes))]
        bars = pl.DataFrame(
            {
                "date": weeks,
                "symbol": ["S"] * len(weeks),
                "high": [10] * warmup + [12] + closes[1:],
                "close": [10] * warmup + closes,
                "volume": [int(d not in missing) for d in weeks],
            }
        )
        result = candidates([(self.start, "S")], bars, weeks)
        return [
            ((day - self.start).days // 7, case, round(score, 2))
            for day, _, score, case in result.iter_rows()
        ]

    def test_midweek_trigger_uses_friday_and_previous_week_not_trigger_close(self):
        days = [self.start - timedelta(weeks=i) for i in range(118, 0, -1)]
        trigger = self.start - timedelta(days=2)
        days += [trigger, self.start]
        bars = pl.DataFrame(
            {
                "date": days,
                "symbol": ["S"] * len(days),
                "close": [10] * 118 + [11, 13],
                "high": [10] * 118 + [12, 13],
                "volume": [1] * len(days),
            }
        )
        result = candidates([(trigger, "S")], bars, days)
        self.assertEqual(result["day"].to_list(), [self.start] * 3)
        self.assertEqual(result["score"].round(1).to_list(), [30.0] * 3)

    def test_rise_below_ma_or_above_ma_without_rise_is_insufficient(self):
        self.assertEqual(
            self.run_case([8, 9, 10, 10]), [(2, "A", 11.11), (2, "A_retry", 11.11)]
        )
        self.assertEqual(self.run_case([8, 9, 9, 9]), [])

    def test_holiday_and_incomplete_week(self):
        thu = self.start - timedelta(days=1)
        mon = self.start + timedelta(days=3)
        self.assertEqual(week_ends([thu, mon]), [thu])
        self.assertEqual(week_ends([thu, self.start]), [self.start])
        self.assertEqual(week_ends([]), [])

    def test_retry_only_after_failure_and_structural_high_strict(self):
        self.assertEqual(
            self.run_case([11, 12, 9, 13]),
            [
                (0, "A", 10.0),
                (0, "A_retry", 10.0),
                (3, "A_alt", 44.44),
                (3, "A_retry", 44.44),
            ],
        )

    def test_missing_close_not_filled_and_expiry(self):
        self.assertEqual(self.run_case([11], warmup=118), [])
        self.assertEqual(
            self.run_case([11], missing=[self.start - timedelta(weeks=1)]), []
        )
        self.assertEqual(self.run_case([9, 9, 9, 9, 13]), [])
        self.assertEqual(
            self.run_case([9, 11, 10, 12], missing=[self.start + timedelta(weeks=1)]),
            [(3, "A", 20.0), (3, "A_retry", 20.0)],
        )

    def test_future_changes_do_not_affect_earlier_signals(self):
        expected = self.run_case([9, 11])
        self.assertEqual(expected, [(1, "A", 22.22), (1, "A_retry", 22.22)])
        for future in ([12, 13], [9, 11]):
            observed = self.run_case([9, 11, *future])
            self.assertEqual(expected, [r for r in observed if r[0] < 2])
