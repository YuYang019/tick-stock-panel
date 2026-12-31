"""The market-wide list must exactly match this week's per-stock observations."""

from datetime import date, timedelta
import json
from types import SimpleNamespace

from fastapi import HTTPException
import numpy as np
import polars as pl
import pytest

from examples.weekly_desk.backend import evidence, guide_paths, guide_watch
from examples.weekly_desk.test_guide_paths import sample


def market(tmp_path):
    keys = [f"0000{i:02}.SZ" for i in range(12)]
    start = date(2025, 1, 3)
    dates = [start + timedelta(weeks=n) for n in range(37)]
    initial = np.tile([10.0, 10.5, 9.5, 10.0, 100.0], (37, len(keys), 1))
    initial[35, 0] = [10.0, 16.0, 10.0, 16.0, 120.0]
    initial[2:36, 1] = sample(34)[:, 0]
    initial[33:36, 2] = [
        [11.7, 12.6, 11.6, 12, 150],
        [11, 11.3, 10.35, 11, 89],
        [11.1, 11.7, 10.5, 11.5, 100],
    ]
    initial[35, 3] = [10, 11.0, 9.9, 11.0, 100]
    initial[35, 4] = initial[35, 3]
    initial[35, 5] = [10, 15.0, 9.9, 15.0, 100]
    initial[35, 6] = [12, 18.0, 9.9, 18.0, 0]
    initial[33, 7, 4] = 0
    initial[36, 8] = [10, 18, 10, 18, 120]
    names = ["甲", "乙", "丙", "丁"] + ["样本"] * 8
    files = []
    for t, day in enumerate(dates):
        dest = tmp_path / "kline_daily_enriched" / f"date={day}" / "part.parquet"
        dest.parent.mkdir(parents=True, exist_ok=True)
        files.append(dest)
        o, h, low, c, v = initial[t].T
        pl.DataFrame(
            dict(
                symbol=keys,
                date=[day] * len(keys),
                open=o,
                high=h,
                low=low,
                close=c,
                volume=v,
                raw_close=c * 2,
            )
        ).write_parquet(dest)
    day = str(dates[35])
    quality = dict(day=day, rows={k: dict(strong_weeks=10) for k in keys})
    stocks = {
        k: dict(
            close=float(initial[35, i, 3]) if i != 6 else None,
            l1_name="科技",
            l2_name="通信设备",
            l3_name="元件",
            name=names[i],
            r4=float(initial[35, i, 3] / initial[31, i, 3] - 1),
            r13=float(initial[35, i, 3] / 10 - 1) if i != 6 else None,
            m10=float(initial[26:36, i, 3].mean()),
            holding="not-disclosed",
        )
        for i, k in enumerate(keys)
    }
    return (
        SimpleNamespace(
            root=tmp_path,
            day=day,
            cut=dates[35],
            source="abc",
            snap={"quality_v1": quality},
            stocks=stocks,
        ),
        keys,
        files,
    )


def test_watch_all_paths_and_scope_equivalence(tmp_path):
    v, keys, _ = market(tmp_path)
    result = guide_watch.read(v)
    assert result["day"] == v.day and result["source_id"] == v.source
    assert result["ready"] and result["coverage"]["total"] == 12
    assert result["coverage"]["valid"] == 10
    rows = result["rows"]
    assert len(rows) == 6 and rows[0]["symbol"] == keys[0]
    assert rows[0]["leader"] and rows[0]["over"]
    assert rows[1]["gain13"] == 0.50 and not rows[1]["over"]
    assert [r["symbol"] for r in rows[-2:]] == keys[3:5]
    assert "not-disclosed" not in json.dumps(result, allow_nan=False)
    lookup = {r["symbol"]: r for r in rows}
    assert lookup[keys[1]]["paths"] == ["base", "staged"]
    assert lookup[keys[2]]["paths"] == ["pullback"]
    for key in keys:
        one = guide_paths.read(v, key)
        paths = [
            m["id"]
            for m in one["entry"]["methods"]
            if m["day"] == v.day and m["state"].startswith("已")
        ]
        assert lookup.get(key, {}).get("paths", []) == paths
        if paths:
            assert lookup[key]["anchor"] == one["entry"]["anchor"]["day"]


def test_watch_cache_isolation_and_quote_correction(tmp_path, monkeypatch):
    v, keys, files = market(tmp_path)
    requests = []
    old = evidence.load

    def load(weeks, symbols):
        requests.append(len(symbols))
        return old(weeks, symbols)

    monkeypatch.setattr(evidence, "load", load)
    one = guide_watch.read(v)
    count = len(requests)
    assert 1 <= count <= 4 and set(requests) == {len(keys)}
    one["rows"][0]["paths"].clear()
    two = guide_watch.read(v)
    assert len(requests) == count and two["rows"][0]["paths"] == ["breakout"]
    v.stocks[keys[0]]["close"] = 11
    with pytest.raises(HTTPException) as error:
        guide_watch.read(v)
    assert error.value.status_code == 409
    v.stocks[keys[0]]["close"] = 16
    repaired = pl.read_parquet(files[32]).with_columns(
        pl.when(pl.col("symbol") == keys[0])
        .then(18.0)
        .otherwise(pl.col("high"))
        .alias("high")
    )
    repaired.write_parquet(files[32])
    three = guide_watch.read(v)
    assert len(requests) > count
    assert keys[0] not in {r["symbol"] for r in three["rows"]}
    v.day = "2024-01-26"
    with pytest.raises(HTTPException) as error:
        guide_watch.read(v)
    assert error.value.status_code == 409


def test_preserve_unknown_leadership_and_price_gaps(tmp_path):
    v, keys, _ = market(tmp_path)
    v.snap = {}
    rows = guide_watch.read(v)["rows"]
    assert rows and all(r["leader"] is None for r in rows)
    v.stocks = {keys[6]: v.stocks[keys[6]]}
    out = guide_watch.read(v)
    assert not out["ready"] and out["reason"] and not out["rows"]
    assert out["coverage"]["valid"] == 0
