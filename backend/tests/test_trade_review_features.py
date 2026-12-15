"""Daily observations must be exact, reproducible, and shared with the private view."""
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_core_data import BASE, client
from test_trade_review import BUY, SELL, dated_rows, dated_statement, statement

from app.api.trade_review import router
from app.services import api_tokens
from app.services.trade_review_store import Ledger

ENTRY = date(2025, 2, 3)
STOCK, INDEX = '600000.SH', '000001.SH'
URL = BASE + '/ledger/features'


def fixture(tmp_path, monkeypatch):
    http, market = client(tmp_path, monkeypatch)
    ledger = Ledger(tmp_path)
    aid = ledger.create_account('Private')['id']
    ledger.ingest(aid, 'private.xls', dated_statement(*dated_rows()), commit=True)
    days = [ENTRY + timedelta(days=n) for n in range(-28, 20) if (ENTRY + timedelta(days=n)).weekday() < 5]
    for day in days:
        path = tmp_path / 'kline_daily' / f'date={day}'
        path.mkdir(parents=True)
        (path / 'part.parquet').touch()
    bars = {}
    for i, day in enumerate(days, -20):
        # Entry-day high and exit-day low are outside the observable full holding sessions.
        close = 90 if i < 0 else 100 + 2 * i
        bars[STOCK, day] = (STOCK, day, close, 250 if i == 0 else close + 5, 1 if i == 2 else close - 5,
                            close, 200 if i == -1 else 100, 500, None)
        bars[INDEX, day] = (INDEX, day, 100, 150, 50, 100 + i, 500, 500, None)

    def read(sql, params):
        market.calls.append((sql, params))
        return [bars[key] for key in zip(*params[3:], strict=True) if key in bars]

    market.execute_all = read
    private = FastAPI()
    private.state.repo = market
    private.include_router(router)
    return http, TestClient(private), market, ledger, aid, bars


def test_entry_context_horizons_and_frozen_features(tmp_path, monkeypatch):
    http, ui, market, ledger, aid, bars = fixture(tmp_path, monkeypatch)
    query = {'start': '2025-02-05', 'status': 'closed'}
    result = http.get(URL, params=query)
    assert result.status_code == 200, result.text
    assert len(market.calls) == 2
    assert aid not in result.text and 'private.xls' not in result.text and '"price"' not in result.text
    payload = result.json()
    row, = payload['rows']
    assert row['cycle_id'] == http.get(BASE + '/ledger/cycles').json()['rows'][0]['cycle_id']
    assert row['entry_context']['as_of'] == '2025-01-31'
    assert row['entry_context']['ma20_deviation'] == row['entry_context']['momentum_5d'] == 0
    assert row['entry_context']['volume_ratio_5d'] == 2
    assert row['entry_context']['benchmark_ma20_deviation'] > 0
    assert row['holding']['mfe'] == pytest.approx(.07)
    assert row['holding']['mae'] == pytest.approx(-.03)
    assert row['holding']['excess_return'] == pytest.approx(.02)
    assert [x['sessions'] for x in row['post_entry']] == [1, 3, 5, 10]
    assert row['post_entry'][2]['date'] == '2025-02-10'
    assert row['post_entry'][2]['excess_return'] == pytest.approx(.05)
    assert row['post_exit'][0]['asset_return'] == pytest.approx(106 / 104 - 1)
    assert payload['coverage']['summary']['post_entry'][2]['samples'] == 1
    private = ui.get('/api/trade-review/features', params={'batch_id': ledger.batches()[0]['id'], **query}).json()
    local, = private['rows']
    assert local.pop('trade_id') == ui.get('/api/trade-review/overview').json()['trades'][0]['id']
    assert local == {k: v for k, v in row.items() if k != 'cycle_id'}
    assert private['coverage']['summary'] == payload['coverage']['summary']
    sid = http.post(BASE + '/snapshots', json=query).json()['snapshot_id']
    bars.clear()
    assert http.get(URL, params={'snapshot_id': sid, 'cycle_id': row['cycle_id']}).json()['rows'] == [row]
    assert http.get(URL).json()['rows'][0]['holding']['mfe'] is None
    _, token = api_tokens.create_token(tmp_path, 'market-only', ['read:market'])
    assert http.get(URL, headers={'Authorization': 'Bearer ' + token}).status_code == 403


