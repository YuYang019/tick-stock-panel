"""Publish local raw inputs in a separate tree, never a partial current version."""

from datetime import date
import json
import polars as pl
import pytest

from sync_weekly_validation import publish
from examples.weekly_desk.backend.validation import raw_path


def test_publish_idempotent_and_reject_stale_incomplete_archives(tmp_path):
    raw = tmp_path / "input"
    for name in ("stk_limit", "suspend_d"):
        (raw / name).mkdir(parents=True)
    folder = tmp_path / "research/p0"
    folder.mkdir(parents=True)
    day = date(2025, 5, 8)
    (folder / "current.json").write_text(json.dumps({"end": "20250508"}))
    d = tmp_path / "kline_daily/date=2025-05-08"
    d.mkdir(parents=True)
    (d / "part.parquet").touch()
    pl.DataFrame(dict(cal_date=["20250508"], is_open=[1])).write_parquet(
        raw / "cal.parquet"
    )
    limits = pl.DataFrame(
        dict(
            trade_date=["20250508"],
            ts_code=["600000.SH"],
            up_limit=[10.1],
            down_limit=[8.1],
        )
    )
    limits.write_parquet(raw / "stk_limit/1.parquet")
    pl.DataFrame(
        schema={
            k: pl.String
            for k in ("trade_date", "ts_code", "suspend_type", "suspend_timing")
        }
    ).write_parquet(raw / "suspend_d/1.parquet")
    with pytest.raises(ValueError):
        publish(tmp_path, raw, date(2025, 5, 7))
    revision = publish(tmp_path, raw, day)
    assert raw_path(tmp_path).name == revision
    assert publish(tmp_path, raw, day) == revision
    limits.write_parquet(raw / "stk_limit/2.parquet")
    with pytest.raises(ValueError):
        publish(tmp_path, raw, day)
    assert raw_path(tmp_path).name == revision
