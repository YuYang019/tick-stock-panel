"""Dates, frozen references and coverage boundaries for the weekly desk."""

from datetime import date, timedelta
from types import SimpleNamespace

import numpy as np
import polars as pl
import pytest
from fastapi import HTTPException

from examples.weekly_desk.test_discovery import fixture_archive

from examples.weekly_desk.backend import continuity, daily_watch, mainlines


def test_frozen_levels_use_only_earlier_highs_and_keep_gap_unknown():
    p = np.full((41, 4), 9.0)
    high = p.copy()
    low = p.copy()
    high[-7] = 11.49
    high[-5] = 15.07
    p[-5] = [13.14, 10, 7, 13.14]
    p[-4] = 13.76
    low[-4] = [12.41, 10, 6, np.nan]
    low[-5] = 7
    high[-4] = 14
    high[-6, 3] = np.nan
    active = np.ones(p.shape, bool)
    ten = np.full(p.shape, 9.0)
    trail = continuity.trails(p, high, low, ten, ten, active)
    assert trail[0][0][2:] == [11.49, 1]
    assert trail[0][1][:3] == [13.76, 12.41, 15.07]
    assert trail[1][0][2:] == [11.49, 2]
    assert trail[2][0][2:] == [9, 3]
    assert trail[3][0][2] is None and trail[3][1][1] is None
    high[-3:] *= 50
    assert continuity.trails(p, high, low, ten, ten, active)[0][:2] == trail[0][:2]
    active[-1, 0] = False
    assert continuity.trails(p, high, low, ten, ten, active)[0][-1][0] is None


def test_market_review_keeps_off_board_winners_and_unknown_gaps():
    prices = np.array([[10, 10, 10, 10], [15, 8, np.nan, 17], [11, 7, 18, np.nan]])
    days = ["2026-11-27", "2026-12-04", "2026-12-11"]
    frames = {
        days[0]: dict(version="priority-3", ranks={"B": 19}, selected=["B"]),
        days[1]: dict(version="priority-3", ranks={"A": 5}, selected=["A"]),
        days[2]: None,
    }
    rows = continuity.outcomes(
        days, prices, {k: i for i, k in enumerate("ABCD")}, frames
    )
    assert rows["A"]["hit"] == days[1] and rows["A"]["first"] == days[1]
    assert rows["A"]["rank"] is None and rows["B"]["rank"] == 19
    assert rows["B"]["hit"] is None and rows["B"]["low"] < -0.29
    assert rows["C"]["hit"] is None and rows["C"]["gain"] == 0.8
    assert rows["D"]["gain"] is None and rows["D"]["peak"] is None
    prices[-1] *= 9
    then = continuity.outcomes(days[:2], prices[:2], {"A": 0}, frames)
    assert then["A"]["gain"] == 0.5


def test_fixed_industry_compares_same_members_only():
    p = np.full((18, 7), 10.0)
    p[-1] = [12, 11, 8, 10, 9, np.nan, 70]
    r = mainlines.cohort(p, list(range(6)), "2026-12-04", 2)
    assert r["held"] == 3 and r["valid"] == 5 and r["size"] == 6
    assert r["gain"] == 0 and r["ma"] == 2 and r["ma_valid"] == 5
    p[-1, 2] = np.nan
    r = mainlines.cohort(p, list(range(6)), "2026-12-04", 2)
    assert r["gain"] is None and r["valid"] == 4


def test_recent_daily_low_matches_dates_without_reconstructing_missing_low():
    block = np.full((20, 1, 5), 12.0)
    block[-2, 0, 2] = 9.30
    row = daily_watch.observations(block, ["A"])["A"]
    assert row["lows"][-2] == 9.30 and len(row["lows"]) == len(row["recent"]) == 7
    block[-2, 0, 2] = np.nan
    assert "A" not in daily_watch.observations(block, ["A"])


def test_full_window_uses_actual_trading_close_and_no_future_fill(
    tmp_path, monkeypatch
):
    # The final exchange week ends Thursday, then the next available Friday
    # must not leak into a requested 26-week review.
    cut = date(2025, 6, 27)
    dates = [cut - timedelta(weeks=i) for i in range(36, 0, -1)]
    dates.extend([cut - timedelta(days=1), cut + timedelta(weeks=1)])
    fixture_archive(tmp_path, dates)
    for i, day in enumerate(dates):
        path = tmp_path / "kline_daily_enriched" / f"date={day}"
        path.mkdir(parents=True)
        pl.DataFrame(
            {
                "date": [day] * 2,
                "symbol": ["A", "B"],
                "volume": [3, 0 if i == 36 else 2],
                "close": [100 if day > cut else 10 + i, 18],
            }
        ).write_parquet(path / "part.parquet")
    final = dates[-2].isoformat()
    start = dates[-28].isoformat()
    view = SimpleNamespace(
        root=tmp_path, cut=cut, day=final, reply=lambda **result: result
    )
    # Prior-generation rankings cannot be counted as valid.
    old = {"version": "priority-2", "selected": ["A"], "ranks": {"A": 1}}
    batches = {start: old, final: None}
    monkeypatch.setattr(continuity.lifecycle, "archive", lambda v, n: batches)
    report = continuity.report(view, 26)
    assert report["days"][0] == start and report["days"][-1] == final
    assert report["public"] is None and not report["covered"]
    assert report["rows"]["B"]["gain"] is None
    assert report["rows"]["A"]["peak"] == pytest.approx(46 / 20 - 1)
    assert report["rows"]["A"]["first"] is None
    assert report["rows"]["A"]["hit"] == dates[20].isoformat()
    assert not report["rebuilt"]
    with pytest.raises(HTTPException, match="期限"):
        continuity.report(view, 3)
    batches[start] = {
        **old,
        "version": "priority-3",
        "source_id": "original",
        "recorded": True,
        "revision": "v3",
    }
    revised = continuity.report(view, 26)
    assert revised["covered"] == [start]
    assert revised["public"]["items"] == [{"symbol": "A", "rank": 1}]
    assert revised["rows"]["A"]["first"] == start


