from datetime import UTC, date, datetime
from types import SimpleNamespace

import polars as pl
import pytest

from app.tickflow.repository import KlineRepository


def test_review_index_fills_only_valid_missing_days(tmp_path):
    repo = object.__new__(KlineRepository)
    repo.store = SimpleNamespace(data_dir=tmp_path)

    def part(layer, n, price, symbol='A', **extra):
        day = date(2024, 1, n)
        path = tmp_path / layer / f'date={day}' / 'part.parquet'
        path.parent.mkdir(parents=True, exist_ok=True)
        row = dict(symbol=symbol, date=day, open=price, high=price, low=price, close=price, volume=1.0, **extra)
        pl.DataFrame([row, row]).write_parquet(path)

    raw, enriched = 'kline_index_daily', 'kline_index_enriched'
    part(raw, 1, 1.0)
    part(raw, 2, 2.0)
    part(enriched, 2, float('nan'))
    part(enriched, 3, 33.0)
    part(raw, 3, 3.0)
    part(raw, 4, float('inf'))
    part(raw, 5, 5.0, 'B')
    part('kline_daily', 6, 6.0)
    part(raw, 7, 7.0, quote_ts=1)
    part(raw, 8, 8.0)
    start, end = date(2024, 1, 1), date(2024, 1, 7)
    for _ in range(2):
        result = repo.get_review_index_daily('A', start, end, ['date', 'close'])
        assert result.rows() == [(date(2024, 1, n), p) for n, p in [(1, 1), (2, 2), (3, 33)]]
    with pytest.raises(ValueError):
        repo.get_review_index_daily('A', start, end, ['ma20'])


def test_review_index_skips_unneeded_raw_but_surfaces_read_errors(tmp_path):
    repo = object.__new__(KlineRepository)
    repo.store = SimpleNamespace(data_dir=tmp_path)
    day = date(2024, 1, 2)
    path = tmp_path / 'kline_index_daily' / f'date={day}' / 'part.parquet'
    path.parent.mkdir(parents=True)
    path.write_bytes(b'broken parquet')
    with pytest.raises(pl.exceptions.PolarsError):
        repo.get_review_index_daily('A', day, day)
    path = tmp_path / 'kline_index_enriched' / f'date={day}' / 'part.parquet'
    path.parent.mkdir(parents=True)
    pl.DataFrame([dict(symbol='A', date=day, open=1., high=1., low=1., close=1., volume=0.)]).write_parquet(path)
    assert repo.get_review_index_daily('A', day, day, ['date']).rows() == [(day,)]


def test_review_stock_uses_persisted_close_not_intraday_snapshot(tmp_path):
    repo = object.__new__(KlineRepository)
    repo.store = SimpleNamespace(data_dir=tmp_path)
    root = tmp_path / 'kline_enriched'
    repo._enriched_glob = str(root / '**' / '*.parquet')
    for day, hour, value in [(2, 8, 12.), (3, 6, 14.)]:
        day_date = date(2024, 1, day)
        path = root / f'date={day_date}' / 'part.parquet'
        path.parent.mkdir(parents=True)
        timestamp = int(datetime(2024, 1, day, hour, tzinfo=UTC).timestamp() * 1000)
        pl.DataFrame([dict(symbol='A', date=day_date, close=value, quote_ts=timestamp)]).write_parquet(path)
    result = repo.get_review_asset_daily('stock', 'A', date(2024, 1, 2), date(2024, 1, 3), ['date', 'close'])
    assert result.rows() == [(date(2024, 1, 2), 12.)]
