import pandas as pd
import numpy as np
from weekly_phase_transfer import risk_mask


def test_signal_cutoff_thin_lists_ties_unknown_and_order():
    a = pd.DataFrame(1.0 + np.outer(np.arange(16) % 2, [0.01, 0.02, 0.02, 0.05, 0.01]))
    a.loc[2, 4] = np.nan
    pools = {
        ("B", "cap"): {13: [3, 2, 4, 1, 0]},
        ("B", "score"): {13: [1, 0, 4, 2, 3]},
        ("reclaim", "cap"): {13: [3, 0, 2, 4]},
    }
    picks, info = risk_mask(a, pools)
    assert picks["B", "cap"][13] == [2, 4, 1, 0]
    assert picks["B", "score"][13] == [1, 0, 4, 2]
    assert picks["reclaim", "cap"][13] == [3, 0, 2, 4]
    assert info.removed.tolist() == [1, 1, 0]
    a.loc[14:, 3] = 0.1
    assert risk_mask(a, pools)[0] == picks
