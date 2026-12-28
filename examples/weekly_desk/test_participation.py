"""Weekly research visibility and evidence, separate from trade permissions."""

import numpy as np

from .backend import participation, risk


def test_full_ranked_trend_gate_never_uses_the_general_score():
    stocks = {
        k: dict(close=10.0, m10=9.0, m30=8.0, r13=gain, danger=False)
        for k, gain in zip(
            "ABCDEFG", [0.4, 0.2, 0.5, 0.5000000000000002, 0.49, 0.1, 0.4]
        )
    }
    stocks["E"]["danger"] = True
    stocks["F"]["m30"] = 10.0
    stocks["G"]["m10"] = 11
    # B only belongs to the recovery route. C has no general score.
    tape = [
        dict(symbol=k, trend_rank=n)
        for k, n in zip("ABCDEFG", [3, None, 1, 2, 4, 5, 6])
    ]
    result = participation.project("up", tape, stocks)
    assert result["eligible"] == ["C", "A"]
    assert result["missing"] == []
    assert result["raw"] == 6
    assert participation.project("down", tape, stocks)["eligible"] == []
    assert participation.project("missing", tape, stocks)["eligible"] is None
    assert participation.project("transition", tape, stocks)["eligible"] == []
    stocks["C"]["r13"] = None
    partial = participation.project("up", tape, stocks)
    assert partial["missing"] == ["C"] and partial["eligible"] == ["A"]
    assert participation.project("up", [], {})["eligible"] == []


def test_matrix_gate_and_desk_agree_including_boundary_and_missing_prices():
    values = np.array([50, 51, 52, 54, 50, np.nan])
    gain = np.array([0.5, np.nextafter(0.5, 1), 0.23, np.nan, 0.4, 0.3])
    danger = np.array([False, False, True, False, False, False])
    ten = np.array([50, 50, 50, 50, 51, 50])
    eligible, stretched = risk.trend_limits(values, ten, 45, danger, gain)
    assert eligible.tolist() == [True, False, False, False, False, False]
    assert stretched.tolist() == [False, True, False, False, False, False]
