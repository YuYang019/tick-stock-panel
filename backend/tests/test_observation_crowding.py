from datetime import date
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.custom.observation_workbench import disclosures, routes


@pytest.fixture
def http(tmp_path, monkeypatch):
    monkeypatch.setattr(disclosures, 'sources', lambda: ['fixture'])
    monkeypatch.setattr(routes.sync_status.loader, 'list_plugins', lambda: [dict(name='fixture', available=True, datasets=['fund_disclosure'])])
    routes.sync_status.preferences.initialize_observation_routes()
    app = FastAPI()
    app.include_router(routes.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    monkeypatch.setattr(routes, 'cn_today', lambda: date(2026, 11, 1))
    monkeypatch.setattr(routes.ai_provider, 'ai_configured', lambda: False)
    return TestClient(app)


URL = '/api/observation-workbench/fund-crowding'
PARAMS = dict(period='2026-09-30', as_of='2026-10-29', provider='fixture', cohort='active-sample-v1')


def seed(root, fund, quarter, codes):
    period = date.fromisoformat(quarter)
    ann = date(2026, period.month + 1, 27)
    key = disclosures.ReportKey(provider='fixture', symbol=fund, period=period)
    positions = pl.DataFrame({'symbol': [f'{code:06}.SZ' for code in codes], 'market_value_yuan': [100.] * len(codes), 'ann_date': ann})
    disclosures.sync(root, key, lambda *_: (positions, pl.DataFrame()), date(2026, 11, 1))


def test_same_funds_only_and_missing_is_not_zero(http, tmp_path):
    for quarter in ('2026-06-30', '2026-09-30'):
        seed(tmp_path, '005827.OF', quarter, range(10))
        seed(tmp_path, '110022.OF', quarter, range(10, 20) if quarter.endswith('06-30') else range(5, 15))
    seed(tmp_path, '202003.OF', '2026-09-30', range(10))
    seed(tmp_path, '006540.OF', '2026-09-30', range(10))
    data = http.get(URL, params=PARAMS).json()
    assert (data['expected'], data['disclosed'], data['usable'], data['paired']) == (3, 3, 3, 2)
    assert data['ranking'][0]['holders'] == 3
    assert data['common_slot_pct'] == pytest.approx(25 / 30 * 100)
    assert data['paired_changes'][0]['delta'] == 1
    assert data['paired_common_slot_delta_pp'] == 50
    assert data['top20_value_pct'] == 100
    assert data['nav_median_pct'] is None
    assert http.get(URL, params={**PARAMS, 'as_of': '2026-10-27'}).json()['usable'] == 0
    assert http.get(URL, params={**PARAMS, 'as_of': '2026-11-02'}).status_code == 422
    assert http.get(URL, params={**PARAMS, 'period': '2026-09-29'}).status_code == 422


def test_incomplete_first_batch_cannot_masquerade_as_ten(http, tmp_path):
    seed(tmp_path, '005827.OF', '2026-09-30', range(11))
    seed(tmp_path, '110022.OF', '2026-09-30', range(10))
    data = http.get(URL, params=PARAMS).json()
    assert (data['disclosed'], data['usable'], data['paired']) == (2, 1, 0)
    assert not data['ranking'] and data['top20_value_pct'] is None and data['paired_common_slot_delta_pp'] is None
    assert data['members'][0]['current']['reported_count'] == 11
    assert http.post(URL + '/interpret', json=PARAMS).json()['status'] == '事实摘要'
    assert http.get(URL, params={**PARAMS, 'cohort': 'unknown'}).status_code == 422


def test_sample_identity_is_not_extrapolated(http):
    first = {**PARAMS, 'period': '2024-12-31', 'as_of': '2025-01-22'}
    assert http.get(URL, params=first).json()['expected'] == 0
    visible = http.get(URL, params={**first, 'as_of': '2025-01-23'}).json()
    assert visible['expected'] == 3 and visible['usable'] == 0
    assert all(member['previous']['status'] == 'outside_cohort' for member in visible['members'])


def test_model_can_only_select_existing_evidence(http, tmp_path, monkeypatch):
    for fund in ('005827.OF', '110022.OF'):
        seed(tmp_path, fund, '2026-09-30', range(10))
    monkeypatch.setattr(routes.ai_provider, 'ai_configured', lambda: True)
    async def answer(*args, **kwargs):
        return '{"findings":[{"topic":"证据","text":"样本持仓有重叠。","evidence":["breadth"]}]}'
    monkeypatch.setattr(routes.ai_provider, 'generate_ai_text', answer)
    report = http.post(URL + '/interpret', json=PARAMS).json()
    assert report['status'] == 'AI 证据解读' and report['findings'][0]['id'] == 'breadth'
    async def invented(*args, **kwargs):
        return '{"findings":[{"topic":"证据","text":"未知引用。","evidence":["buy_now"]}]}'
    monkeypatch.setattr(routes.ai_provider, 'generate_ai_text', invented)
    report = http.post(URL + '/interpret', json=PARAMS).json()
    assert report['status'] == 'AI 暂不可用，显示事实摘要'
