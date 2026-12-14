"""半年线反转示例以收盘确认，构造行情不依赖本地数据。"""

from datetime import date, timedelta
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from app.backtest.matrix import build_market_data_matrix, validate_signal_matrix
from app.strategy.engine import StrategyEngine

SOURCE = Path(__file__).resolve().parents[2] / "examples/strategies/custom_ma120_reversal.py"
T = 180


def _rows():
    rows = []
    for i in range(T + 1):
        close = 100.0 if i < T - 60 else 89.0
        rows.append(
            dict(
                symbol="600000.SH",
                date=date(2025, 1, 1) + timedelta(days=i),
                open=close,
                high=close + 0.5,
                low=close - 0.5,
                close=close,
                volume=1000.0,
            )
        )
    for offset in (25, 24, 14, 13, 12):
        rows[T - offset]["high"] = 96.0
    rows[T - 18]["low"] = 86.0
    rows[T - 4]["low"] = 85.0
    rows[T - 1].update(close=92.0, high=93.0)
    rows[T].update(open=92.0, low=91.0, high=99.0, close=98.0, volume=1800.0)
    return rows


def _signals(rows, **params):
    definition = StrategyEngine._load_file(SOURCE)
    assert definition.execution_backend == "matrix_native"
    market = build_market_data_matrix(pl.DataFrame(rows))
    result = definition.matrix_strategy.compute_signals(market, params)
    validate_signal_matrix(result, market.shape)
    return result


def test_breakout_excludes_today_from_volume_mean_and_ignores_future():
    rows = _rows()
    before = _signals(rows)
    assert np.flatnonzero(before.entry[:, 0]).tolist() == [T]
    assert before.entry_signal_code[T, 0] == 0
    rows.append(
        {
            **rows[-1],
            "date": rows[-1]["date"] + timedelta(days=1),
            "volume": 100000.0,
            "low": 83.0,
            "close": 84.0,
        }
    )
    after = _signals(rows)
    np.testing.assert_array_equal(before.entry, after.entry[:-1])
    np.testing.assert_array_equal(before.exit, after.exit[:-1])
    assert after.exit[-1, 0] == 1
    assert after.exit_signal_code[-1, 0] == 0


@pytest.mark.parametrize(
    ("offset", "changes"),
    [
        (0, {"volume": 1799.0}),
        (0, {"high": 105.0}),
        (5, {"volume": float("nan")}),
        (4, {"low": 75.0}),
        (40, {"close": 102.0, "high": 103.0}),
        (1, {"close": 89.0}),
    ],
)
def test_rejects_invalid_setup(offset, changes):
    rows = _rows()
    rows[T - offset].update(changes)
    assert not _signals(rows).entry.any()


def test_one_continuous_visit_and_final_approach_do_not_count_as_two_failures():
    rows = _rows()
    for offset in (25, 24):
        rows[T - offset]["high"] = 89.5
    assert not _signals(rows).entry.any()


def test_undercut_is_optional_and_warmup_needs_179_prior_bars():
    rows = _rows()
    rows[T - 4]["low"] = 87.0
    rows.pop(45)
    assert _signals(rows).entry[-1, 0]
    assert not _signals(rows, require_undercut=1).entry.any()
    assert not _signals(rows[1:]).entry.any()


def test_missing_market_row_does_not_split_a_single_probe():
    rows = _rows()
    for offset in (25, 24):
        rows[T - offset]["high"] = 89.5
    other = {**rows[T - 13], "symbol": "600001.SH"}
    rows[T - 13] = other
    assert not _signals(rows).entry.any()


def test_declining_line_and_unrecovered_low_are_rejected():
    rows = _rows()
    assert not _signals(rows, max_decline_pct=0).entry.any()
    for row in rows[T - 22 : T - 14]:
        row.update(open=90.6, low=90.4, high=90.7, close=90.6)
    rows[T - 4]["low"] = 87.0
    assert _signals(rows).entry[-1, 0]
    rows[T - 1]["close"] = 90.2
    assert not _signals(rows).entry.any()


def test_exit_occurs_on_crossing_only():
    rows = _rows()
    for day in (1, 2):
        rows.append(
            {**rows[T], "date": rows[T]["date"] + timedelta(days=day), "low": 84.0, "close": 85.0}
        )
    assert _signals(rows).exit[-2:, 0].tolist() == [1, 0]
