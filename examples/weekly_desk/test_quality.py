import json

import numpy as np
import polars as pl
import pytest

from examples.weekly_desk.backend import quality


def test_equal_rank_slope_gaps_and_drawdown():
    series = 100 * 1.02 ** np.arange(36)
    a = np.column_stack([series, series, series[::-1], series, series])
    a[0, 3] = np.nan
    a[-1, 4] = 0
    rows = quality.score(a, ["B", "A", "D", "E", "F"])
    assert list(rows) == ["B", "A", "D", "E", "F"]
    q = rows["A"]
    assert (q["rank"], q["total"], rows["B"]["rank"]) == (1, 2, 2)
    assert q["hold"] == 26 and q["fit"] == pytest.approx(1)
    assert q["score"] == pytest.approx(75)
    assert q["consecutive"] == 26
    assert q["weekly_rate"] == pytest.approx(0.02)
    assert q["gain26"] == pytest.approx(1.02**26 - 1)
    assert {"residual","legacy_rank","legacy_score"}.isdisjoint(q)
    assert q["drawdown"] == 0
    assert rows["D"]["reason"] == "direction"
    assert rows["D"]["weekly_rate"] < 0
    assert rows["E"]["reason"] == "history"
    assert rows["F"]["reason"] == "invalid"
    a[-1, 0] *= 0.8
    b = quality.score(a[:, :1], ["B"])["B"]
    assert b["drawdown"] == pytest.approx(-0.184)
    assert b["consecutive"] == 0
    assert b["broken"] and not b["intact"] and b["rank"] == 1
    json.dumps(rows, allow_nan=False)


def test_wicks_volume_and_context_are_independent():
    o = np.array([10, 11, 10, 10, np.nan, 10])
    h = np.array([15, 12, 10, 15, 15, 15])
    low = np.array([9, 6, 10, 9, 9, 9])
    close = np.array([11, 12, 10, 11, 11, 11])
    vol = np.array([1.5, 1.8, 3, np.nan, 1.6, 1.2])
    signals = quality.candles(o, h, low, close, vol, np.array([14, 14, 12, 14, 14, 14]))
    assert signals[0]["upper"] == pytest.approx(4 / 6)
    assert signals[0]["rejection"] and signals[0]["heavy"]
    assert signals[1]["long_lower"] and not signals[1]["rejection"]
    assert signals[2]["upper"] is None and signals[2]["heavy"]
    assert signals[3]["heavy"] is None and signals[3]["long_upper"]
    assert signals[4]["lower"] is None
    assert not signals[5]["heavy"] and signals[5]["long_upper"]
    json.dumps(signals, allow_nan=False)


def test_empty_no_trend():
    assert quality.score(np.ones((36, 1)), ["S"])["S"]["score"] is None
    assert quality.score(np.ones((35, 1)), ["S"])["S"]["reason"] == "history"
    assert quality.score(np.ones((36, 0)), []) == {}


def test_prior_constituents_for_quality_and_industry():
    from datetime import date, timedelta

    # Former member Z must not get replaced with newcomer A in prior weeks.
    names = list("ABCDEFGHIJZ")

    def group(keys):
        return pl.DataFrame({"symbol": keys, "l3_name": ["同行"] * len(keys)})

    pools = [group(names[1:]) for _ in range(4)] + [group(names[:-1])]
    dates = [[(date(2025, 1, 3) + timedelta(weeks=i), None)] for i in range(40)]
    c = np.repeat((100 * 1.01 ** np.arange(40))[:, None], 11, axis=1)
    matrices = (c, c, c, c, c * 0.98, c * 1.03, c)
    q = quality.project(dates, pools, {k: i for i, k in enumerate(names)}, matrices)
    assert q["total"] == 10
    assert q["rows"]["A"]["new"] and "Z" not in q["rows"]
    assert q["industries"][0]["counts"] == [1] * 5
    assert q["industries"][0]["valid"] == 10
    assert len(q["rows"]["A"]["best_weeks"]) == 3
    assert q["rows"]["A"]["gain26"] == pytest.approx(1.01**26 - 1)
    assert all(w["day"] <= q["day"] for w in q["rows"]["A"]["best_weeks"])
    assert not quality.sectors(group(names[:4]), q["rows"])


def test_blind_pairs_do_not_select_on_subsequent_prices():
    n = 49
    days = list(range(n))
    pool = pl.DataFrame({"symbol": ["A", "B"], "name": ["甲", "乙"]})
    c = np.column_stack(
        (
            1.01 ** np.arange(n),
            1.01 ** np.arange(n) * (1 + 0.08 * (-1.0) ** np.arange(n)),
        )
    )

    def query(reveal):
        return quality.blind(
            (c, c, c, c, c * 0.98, c * 1.01, c), pool, ["A", "B"], days, reveal
        )

    first = query(False)
    assert first["observation"] == 35 and len(first["pairs"]) == 1
    assert set(first["pairs"][0][0]) == {"bars"}
    c[-1, 0] = np.nan
    c[-1, 1] *= 3
    assert first == query(False)
    a, b = query(True)["pairs"][0]
    assert a["symbol"] == "A" and a["after"] is None
    assert b["symbol"] == "B" and b["after"] > 1


def test_volume_study_locks_the_signal_before_measuring_the_next_eight_weeks():
    from examples.weekly_desk.study_volume import events

    close = (1.02 ** np.arange(36))[:, None]
    high = close * 1.01
    high[27] = close[27] * 1.20
    volume = np.ones_like(close)
    volume[27] = 2

    def study():
        return events(
            close, volume, high, close * 0.99, close, np.ones_like(close, dtype=bool)
        )

    first = study()
    assert first["week"].tolist() == [27]
    assert first["risk"][0] > 0
    close[-1] = close[27] * 0.7
    high[-1] = close[-1] * 1.01
    changed = study()
    assert changed["risk"][0] == pytest.approx(-0.3)
    for key in ("heavy", "peak", "upper", "breakout"):
        assert first[key].tolist() == changed[key].tolist() == [True]
