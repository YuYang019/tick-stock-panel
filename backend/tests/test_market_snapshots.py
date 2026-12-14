from datetime import date

import polars as pl
import pytest

from app.services.ext_data import write_ext_parquet
from app.services.ext_presets import _concept_preset


def test_concept_observations_follow_successful_writes(tmp_path, monkeypatch):
    config = _concept_preset()
    history = tmp_path / "ext_data" / config.id / "history"

    def save(day, name):
        frame = pl.DataFrame({"symbol": ["000001.SZ"], "所属概念": [name], "extra": ["ignore"]})
        write_ext_parquet(frame, config, tmp_path, date(2026, 12, day))

    save(10, "A")
    save(11, "B")
    save(11, "C")
    parts = sorted(history.glob("date=*/part.parquet"))
    assert len(parts) == 2
    assert [pl.read_parquet(p).rows() for p in parts] == [[("000001.SZ", "A")], [("000001.SZ", "C")]]
    assert not (history / "date=2026-12-09").exists()

    def fail(*args):
        raise OSError("disk full")

    monkeypatch.setattr("app.services.ext_data.atomic_write_parquet", fail)
    with pytest.raises(OSError):
        save(12, "D")
    assert not (history / "date=2026-12-12").exists()


def test_capture_unique_snapshot_and_refuse_conflict(tmp_path):
    from scripts.capture_fuyao import save_snapshot
    row = {"symbol": "000001.SZ", "timestamp": 1797181020000, "last_price": 9.0}
    path = save_snapshot(tmp_path, [row])
    assert path == tmp_path / "cache/fuyao/snapshot_1797181020000.parquet"
    assert save_snapshot(tmp_path, [row]) == path
    for rows in ([], [row, row], [dict(row, last_price=99)], [row, dict(row, symbol="A", timestamp=1)]):
        with pytest.raises(ValueError):
            save_snapshot(tmp_path, rows)
    assert pl.read_parquet(path).to_dicts() == [row]


def test_observations_exclude_prior_only_symbols(tmp_path):
    config = _concept_preset()
    for day, symbol in [(10, "000001.SZ"), (11, "600000.SH")]:
        frame = pl.DataFrame({"symbol": [symbol], "所属概念": ["A"]})
        write_ext_parquet(frame, config, tmp_path, date(2026, 12, day))
    folder = tmp_path / "ext_data" / config.id
    assert pl.read_parquet(folder / "part.parquet").height == 2
    assert pl.read_parquet(folder / "history/date=2026-12-11/part.parquet").rows() == [
        ("600000.SH", "A"),
    ]
