from datetime import date
import numpy as np
import pytest
from examples.weekly_desk.backend import momentum


def test_screen_uses_prior_strength_daily_medians_raw_limits_and_not_future():
    c = np.full((72, 20), 100.0)
    c[65:, :3] = 110
    c[66:71, :3] = np.arange(114, 131, 4)[:, None]
    op = np.ones_like(c)
    limit = op * 2
    op[68, 0] = 2
    amounts = np.broadcast_to(np.arange(20, 0, -1), c.shape)
    data = [c, c > 0, op, limit, amounts]
    keys = [str(j) for j in range(20)]
    expected = momentum.screen(keys, *[arr[:71] for arr in data])
    assert [r["symbol"] for r in expected["leaders"]] == ["1", "2"]
    assert expected["leaders"][0]["gain"] == pytest.approx(130 / 110 - 1)
    c[71] *= 200
    assert momentum.screen(keys, *[arr[:71] for arr in data]) == expected
    limit[68, 1] = np.nan
    c[67, 2] = c[66, 2]
    assert not momentum.screen(keys, *data)["leaders"]


def test_evidence_is_dated_and_public(tmp_path):
    assert momentum.public(tmp_path, "600001.SH", date.today()) is None


def test_public_cutoff_and_missing_or_corrupt_archives(tmp_path):
    import gzip
    import json

    folder = momentum.folder(tmp_path)
    folder.mkdir(parents=True)
    for day in ["2026-12-03", "2026-12-08"]:
        frame = {
            "day": day,
            "version": momentum.VERSION,
            "leaders": [{"symbol": "603009.SH", "gain": 0.31, "private": 123}],
            "previous": [],
            "hot": [] if day.endswith("03") else ["603009.SH"],
            "notes": ["not public"],
        }
        (folder / (day + ".gz")).write_bytes(gzip.compress(json.dumps(frame).encode()))
    assert momentum.public(tmp_path, "603009.SH", "2026-12-02") is None
    proof = momentum.public(tmp_path, "603009.SH", "2026-12-04")
    assert proof["day"] == "2026-12-03" and not proof["high_deviation"]
    assert "private" not in proof and "notes" not in proof
    assert momentum.public(tmp_path, "603009.SH", "2026-12-08")["high_deviation"]
    (folder / "2026-12-08.gz").write_bytes(b"damaged")
    assert momentum.load(tmp_path, "2026-12-08") is None


def test_no_current_status_or_suspended_quote_borrowed_for_prior_window():
    c = np.full((71, 16), 50.0)
    c[65:, :3] = np.arange(55, 73, 3)[:, None]
    keys = list(map(str, range(16)))
    one = np.ones_like(c)
    valid = c > 0
    valid[10, 0] = False
    c[30, 1] = np.nan
    upper = one * 1.1
    assert [
        r["symbol"] for r in momentum.screen(keys, c, valid, one, upper, one)["leaders"]
    ] == ["2"]
    with pytest.raises(ValueError):
        momentum.screen(keys, c[1:], valid[1:], one[1:], upper[1:], one[1:])


def test_mixed_daily_partitions_only_use_the_three_required_quote_fields(tmp_path):
    import polars as pl

    rows = dict(symbol=["600001.SH"], date=[date(2026, 12, 11)], close=[12.0])
    old, new = tmp_path / "old.parquet", tmp_path / "new.parquet"
    pl.DataFrame(rows).write_parquet(old)
    pl.DataFrame(
        dict(rows, date=[date(2026, 12, 14)], close=[13.0], quote_ts=[1])
    ).write_parquet(new)
    for paths in ([old, new], [new, old]):
        assert sorted(momentum._closes(paths)["close"]) == [12.0, 13.0]
    pl.DataFrame(rows).drop("close").write_parquet(new)
    with pytest.raises((KeyError, pl.exceptions.PolarsError)):
        momentum._closes([old, new])
