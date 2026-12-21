from datetime import date, timedelta

import numpy as np
import polars as pl
import pytest

from examples.weekly_desk.backend import changes, lead, risk


def panel():
    frames = []
    for i in range(17):
        day = str(date(2025, 1, 3) + timedelta(weeks=i))
        frames.append(
            pl.DataFrame(
                {
                    "day": [day] * 5,
                    "symbol": list("ABCDE"),
                    "l3_code": ["01"] * 5,
                    "l3_name": ["测试"] * 5,
                    "close": [10.0] * 5,
                    "r13": [0.02] * 5,
                    "r4": [0.0] * 5,
                    "amount": [1.0] * 5,
                }
            )
        )
    return frames


def test_review_uses_original_members_and_threshold_at_each_week():
    frames = panel()
    quotes = [{x: p for x in "ABCDE"} for p in (9, 10, 11, 9)]
    frames[-1] = frames[-1].with_columns(l3_code=pl.lit("02"))
    result = lead.observe(frames, quotes)
    assert result["strength"][0]["code"] == "02"
    prev = result["review"]
    assert prev["day"] == frames[-5]["day"][0]
    (item,) = prev["strength"]
    assert item["code"] == "01"
    assert item["crossed"] == frames[-2]["day"][0]
    assert item["move"] == pytest.approx(-0.1)
    assert item["result"] == "crossed"
    assert item["symbols"] == list("ABCDE")
    assert "result" not in result["strength"][0]


def test_no_lookahead_and_no_favourable_interpolation():
    frames = panel()
    assert lead.observe(frames[:12], []) is None
    assert lead.observe(frames[:13], [])["review"] is None
    marks = [dict.fromkeys("ABCDE", 10.0) for _ in range(4)]

    def outcome():
        return lead.observe(frames, marks)["review"]["strength"][0]["result"]

    assert outcome() == "miss"
    marks[-1] = dict.fromkeys("ABCD", 11.0)
    assert outcome() == "crossed"
    marks[0] = dict.fromkeys("ABC", 10.0)
    assert outcome() == "unknown"
    marks.reverse()
    assert outcome() == "crossed"


def test_line_uses_own_week_no_gap_fill():
    days = [date(2025, 1, 3) + timedelta(weeks=k) for k in range(28)]
    close = np.arange(28, dtype=float) + 1
    close[-1] = np.nan
    bars = risk.review_sessions(days, close, np.arange(28))["weeks"]
    assert bars[22]["ma24"] is None
    assert bars[23]["ma24"] == 12.5
    assert bars[26]["ma24"] == 15.5
    assert bars[27]["ma24"] is None
    assert changes.WINDOW >= 17


def test_first_eligible_week_with_14_marks_and_no_index_fallback():
    frames = panel()[:13]
    marks = [dict.fromkeys("ABCDE", 10.0) for _ in range(14)]
    benchmark = {f["day"][0]: 100 for f in frames}
    assert lead.stock_board(frames, marks, benchmark)["counts"]["strength"] == 5
    assert lead.stock_board(frames, marks[:-1], benchmark) is None
    benchmark.pop(frames[2]["day"][0])
    assert lead.stock_board(frames, marks, benchmark) is None


def test_rolling_peak_expiry_is_not_a_fixed_break():
    marks = [dict(A=x) for x in (12, 10, 9, 10, 10, 11, 10, 9)]
    out = lead._score(["A"], ["w1", "w2", "w3", "w4"], marks, 0.2)
    assert out["crossed"] == "w2"
    assert out["fixed"] is None and out["fixed_known"]


def test_quarter_freezes_origin_and_does_not_hide_a_loss():
    frames = panel() + [
        f.with_columns(day=pl.lit(str(date(2025, 1, 3) + timedelta(weeks=17 + i))))
        for i, f in enumerate(panel()[:9])
    ]
    marks = [dict.fromkeys("ABCDE", 10.0) for _ in range(27)]
    marks[-10] = dict.fromkeys("ABCDE", 7.0)
    marks[-1] = dict.fromkeys("ABCDE", 9.0)
    board = lead.observe(frames, marks)
    origin = board["quarter"]
    assert origin["day"] == frames[-14]["day"][0]
    row = origin["strength"][0]
    assert row["move"] == pytest.approx(-0.1)
    assert row["worst"] == pytest.approx(-0.3)
    assert row["excess"] == pytest.approx(0.0)
    marks[-10] = {}
    assert lead.observe(frames, marks)["quarter"]["strength"][0]["worst"] is None
    assert lead.observe(frames[:-1], marks[:-1])["quarter"] is None


@pytest.mark.parametrize("extra", [0, 1])
def test_index_optional_fields_do_not_hide_divergence(tmp_path, extra):
    files = []
    for i, symbol in enumerate(["000985.CSI", "000985.SH"]):
        day = date(2026, 12, 11) + timedelta(weeks=i)
        row = {"date": day, "symbol": symbol, "close": 100.0 + i}
        if i == extra:
            row["quote_ts"] = 1
        files.append(tmp_path / f"{i}.parquet")
        pl.DataFrame([row]).write_parquet(files[-1])
    assert lead.read_index(files) == {"2026-12-11": 100.0, "2026-12-18": 101.0}
