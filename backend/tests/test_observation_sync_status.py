from datetime import date, datetime, timedelta
from threading import Event
from types import SimpleNamespace

import polars as pl
import pytest
from apscheduler.events import EVENT_JOB_EXECUTED
from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.custom.observation_workbench import routes, startup, sync_status
from app.data_providers.base import ProviderPermissionError, ProviderRateLimitError
from app.extensions.loader import current_extension_context
from app.market_time import CN_TZ
from app.services import heavy_job_limiter
from app.services.heavy_job_limiter import shared_heavy_job_limiter
from app.services.memory_budget import MemoryBudget


@pytest.fixture
def market(tmp_path, monkeypatch):
    days = [date(2026, 11, 23), date(2026, 11, 24), date(2026, 11, 25)]
    calls = []
    def fetch(key, start, end):
        calls.append((start, end))
        return pl.DataFrame({'date': [day for day in days if start <= day <= end]}).with_columns(
            pl.lit(1.).alias('margin_balance'), pl.lit(2.).alias('margin_net'))
    monkeypatch.setattr(sync_status.market_breadth, 'market_trading_dates', lambda root: days)
    monkeypatch.setattr(sync_status.funding, 'sources', lambda key: ['fixture'])
    monkeypatch.setattr(sync_status.loader, 'list_plugins', lambda: [dict(name='fixture', available=True, datasets=['observation_daily'], observation_packs=['margin'])])
    monkeypatch.setattr(sync_status.disclosures, 'sources', lambda: [])
    monkeypatch.setattr(sync_status.loader, 'get_provider', lambda _: SimpleNamespace(get_observation_daily=fetch))
    sync_status.preferences.initialize_observation_routes()
    return tmp_path, calls, datetime(2026, 11, 25, 18, tzinfo=CN_TZ)


def test_read_only_and_restart_catchup(market):
    root, calls, now = market
    def row():
        return next(item for item in sync_status.overview(root, now)['items'] if item['key'] == 'margin')
    assert row()['latest'] is None and not row()['enabled'] and not calls
    assert not sync_status.routing.database(root).exists()
    sync_status.subscribe(root, 'margin', 'fixture', True)
    sync_status.tick(root, now)
    assert row()['latest'] == '2026-11-25' and row()['missing'] == 0
    assert len(calls) == 1 and row()['last']['trigger'] == 'scheduled'
    sync_status.tick(root, now)
    assert len(calls) == 1
    sync_status.subscribe(root, 'margin', 'fixture', False)
    assert row()['latest'] == '2026-11-25' and not row()['enabled']


def test_late_calendar_not_current(market, monkeypatch):
    root, _, now = market
    sync_status.subscribe(root, 'margin', 'fixture', True)
    sync_status.tick(root, now)
    row = next(item for item in sync_status.overview(root, now.replace(day=26))['items'] if item['key'] == 'margin')
    assert row['latest'] == '2026-11-25' and row['freshness'] == 'calendar_unknown'


def test_actual_scheduler_recovers_subscription_without_page(market, monkeypatch):
    root, calls, now = market
    scheduler = BackgroundScheduler(timezone=CN_TZ)
    scheduler.start(paused=True)
    completed = Event()
    scheduler.add_listener(lambda event: completed.set(), EVENT_JOB_EXECUTED)
    app = FastAPI()
    app.include_router(routes.router)
    app.state.scheduler = scheduler
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=root))
    monkeypatch.setattr(sync_status, 'cn_now', lambda: now)
    http = TestClient(app)
    url = '/api/observation-workbench'
    try:
        body = dict(provider='fixture', enabled=True)
        assert http.put(f'{url}/subscriptions/margin', json=body).is_success
        assert not calls
        startup(current_extension_context(data_dir=root, repository=app.state.repo, scheduler=scheduler))
        job = scheduler.get_job(f'extension:{sync_status.JOB}')
        assert job.max_instances == 1 and job.trigger.interval == timedelta(minutes=15)
        scheduler.modify_job(job.id, next_run_time=datetime.now(CN_TZ))
        scheduler.resume()
        assert completed.wait(timeout=10) and len(calls) == 1
        status = http.get(f'{url}/sync-status').json()
        assert status['next_tick'] and len(status['items']) == len(sync_status.funding.PACKS) + 1
        assert status['history'][0]['outcome'] == 'success'
        assert http.post(f'{url}/sync-status/margin/check', json={'provider': 'fixture'}).is_success
        assert len(calls) == 1
        assert http.put(f'{url}/subscriptions/unknown', json={**body, 'enabled': False}).status_code == 422
    finally:
        scheduler.shutdown()


