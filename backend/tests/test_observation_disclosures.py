from datetime import date
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.custom.observation_workbench import routes
from app.data_providers.custom import loader
from app.plugins.tushare.provider import TushareProvider


class FixtureClient:
    def query_all(self, api, params, fields, **kwargs):
        if api == 'fund_nav':
            return pl.DataFrame({'ts_code': ['005827.OF'], 'nav_date': ['20260930'], 'ann_date': ['20261028'],
                                 'net_asset': [100.], 'total_netasset': [200.]})
        return pl.DataFrame({'ts_code': ['005827.OF'] * 12, 'end_date': ['20260930'] * 12,
                             'ann_date': ['20261027'] * 11 + ['20261029'],
                             'symbol': [f'{code:06}.SZ' for code in range(3, 12)] + ['0700.HK', '00700.HK', '000001.SZ'],
                             'mkv': [*range(3, 12), 12, 12, 1]})


def test_disclosure_separates_report_nav_and_knowledge_date(tmp_path, monkeypatch):
    app = FastAPI()
    app.include_router(routes.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    http = TestClient(app)
    client = FixtureClient()
    provider = TushareProvider(client, auto_probe=False)
    monkeypatch.setattr(loader, 'get_provider', lambda name: provider if name == 'fixture' else None)
    monkeypatch.setattr(loader, 'names', lambda: ['fixture'])
    monkeypatch.setattr(loader, 'list_plugins', lambda: [dict(name='fixture', available=True, datasets=['fund_disclosure'])])
    routes.sync_status.preferences.initialize_observation_routes()
    monkeypatch.setattr(routes, 'cn_today', lambda: date(2026, 11, 1))
    url = '/api/observation-workbench/fund-disclosures'
    args = dict(provider='fixture', symbol='005827.OF', period='2026-09-30')
    def read(day):
        return http.get(url, params={**args, 'as_of': day}).json()
    assert read('2026-10-31')['status'] == 'not_synced'
    assert http.post(url + '/sync', json=args).status_code == 200
    assert read('2026-10-27')['status'] == 'not_disclosed'
    first = read('2026-10-28')
    assert first['ann_date'] == '2026-10-27' and first['concentration_pct'] is None
    last = read('2026-10-29')
    assert len(last['holdings']) == 10 and last['holdings'][0]['symbol'] == '00700.HK'
    assert last['concentration_pct'] == pytest.approx(37.5)
    assert read('2026-10-31')['concentration_pct'] == pytest.approx(37.5)
    assert [point['period'] for point in last['history'][:2]] == ['2026-09-30', '2026-06-30']
    assert [point['concentration_pct'] for point in last['history']] == [37.5] + [None] * 7
    original = client.query_all
    monkeypatch.setattr(client, 'query_all', lambda *args, **kwargs: pl.concat([original(*args, **kwargs)] * 2))
    assert http.post(url + '/sync', json=args).status_code == 422
    assert read('2026-10-29') == last
    assert http.post(url + '/sync', json={**args, 'provider': 'missing'}).status_code == 422
    assert http.post(url + '/sync', json={**args, 'period': '2026-09-29'}).status_code == 422
    assert http.post(url + '/sync', json={**args, 'symbol': '../invalid'}).status_code == 422
