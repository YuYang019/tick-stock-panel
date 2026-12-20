from datetime import date, timedelta

import numpy as np
import pytest

from examples.weekly_desk.backend.daily_repair import project, reclaim


def sample():
    days = [str(date(2025, 1, 1) + timedelta(days=i)) for i in range(127)]
    bars = np.tile([11.0, 12.0, 10.0, 11.0, 1000.0, 20_000_000.0], (len(days), 1))
    bars[119, 2] = 9.4
    bars[121, 2:4] = 9.3, 9.8
    return days, bars


def test_trigger_uses_prior_atr_then_freezes_support_without_lookahead():
    days, bars = sample()
    result = project(days, bars, [109], lambda t: 0.01)
    assert list(result) == days[119:123]
    assert result[days[119]] == dict(
        day=days[119],
        origin=days[79],
        week=days[109],
        buffer=pytest.approx(0.5),
        level=10.0,
        low=9.4,
        close=11.0,
        market=0.01,
        lost=None,
    )
    assert result[days[120]]["lost"] is None
    assert result[days[121]]["lost"] == result[days[122]]["lost"] == days[121]
    for end in range(110, len(days)):
        assert project(days[:end], bars[:end], [109], lambda t: 0.01) == {
            d: f for d, f in result.items() if d < days[end]
        }
    bars[120, 3] = np.nan
    assert list(project(days, bars, [109], lambda t: 0.01)) == [days[119]]


@pytest.mark.parametrize(
    "w,breadth", [(108, 0.02), (119, 0.03), (109, 0.00999), (109, None), (109, np.nan)]
)
def test_no_preselection_expired_or_unverified_market(w, breadth):
    days, bars = sample()
    assert not project(days, bars, [w], lambda t: breadth)


def test_strict_cross_and_coverage():
    _, bars = sample()
    for i, j, value in [
        (119, 2, 9.5),
        (119, 3, 10.0),
        (104, 5, 0.0),
        (1, 4, 0.0),
        (0, 2, np.nan),
    ]:
        x = bars[:120].copy()
        x[i, j] = value
        assert reclaim(x) is None
    assert reclaim(bars[:119]) is None


def test_first_recovery_in_weak_market_cannot_be_replaced():
    days, bars = sample()
    bars[120, 2] = 8.0
    seen = []

    def market(t):
        seen.append(t)
        return 0.009 if t == 119 else 0.03

    assert not project(days, bars, [115, 118], market)
    assert seen == [119]


def test_breadth_uses_only_listed_non_st_members_active_on_that_date(tmp_path):
    import polars as pl

    from examples.weekly_desk.backend.daily_repair import _market

    def store(name, frame):
        path = tmp_path / f"{name}.parquet"
        frame.write_parquet(path)
        return path

    keys = ["A", "B", "C", "D", "E", "F"]
    day = "20250409"
    status = store(
        "statuses",
        pl.DataFrame(
            {
                "ts_code": keys,
                "trade_date": [day] * 6,
                "listed": [True] * 5 + [False],
                "is_st": [False, False, True, False, False, False],
            }
        ),
    )
    members = store(
        "members",
        pl.DataFrame(
            {
                "ts_code": keys,
                "in_date": ["20240101"] * 3 + ["20250410", "20240101", "20240101"],
                "out_date": [None] * 4 + ["20250408", None],
                **{
                    k: keys
                    for k in ["name", "l1_name", "l2_name", "l3_name", "l3_code"]
                },
            }
        ),
    )
    prior = store("prior", pl.DataFrame({"symbol": keys, "close": [10.0] * 6}))
    today = store(
        "today",
        pl.DataFrame(
            {
                "symbol": keys,
                "volume": [100.0] * 6,
                "open": [10.0] * 6,
                "high": [11.0] * 6,
                "close": [10.1, 10.3, 9.0, 9.0, 9.0, 9.0],
            }
        ),
    )
    names, median = _market(day, (prior, today), (status, members), ())
    assert names == {"A", "B"}
    assert median == pytest.approx(0.02)


def test_recent_entries_cross_week_deduplicate_and_keep_cooldown():
    from examples.weekly_desk.backend import daily_repair as dr

    days, _ = sample()

    def frame(*keys):
        return dict(version=dr.priority_snapshot.VERSION, selected=keys)

    frames = {
        days[-15]: frame("expired", "repeat"),
        days[-14]: frame("last", "repeat"),
        days[-11]: None,
        days[-6]: frame("repeat"),
        days[-2]: dict(version="priority-2", selected=["old"]),
        days[-1]: frame("today"),
    }
    keys, missing = dr._entries(days, frames, None)
    assert keys == {"last": [113], "repeat": [112, 113, 121]}
    assert missing == 2
    assert dr._entries(days, frames, "expired")[0] == {"expired": [112]}


def test_batch_is_one_price_scan_and_matches_individual_days(tmp_path, monkeypatch):
    import polars as pl
    from types import SimpleNamespace
    from examples.weekly_desk.backend import daily_repair as dr

    days, bars = sample()
    sessions = [date.fromisoformat(d) for d in days]
    a, b, c = "000837.SZ", "601798.SH", "600000.SH"
    frame = dict(
        version=dr.priority_snapshot.VERSION, selected=[a, b, c], revision="board"
    )

    def frames(view, span):
        return {days[114]: frame, view.day: dict(frame, selected=["unrelated"])}

    monkeypatch.setattr(dr.lifecycle, "archive", frames)
    monkeypatch.setattr(dr.priority_snapshot, "read", lambda view: frame)
    monkeypatch.setattr(dr.ext, "archive_paths", lambda *args: [tmp_path])
    monkeypatch.setattr(dr.ext, "check_dates", lambda *args, **kwargs: None)
    monkeypatch.setattr(dr.ext, "_stamp", lambda paths: tuple(paths))
    monkeypatch.setattr(
        dr.ext,
        "calendar",
        lambda root, through, count: [
            [(d, tmp_path / str(d))] for d in sessions if d <= through
        ],
    )
    monkeypatch.setattr(dr, "_market", lambda *args: ({a, b, c}, 0.012))
    calls = []

    def prices(files, fields):
        calls.append(len(files))
        n = len(files)
        stable = bars[:n].copy()
        stable[121:, 2:4] = [10.0, 11.0]
        values = np.vstack([stable, bars[:n]])
        return pl.DataFrame(
            dict(
                symbol=[a] * n + [b] * n,
                date=sessions[:n] * 2,
                **dict(zip(fields, values.T, strict=True)),
            )
        ).lazy()

    monkeypatch.setattr(dr.ext, "_quotes", prices)

    def view(t):
        return SimpleNamespace(
            day=days[t],
            request_day=sessions[t],
            root=tmp_path,
            stocks={a: {}, b: {}, c: {}},
            reply=lambda **kw: kw,
        )

    result = dr.summary(view(121), sessions[121])
    assert calls == [122]
    assert result["unavailable_count"] == 1
    assert result["items"][a]["recent"] == list(
        zip(days[78:122], bars[78:121, 3].tolist() + [11.0], strict=True)
    )
    assert set(result["items"]) == {a, b}
    assert result["items"][a]["repairs"][days[121]]["lost"] is None
    assert result["items"][b]["repairs"][days[121]]["lost"] == days[121]
    for code, item in result["items"].items():
        assert item["repairs"] == dr.read(view(121), code, sessions[121])["repairs"]
    assert dr.summary(view(118), sessions[118])["items"] == {}
    assert dr.summary(view(123), sessions[123])["items"] == {}
    assert dr.summary(view(121), sessions[122])["unavailable"]