def test_late_rows_permissions_and_resume_keep_last_good_value(market, monkeypatch):
    root, _, now = market
    days = sync_status.market_breadth.market_trading_dates(root)
    original = sync_status.loader.get_provider('fixture')
    def partial(key, start, end):
        return original.get_observation_daily(key, start, end).filter(pl.col('date') < days[-1])
    monkeypatch.setattr(sync_status.loader, 'get_provider', lambda _: SimpleNamespace(get_observation_daily=partial))
    sync_status.subscribe(root, 'margin', 'fixture', True)
    sync_status.tick(root, now)
    def row():
        return next(item for item in sync_status.overview(root, now)['items'] if item['key'] == 'margin')
    assert row()['latest'] == str(days[-2]) and row()['freshness'] == 'behind'
    def denied(*args):
        raise ProviderPermissionError('数据源未授权')
    monkeypatch.setattr(sync_status.loader, 'get_provider', lambda _: SimpleNamespace(get_observation_daily=denied))
    sync_status.tick(root, now + timedelta(hours=1))
    failed = row()
    assert failed['last']['outcome'] == 'permission' and failed['last_success'] and failed['latest'] == str(days[-2])
    sync_status.tick(root, now + timedelta(days=2))
    assert row()['last']['id'] == failed['last']['id']
    monkeypatch.setattr(sync_status.loader, 'get_provider', lambda _: original)
    sync_status.run(root, 'margin', 'fixture', now=now + timedelta(hours=2))
    assert row()['freshness'] == 'covered' and row()['latest'] == str(days[-1])


def test_snapshot_is_idempotent_and_never_mixes_sources(market):
    root, calls, now = market
    sync_status.run(root, 'margin', 'fixture', days=60, now=now)
    path = sync_status.funding.path(root, 'margin')
    version = path.stat().st_mtime_ns
    sync_status.run(root, 'margin', 'fixture', days=60, now=now)
    assert path.stat().st_mtime_ns == version
    with pytest.raises(ValueError, match='不混合历史'):
        sync_status.funding.sync(root, 'margin', [now.date()], lambda *args: pytest.fail('不应拉数'), 'foreign')
    with sync_status._writer(root), pytest.raises(BlockingIOError):
        sync_status.run(root, 'margin', 'fixture', now=now)
    assert len(calls) == 2 and path.stat().st_mtime_ns == version


def test_backfill_uses_same_closed_sessions_as_status(market, monkeypatch):
    root, calls, now = market
    trading_days = [now.date() - timedelta(days=offset) for offset in reversed(range(100))
                    if (now.date() - timedelta(days=offset)).weekday() < 5]
    monkeypatch.setattr(sync_status.market_breadth, 'market_trading_dates', lambda _: trading_days)

    morning = now.replace(hour=10)
    before = next(item for item in sync_status.overview(root, morning)['items'] if item['key'] == 'margin')
    assert before['expected'] == 60
    sync_status.run(root, 'margin', 'fixture', days=60, now=morning)

    assert calls == [(date.fromisoformat(before['gaps'][0]), date.fromisoformat(before['target']))]


def test_calendar_catches_up_without_new_daily_bars_and_keeps_holidays_closed(market, monkeypatch):
    root, calls, now = market
    current = now.date() + timedelta(days=2)
    requests = []

    def calendar(start, end):
        requests.append((start, end))
        return {date(2026, 11, 25), current}

    def fetch(key, start, end):
        calls.append((start, end))
        return pl.DataFrame({'date': [current], 'margin_balance': [8.], 'margin_net': [1.]})

    monkeypatch.setattr(sync_status.loader, 'get_provider', lambda _: SimpleNamespace(
        get_observation_daily=fetch, get_observation_calendar=calendar))
    sync_status.subscribe(root, 'margin', 'fixture', True)
    future = now.replace(day=27)
    sync_status.tick(root, future)
    row = next(item for item in sync_status.overview(root, future)['items'] if item['key'] == 'margin')
    assert len(requests) == 1 and calls == [(now.date(), current)]
    assert row['latest'] == str(current) and row['calendar_source'] == 'fixture'
    assert row['gaps'] == [str(now.date())]
    assert row['last']['outcome'] == 'partial'
    assert row['last']['target'] == str(current) and row['last']['latest'] == str(current)


