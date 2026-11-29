from datetime import date, datetime, timedelta
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import settings as settings_api
from app.custom.observation_workbench import disclosures, funding, routes, sync_status
from app.data_providers.base import ProviderPermissionError
from app.market_time import CN_TZ

NOW = datetime(2026, 11, 25, 18, tzinfo=CN_TZ)
URL = '/api/observation-workbench'


@pytest.fixture
def market(tmp_path, monkeypatch):
    days = sorted(day for offset in range(112) if (day := NOW.date() - timedelta(days=offset)).weekday() < 5)
    calls = []

    def fetch(source, start, end):
        calls.append((source, start, end))
        value = 10 if source == 'alpha' else 20
        return pl.DataFrame({'date': [day for day in days if start <= day <= end], 'margin_balance': value, 'margin_net': value})

    providers = {name: SimpleNamespace(get_observation_daily=lambda key, start, end, source=name: fetch(source, start, end)) for name in ('alpha', 'beta')}
    monkeypatch.setattr(sync_status.market_breadth, 'market_trading_dates', lambda root: days)
    monkeypatch.setattr(funding, 'sources', lambda key: list(providers))
    monkeypatch.setattr(disclosures, 'sources', lambda: list(providers))
    monkeypatch.setattr(sync_status.loader, 'get_provider', providers.__getitem__)
    monkeypatch.setattr(sync_status.loader, 'list_plugins', lambda: [dict(name=name, datasets=['observation_daily', 'fund_disclosure'], available=True, observation_packs=['margin']) for name in providers])
    monkeypatch.setattr(settings_api, 'detect_capabilities', lambda: {})
    monkeypatch.setattr(sync_status, 'cn_now', lambda: NOW)
    app = FastAPI()
    app.include_router(routes.router)
    app.include_router(settings_api.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    return TestClient(app), days, providers, calls


def test_switch_prepares_entire_history_before_publishing_and_can_switch_back(tmp_path, market):
    http, days, providers, calls = market
    key = 'margin'
    legacy = funding.path(tmp_path, key)
    funding.sync(tmp_path, key, days, providers['alpha'].get_observation_daily, 'alpha')
    before = legacy.read_bytes()
    switch = '/api/settings/preferences/data-providers'
    assert len(days) == 80
    assert http.put(switch, json={'observation_daily_provider': 'beta'}).is_success
    sync_status.tick(tmp_path, NOW)
    assert len(calls) == 1
    assert http.patch(URL + '/subscriptions', json={'changes': {key: True}}).is_success
    assert http.post(f'{URL}/sync-status/{key}/check', json={'provider': 'alpha'}).status_code == 422
    fetch = providers['beta'].get_observation_daily

    def denied(*args):
        raise ProviderPermissionError('无此端点权限')

    providers['beta'].get_observation_daily = denied
    sync_status.tick(tmp_path, NOW)
    assert sync_status._state(tmp_path)[1][0]['outcome'] == 'permission'
    providers['beta'].get_observation_daily = fetch
    for remaining in (60, 40, 20, 0):
        assert funding.path(tmp_path, key) == legacy
        assert set(funding.history(tmp_path, key, days)['margin_net'].drop_nulls()) == {10}
        sync_status.run(tmp_path, key, None, now=NOW)
        sync_status._inspect.cache_clear()
        assert len(calls) == 1 + (80 - remaining) // 20
    assert set(funding.history(tmp_path, key, days)['margin_net'].drop_nulls()) == {20}
    assert pl.read_parquet(funding.path(tmp_path, key))['date'].to_list() == days
    assert legacy.read_bytes() == before
    assert http.put(switch, json={'observation_daily_provider': 'alpha'}).is_success
    assert http.post(f'{URL}/sync-status/{key}/check', json={}).is_success
    assert len(calls) == 5 and funding.path(tmp_path, key) == legacy


def test_cancel_and_reselect_during_fetch_cannot_publish_stale_worker(tmp_path, market):
    http, days, providers, _ = market
    days[:] = days[-3:]
    funding.sync(tmp_path, 'margin', days, providers['alpha'].get_observation_daily, 'alpha')
    switch = '/api/settings/preferences/data-providers'
    check = f'{URL}/sync-status/margin/check'
    assert http.put(switch, json={'observation_daily_provider': 'beta'}).is_success
    fetch = providers['beta'].get_observation_daily

    def cancel_then_reselect(*args):
        for source in ('alpha', 'beta'):
            assert http.put(switch, json={'observation_daily_provider': source}).is_success
        return fetch(*args)

    providers['beta'].get_observation_daily = cancel_then_reselect
    interrupted = http.post(check, json={})
    assert interrupted.status_code == 409 and '未发布' in interrupted.json()['detail']
    status = next(item for item in http.get(URL + '/sync-status').json()['items'] if item['key'] == 'margin')
    assert status['preparing'] and status['active_provider'] == 'alpha'
    providers['beta'].get_observation_daily = fetch
    assert http.post(check, json={}).is_success
    assert set(funding.history(tmp_path, 'margin', days)['provider'].drop_nulls()) == {'beta'}


def test_ambiguous_missing_or_conflicting_sources_never_guess(tmp_path, market):
    http, days, providers, calls = market
    toggle = URL + '/subscriptions'
    switch = URL + '/source-routes/margin'
    assert http.patch(toggle, json={'changes': {'margin': True}}).status_code == 422
    assert http.put(switch, json={'provider': 'absent'}).status_code == 404
    assert http.put('/api/settings/preferences/data-providers', json={'observation_daily_provider': 'absent'}).status_code == 400
    assert not calls and not sync_status.routing.routes(tmp_path)
    path = funding.path(tmp_path, 'margin')
    path.parent.mkdir(parents=True)
    pl.DataFrame({'date': days[:2], 'margin_balance': 1., 'margin_net': 1., 'provider': ['alpha', 'beta']}).write_parquet(path)
    status = next(item for item in http.get(URL + '/sync-status').json()['items'] if item['key'] == 'margin')
    assert status['freshness'] == 'source_conflict' and status['active_provider'] is None
    assert http.put('/api/settings/preferences/data-providers', json={'observation_daily_provider': 'beta'}).is_success
    assert http.post(URL + '/sync-status/margin/check', json={}).status_code == 422
    assert http.patch(toggle, json={'changes': {'margin': False}}).is_success
    with pytest.raises(ValueError):
        funding.history(tmp_path, 'margin', days)
    providers.clear()
    assert http.post(URL + '/sync-status/shibor/check', json={}).status_code == 422


def test_quarterly_switch_requires_both_quarters_and_old_portfolios(tmp_path, market):
    http, _, providers, _ = market
    archived = '000001.OF'
    missing_nav = {archived}

    def fetch(symbol, period):
        holdings = pl.DataFrame({'symbol': [str(code) for code in range(10)], 'ann_date': period, 'market_value_yuan': 1.})
        assets = pl.DataFrame({'ann_date': [period], 'portfolio_nav_yuan': 20.})
        return holdings, assets if symbol not in missing_nav else assets.clear()

    quarter = date(2025, 3, 31)
    old = disclosures.ReportKey(provider='alpha', symbol=archived, period=quarter)
    missing_nav.clear()
    disclosures.sync(tmp_path, old, fetch, NOW.date())
    missing_nav.add(archived)
    providers['beta'].get_fund_disclosure = fetch
    switch = '/api/settings/preferences/data-providers'
    assert http.put(switch, json={'fund_disclosure_provider': 'beta'}).is_success
    check = f'{URL}/sync-status/{sync_status.FUND}/check'
    assert http.post(check, json={}).json()['incomplete']
    assert sync_status.resolve(tmp_path, sync_status.FUND).active == 'alpha'
    missing_nav.clear()
    assert http.post(check, json={}).is_success
    assert sync_status.resolve(tmp_path, sync_status.FUND).active == 'beta'
    assert disclosures.lookup(tmp_path, old, NOW.date())['concentration_pct'] == 50.


@pytest.mark.parametrize(('targets', 'explicit', 'expected'), [(['alpha', 'alpha'], None, 'alpha'), (['alpha', 'beta'], None, ''), (['alpha', 'alpha'], 'beta', 'beta')])
def test_route_migration_preserves_published_history_and_subscription(tmp_path, market, targets, explicit, expected):
    with sync_status._connection(tmp_path) as db:
        db.execute('CREATE TABLE dataset_routes(key TEXT PRIMARY KEY,target TEXT NOT NULL,active TEXT,legacy TEXT,revision INTEGER NOT NULL)')
        for key, target in zip(('margin', 'valuation'), targets, strict=True):
            db.execute('INSERT INTO dataset_routes VALUES (?,?,?,?,1)', (key, target, 'alpha', 'alpha'))
        db.execute('INSERT INTO subscriptions VALUES (?,?)', ('margin', 'alpha'))
    if explicit:
        sync_status.preferences.save({'observation_daily_provider': explicit})
    sync_status.migrate(tmp_path)
    revision = sync_status.preferences.observation_route('observation_daily')
    sync_status.migrate(tmp_path)
    assert revision == sync_status.preferences.observation_route('observation_daily')
    assert revision[0] == expected
    assert sync_status.resolve(tmp_path, 'margin').active == 'alpha'
    assert set(sync_status._state(tmp_path)[0]) == {'margin'}
    with sync_status._connection(tmp_path) as db:
        assert {row[1] for row in db.execute('PRAGMA table_info(dataset_routes)')} == {'key', 'active', 'legacy'}
