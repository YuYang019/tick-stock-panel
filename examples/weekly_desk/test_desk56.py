"""5.6 acceptance examples use synthetic prices and simulated executions."""

from datetime import date, timedelta
import numpy as np
import pytest
from pydantic import ValidationError
from examples.weekly_desk.backend import motion, scores, attribution
from examples.weekly_desk.test_weekly_api import plan, A


def test_state_machine_and_prefix():
    closes = [10.0] * 25 + [10.6, 11, 12, 13, 12.3, 12.2, 14, 11]
    o = np.array(closes)[:, None]
    bars = np.stack([np.roll(o, 1, axis=0), o + 0.1, o - 0.1, o, np.ones_like(o)], -1)
    bars[:, :, 1] = np.maximum(bars[:, :, 1], bars[:, :, 0])
    bars[:, :, 2] = np.minimum(bars[:, :, 2], bars[:, :, 0])
    dates = [str(date(2025, 1, 1) + timedelta(days=i)) for i in range(len(o))]
    full = motion.sequence(bars, dates, weekly=False, replay=True)
    assert full[27]["stage"] == "主升推进"
    assert full[30]["stage"] == "高位分歧"
    assert full[31]["stage"] in ("再突破", "主升推进")
    assert "失守" in full[32]["stage"]
    for i in (26, 29, 31):
        assert full[:i] == motion.sequence(
            bars[:i], dates[:i], weekly=False, replay=True
        )


def test_no_premature_bottom():
    prices = np.array(
        [[75.0, 76.0, 74.0, 75.0, 100.0]] * 24
        + [[72, 73.88, 70.36, 71, 58], [73, 75, 72, 74, 80]]
    )[:, None, :]
    prices[-22, 0, 2] = 59.13
    assert not motion.pivots(prices[:-1])["bottom"][0]
    f = motion.pivots(prices)
    assert f["bottom"][0] and not f["rebound"][0]
    prices[-3, 0, 2] = 70.36
    assert not motion.pivots(prices)["bottom"][0]
    prices[-3, 0, 2] = np.nan
    assert not motion.pivots(prices)["bottom"][0]


def test_pressure_gate_and_sale():
    defaults = plan()
    assert defaults["items"][0]["target"] == 200
    applied = plan(pressure={"enabled": True, "budget": 0.01, "gap": 0.05})
    assert applied["items"][0]["target"] == 0
    assert applied["items"][0]["cap"] == "压力上限"
    result = plan(qty=300, quotes={A: {"close": 75}}, state="dry")
    assert result["items"][0]["action"] == "退出"
    assert result["items"][1]["target"] == 0
    assert result["exposure"]["shock"] == 3000
    assert result["items"][0]["scenarios"][-1]["remaining"] == 0


def test_weights_and_missing():
    with pytest.raises(ValidationError):
        scores.Settings(weights={"general": [0] * 5})
    with pytest.raises(ValidationError):
        scores.Settings(weights={"surprise": [20] * 5})
    a = scores.aggregate([1, 1, 1, 1, None], [25, 25, 20, 15, 15])
    assert a["total"] == 100 and a["coverage"] == 85
    assert (
        scores.aggregate([1, 1, None, None, None], [25, 25, 20, 15, 15])["total"]
        is None
    )


def test_ledger_cycles_and_invalid_disposal():
    def fill(n, qty, price):
        return dict(
            id=str(n), day=f"2025-01-0{n}", symbol=A, qty=qty, price=price, fee=5
        )

    rows = [
        fill(1, 200, 10),
        fill(2, 100, 12),
        fill(3, -100, 14),
        fill(6, -200, 11),
        fill(7, 100, 10),
    ]
    r = attribution.calculate(attribution.Ledger(verified=True, trades=rows))
    assert r["closed"] == 1 and r["open"] == 1 and r["net"] == 380
    assert r["cycles"][0]["additions"] == 1
    assert r["first"] + r["extra"] == pytest.approx(r["net"])
    with pytest.raises(ValueError):
        attribution.calculate(attribution.Ledger(verified=True, trades=rows[2:]))
    with pytest.raises(ValidationError):
        attribution.Ledger(verified=True, trades=rows + rows)


