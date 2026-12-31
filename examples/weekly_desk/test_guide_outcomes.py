"""Evidence visible at the selected close, distinct from an executable signal."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from types import SimpleNamespace

import numpy as np
import polars as pl
import pytest
from fastapi import HTTPException

from examples.weekly_desk import test_line_signals
from examples.weekly_desk.backend import extension
from examples.weekly_desk.backend import guide_outcome_panel as panels
from examples.weekly_desk.backend import guide_outcomes as g

panel = test_line_signals.panel


def fake_panel(n=130, size=21):
    days = [(date(2021, 1, 1) + timedelta(weeks=i)).isoformat() for i in range(n)]
    codes = [f"{j:06}.SZ" for j in range(size)]
    quotes = np.full((n, size), 10.0)
    return panels.Panel(
        days=days,
        codes=codes,
        close=quotes,
        profile=np.full_like(quotes, -1, dtype=np.int16),
        barriers=np.full_like(quotes, np.nan),
        names=None,
    )


def fake_view(p):
    return SimpleNamespace(day=p.days[-1], source="public")


def test_next_week_marks_rising_holding_failed_and_missing_are_different(monkeypatch):
    p = fake_panel()
    p.close[-1, :6] = [11.0, 10.0, 9.7, 9.0, 8.9, np.nan]
    p.barriers[-2, :6] = 9
    p.barriers[-1, :12] = 7  # No outcome yet, must not count.
    monkeypatch.setattr(panels, "read", lambda *_: p)
    result = g.market(fake_view(p))
    batch = result["batches"][0]
    assert batch["day"] == p.days[-2] and batch["end"] == p.days[-1]
    assert batch["total"] == 6 and batch["n"] == 5 and batch["missing"] == 1
    assert batch["up_rate"] == pytest.approx(1 / 5)
    assert batch["held"] == 4 and batch["failed"] == 1
    assert batch["median"] == pytest.approx(-0.03)
    assert result["recent"]["n"] == 5 and result["previous"]["n"] == 0
    assert result["previous"]["up_rate"] is None
    assert len(result["batches"]) == 8
    json.dumps(result, allow_nan=False)


def test_market_signal_agrees_with_legacy_trend_and_holidays(panel):
    panel.source = "test"
    original = g.market(panel)
    assert original["ready"]
    assert original["batches"][0]["day"] < panel.day
    assert original["batches"][0]["up_rate"] == 1
    cal = extension.calendar(panel.root, panel.cut, count=200)
    names = pl.DataFrame({"symbol": [f"S{i:03}" for i in range(120)]})
    prices = list(extension.price_arrays(cal, names))
    for j, row in enumerate(original["batches"], 1):
        v = extension.indicators(*(q[:-j] for q in prices))
        expected = v["trend"] & extension.above(v["close"], v["m30"])
        assert row["total"] == int(expected.sum())
    later = SimpleNamespace(
        root=panel.root,
        cut=panel.cut + timedelta(weeks=1),
        day=(panel.cut + timedelta(days=6)).isoformat(),
        source="test",
    )
    new = g.market(later)
    assert new["batches"][0]["end"] == later.day
    assert original == g.market(panel)
    assert original["batches"][:-1] == new["batches"][1:]
    with pytest.raises(HTTPException) as error:
        g.market(SimpleNamespace(**{**vars(panel), "day": later.day}))
    assert error.value.status_code == 409


def test_sparse_no_future_incomplete_or_stale_data(panel):
    panel.source = "test"
    one = g.similar(panel, "S000")
    assert not one["ready"]
    json.dumps(one, allow_nan=False)
    assert one["sample"]["up_rate"] is None
    data = panel.root / "kline_daily_enriched"
    day = (panel.cut + timedelta(weeks=2)).isoformat()
    path = data / ("date=" + day) / "part.parquet"
    pl.read_parquet(path).with_columns(close=pl.lit(2000.0)).write_parquet(path)
    assert one == g.similar(panel, "S000")
    # An actual missing market session cannot be skipped like a public holiday.
    before = panel.cut - timedelta(weeks=2)
    (data / f"date={before}" / "part.parquet").unlink()
    assert not g.market(panel)["ready"]
    assert not g.similar(panel, "S000")["ready"]


def test_revised_quotes_invalidate_signed_result_and_same_key_is_shared(
    panel, monkeypatch
):
    panel.source = "cache"
    calls = []
    original = panels._build

    def build(*args):
        calls.append(1)
        return original(*args)

    monkeypatch.setattr(panels, "_build", build)
    with ThreadPoolExecutor(3) as pool:
        first = list(pool.map(g.market, [panel] * 3))
    assert first[0] == first[1] == first[2] and len(calls) == 1
    path = panel.root / "kline_daily_enriched" / f"date={panel.day}" / "part.parquet"
    pl.read_parquet(path).with_columns(close=pl.lit(0.01)).write_parquet(path)
    second = g.market(panel)
    assert second["batches"][0]["failed_rate"] == 1
    assert first[0]["batches"][0]["failed_rate"] == 0
    assert len(calls) == 2


def test_peer_comparison_ignores_self_and_insufficient_members():
    returns = np.array([3.0, 1, 1, 1, 0, 0, 8, 8, 8, 8, 8, np.nan, -5, -4, -3, -2])
    industries = np.array([1] * 6 + [2] * 6 + [0] * 4)
    mask = panels._peer_status(returns, industries)
    # median of the market is 1. First company cannot improve its peers.
    assert mask[0] == 0
    assert (mask[6:] == -1).all()


def test_matching_excludes_query_and_mature_paths_with_missing_middle(monkeypatch):
    p = fake_panel()
    starts = np.array([30, 43, 56, 69, 82, 95, 108])
    p.profile[starts, :11] = 19
    p.profile[starts, 11:] = 18
    p.profile[starts + 1, :11] = 19  # Same company within 13 weeks.
    p.profile[starts + 1, 11:] = 18
    p.profile[-1, 0] = 19
    p.profile[-13, :] = p.profile[30]  # Only 12 subsequent closes.
    p.close[:, 0] = np.nan
    p.close[-1, 0] = 10
    for w in starts:
        p.close[w + 13, 1:6] = 14
        p.close[w + 13, 6:11] = 7
    p.close[33, 3] = np.nan
    monkeypatch.setattr(panels, "read", lambda *_: p)
    result = g.similar(fake_view(p), p.codes[0])
    assert result["ready"]
    assert result["end"] == p.days[108]
    x = result["sample"]
    assert x["n"] == 69 and x["total"] == 70 and x["missing"] == 1
    assert x["weeks"] == 7 and x["symbols"] == 10
    assert result["baseline"]["n"] == 70
    assert {r["kind"] for r in result["cases"]} == {"上涨", "下跌"}
    for row in result["cases"]:
        assert row["symbol"] != p.codes[0]
        assert row["path"][0] == {"day": row["day"], "gain": 0.0}
        assert row["path"][-1]["day"] == row["end"] <= p.days[-1]
        assert row["path"][-1]["gain"] == row["gain"]
        assert len(row["path"]) == 14
    json.dumps(result, allow_nan=False)


def test_each_week_has_equal_weight_even_in_a_crowded_run():
    d = np.array([2, 3, 3, 3, 3])
    g1 = np.array([0.30, -0.20, -0.20, -0.20, -0.20])
    weights = g._weights(d)
    assert weights.sum() == pytest.approx(1)
    assert np.sum(weights[g1 > 0]) == pytest.approx(0.5)
    assert g._quantiles(g1, weights, [0.25, 0.75]) == pytest.approx([-0.2, 0.3])


def test_small_terminal_peer_group_is_not_a_zero_or_an_index_error():
    assert panels._peer_status(np.array([1.0]), np.array([2])).tolist() == [-1]
    ret = np.arange(10, dtype=float)
    sector = np.array([1] * 6 + [2] * 3 + [3])
    values = panels._peer_status(ret, sector)
    assert set(values[6:]) == {-1}


def test_quick_window_starting_across_a_month_retains_all_eight_batches(panel):
    # July spills into August. Coverage must consider every market session,
    # not just the months in which the weeks ended.
    panel.source = "daily"
    wk = date(2024, 5, 3)
    panel.cut = wk + timedelta(weeks=43)
    panel.day = panel.cut.isoformat()
    import hashlib

    folder = panel.root / "kline_daily_enriched"
    first = pl.read_parquet(folder / f"date={wk}" / "part.parquet")
    more = wk - timedelta(days=3)
    path = folder / f"date={more}" / "part.parquet"
    path.parent.mkdir()
    first.with_columns(date=pl.lit(more)).write_parquet(path)
    manifest = panel.root / "research/p0/current.json"
    meta = json.loads(manifest.read_text())
    data = pl.DataFrame(
        {
            "trade_date": ["20240430"] * len(first),
            "ts_code": first["symbol"],
            "listed": [True] * len(first),
            "is_st": [False] * len(first),
        }
    )
    import io

    blob = io.BytesIO()
    data.write_parquet(blob)
    hashcode = hashlib.sha256(blob.getvalue()).hexdigest()
    (manifest.parent / "objects" / (hashcode + ".parquet")).write_bytes(blob.getvalue())
    meta["files"]["features/202404"] = {"sha256": hashcode}
    manifest.write_text(json.dumps(meta))
    assert len(g.market(panel)["batches"]) == 8


def test_incomplete_quote_universe_cannot_be_read_as_an_economy_wide_result(panel):
    panel.source = "partial"
    path = panel.root / "kline_daily_enriched" / f"date={panel.day}" / "part.parquet"
    pl.read_parquet(path).head(10).write_parquet(path)
    assert not g.market(panel)["ready"]
    assert not g.similar(panel, "S001")["ready"]


def test_features_use_dated_industry_and_exclude_future_columns():
    n, m = 68, 25
    close = (100 + np.arange(n)[:, None]) * (
        1 + 0.00001 * np.arange(m)[None, :]
    ) ** np.arange(n)[:, None]
    volume = np.ones_like(close)
    high = close.copy()
    groups = np.broadcast_to(np.repeat([1, 2], [13, 12]), (n, m)).copy()
    states = ["up"] * n
    admitted = np.ones((n, m), bool)
    admitted[51:, 24] = False
    admitted[:51, 0] = False
    coded, barriers = panels._features(close, volume, high, admitted, groups, states)
    assert coded[50, 24] >= 0 and coded[51, 24] < 0
    assert coded[50, 0] < 0 and coded[51, 0] >= 0
    assert not np.isfinite(barriers[51, 24])
    close[52:] = np.nan
    volume[52:] = 2
    groups[52:] = 0
    with np.errstate(all="ignore"):
        recheck = panels._features(close, volume, high, admitted, groups, states)
    assert np.array_equal(coded[:52], recheck[0][:52])
    assert np.array_equal(barriers[:52], recheck[1][:52], equal_nan=True)


def test_reference_undercoverage_hides_probabilities(monkeypatch):
    p = fake_panel()
    p.profile[30:105:13, :11] = 19
    p.profile[30:105:13, 11:] = 18
    p.profile[-1, 0] = 19
    p.close[34:105:13, 1:4] = np.nan
    monkeypatch.setattr(panels, "read", lambda *_: p)
    result = g.similar(fake_view(p), p.codes[0])
    assert result["sample"]["n"] == 42
    assert result["sample"]["total"] == 60
    assert not result["ready"] and result["sample"]["median"] is None
    assert not result["cases"]


def test_index_gap_cannot_borrow_future_or_substitute_current_state(panel):
    panel.source = "index"
    prior = panels.read(panel, True)
    assert (prior.profile[-1] >= 0).any()
    path = panel.root / "kline_index_enriched" / f"date={panel.day}" / "part.parquet"
    frame = pl.read_parquet(path)
    frame.with_columns(symbol=pl.lit("000001.SH")).write_parquet(path)
    invalid = panels.read(panel, True)
    assert (invalid.profile[-1] < 0).all()
    assert np.array_equal(invalid.profile[:-1], prior.profile[:-1])
    assert g.market(panel)["ready"]
    frame.with_columns(symbol=pl.lit("000985.SH")).write_parquet(path)
    assert np.array_equal(panels.read(panel, True).profile, prior.profile)


def test_small_feedback_move_uses_the_same_sign_as_the_replay():
    p = fake_panel(size=100)
    p.barriers[-9:-1] = 9
    p.close[-1, 0] = 8
    report = g._feedback(p)
    assert report["comparable"]
    assert report["recent"]["failed_rate"] == pytest.approx(0.0025)
    assert report["previous"]["failed_rate"] == 0
    assert "上升" in report["headline"]
