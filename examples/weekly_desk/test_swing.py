"""Weekly focus: separate raw discovery, reminders and portfolio permissions."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from types import SimpleNamespace
import hashlib
import json
import numpy as np
import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from examples.weekly_desk import archive
from examples.weekly_desk.backend import changes, extension, swing
from examples.weekly_desk.test_discovery import END, fixture_archive


def test_weekly_ties_industry_and_independent_reminder_budgets():
    # Original input order is descending capitalization. C and A tie on strength.
    quotes = {
        "A": (10, 10.0, True, False, "metal"),
        "B": (13, 20.0, True, False, "water"),
        "C": (10, 30.0, True, False, "water"),
        "D": (9, 40.0, True, False, None),
        "E": (8, 50.0, True, False, None),
        "F": (5, 60.0, False, True, "metal"),
    }
    weeks = [((END + timedelta(weeks=i)).strftime("%Y%m%d"), quotes) for i in range(6)]
    first = swing.replay(weeks[:1])
    assert first["cap_picks"] == ["A", "B", "C"]
    assert first["picks"] == ["B", "A", "D"]
    assert first["shortlist"] == ["B", "A", "D", "E"]
    assert first["reversal"] == ["F"]
    assert len(first["candidates"]) == 6
    second = swing.replay(weeks[:2])
    assert second["picks"] == ["C", "E"]
    assert second["shortlist"] == ["C"]
    assert "此前四周" in second["candidates"][0]["reason"]
    assert swing.replay(weeks[:5])["picks"] == []
    assert swing.replay(weeks)["picks"] == first["picks"]


def test_first_observation_keeps_original_price_and_both_routes():
    book = swing.replay(
        [
            ("20250620", {"A": (2, 20.0, False, True, "K")}),
            ("20250627", {"A": (4, 30.0, True, True, "M")}),
        ]
    )
    (a,) = book["candidates"]
    assert a["first_reversal"] == "2025-06-20" and a["last_reversal"] == "2025-06-27"
    assert a["initial_close"] == a["first_reversal_close"] == 20
    assert a["first_trend_close"] == 30 and a["first_trend"] == "2025-06-27"
    assert a["trend_rank"] == a["reversal_rank"] == 1


def test_strength_uses_contemporaneous_denominator_and_average_ties():
    assert swing._strong(np.array([0.0, 2.0, 4.0, 4.0, 6.0, np.nan])).tolist() == [
        False,
        False,
        False,
        False,
        True,
        False,
    ]
    assert swing._strong(np.array([0.0, 2.0, 3.0, 4.0, 6.0, np.nan])).sum() == 2
    assert not swing._strong(np.full(5, np.nan)).any()


def _write(root, day, value):
    folder = root / "kline_daily_enriched" / f"date={day}"
    folder.mkdir(parents=True, exist_ok=True)
    pl.DataFrame(
        dict(
            date=[day] * 2,
            symbol=["A", "B"],
            close=[value, 10.0],
            raw_close=[value / 2, 10.0],
            volume=[100.0, 100.0],
            high=[value, 10.0],
            amount=[30000.0, 50000.0],
        )
    ).write_parquet(folder / "part.parquet")


def _fixture(root):
    dates = [END - timedelta(weeks=n) for n in range(52, -1, -1)]
    fixture_archive(root, dates)
    home = root / "research/p0"
    manifest = home / "current.json"
    data = json.loads(manifest.read_bytes())
    for i, d in enumerate(dates):
        _write(root, d, 100.0 + i)
    cap = pl.DataFrame(
        [(d.strftime("%Y%m%d"), sym, 50.0) for d in dates for sym in ["A", "B"]],
        schema=["trade_date", "ts_code", "total_mv"],
        orient="row",
    )
    for month in {d.strftime("%Y%m") for d in dates}:
        subset = cap.filter(pl.col("trade_date").str.starts_with(month))
        key = hashlib.sha256(month.encode()).hexdigest()
        subset.write_parquet(home / "objects" / (key + ".parquet"))
        data["files"]["daily_basic/" + month + "01"] = {"sha256": key}
    manifest.write_text(json.dumps(data))
    return dates


def test_real_route_cache_ignores_future_and_invalidates_history(tmp_path, monkeypatch):
    app = FastAPI()
    monkeypatch.setattr(extension, "_context", SimpleNamespace(data_dir=tmp_path))
    extension.setup(app)
    url = "/api/extensions/research.weekly-desk/swing?as_of=" + END.isoformat()
    with TestClient(app) as client:
        assert client.get(url).status_code == 422
        dates = _fixture(tmp_path)
        with ThreadPoolExecutor(max_workers=3) as pool:
            replies = list(pool.map(lambda _: client.get(url), range(3)))
        assert all(
            r.status_code == 200 and r.content == replies[0].content for r in replies
        )
        assert replies[0].headers["cache-control"] == "no-store"
        board = replies[0].json()
        digest = board.pop("revision")
        assert digest == swing._digest(board)
        assert board["market"]["state"] == "missing"
        assert board["ready"] and board["picks"] == []
        (candidate,) = board["candidates"]
        assert candidate["first_trend"] == dates[48].isoformat()
        assert candidate["strong_weeks"] == 13 and candidate["adv20"] == 30000
        _write(tmp_path, END + timedelta(weeks=1), 9999.0)
        assert client.get(url).content == replies[0].content
        # A one-week failed breakout should delay the first observation.
        _write(tmp_path, dates[48], 146.0)
        changed = client.get(url).json()
        assert changed["revision"] != digest
        assert changed["candidates"][0]["first_trend"] == dates[49].isoformat()
        assert (
            changed["source_id"]
            == json.loads(extension.snapshot(tmp_path, END))["swing"]["source_id"]
        )
        # A deep break also destroys the rising MA20, so there are no candidates.
        _write(tmp_path, dates[48], 5.0)
        assert client.get(url).json()["candidates"] == []
        fixture_archive(tmp_path, dates)
        assert client.get(url).json()["ready"] is False
        assert json.loads(extension.snapshot(tmp_path, END))["valid"] == 2


def test_explicit_archive_preserves_separate_snapshots(tmp_path, monkeypatch):
    day = END.isoformat()
    monkeypatch.setattr(
        changes,
        "read",
        lambda *_: json.dumps(dict(archived=True, day=day, events=[], revision="old")),
    )
    board = dict(ready=True, day=day, picks=["A"])
    board["revision"] = swing._digest(board)
    monkeypatch.setattr(swing, "read", lambda *_: json.dumps(board))
    archive.run(tmp_path, END, include_swing=True)
    (stored,) = (tmp_path / "research/weekly-swing" / day).glob("*.json")
    assert json.loads(stored.read_bytes()) == board
    board["day"] = "2025-06-20"
    with pytest.raises(ValueError, match="精选"):
        archive.run(tmp_path, END, include_swing=True)


def test_flat_average_does_not_break_out_from_roundoff():
    a = np.array([1.0, 10.0, 500.0])
    assert not extension.above(np.nextafter(a, np.inf), a).any()
    assert extension.above(a + 0.001, a).all()
    close = np.full((49, 1), 20.0)
    close[-13:-1] = 10
    close[-1] = 30
    volume = np.ones_like(close)
    volume[-1] = 2
    assert extension.reclaim_signal(close, volume)[0]
    # One exactly flat close in the preceding twelve weeks breaks the condition.
    close[-13] = np.nextafter(20.0, 0.0)
    assert not extension.reclaim_signal(close, volume)[0]


def test_focus_has_its_own_four_week_history_and_reentry():
    quotes = {str(i): (13, 10.0, True, False, str(i), 9.0) for i in range(18)}
    quotes["1"] = (13, 10.0, True, False, "0", 9.0)
    weeks = [((END + timedelta(weeks=i)).strftime("%Y%m%d"), quotes) for i in range(6)]
    first = swing.replay(weeks[:1])
    assert first["focus_picks"] == ["0", "2", "3", "4", "5", "6", "7", "8"]
    second = swing.replay(weeks[:2])
    assert len(second["focus_picks"]) == 8
    assert not set(first["focus_picks"]) & set(second["focus_picks"])
    assert second["focus_picks"] != second["shortlist"][:8]
    assert swing.replay(weeks[:4])["focus_picks"] == []
    again = swing.replay(weeks)
    assert again["focus_picks"] == first["focus_picks"]
    assert [r["day"] for r in again["entries"]["0"]] == [
        END.isoformat(),
        (END + timedelta(weeks=5)).isoformat(),
    ]


def test_follow_up_uses_fixed_level_and_only_completed_nonmissing_weeks():
    price = np.array([10.0] * 10 + [11.68, 12.20, 13.36, 9.0, 8.0, np.nan, 12.0])
    high = price.copy()
    low = price - 0.1
    low[11] = 10.0
    ma = np.full_like(price, 10.0)

    def tags(i):
        return swing._events(price, high, low, ma, i, 10, 11.0)

    assert tags(10) == ["entry"]
    assert tags(11) == ["held", "breakout"]
    assert tags(12) == ["breakout", "strong"]
    assert tags(13) == ["weak", "lost"]
    assert tags(14) == ["confirmed", "lost"]
    assert tags(15) == ["missing"]
    assert tags(16) == []
    high[10] = np.nan
    assert tags(12) == ["strong"]


def test_tracking_keeps_recent_and_older_strength_without_inventing_quotes(monkeypatch):
    weeks = [[(END - timedelta(weeks=i), None)] for i in reversed(range(40))]
    entries = {
        symbol: [dict(day=(END - timedelta(weeks=age)).isoformat(), close=10, h4=9)]
        for symbol, age in (("flat", 14), ("recent", 13), ("absent", 1), ("strong", 41))
    }

    def prices(window, stocks, include_low):
        assert window == weeks and include_low
        symbols = stocks["symbol"].to_list()
        data = np.full((40, len(symbols)), 10.0)
        for symbol in ("strong", "absent"):
            data[-2:, symbols.index(symbol)] = [11, 12]
        return data, None, None, None, data, data

    monkeypatch.setattr(extension, "price_arrays", prices)
    rows = [{"symbol": symbol} for symbol in entries if symbol != "absent"]
    tracks = {t["symbol"]: t["path"] for t in swing.tracking(weeks, entries, rows)}
    assert set(tracks) == {"recent", "absent", "strong"}
    assert len(tracks["strong"]) == 26
    assert tracks["strong"][-1]["events"] == ["breakout", "strong"]
    assert tracks["recent"][-14]["events"] == ["entry"]
    assert tracks["absent"][-1]["events"] == ["missing"]
    assert tracks["absent"][-1]["close"] is None