def test_recommended_subscription_is_atomic_and_only_changes_requested_entries(market):
    root, _, _ = market
    with pytest.raises(ValueError):
        sync_status.subscribe_many(root, {'margin': 'fixture', 'valuation': 'unavailable'})
    assert sync_status._state(root)[0] == {}
    sync_status.subscribe(root, 'shibor', 'fixture', True)
    sync_status.subscribe_many(root, {'margin': 'fixture', 'valuation': 'fixture'})
    assert set(sync_status._state(root)[0]) == {'shibor', 'margin', 'valuation'}


def test_incomplete_fields_are_counted_separately_from_returned_rows(market, monkeypatch):
    root, _, now = market
    original = sync_status.loader.get_provider('fixture')

    def partial(key, start, end):
        return original.get_observation_daily(key, start, end).with_columns(
            pl.when(pl.col('date') < now.date()).then(pl.col('margin_net')).alias('margin_net'))

    monkeypatch.setattr(sync_status.loader, 'get_provider', lambda _: SimpleNamespace(get_observation_daily=partial))
    result = sync_status.run(root, 'margin', 'fixture', now=now, days=60)
    assert result['rows'] == result['sessions'] == 3
    assert result['complete'] == 2 and result['incomplete']
    run = sync_status.overview(root, now)['history'][0]
    assert run['outcome'] == 'partial' and '2/3' in run['message']


def test_rate_limit_suspends_other_packs_from_same_source(market, monkeypatch):
    root, calls, now = market

    def limited(key, start, end):
        calls.append(key)
        raise ProviderRateLimitError('来源限频')

    monkeypatch.setattr(sync_status.loader, 'get_provider', lambda _: SimpleNamespace(get_observation_daily=limited))
    sync_status.subscribe_many(root, {'margin': 'fixture', 'valuation': 'fixture'})
    sync_status.tick(root, now)
    state = sync_status.overview(root, now)
    valuation = next(item for item in state['items'] if item['key'] == 'valuation')
    assert state['history'][0]['outcome'] == 'rate_limit'
    assert valuation['rate_limit_until'] == datetime.fromisoformat(state['history'][0]['due'])
    with pytest.raises(BlockingIOError, match='限频退避'):
        sync_status.run(root, 'valuation', 'fixture', now=now + timedelta(minutes=30))
    assert calls == ['margin']


def test_observation_defers_when_main_pipeline_owns_capacity(market):
    root, calls, now = market
    sync_status.subscribe(root, 'margin', 'fixture', True)
    assert shared_heavy_job_limiter.acquire('exclusive', timeout=0)
    try:
        sync_status.tick(root, now)
        assert not calls and not sync_status._state(root)[1]
    finally:
        shared_heavy_job_limiter.release('exclusive')
    sync_status.tick(root, now)
    assert len(calls) == 1 and sync_status._state(root)[1][0]['outcome'] == 'success'


def test_low_memory_explains_deferred_checks_and_recovers(market, monkeypatch):
    from app.services import memory_budget

    root, calls, now = market
    mib = 1024**2
    available = 512 * mib
    monkeypatch.setattr(heavy_job_limiter, '_HEAVY_MIN_AVAILABLE_BYTES', 1024 * mib)
    monkeypatch.setattr(memory_budget, 'memory_budget', lambda: MemoryBudget(4096 * mib, available))
    monkeypatch.setattr(sync_status, 'cn_now', lambda: now)
    app = FastAPI()
    app.include_router(routes.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=root))
    http = TestClient(app)
    url = '/api/observation-workbench/sync-status'
    sync_status.subscribe(root, 'margin', 'fixture', True)

    sync_status.tick(root, now)
    check = http.post(f'{url}/margin/check', json={})
    assert check.status_code == 409
    state = http.get(url).json()
    assert state['memory_block'] == check.json()['detail']
    assert '可用内存不足' in state['memory_block']
    assert '512 MiB' in state['memory_block'] and '1024 MiB' in state['memory_block']
    assert not calls and not state['history']

    available = 2048 * mib
    assert http.get(url).json()['memory_block'] is None
    sync_status.tick(root, now)
    state = http.get(url).json()
    assert len(calls) == 1 and state['history'][0]['outcome'] == 'success'
    assert http.post(f'{url}/margin/check', json={}).is_success
