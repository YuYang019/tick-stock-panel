"""Replay completed weeks while retaining the original observation and rank."""

import json
from datetime import date, timedelta

import polars as pl
import pytest

from examples.weekly_desk.backend import lead, stock_lead


def bar(i, c, low=None, volume=100.0, h4=13.0):
    return dict(day=f"w{i}", close=c, week_low=low, week_volume=volume, c4=10.0, h4=h4)


def test_binglun_wait_and_first_loss_cannot_move_the_original_barrier():
    weeks = [bar(1, 41.52), bar(2, 39.45), bar(3, 36.79), bar(4, 34.04)]
    fixed = lead._barrier(weeks[:1], "c4", 41.01)
    assert (
        fixed["hit"] == "w1" and fixed["state"] == "crossed" and fixed["lost"] is None
    )
    assert lead._barrier(weeks[:1], "h4", 45.99)["state"] == "pending"
    updated = lead._barrier(weeks, "c4", 41.01)
    assert (updated["state"], updated["lost"], updated["lost_close"]) == (
        "lost",
        "w2",
        39.45,
    )
    assert updated["hit_close"] == fixed["hit_close"] and updated["line"] == 41.01
    assert lead._barrier(weeks, "h4", 45.99)["state"] == "miss"


def test_retest_requires_next_week_touch_close_and_reduced_volume():
    steps = [bar(1, 13), bar(2, 14), bar(3, 15, 13, 80), bar(4, 16, 12, 50)]
    assert lead._barrier(steps[:2], "h4", 13)["next_test"] is None
    test = lead._barrier(steps, "h4", 13)["next_test"]
    assert test["day"] == "w3" and test["held"] and test["shrinking"]
    assert test["volume_ratio"] == 0.8
    steps[2] = bar(3, 14, 13.1, 100)
    test = lead._barrier(steps, "h4", 13)["next_test"]
    assert test["held"] is False and test["shrinking"] is False
    steps[2] = bar(3, 13, 12, None)
    item = lead._barrier(steps, "h4", 13)
    assert item["state"] == "lost" and item["next_test"]["shrinking"] is None
    assert item["next_test"]["held"] is False


def test_misses_suspensions_and_independent_thirteen_week_clocks():
    steps = [bar(i, 12 if i <= 3 else 15) for i in range(1, 18)]
    assert lead._barrier(steps, "h4", 15)["state"] == "miss"
    assert lead._barrier(steps, "h4", None)["state"] == "unknown"
    steps[-1] = bar(17, 18)
    hit = lead._barrier(steps, "h4", 13)
    assert hit["state"] == "held" and hit["return13_day"] == "w17"
    assert hit["return13"] == pytest.approx(0.2)
    assert lead._barrier(steps[:13], "h4", 13)["return13_state"] == "pending"
    steps[4] = bar(5, None)
    assert lead._barrier(steps, "h4", 13)["state"] == "unknown"
    steps[0] = bar(1, None)
    missing = lead._barrier(steps, "h4", 13)
    assert missing["hit"] is None and missing["return13_state"] == "unknown"


