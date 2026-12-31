"""Checks for the fixed start, untradeable states, data loss and as-of ownership."""

from datetime import date, timedelta
import json
from types import SimpleNamespace

from fastapi import HTTPException
import numpy as np
import polars as pl
import pytest

from examples.weekly_desk.backend import guide_paths as subject
from examples.weekly_desk.backend.guide_path_patterns import flags


KEY = "300123.SZ"


def sample(size=40):
    tape = np.tile([10.0, 10.5, 9.5, 10.0, 100.0], (size, 1, 1))
    tape[29, 0] = [11.7, 12.6, 11.6, 12, 150]
    tape[30, 0] = [11.9, 12.0, 11.2, 11.8, 80]
    tape[31, 0] = [11.8, 12.0, 11.4, 11.7, 70]
    tape[32, 0] = [11.9, 12.3, 11.7, 11.9, 90]
    tape[33, 0] = [12.2, 13.2, 11.9, 13, 140]
    return tape


def test_asof_plateau_and_step_share_a_fixed_start_without_moving_it():
    tape = sample()
    state = flags(tape)
    assert state["breakout"][29, 0]
    assert state["breakout"][29:34].sum() == 1
    for key in ("base", "staged"):
        assert np.flatnonzero(state[key][:34, 0]).tolist() == [33]
    assert state["anchor"][33, 0] == 29
    assert state["anchor"][38, 0] == -1
    assert state["high4"][33, 0] == 12.6
    assert state["volume_ratio"][33, 0] == pytest.approx(140 / (390 / 4))
    for end in (29, 30, 31, 32, 33, 34, 38):
        truncated = flags(tape[: end + 1])
        for name, values in state.items():
            np.testing.assert_allclose(
                values[: end + 1], truncated[name], equal_nan=True
            )
    tape[33, 0, 4] = 45
    low_vol = flags(tape)
    assert low_vol["staged"][33, 0] and not low_vol["base"][33, 0]


def test_first_visit_only_requires_next_week_and_volume():
    tape = sample()
    tape[30, 0] = [11, 11.3, 10.35, 11, 89]
    tape[31, 0] = [11.1, 11.7, 10.5, 11.5, 100]
    state = flags(tape)
    assert np.flatnonzero(state["touch"][:, 0]).tolist() == [30]
    assert np.flatnonzero(state["pullback"][:, 0]).tolist() == [31]
    tape[31, 0, 3] = 11.3  # Equal does not confirm or permit a reset.
    assert not flags(tape)["pullback"].any()
    tape[31, 0, 3] = 11.5
    tape[30, 0, 4] = 120
    assert not flags(tape)["pullback"].any()


def test_break_and_missing_week_invalidate_the_wait_but_not_the_price_history():
    tape = sample()
    tape[30, 0] = [9, 9.5, 8.2, 8.9, 34]
    stopped = flags(tape)
    assert not stopped["staged"][33, 0]
    assert stopped["anchor"][33, 0] == 29
    assert stopped["broken"][33, 0] and not stopped["gap"][33, 0]
    tape[30] = np.nan
    hole = flags(tape)
    assert hole["gap"][33, 0] and not hole["staged"][33, 0]
    tape[30] = sample()[30]
    tape[17] = np.nan
    assert not flags(tape)["breakout"][29, 0]
    tape = sample()
    tape[29, 0] = [10.2, 12, 10.1, 10.5, 112]
    assert not flags(tape)["breakout"][29, 0]


def view(tmp_path, cut=39, *, gap=None):
    # Single-session synthetic weeks intentionally include a holiday-like gap.
    tape = sample()
    start = date(2025, 1, 3)
    days = [start + timedelta(weeks=i + int(i >= 16)) for i in range(len(tape))]
    for i, day in enumerate(days):
        row = tape[i, 0]
        dest = tmp_path / "kline_daily_enriched" / f"date={day}" / "part.parquet"
        dest.parent.mkdir(parents=True, exist_ok=True)
        pl.DataFrame(
            dict(
                date=[day],
                symbol=[KEY if gap != i else "000002.SZ"],
                open=[row[0]],
                high=[row[1]],
                low=[row[2]],
                close=[row[3]],
                volume=[row[4]],
                raw_close=[row[3] * 2],
            )
        ).write_parquet(dest)
    as_of = days[cut]
    return SimpleNamespace(
        root=tmp_path,
        cut=as_of,
        day=str(as_of),
        source="src",
        stocks={
            KEY: dict(
                close=float(tape[cut, 0, 3]),
                l3_name="软件",
                r4=tape[cut, 0, 3] / tape[cut - 4, 0, 3] - 1,
            ),
            **{
                f"60000{i}.SH": dict(l3_name="软件", r4=x)
                for i, x in enumerate([0.1, 0, -0.1, 0.05, 0.03])
            },
            "000001.SZ": dict(l3_name="银行", r4=9.0),
        },
        meta={"market": {"state": "up"}},
    )


