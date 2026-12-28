import numpy as np
from examples.weekly_desk.backend.journey import trace, traits


def frames(prices):
    return trace(
        [str(20200000 + i) for i in range(len(prices))], np.array(prices, float)
    )


def test_milestones_never_move_to_an_earlier_session():
    prices = [100] * 120 + [130, 150, 135, 149, 151, 200, 220, 176, 218, 220]
    full = frames(prices)
    for i in range(120, len(prices)):
        assert frames(prices[: i + 1])[-1] == full[i]
    assert [e["index"] for e in full[-1]["events"]] == [120, 122, 124, 125, 127, 129]
    assert full[127]["level"] == 220
    assert full[129]["elapsed"] == 2
    assert full[128]["state"] == "修复中"


def test_gap_unknown_and_no_reanchoring_inside_240_sessions():
    prices = [100] * 120 + [130, 100, 130] + [100] * 237 + [140]
    assert frames(prices)[122]["events"][0]["index"] == 120
    assert frames(prices)[-1]["events"][0]["index"] == 360
    prices[110] = np.nan
    assert not frames(prices)[120]["events"]
    assert traits(np.ones(21))["repair"] is None
    assert traits(np.array([100] * 19 + [90, 100]))["repair"] is None
    assert traits(np.array([100, 90] + [100] * 19))["repair"] == 1
    assert traits(np.array([100, 90] + [100] * 19))["draw"] == 0.1


def test_old_leader_uses_its_own_industry_and_cutoff():
    import polars as pl

    from examples.weekly_desk.backend.journey import peers

    def frame(order):
        return pl.DataFrame(
            dict(
                symbol=list(order),
                name=list(order),
                l3_code=["2", "1", "1"],
                l3_name=["另一个行业", "设备", "设备"],
                gain=[0.5, 0.4, 0.1],
            )
        )

    data = [(str(i), frame(order)) for i, order in enumerate(["CAB"] * 4 + ["CBA"])]
    result = peers(data, "A")
    assert result["4"]["old"] == "A"
    assert result["4"]["rank"] == 2
    assert result["4"]["leaders"][0]["symbol"] == "B"
    assert result["0"]["old"] is None
    assert peers(data[:3], "A")["2"] == result["2"]


def test_a_missing_close_is_not_a_repair_or_zero_drawdown():
    rows = frames([100] * 120 + [130, 150, 133, np.nan, 151])
    assert rows[-2]["close"] is None
    assert rows[-2]["now"] is None
    assert rows[-1]["incomplete"]
    assert rows[-1]["events"][-1]["kind"] == "recover"
    assert rows[-1]["elapsed"] == 2


def test_repeat_rounds_keep_their_high_and_recheck_after_recovery():
    p = [100] * 120 + [
        130,
        160,
        144,
        130,
        160,
        200,
        240,
        216,
        192,
        193,
        241,
        239,
        216,
        215,
        250,
    ]
    rows = frames(p)
    assert len(rows[124]["rounds"]) == 1
    assert rows[124]["rounds"][0]["duration"] == 2
    assert rows[127]["rounds"][-1]["high"] == 240
    assert not rows[127]["priority"]
    assert rows[128]["priority"] and rows[129]["priority"]
    assert rows[130]["elapsed"] == 2 and not rows[130]["priority"]
    assert rows[130]["rounds"][-1]["duration"] == 3
    assert rows[131]["state"] == "跌回线下"
    assert rows[132]["rounds"][1]["lost"] is None  # exactly 90%
    assert rows[133]["rounds"][1]["lost"] == rows[133]["day"]
    assert len(rows[-1]["rounds"]) == 3
    assert rows[-1]["rounds"][0]["high"] == 160
    for i in range(120, len(p)):
        assert rows[i] == frames(p[: i + 1])[-1]


def test_retest_window_and_missing_closes():
    prefix = [100] * 120 + [130, 200, 155, 201]
    assert frames(prefix + [205] * 19 + [179])[-1]["rounds"][0]["lost"]
    assert not frames(prefix + [205] * 20 + [179])[-1]["rounds"][0]["lost"]
    assert frames(prefix + [205] * 20)[-1]["rounds"][0]["held"]
    assert not frames(prefix + [np.nan] + [205] * 19)[-1]["rounds"][0]["held"]
    assert frames(prefix[:-1] + [np.nan])[-1]["priority"] is None