def test_low_extrema_confirmed_only_after_two_right_bars():
    from examples.weekly_desk.backend.structure import structures

    low = np.full((40, 1), 100.0)
    low[30, 0] = 86
    low[37, 0] = 88
    close = low + 2
    args = close, close + 1, low, np.ones_like(close)
    _, prior = structures(*(a[:-1] for a in args))
    _, current = structures(*args)
    assert prior["l2"][-1, 0] == 86
    assert current["l1"][-1, 0] == 86 and current["l2"][-1, 0] == 88
    assert current["l2_t"][-1, 0] == 37
    low[38, 0] = np.nan
    _, gap = structures(*args)
    assert gap["l2"][-1, 0] == 86


def test_week_context_cannot_use_right_day():
    from examples.weekly_desk.backend import evidence

    days = [str(date(2024, 1, 1) + timedelta(days=i)) for i in range(405)]
    p = np.tile([75.0, 76.0, 74.0, 75.0, 100.0], (405, 1, 1))
    p[-2, 0, :] = [72, 73.88, 70.36, 71, 58]
    p[-1, 0, :] = [73, 75, 72, 74, 80]
    ends = np.arange(4, 405, 5)
    result = evidence.events(p, days, ends, scores.Settings())[0][-1]
    assert result["observed_on"] == days[-2] and result["confirmed_on"] == days[-1]
    assert result["week"] == days[-6] and result["type"] == "bottom"
    p[-22:-7, 0, :] = [90, 91, 89, 90, 100]
    p[-2, 0, 4] = 180
    result = evidence.events(p, days, ends, scores.Settings())[0][-1]
    assert result["type"] == "rebound"
    assert (
        evidence.events(p, days, ends, scores.Settings(volume=2))[0][-1]["type"]
        == "bottom"
    )


def test_daily_failure_keeps_last_success(tmp_path, monkeypatch):
    from examples.weekly_desk.backend import daily_watch as watch, changes

    v = dict(day="2026-04-10", revision="a" * 24)
    changes.publish(watch._folder(tmp_path), dict(v, events=[{"type": "high"}]))
    watch._publish(tmp_path, v)
    watch.run(tmp_path)
    state = watch.status(tmp_path)
    assert state["error"] and state["day"] == v["day"] and state["stale"]
    assert state["events"] == [{"type": "high"}]


def test_dated_ledger_and_split():
    book = attribution.Ledger(
        verified=True,
        trades=[
            dict(day="2025-01-02", symbol=A, id="a", qty=200, price=20, fee=5),
            dict(
                day="2025-01-03",
                symbol=A,
                id="b",
                qty=0,
                price=0,
                fee=0,
                split=2,
                dividend=100,
            ),
            dict(day="2025-01-06", symbol=A, id="c", qty=-400, price=10, fee=5),
        ],
    )
    assert attribution.calculate(book)["net"] == 90


def test_after_close_recovery_needs_full_windows_and_valid_last_price():
    from examples.weekly_desk.backend import daily_watch

    c = [82.0] * 17 + [76.81, 81.94, 85.88]
    prices = np.array([[p, p, p, p, 100] for p in c])
    rows = np.repeat(prices[:, None, :], 4, axis=1)
    rows[-4, 1] = np.nan
    rows[-1, 2] = np.nan
    rows[-1, 3] = [70, 70, 70, 70, 200]
    result = daily_watch.observations(rows, ["a", "b", "c", "d"])
    assert result["a"]["recent20"] == c
    assert result["a"]["recent"] == c[-7:]
    assert result["a"]["state"] == "日线修复"
    assert round(result["a"]["two"] * 100, 2) == 11.81
    assert result["a"]["ratio5"] == 1
    assert "b" not in result and "c" not in result
    assert result["d"]["state"] == "日线转弱"
    assert result["d"]["ratio5"] == 2
    assert daily_watch.observations(rows[-19:], ["a", "b", "c", "d"]) == {}