def test_full_follow_without_backfill_or_lookahead(monkeypatch):
    def choices(frame, *_):
        return {}, [
            dict(j=i, rank=i + 1, method="both", industry="X", symbol=s, r13=0.0)
            for i, s in enumerate("ABC")
        ]

    monkeypatch.setattr(stock_lead, "candidates", choices)
    frames, marks, benchmark = [], [dict.fromkeys("ABC", 10.0)], {}
    for i in range(30):
        day = str(date(2022, 1, 7) + timedelta(weeks=i))
        mark = dict(A=10.0, B=10.0, C=10.0)
        if i > 12:
            mark.update(A=11.0, B=9.0)
        if i == 25:
            mark["A"] = 12.0
        if i == 26:
            mark["A"] = 14.3
        if i == 29:
            mark["C"] = None
        marks.append(mark)
        benchmark[day] = 100.0
        frames.append(
            pl.DataFrame(
                [
                    dict(
                        day=day,
                        symbol=s,
                        name=s,
                        close=value,
                        amount=100.0,
                        r13=0.0,
                        r4=0.0,
                        rps=50.0,
                        m10=10.0,
                        m24=10.0,
                        l3_code="X" if i <= 12 else "Y",
                        l3_name="old" if i <= 12 else "new",
                        phase_v1=dict(
                            prior_runup=r if i == 12 else 0.1, c4=10.0, h4=14.0
                        ),
                        week_high=11.0,
                        week_low=9.0,
                        week_volume=100.0,
                        h4=10.5,
                        c4=10.0,
                    )
                    for (s, value), r in zip(
                        mark.items(), [1.0, 0.1, None], strict=True
                    )
                ]
            )
        )
    # Review the original selection even after industry changes.
    report = lead.follow(frames, marks, benchmark, 17)["stocks"]
    a, b, c = report["items"]
    assert [a["rank"], b["rank"], c["rank"]] == [1, 2, 3]
    assert a["industry"] == "old" and a["skip_run"] and c["skip_run"] is None
    track = a["track_v1"]
    assert track["fixed_h4"]["state"] == "miss"
    assert track["rolling_h4"]["hit"] == frames[13]["day"][0]
    assert track["origin_return13"] == pytest.approx(0.2)
    assert track["fixed_c4"]["return13"] == pytest.approx(0.3)
    assert track["fixed_c4"]["return13_day"] == frames[26]["day"][0]
    assert track["origin_return13_day"] == frames[25]["day"][0]
    assert track["hit_through"] == frames[16]["day"][0]
    summary = report["comparison_v1"]
    assert summary["all"]["n"] == 3 and summary["all"]["missing"] == 1
    assert summary["skip_run"]["n"] == 2 and summary["skip_run"]["valid"] == 1
    assert summary["unknown"] == 1 and summary["missed_winners"] == 1
    assert summary["all"]["fixed_c4"]["hits"] == 1
    json.dumps(report, allow_nan=False)
    legacy = [
        f.drop("phase_v1", "week_high", "week_low", "week_volume", "c4", "h4")
        for f in frames
    ]
    prev = lead.follow(legacy, marks, benchmark, 17)["stocks"]
    assert "comparison_v1" not in prev
    for original, new in zip(prev["items"], report["items"], strict=True):
        assert {k: new[k] for k in original} == original


@pytest.mark.parametrize("age", [13, 17])
def test_late_signal_is_only_a_legacy_full_period_hit(age):
    frames = [
        pl.DataFrame(dict(symbol=["A"], day=[f"w{k}"], c4=[10.0], h4=[12.0]))
        for k in range(-3, age + 1)
    ]
    quotes = [{"A": 10.0 if k <= 4 else 13.0} for k in range(-3, age + 1)]
    item = dict(symbol="A", high=10.0, close=10.0, phase_v1={"c4": 10.0, "h4": 12.0})
    days = [f"w{k}" for k in range(1, age + 1)]
    old = lead._score(["A"], days, quotes, 0.0)
    assert old["crossed"] == old["fixed"] == "w5"
    lead._track([item], frames, quotes, age)
    for field in lead.LINES:
        obs = item["track_v1"][field]
        assert obs["hit"] is None and obs["state"] == "miss"


def test_week_one_to_four_and_quarter_have_separate_frozen_dates(monkeypatch):
    frames = [pl.DataFrame(dict(day=[i], phase_v1=[None])) for i in range(30)]
    monkeypatch.setattr(lead.rotation, "report", lambda frames: {})
    monkeypatch.setattr(lead, "stock_board", lambda *args: None)
    monkeypatch.setattr(
        lead, "follow", lambda frames, marks, b, h: frames[-h - 1]["day"][0]
    )
    board = lead.observe(frames, [])
    assert [
        board[k] for k in ("prior", "second", "third", "review", "quarter", "mature")
    ] == [28, 27, 26, 25, 16, 12]
    old = lead.observe([f.drop("phase_v1") for f in frames], [])
    assert old == {"rule": "sw3-lead-1", "stocks": None, "review": 25, "quarter": 16}