def test_late_public_board_has_fixed_lookback_and_preserves_live_order():
    # A backfill can begin on 09-18, so the raw file selected the 09-04 alert
    # again. It is not evidence that the stock was published twice.
    days = ["2026-08-21", "2026-08-28", "2026-09-04", "2026-09-11", "2026-09-18"]
    raw = {}
    for i, day in enumerate(days):
        symbols = [f"{i}-{j}" for j in range(12)]
        if i in (2, 4):
            symbols[5] = "repeat"
        raw[day] = dict(
            version="priority-3",
            recorded=False,
            ranks={k: j + 1 for j, k in enumerate(symbols)},
            alerts=("repeat",) if i in (2, 4) else (),
            selected=tuple(symbols[:10]),
        )
    last = days[-1]
    first = raw[last]["selected"]
    assert "repeat" in first
    review = continuity.lifecycle.review_boards
    rebuilt = review(raw, [last])[last]
    assert rebuilt["reconstructed"] and "repeat" not in rebuilt["selected"]
    assert "4-10" in rebuilt["selected"]
    assert rebuilt["selected"][:5] == first[:5]
    assert raw[last]["selected"] == first
    # Completion order and warm caches do not influence the five-week replay.
    reordered = dict(reversed(list(raw.items())))
    reordered[days[1]] = dict(raw[days[1]], selected=("4-10",))
    assert review(reordered, [last]) == {last: rebuilt}
    for bad in (None, dict(raw[days[2]], version="priority-2")):
        assert not review({**raw, days[2]: bad}, [last])
    true_publication = dict(raw[last], recorded=True)
    assert review({last: true_publication}, [last])[last]["selected"] == first
    assert review({**raw, last: true_publication}, [last])[last] == true_publication


def test_publication_timestamp_uses_friday_at_shanghai_close():
    # Thursday was the last session that week. A later rebuild is labelled
    # as such, and it must not invent a personal display.
    recorded = continuity.lifecycle.recorded_in_week
    entry = dict(day="2026-06-18")
    assert not recorded(entry)
    assert not recorded(dict(entry, created_at="2026-06-19T15:59:59+08:00"))
    assert recorded(dict(entry, created_at="2026-06-19T08:00:00Z"))
    assert recorded(dict(entry, created_at="2026-06-26T15:59:59+08:00"))
    assert not recorded(dict(entry, created_at="2026-06-26T16:00:00+08:00"))
    assert not recorded(dict(entry, created_at="broken"))


def test_rotation_and_recent_verified_boards_are_independent(monkeypatch):
    days = [str(date(2026, 10, 23) + timedelta(weeks=i)) for i in range(9)]
    frames = {}
    for i, day in enumerate(days):
        keys = [f"{i}-{k}" for k in range(10)]
        frames[day] = dict(
            version="priority-3",
            revision=f"r-{i}",
            source_id=f"src-{i}",
            selected=keys,
            ranks={k: j + 1 for j, k in enumerate(keys)},
            alerts=[keys[-1]],
            recorded=day == days[-1],
        )
    view = SimpleNamespace(day=days[-1])
    monkeypatch.setattr(continuity.lifecycle, "archive", lambda v, n: frames)
    current = dict(day=view.day, previous_day=days[-2], rows=[], selected=keys)
    board = continuity.lifecycle.reading(view, current)
    assert board["rotation_ready"]
    assert board["rotation"]["selected"] == keys
    assert board["previous_picks"] == board["recent_picks"][-1]
    assert [r["day"] for r in board["recent_picks"]] == days[-5:-1]
    assert all(r["reconstructed"] for r in board["recent_picks"])


def test_follow_backfill_only_requests_preceding_gap(monkeypatch):
    from examples.weekly_desk.backend import agent

    life = continuity.lifecycle
    days = [str(date(2026, 10, 23) + timedelta(weeks=i)) for i in range(9)]
    frames = {day: None for day in days}
    calls = []

    def seed(day):
        i = days.index(day)
        keys = [f"{i}-{k}" for k in range(10)]
        frames[day] = dict(
            version="priority-3",
            revision=f"rev-{i}",
            source_id=f"src-{i}",
            selected=keys,
            ranks={k: j + 1 for j, k in enumerate(keys)},
            alerts=(),
            recorded=False,
        )

    def fill(prior):
        calls.append(prior.day)
        for d in days[:4]:
            seed(d)

    for d in days[-5:]:
        seed(d)
    view = SimpleNamespace(day=days[-1], root="temporary")
    monkeypatch.setattr(life, "archive", lambda v, n: frames)
    monkeypatch.setattr(agent, "View", lambda root, d: SimpleNamespace(day=str(d)))
    monkeypatch.setattr(life.priority, "read", fill)
    assert life.recent_picks(view) == []
    original = frames[days[-1]]
    picks = life.fill_recent(view)
    assert [r["day"] for r in picks] == days[-5:-1]
    assert life.fill_recent(view) == picks
    assert calls == [days[3]]
    assert original is frames[days[-1]]
    assert all(set(row) == {"symbol", "rank"} for r in picks for row in r["items"])
