"""As-of, market regime, and index data completeness checks."""

from datetime import date, timedelta
import json

import polars as pl
import pytest

from examples.weekly_desk.backend import market


@pytest.mark.parametrize(
    ("close", "ma10", "ma20", "prev_ma20", "previous", "ratio", "expected"),
    [
        (95, 98, 100, 105, 96, 0.99, "dry"),
        (95, 98, 100, 105, 96, 1, "down"),
        (105, 102, 100, 99, 96, 0.7, "up"),  # Also above MA10 and rising.
        (99, 98, 100, 105, 96, 0.7, "transition"),
        (95, 98, 100, 105, 95, 0.7, "side"),
        (105, 105, 100, 100, 96, 1, "side"),
        (100, 100, 100, 100, 100, 1, "side"),
    ],
)
def test_strict_thresholds_and_priority(
    close, ma10, ma20, prev_ma20, previous, ratio, expected
):
    state, reason = market._classify(close, ma10, ma20, prev_ma20, previous, ratio)
    assert state == expected and reason


def _write(path, *rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    pl.DataFrame(
        rows,
        schema={
            "date": pl.Date,
            "symbol": pl.String,
            "close": pl.Float64,
            "amount": pl.Float64,
        },
        orient="row",
    ).write_parquet(path)


@pytest.fixture
def calendar(tmp_path):
    # 25 weeks supplied, with no index partition for the oldest week.
    weeks = [[(date(2025, 1, 3) + timedelta(weeks=i), None)] for i in range(25)]
    for i, week in enumerate(weeks[1:-1]):
        path = market.index_paths(tmp_path, [week])[0]
        _write(path, (week[0][0], "000985.SH", 100 + i, 100))
    end = weeks[-1][0][0] - timedelta(days=1)
    wed = end - timedelta(days=1)
    weeks[-1] = [(wed, None), (end, None)]
    first, last = market.index_paths(tmp_path, weeks[-1:])
    _write(first, (wed, "000985.CSI", 800, 200))
    _write(
        last,
        (end, "000985.SH", 10, 90),
        (end, "000985.CSI", 123, 400),
        (end + timedelta(days=1), "000985.CSI", 1, 1),
    )
    return weeks


@pytest.mark.parametrize("index", [0, -2, -1])
def test_optional_quote_timestamp_does_not_change_market_state(tmp_path, calendar, index):
    expected = market.market_state(tmp_path, calendar)
    path = market.index_paths(tmp_path, calendar)[index]
    quotes = pl.read_parquet(path).with_columns(quote_ts=pl.lit(1, dtype=pl.Int64))
    quotes.write_parquet(path)
    assert market.market_state(tmp_path, calendar) == expected


def test_holiday_week_alias_priority_and_equal_week_weights(tmp_path, calendar):
    files = market.index_paths(tmp_path, calendar)
    assert len(files) == 25 and all(p.is_file() for p in files)
    result = market.market_state(tmp_path, calendar)
    assert result["day"] == str(calendar[-1][-1][0])
    assert result["state"] == "up"
    assert result["close"] == 123
    assert result["weekly"] == [
        [str(week[-1][0]), 100 + i] for i, week in enumerate(calendar[-24:])
    ]
    assert result["ma10"] == 118.5
    assert result["ma20"] == 113.5
    assert result["ma20_prev"] == 109.5
    assert result["return4"] == pytest.approx(123 / 119 - 1)
    assert result["volume_ratio"] == 1.5  # (100 + 100 + 100 + (200 + 400)/2)/4/100
    json.dumps(result, allow_nan=False)


def test_missing_and_incomplete_data_never_fall_back_to_earlier_week(
    tmp_path, calendar
):
    def assert_missing(weeks):
        item = market.market_state(tmp_path, weeks)
        assert item["state"] == "missing" and item["reason"]
        assert item["day"] == str(calendar[-1][-1][0])
        assert all(
            v is None for k, v in item.items() if k not in ("state", "day", "reason")
        )
        json.dumps(item, allow_nan=False)

    assert_missing(calendar[-23:])
    assert_missing(calendar[:-2] + [calendar[-1], calendar[-1]])
    # The Wednesday's amount is required even though its close is not the weekly close.
    path = market.index_paths(tmp_path, calendar)[-2]
    day = calendar[-1][0][0]
    row = (day, "000985.CSI", 100, 100)
    for values in [
        [(day, "000985.CSI", 100, None)],
        [(day, "000985.CSI", 100, 0)],
        [(day, "000985.CSI", float("nan"), 100)],
        [(day, "000300.SH", 100, 100)],
        [(day + timedelta(days=2), "000985.CSI", 100, 100)],
        [row, row],
    ]:
        _write(path, *values)
        assert_missing(calendar)
    path.write_bytes(b"broken")
    assert_missing(calendar)
    path.unlink()
    assert path in market.index_paths(tmp_path, calendar)
    assert_missing(calendar)