def test_gaps_proxy_and_end_cutoff(tmp_path, monkeypatch):
    http, _, market, ledger, aid, bars = fixture(tmp_path, monkeypatch)
    del bars[STOCK, date(2025, 2, 4)]
    del bars[INDEX, date(2025, 2, 6)]
    ledger.ingest(aid, 'proxy.xls', statement((*BUY[:-2], 'B2', '20250207'), (*SELL[:-2], 'S2', '20250210')), commit=True)
    response = http.get(URL, params={'limit': 1}).json()
    assert response['coverage']['rows'] == 2
    rows = response['rows'] + http.get(URL, params={'cursor': response['next_cursor']}).json()['rows']
    proxy, = [r for r in rows if r['date_basis'] == 'settlement_proxy']
    assert proxy['reason'] == 'unverified_dates' and not proxy['post_entry']
    row, = [r for r in rows if r['date_basis'] == 'trade_date']
    assert row['holding']['mfe'] is None and row['holding']['reason'] == 'missing_bar'
    assert row['post_entry'][0]['asset_return'] is None
    assert row['post_entry'][0]['date'] == '2025-02-04'
    assert row['post_entry'][1]['asset_return'] == pytest.approx(.06)
    assert row['post_entry'][1]['excess_return'] is None
    assert response['coverage']['summary']['post_entry'][1]['paired_samples'] == 0
    market.calls.clear()
    bounded = http.get(URL, params={'end': '2025-02-04'}).json()['rows'][0]
    assert not bounded['closed'] and bounded['holding'] is None and not bounded['post_exit']
    assert bounded['post_entry'][1]['reason'] == 'beyond_coverage'
    assert all(max(params[-1]) <= date(2025, 2, 4) for _, params in market.calls)
    assert http.get(URL, params={'closed': 'false'}).json()['coverage']['summary']['post_entry'][0]['samples'] == 0


def test_chart_uses_same_endpoints_and_respects_end(tmp_path, monkeypatch):
    _, ui, market, _, _, bars = fixture(tmp_path, monkeypatch)
    feature, = ui.get('/api/trade-review/features').json()['rows']
    url = f"/api/trade-review/trades/{feature['trade_id']}/market"

    def read(sql, params):
        symbols, first, last = params
        return [v for (symbol, day), v in bars.items() if symbol in symbols and first <= day <= last]

    market.execute_all = read
    chart = ui.get(url).json()
    for key in ('asset_return', 'benchmark_return', 'excess_return'):
        assert chart['comparison'][key] == feature['holding'][key]
    bounded = ui.get(url, params={'end': '2025-02-04'}).json()
    assert bounded['marker_dates'] == ['2025-02-03']
    assert bounded['comparison'] is None
    assert max(p['date'] for p in bounded['stock'] + bounded['index']) == '2025-02-04'
    del bars[INDEX, ENTRY]
    assert ui.get(url).json()['comparison'] is None


def test_empty_calendar_and_insufficient_history_are_not_zeros(tmp_path, monkeypatch):
    http, market = client(tmp_path, monkeypatch)
    empty = http.get(URL).json()
    assert empty['rows'] == [] and empty['coverage']['summary']['post_entry'][0]['mean_return'] is None
    assert http.get(URL, params={'start': '2025-02-08', 'end': '2025-01-01'}).status_code == 422
    ledger = Ledger(tmp_path)
    aid = ledger.create_account('Example')['id']
    ledger.ingest(aid, 'one.xls', dated_statement(*dated_rows()), commit=True)
    row, = http.get(URL).json()['rows']
    assert row['reason'] == 'no_matching_session' and row['holding'] is None
    assert not market.calls
    for day in [ENTRY, date(2025, 2, 4), date(2025, 2, 5)]:
        path = tmp_path / 'kline_daily' / f'date={day}'
        path.mkdir(parents=True)
        (path / 'part.parquet').touch()
        market.sessions.add(day)
    row, = http.get(URL).json()['rows']
    assert row['entry_context']['reason'] == 'short_history'
    assert row['entry_context']['momentum_5d'] is None
    assert row['post_entry'][0]['asset_return'] == 0
    assert row['post_entry'][0]['benchmark_return'] is None
    assert row['post_entry'][0]['excess_return'] is None
    assert row['post_exit'][0]['reason'] == 'beyond_coverage'
