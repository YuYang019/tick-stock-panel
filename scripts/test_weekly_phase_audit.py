import itertools
import unittest

import numpy as np
import pandas as pd

from weekly_phase_audit import assignment, exposure, match_week, pair_events, summarize


class PhaseAuditTests(unittest.TestCase):
    def test_rectangular_assignment_agrees_with_exhaustive_solution(self):
        rng = np.random.default_rng(17)
        for n in range(1, 5):
            for m in range(n, 6):
                for _ in range(10):
                    cost = rng.integers(0, 8, (n, m)).astype(float)
                    brute = min(
                        sum(cost[i, j] for i, j in enumerate(order))
                        for order in itertools.permutations(range(m), n)
                    )
                    picked = assignment(cost)
                    self.assertEqual(len(set(picked)), n)
                    self.assertEqual(cost[np.arange(n), picked].sum(), brute)

    def test_maximize_usable_pairs_before_minimizing_distance(self):
        # The nearest control for the first event is the only match for the second.
        x = np.array([[0, 1], [0.12, 1], [0.04, 1], [-0.10, 1], [1.4, 1]])
        a = np.array([True, True, False, False, False])
        pairs = match_week(x, a)
        self.assertEqual({(i, j) for i, j, *_ in pairs}, {(0, 3), (1, 2)})
        flipped = match_week(x, ~a)
        self.assertEqual({(i, j) for i, j, *_ in flipped}, {(3, 0), (2, 1)})
        self.assertEqual(match_week(x, np.ones_like(a)), [])
        self.assertEqual(match_week(x[[1, 3]], a[[1, 3]]), [])

    def test_pairing_uses_same_week_not_outcomes(self):
        f = pd.DataFrame(
            dict(
                week=[1, 1, 1, 2, 3],
                symbol=list("abcde"),
                risk=[True, False, False, False, True],
                r13=[0.0, 0.0, 1.0, 0.0, 0.0],
                sigma=[1.0, 1.0, 1.0, 1.0, 1.0],
                ret13=[10, np.nan, 20.0, 1.0, 5.0],
            )
        )
        pairs = pair_events(f, "risk")
        self.assertEqual(pairs[["case", "control"]].values.tolist(), [[0, 1]])
        f["ret13"] = 100
        pd.testing.assert_frame_equal(
            pair_events(f.sample(frac=1, random_state=1), "risk"), pairs
        )

    def test_missing_labels_remove_pair_and_never_reweight_by_pair_count(self):
        f = pd.DataFrame({"ret13": [1, -1, 9, 2, 7, np.nan, 0, 1]})
        p = pd.DataFrame(
            dict(week=[2, 2, 2, 3], case=[0, 2, 4, 6], control=[1, 3, 5, 7])
        )
        result = summarize(p, f, np.arange(52), "ret13")
        self.assertEqual((result["valid"], result["weeks"]), (3, 2))
        self.assertAlmostEqual(result["difference"], ((2 + 7) / 2 - 1) / 2)

    def test_late_equal_peak_has_a_distinct_strictly_earlier_base(self):
        c = np.full((4, 27), 10.0)
        h = c.copy()
        h[:, 0] = 25
        h[:3, 15] = 25
        h[:3, 23] = 19
        h[:3, 26] = 16
        c[:, 15] = 1
        h[1, 26] = 19
        c[2, 3] = np.nan
        runup, lower = exposure(c, h)
        np.testing.assert_allclose(runup, [1.5, 1.5, np.nan, np.nan])
        self.assertEqual(lower.tolist(), [True, False, True, False])