def test_summary_is_batched_and_matches_each_replay(monkeypatch, tmp_path):
    from datetime import date, timedelta
    from types import SimpleNamespace
    import polars as pl
    from examples.weekly_desk.backend import journey

    sessions = [date(2023, 1, 1) + timedelta(days=i) for i in range(125)]
    a, b = "300502.SZ", "300308.SZ"
    data = {
        a: [100.0] * 120 + [130, 200, 155, 150, 159],
        b: [100.0] * 120 + [130, 200, 155, 150, 201],
    }
    weeks = [[(d, tmp_path / str(d))] for d in sessions]
    calls = []

    def read(paths, cols):
        calls.append(len(paths))
        return pl.DataFrame(
            dict(
                date=sessions * 2,
                symbol=[a] * 125 + [b] * 125,
                close=data[a] + data[b],
                volume=[10.0] * 250,
            )
        ).lazy()

    monkeypatch.setattr(journey.ext, "_quotes", read)
    monkeypatch.setattr(journey.ext, "calendar", lambda *args, **kw: weeks)
    monkeypatch.setattr(journey.ext, "_stamp", lambda paths: tuple(paths))
    monkeypatch.setattr(journey.ext, "check_dates", lambda *a, **k: None)
    monkeypatch.setattr(journey.ext, "archive_paths", lambda root, day: [root])
    monkeypatch.setattr(journey, "_weekly", lambda *args: [])
    last = sessions[-1]
    view = SimpleNamespace(
        stocks=data,
        root=tmp_path,
        day=str(last),
        request_day=last,
        cut=last,
        stamp=1,
        reply=lambda **k: k,
    )
    result = journey.summary(view, [a, b], last)
    assert result == journey.summary(view, [b, a], last)
    assert calls == [125]
    assert result["flags"][a]["priority"] is True
    assert result["flags"][b]["priority"] is False
    for symbol, flag in result["flags"].items():
        item = journey.read(view, symbol, last)["days"][-1]
        assert flag == {field: item[field] for field in ["close", "priority"]}
    assert journey.summary(view, [a, b], last + timedelta(days=1))["unavailable"]


def test_midweek_review_waits_for_daily_archive(monkeypatch, tmp_path):
    from datetime import date
    from types import SimpleNamespace
    from examples.weekly_desk.backend import journey

    monday = date(2026, 12, 21)
    symbol = "600256.SH"
    view = SimpleNamespace(
        day="2026-12-18",
        root=tmp_path,
        request_day=monday,
        stocks={symbol: {}},
        reply=lambda **values: values,
        cut=date(2026, 12, 18),
        stamp=1,
    )
    monkeypatch.setattr(
        journey.ext, "calendar", lambda *a, **kw: [[(monday, tmp_path)]]
    )
    monkeypatch.setattr(
        journey.ext,
        "archive_paths",
        lambda root, day: [root] if day == "20261218" else [],
    )
    for result in (
        journey.read(view, symbol, monday),
        journey.summary(view, [symbol], monday),
    ):
        assert result["unavailable"] and result["reason"] == "archive_pending"
        assert "flags" not in result and "days" not in result


def test_locked_start_and_first_deep_repair_do_not_drift_on_new_rounds():
    # The latest of tied lows anchors the episode. A later, higher low and
    # recovery must not change its price or an earlier day's diagnosis.
    values = [100] * 119 + [104, 130, 210, 168, 211, 185, 215, 250, 199]
    rows = frames(values)
    assert "episode" not in rows[119]
    assert rows[120]["episode"]["low_day"] == rows[118]["day"]
    assert rows[120]["episode"]["low"] == 100
    assert rows[120]["episode"]["double"] is None
    assert rows[122]["episode"]["first_deep"]["back"] is None
    assert rows[122]["episode"]["first_deep"]["high"] == 210
    assert rows[-1]["episode"]["first_deep"]["back"] == rows[123]["day"]
    assert rows[-1]["episode"]["first_deep"]["lost"] == rows[124]["day"]
    assert rows[-1]["episode"]["first_deep"]["high"] == 210
    assert rows[-1]["episode"]["peak"] == 250
    assert rows[-1]["episode"]["double"] == rows[121]["day"]
    for n in range(121, len(values) + 1):
        row = trace(
            [r["day"] for r in rows[:n]], np.array(values[:n], float), latest_only=True
        )
        assert row["episode"] == rows[n - 1]["episode"]