def test_view_does_not_count_itself_or_disclose_personal_data(tmp_path):
    v = view(tmp_path, 35)
    v.stocks[KEY]["holding_cost"] = "never disclose"
    out = subject.read(v, KEY)
    assert out["ready"] and out["price_basis"] == "qfq"
    assert out["close"] == 10 and out["peers"]["n"] == 5
    assert out["peers"]["up"] == 3 and out["peers"]["gain4"] == pytest.approx(0.03)
    assert out["peers"]["excess4"] == pytest.approx(10 / 11.7 - 1 - 0.03)
    assert out["entry"]["anchor"]["close"] == 12
    assert out["entry"]["anchor"]["drawdown"] == pytest.approx(10 / 13 - 1)
    assert out["trace"][-1]["day"] == v.day
    assert out["hold"]["risks"]
    assert "never disclose" not in json.dumps(out, allow_nan=False)
    del v.stocks["600000.SH"]
    assert subject.read(v, KEY)["peers"]["gain4"] is None
    with pytest.raises(HTTPException) as error:
        subject.read(v, "000003.SZ")
    assert error.value.status_code == 404
    v.stocks[KEY]["close"] = 12
    with pytest.raises(HTTPException) as error:
        subject.read(v, KEY)
    assert error.value.status_code == 409


def test_no_price_and_changed_dates(tmp_path):
    v = view(tmp_path, 35, gap=35)
    report = subject.read(v, KEY)
    assert not report["ready"] and report["reason"]
    v.day = "2020-01-01"
    with pytest.raises(HTTPException) as error:
        subject.read(v, KEY)
    assert error.value.status_code == 409


def test_not_rounded_peak_and_last_permitted_week_are_exact():
    tape = sample()
    tape[30:37, 0] = [11.9, 12.2, 11.8, 12, 100]
    tape[37, 0] = [12.2, 13.2, 12, 12.87654326, 140]
    state = {k: v[:, 0] for k, v in flags(tape[:38]).items()}
    days = [str(date(2024, 1, 5) + timedelta(weeks=t)) for t in range(38)]
    result = subject._entry(days, tape[:38, 0, 1], tape[:38, 0, 3], state)
    assert result["anchor"]["drawdown"] == 0
    assert result["anchor"]["age"] == 8
    assert result["stage"] == "分段观察"
    assert result["methods"][3]["day"] == days[37]


def test_incomplete_session_does_not_invent_valid_week_and_refresh_aborts(
    tmp_path, monkeypatch
):
    from examples.weekly_desk.backend import guide_path_patterns, extension

    bars = sample(34)
    bars[0] = np.nan
    rows = guide_path_patterns.weekly(bars, np.array([1, 2, 3]))
    assert np.isnan(rows[0]).all()
    assert np.isfinite(rows[1:]).all()
    v = view(tmp_path, 35)
    v.stocks[KEY]["m10"] = 99
    with pytest.raises(HTTPException) as exc:
        subject.read(v, KEY)
    assert exc.value.status_code == 409
    del v.stocks[KEY]["m10"]
    stamps = iter([1, 2])
    monkeypatch.setattr(extension, "_stamp", lambda paths: next(stamps))
    with pytest.raises(HTTPException) as exc:
        subject.read(v, KEY)
    assert exc.value.status_code == 409


def test_plateau_uses_the_four_weeks_immediately_before_breakout():
    # The only contracting decline is the latest week before the breakout.
    tape = sample()
    tape[30, 0] = [12, 12.2, 11.9, 12.05, 120]
    tape[31, 0] = [12.05, 12.3, 11.9, 12.1, 120]
    assert flags(tape)["base"][33, 0]
    # The latest week alone breaks the range rule. Never shift back one bar.
    wide = sample()
    wide[32, 0] = [12.2, 14.7, 12.1, 14.6, 98]
    wide[33, 0] = [14.7, 15.2, 14.6, 15, 151]
    assert not flags(wide)["base"][33, 0]
    before = flags(tape[:33])
    assert before["tight_next"][-1, 0] and not before["tight"][-1, 0]


def test_idle_start_distinguishes_which_future_information_is_needed():
    pending = subject._idle(np.full(36, 13.0))
    assert not pending["anchor"]
    assert "13.00" in pending["next"]
    methods = pending["methods"]
    assert len(set(item["detail"] for item in methods)) == 4
    assert all(item["level"] is None for item in methods)
