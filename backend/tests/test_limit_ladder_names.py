from datetime import date, timedelta
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.screener import router
from app.config import settings
from app.indicators import pipeline
from app.strategy import custom_signals
from app.tickflow.repository import DataStore, KlineRepository


@pytest.mark.parametrize("direction", ["up", "down"])
@pytest.mark.parametrize("cache_source", ["latest", "history"])
def test_ladder_fills_partial_names_from_instruments(tmp_path, direction, cache_source):
    as_of = date(2026, 11, 10)
    symbols = ["002623.SZ", "002708.SZ", "603706.SH", "600000.SH", "000001.SZ"]
    snapshot = pl.DataFrame({
        "symbol": symbols, "date": [as_of] * 5,
        "name": [None, "", "   ", "已有名称", None],
        "close": [11.0] * 5, "open": [11.0] * 5, "high": [11.0] * 5, "low": [11.0] * 5,
        "signal_limit_up": [direction == "up"] * 5,
        "signal_limit_down": [direction == "down"] * 5,
        "consecutive_limit_ups": [3] * 5, "consecutive_limit_downs": [3] * 5,
    })
    original = snapshot.clone()
    instruments = pl.DataFrame({
        "symbol": symbols[:4], "name": ["测试甲", "测试乙", "测试丙", "其他名称"],
    })
    repo = SimpleNamespace(
        store=SimpleNamespace(data_dir=tmp_path),
        get_enriched_latest_asset=lambda asset: (snapshot, as_of if cache_source == "latest" else as_of + timedelta(days=1)),
        get_enriched_history=lambda *args: snapshot,
        get_instruments_asset=lambda asset: instruments,
    )
    app = FastAPI()
    app.include_router(router)
    app.state.repo = repo
    app.state.depth_service = SimpleNamespace(
        get_sealed_map=lambda *args, **kwargs: {}, is_sealed_ready=lambda *args: False,
    )
    with TestClient(app) as client:
        response = client.get("/api/screener/limit-ladder", params={"as_of": str(as_of), "direction": direction})
        # 同一份行情缓存随后仍应读取更新后的标的信息。
        instruments = instruments.with_columns(pl.lit("更新名称").alias("name"))
        updated = client.get("/api/screener/limit-ladder", params={"as_of": str(as_of), "direction": direction})
    assert response.status_code == 200, response.text
    tier, = response.json()["tiers"]
    assert tier["boards"] == 3 and tier["count"] == 5
    by_symbol = {row["symbol"]: row for row in tier["stocks"]}
    assert [by_symbol[s]["name"] for s in symbols] == ["测试甲", "测试乙", "测试丙", "已有名称", None]
    assert all(row["is_one_word"] for row in tier["stocks"])
    updated_names = {row["symbol"]: row["name"] for row in updated.json()["tiers"][0]["stocks"]}
    assert updated_names[symbols[0]] == "更新名称"
    assert updated_names[symbols[3]] == "已有名称"
    assert snapshot.equals(original)


def test_ladder_after_repository_cache_clear(tmp_path, monkeypatch):
    as_of = date(2026, 11, 30)
    prior = date(2026, 11, 27)
    symbol = "600000.SH"
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(pipeline, "_custom_signal_exprs", None)
    custom_signals.seed_if_empty(tmp_path)

    instruments = tmp_path / "instruments" / "instruments.parquet"
    instruments.parent.mkdir()
    pl.DataFrame({"symbol": [symbol], "name": ["测试股票"]}).write_parquet(instruments)
    for day, close, boards in [(date(2026, 11, 26), 9.09, 0), (prior, 10.0, 1), (as_of, 11.0, 2)]:
        partition = tmp_path / "kline_daily_enriched" / f"date={day}" / "part.parquet"
        partition.parent.mkdir(parents=True)
        pl.DataFrame({
            "symbol": [symbol], "date": [day],
            "open": [close], "high": [close], "low": [close], "close": [close],
            "raw_close": [close], "raw_high": [close], "raw_low": [close],
            "volume": [1000.0], "amount": [close * 1000],
            "consecutive_limit_ups": pl.Series([boards], dtype=pl.UInt32),
        }).write_parquet(partition)

    repo = KlineRepository(DataStore(tmp_path))
    app = FastAPI()
    app.include_router(router)
    app.state.repo = repo
    app.state.depth_service = SimpleNamespace(
        get_sealed_map=lambda *args, **kwargs: {}, is_sealed_ready=lambda *args: False,
    )
    with TestClient(app) as client:
        repo.refresh_cache()
        params = {"as_of": str(as_of)}
        warmed = client.get("/api/screener/limit-ladder", params=params)
        repo.clear_cache()
        cold = client.get("/api/screener/limit-ladder", params=params)

    assert warmed.status_code == cold.status_code == 200
    assert warmed.json()["counts_raw"]["up"] == 1
    tier, = warmed.json()["tiers"]
    stock, = tier["stocks"]
    assert (stock["symbol"], stock["status"], tier["boards"]) == (symbol, "limit_up", 2)
    assert cold.json() == warmed.json()
