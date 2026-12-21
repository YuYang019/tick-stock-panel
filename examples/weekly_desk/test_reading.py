from datetime import date, timedelta
from types import SimpleNamespace

import numpy as np
import pytest

from examples.weekly_desk.backend import quality, reading


def test_full_universe_before_filter_and_missing_history():
    up = 100 + np.arange(52, dtype=float)
    prices = np.column_stack((up, up, up[::-1], up * 0 + 1, up, up))
    prices[-3, 4] = np.nan
    prices[-1, 5] = np.nan
    keys = list("BACDEF")
    scores = quality.score(prices, keys)
    high = prices.copy()
    high[0, 0] = 222
    high[0, 1] = np.nan
    rows = reading.readings(prices, high, ["a"] * 4 + ["b", None], keys, scores)
    assert rows["A"]["rank"] == 1 and rows["B"]["rank"] == 2
    assert "high52" not in rows["A"] and rows["B"]["high52"] == 222
    assert rows["B"]["er"] == 1 and rows["B"]["er_total"] == 2
    assert rows["B"]["peers"] == 3 and rows["B"]["up"] == 1
    assert rows["C"]["er"] == -1 and "rank" not in rows["C"]
    assert rows["D"]["flat"] and "er" not in rows["D"]
    assert "er" not in rows["E"] and "peers" not in rows["E"]
    assert "peers" not in rows["F"]
    assert scores == quality.score(prices, keys)
    assert (
        "high52"
        not in reading.readings(prices, high[-51:], [None] * 6, keys, scores)["B"]
    )


def test_efficiency_measures_distance_not_amplitude():
    a = np.arange(1, 53, dtype=float)
    a[-2] = 38
    p = a[:, None]
    sample = reading.readings(p, p, [None], ["a"], {"a": {}})["a"]
    assert sample["er"] == pytest.approx(26 / (24 + 12 + 14))
    assert sample["drawdown"] == pytest.approx(-0.24)


def test_review_never_fills_missing_closes_or_immature_periods(monkeypatch):
    d = date(2022, 1, 7)
    weeks = [[(d + timedelta(weeks=i), None)] for i in range(6)]
    ext = reading.extension
    monkeypatch.setattr(ext, "calendar", lambda *a, **kw: weeks)
    monkeypatch.setattr(ext, "check_dates", lambda *a: None)
    monkeypatch.setattr(ext, "archive_paths", lambda *a: [1])
    monkeypatch.setattr(ext, "_stamp", lambda files: 1)
    price = np.array([[1, 1], [10, 10], [16, np.nan], [7, 9], [10, 10], [11, 12]])

    def panel(block, symbols):
        assert block == weeks[1:]
        return {"A": 0, "B": 1}, price[1:]

    monkeypatch.setattr(reading.review, "close_panel", panel)
    view = SimpleNamespace(
        day="2022-01-14", root=None, stocks={"A": {}, "B": {}}, reply=lambda **v: v
    )
    result = reading.forward(view)
    assert [r["weeks"] for r in result["periods"]] == [1, 2, 3, 4]
    assert result["rows"]["A"][-1] == pytest.approx(
        dict(gain=0.1, peak=0.6, trough=-0.3)
    )
    assert result["rows"]["B"][0]["gain"] is None
    assert result["rows"]["B"][-1]["gain"] == pytest.approx(0.2)
    assert result["rows"]["B"][-1]["peak"] is None


def test_path_ties_use_symbol_even_when_adding_percentiles_rounds_differently():
    keys = list("ABCDEF")
    data = np.ones((52, len(keys)))
    scores = {
        k: dict(rank=i, total=6, percentiles=[a * 100 / 6, b * 100 / 6, 0])
        for i, (k, a, b) in enumerate(
            zip(keys, [2, 3, 1, 4, 5, 6], [5, 4, 1, 2, 3, 6], strict=True), 1
        )
    }
    result = reading.readings(data, data, [None] * 6, keys, scores)
    assert result["A"]["rank"] + 1 == result["B"]["rank"]
