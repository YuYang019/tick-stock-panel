"""历史发现复核。归档决定名单，统一的周末复权价格决定结果。"""

import hashlib
import json
from datetime import timedelta
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from examples.weekly_desk.backend import changes, extension, swing
from examples.weekly_desk.test_discovery import END
from examples.weekly_desk.test_swing import _fixture, _write


def seal(root, day, **updates):
    record = dict(
        version="swing-v1",
        day=str(day),
        ready=True,
        market=dict(day=str(day), state="side"),
        candidates=[
            dict(symbol="A", trend_rank=1, initial_close=999),
            dict(symbol="B", trend_rank=2, initial_close=999),
        ],
        picks=["B", "A"],
        cap_picks=["A", "B"],
        reversal=[],
    )
    record.update(updates)
    record["revision"] = swing._digest(record)
    return changes.archive(root, record, swing=True)


URL = "/api/extensions/research.weekly-desk/review"


def test_review_api_rebuild_uses_current_p0_and_shared_pages(tmp_path, monkeypatch):
    app = FastAPI()
    monkeypatch.setattr(extension, "_context", SimpleNamespace(data_dir=tmp_path))
    extension.setup(app)
    query = dict(as_of=str(END))
    with TestClient(app) as client:
        assert client.get(URL, params=query).status_code == 422
        for bad in (
            dict(bucket="lead"),
            dict(size=101),
            dict(origin="latest"),
            dict(page=0),
            dict(q="a" * 65),
        ):
            assert client.get(URL, params={**query, **bad}).status_code == 422
        dates = _fixture(tmp_path)
        result = client.get(URL, params=query)
        assert result.status_code == 200, result.text
        assert result.headers["cache-control"] == "no-store"
        resp = result.json()
        assert resp["total"] == 1 and resp["summary"]["pending"] == 1
        assert resp["rows"][0]["day"] == str(dates[-5])
        assert resp["rows"][0]["through"] is None
        assert resp["rows"][0]["name"] == "甲"
        assert resp["rows"][0]["revision"] is None
        assert resp["day"] == str(END)
        query["bucket"] = "trend"
        page = client.get(URL, params={**query, "q": "甲", "page": 2, "size": 2}).json()
        assert page["total"] == 5 and page["rows"][0]["day"] == str(dates[-3])
        assert page["summary"]["pending"] == 5
        assert (
            client.get(URL, params={**query, "outcome": "mature"}).json()["total"] == 0
        )
        assert client.get(URL, params={**query, "q": "乙"}).json()["total"] == 0
        assert (
            client.get(URL, params={**query, "outcome": "before"}).json()["total"] == 0
        )
        assert client.get(URL, params={**query, "q": str(END)}).json()["total"] == 1
        _write(tmp_path, END + timedelta(weeks=1), 9999.0)
        assert client.get(URL, params=query).json()["total"] == 5
        _write(tmp_path, dates[-5], 146.0)
        assert client.get(URL, params=query).json()["total"] == 4


def test_archive_26_trade_weeks_cache_pending_and_multiple_versions(tmp_path):
    from examples.weekly_desk.backend.review import read

    d = _fixture(tmp_path)
    idx = len(d) - 27
    day = d[idx]
    saved = seal(tmp_path, day)
    # B falls exactly 20%, then crosses +50%. A is suspended the first week.
    file = tmp_path / f"kline_daily_enriched/date={d[idx + 1]}/part.parquet"
    pl.read_parquet(file).with_columns(
        close=pl.Series([200.0, 8.0]), volume=pl.Series([0.0, 1.0])
    ).write_parquet(file)
    file = tmp_path / f"kline_daily_enriched/date={d[idx + 2]}/part.parquet"
    pl.read_parquet(file).with_columns(close=pl.Series([128.0, 15.0])).write_parquet(
        file
    )
    _write(tmp_path, END, 189.0)
    seal(tmp_path, d[-1], picks=[])
    pending = read(tmp_path, d[-2], origin="archive")
    assert pending["total"] == 2 and pending["summary"]["weeks"] == 0
    assert all(
        r["outcome"] == "pending" and r["missing"] is None and r["down_day"] is None
        for r in pending["rows"]
    )
    current = read(tmp_path, END, origin="archive")
    assert current["summary"]["weeks"] == current["summary"]["hit_weeks"] == 1
    assert current["summary"]["before"] == current["summary"]["risk"] == 1
    assert current["total"] == 2
    b, a = current["rows"]
    assert b["revision"] == saved.stem and b["rank"] == 1 and b["base"] == 10.0
    assert (
        b["outcome"] == "risk"
        and b["down_day"] == str(d[idx + 1])
        and b["up_day"] == str(d[idx + 2])
    )
    assert a["outcome"] == "before" and a["missing"] == 1 and a["up_day"] == str(END)
    mature = read(tmp_path, END, origin="archive", bucket="trend", outcome="mature")
    assert mature["total"] == 2 and mature["summary"]["pending"] == 2
    assert all(r["through"] == str(END) for r in mature["rows"])
    assert read(tmp_path, END, origin="archive", bucket="focus")["total"] == 0
    seal(tmp_path, day, picks=["A"])
    conflict = read(tmp_path, END, origin="archive")
    assert conflict["summary"]["conflict_weeks"] == 1
    assert conflict["total"] == conflict["summary"]["weeks"] == 0


def test_lead_requires_archive_and_integrity(tmp_path):
    from examples.weekly_desk.backend.review import read

    d = _fixture(tmp_path)
    day = str(d[-2])
    lead = dict(
        day=day,
        stocks=dict(day=day, rule="stock-lead-1", items=[dict(rank=1, symbol="A")]),
    )
    board = dict(day=day, rule=changes.VERSION, lead=lead)
    board["revision"] = hashlib.sha256(changes._encode(board)).hexdigest()
    saved = changes.archive(tmp_path, board)
    result = read(tmp_path, END, bucket="lead", origin="archive")
    assert (
        result["rows"][0]["day"] == day and result["rows"][0]["revision"] == saved.stem
    )
    assert result["summary"]["unavailable_weeks"] > 0
    saved.write_text(json.dumps({**board, "day": str(END)}))
    with pytest.raises(ValueError, match="SHA"):
        read(tmp_path, END, bucket="lead", origin="archive")
