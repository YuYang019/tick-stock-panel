from datetime import date
from types import SimpleNamespace

import polars as pl
from fastapi.testclient import TestClient
from test_trade_review import BUY, SELL, dated_rows, dated_statement, statement

from app.services import api_tokens
from app.services.trade_review_store import Ledger

BASE = '/api/core/v1'


class LocalMarket:
    def __init__(self, root):
        self.store = SimpleNamespace(data_dir=root)
        self.sessions = set()
        self.calls = []

    def get_instruments_asset(self, asset_type):
        return pl.DataFrame({'symbol': ['600000.SH'], 'name': ['Public name']}) if asset_type == 'stock' else pl.DataFrame()

    def resolve_asset_type(self, _symbol):
        return 'stock'

    def execute_all(self, statement, params):
        self.calls.append((statement, params))
        if 'kline_index_daily' in statement:
            return []
        return [('600000.SH', day, 12., 13., 11., 12., 100., 1200., None) for day in sorted(self.sessions)]


def client(tmp_path, monkeypatch):
    from app.main import app, settings

    market = LocalMarket(tmp_path)
    monkeypatch.setattr(settings, 'data_dir', tmp_path)
    monkeypatch.setattr(app.state, 'repo', market, raising=False)
    monkeypatch.setenv('API_TOKEN_LOCAL_ONLY', '0')
    _, token = api_tokens.create_token(tmp_path, 'test', ['read:ledger', 'read:market'])
    return TestClient(app, headers={'Authorization': f'Bearer {token}'}), market


def test_snapshot_freezes_ledger_and_alignment(tmp_path, monkeypatch):
    http, market = client(tmp_path, monkeypatch)
    ledger = Ledger(tmp_path)
    private_account = ledger.create_account('Private Family Account')['id']
    ledger.ingest(private_account, 'hidden-broker-slip.xls', dated_statement(*dated_rows()), commit=True)
    ledger.ingest(private_account, 'proxy.xls', statement(
        (*BUY[:-2], 'B2', '20250207'), (*SELL[:-2], 'S2', '20250210'),
    ), commit=True)
    market.sessions = {date(2025, 2, 3), date(2025, 2, 7)}
    response = http.post(BASE + '/snapshots', json={'account_id': private_account, 'start': '2025-02-04'})
    assert response.status_code == 201, response.text
    snapshot = response.json()
    sid = snapshot['snapshot_id']
    assert set(snapshot['dataset_revisions']) == set(snapshot['datasets'])
    assert all(len(revision) == 64 for revision in snapshot['dataset_revisions'].values())
    assert http.get(BASE + '/snapshots/' + sid).json() == snapshot
    listing = http.get(BASE + '/snapshots').json()
    assert len(listing['rows']) == 1
    assert listing['rows'][0] == {k: v for k, v in snapshot.items() if k != 'dataset_revisions'} | {'status': 'available'}
    assert http.get(BASE + '/snapshots/' + '0' * 32).json()['code'] == 'snapshot_not_found'
    corrupt_id = '1' * 32
    (tmp_path / 'user_data' / 'core_snapshots_v1' / f'{corrupt_id}.json').write_text('{"version": 1}')
    assert http.get(BASE + '/snapshots/' + corrupt_id).json()['code'] == 'snapshot_unavailable'
    assert {r['status'] for r in http.get(BASE + '/snapshots').json()['rows']} == {'available', 'unavailable'}
    params = {'snapshot_id': sid}
    responses = {path: http.get(BASE + path, params=params) for path in (
        '/ledger/summary', '/ledger/cycles', '/ledger/fills', '/market/align', '/quality/gaps', '/instruments',
    )}
    for res in responses.values():
        assert res.status_code == 200, res.text
        assert res.json()['snapshot_id'] == sid
        assert private_account not in res.text
        assert 'Private Family Account' not in res.text
        assert 'hidden-broker-slip.xls' not in res.text
    summary = responses['/ledger/summary'].json()['rows']
    assert {(r['date_basis'], r['currency'], r['realized_pnl']) for r in summary} == {
        ('trade_date', 'CNY', 17), ('settlement_proxy', 'CNY', 17),
    }
    fills = responses['/ledger/fills'].json()['rows']
    assert len(fills) == 3
    assert all(not {'price', 'qty', 'fees', 'net', 'batch_id'} & row.keys() for row in fills)
    aligned = responses['/market/align'].json()
    assert len(aligned['rows']) == 2
    assert aligned['coverage']['trade_date']['matched'] == 1
    assert aligned['coverage']['settlement_proxy']['matched'] == 1
    assert len(market.calls) == 2  # one stock batch and one benchmark batch, not one query per cycle
    ledger.ingest(private_account, 'another.xls', statement(
        (*BUY[:-2], 'B3', '20250303'), (*SELL[:-2], 'S3', '20250305'),
    ), commit=True)
    market.sessions.update({date(2025, 2, 5), date(2025, 2, 10)})
    for path, response in responses.items():
        assert http.get(BASE + path, params=params).json() == response.json()
    assert len(http.get(BASE + '/ledger/cycles').json()['rows']) == 3
    assert http.get(BASE + '/market/align').json()['coverage']['trade_date']['matched'] == 2
    refreshed = http.post(BASE + '/snapshots', json={'account_id': private_account, 'start': '2025-02-04'}).json()
    assert refreshed['dataset_revisions']['ledger.cycles'] != snapshot['dataset_revisions']['ledger.cycles']
    assert refreshed['dataset_revisions']['market.align'] != snapshot['dataset_revisions']['market.align']
    assert refreshed['dataset_revisions']['instruments'] == snapshot['dataset_revisions']['instruments']
    assert http.get(BASE + '/bars/daily', params={**params, 'symbol': '600000.SH'}).json()['code'] == 'snapshot_dataset_unsupported'


def test_gateway_only_opens_enumerated_methods_and_scopes(tmp_path, monkeypatch):
    http, _ = client(tmp_path, monkeypatch)
    _, market_only = api_tokens.create_token(tmp_path, 'market', ['read:market'])
    headers = {'Authorization': 'Bearer ' + market_only}
    assert http.get(BASE + '/catalog', headers=headers).status_code == 200
    assert http.get(BASE + '/schema/ledger.cycles', headers=headers).status_code == 200
    for method, path in [
        ('GET', BASE + '/ledger/fills'), ('GET', BASE + '/market/align'),
        ('POST', BASE + '/snapshots'), ('GET', BASE + '/snapshots'),
        ('GET', BASE + '/snapshots/' + '0' * 32), ('POST', '/api/trade-review/import/commit'),
        ('POST', '/api/data/integrity/repair'), ('GET', BASE + '/ledger/cycles/raw'),
    ]:
        result = http.request(method, path, headers=headers)
        assert result.status_code == 403
        if path.startswith(BASE):
            assert result.json()['code']
    assert http.get(BASE + '/catalog', headers={'Authorization': 'Bearer bad'}).json()['code'] == 'invalid_token'
    assert http.get(BASE + '/ledger/fills', params={'limit': 0}).json()['code'] == 'invalid_request'
    assert http.get(BASE + '/ledger/fills', params={'snapshot_id': '..'}).json()['code'] == 'invalid_snapshot_id'
    assert http.get(BASE + '/ledger/fills').json()['rows'] == []
    assert not (tmp_path / 'trade_review.sqlite3').exists()


def test_real_repository_snapshot_survives_daily_write(tmp_path, monkeypatch):
    from app.main import app
    from app.tickflow.repository import DataStore, KlineRepository

    http, _ = client(tmp_path, monkeypatch)
    store = DataStore(tmp_path)
    repo = KlineRepository(store)
    monkeypatch.setattr(app.state, 'repo', repo)
    ledger = Ledger(tmp_path)
    aid = ledger.create_account('test')['id']
    other = ledger.create_account('separate')['id']
    ledger.ingest(aid, 'dated.xls', dated_statement(*dated_rows()), commit=True)
    ledger.ingest(other, 'same trades.xls', dated_statement(*dated_rows()), commit=True)

    def write(day, close):
        repo.append_daily(pl.DataFrame({'symbol': ['600000.SH'], 'date': [day], 'open': [close],
                                       'high': [close], 'low': [close], 'close': [close],
                                       'volume': [100.], 'amount': [100. * close]}))

    write(date(2025, 2, 3), 12.)
    repo.rebuild_views()  # The pipeline publishes DuckDB views after writing the partitions.
    response = http.post(BASE + '/snapshots', json={'account_id': aid})
    assert response.status_code == 201, response.text
    params = {'snapshot_id': response.json()['snapshot_id']}
    frozen = http.get(BASE + '/market/align', params=params).json()
    first, last = frozen['rows'][0]['points']
    assert len(frozen['rows']) == 1 and first['close'] == 12 and last['close'] is None
    write(date(2025, 2, 3), 14.)
    write(date(2025, 2, 5), 15.)
    live = http.get(BASE + '/market/align').json()
    assert len(live['rows']) == 2
    assert [r['close'] for r in live['rows'][0]['points']] == [14., 15.]
    assert http.get(BASE + '/market/align', params=params).json() == frozen
    account_row = http.get(BASE + '/ledger/summary', params={**params, 'group_by': 'account'}).json()['rows'][0]
    assert account_row['realized_pnl'] == 17.
    public_scope = http.post(BASE + '/snapshots', json={'account_id': account_row['group']})
    assert public_scope.status_code == 201, public_scope.text
    public_id = public_scope.json()['snapshot_id']
    assert len(http.get(BASE + '/ledger/cycles', params={'snapshot_id': public_id}).json()['rows']) == 1


def test_quality_projects_real_report_and_freezes_its_revision(tmp_path, monkeypatch):
    from test_integrity_self_check import write_day

    from app.services import daily_health, data_integrity, integrity_check

    http, _ = client(tmp_path, monkeypatch)
    days = {date(2026, 10, day) for day in (26, 27, 28)}
    monkeypatch.setattr(data_integrity, '_trading_calendar', lambda: days)
    assert http.get(BASE + '/quality/gaps').json()['coverage']['status'] == 'not_checked'
    write_day(tmp_path, min(days))
    write_day(tmp_path, max(days))
    report = integrity_check.run_check(tmp_path, lookback_days=3, asset_types=['stock'], end_date=max(days))
    sid = http.post(BASE + '/snapshots', json={}).json()['snapshot_id']
    params = {'snapshot_id': sid, 'dataset': 'bars.daily'}
    frozen = http.get(BASE + '/quality/gaps', params=params).json()
    issue, = frozen['rows']
    assert issue['kind'] == 'missing' and issue['date'] == '2026-10-27'
    assert issue['reason']  # persisted, sanitized explanation, not a guessed missing day
    assert issue['repair_suggestion']['body'] == {'report_id': report['id']}
    assert frozen['coverage']['checked_start'] == '2026-10-26'
    daily_health.record_issues(tmp_path, [data_integrity.IntegrityIssue(max(days), 'kline_daily', 'invalid')])
    live = http.get(BASE + '/quality/gaps').json()
    assert live['coverage']['status'] == 'scan_revision_changed'
    assert live['rows'][0]['repair_suggestion']['path'] == '/api/data/integrity/scan'
    assert http.get(BASE + '/quality/gaps', params=params).json() == frozen


def test_known_missing_day_does_not_mask_healthy_alignment_points(tmp_path, monkeypatch):
    from app.services import daily_health, data_integrity

    http, market = client(tmp_path, monkeypatch)
    ledger = Ledger(tmp_path)
    aid = ledger.create_account('test')['id']
    ledger.ingest(aid, 'dated.xls', dated_statement(*dated_rows()), commit=True)
    market.sessions = {date(2025, 2, 3), date(2025, 2, 5)}
    daily_health.record_issues(tmp_path, [data_integrity.IntegrityIssue(date(2025, 2, 5), 'kline_daily', 'invalid')])
    aligned = http.get(BASE + '/market/align').json()
    healthy, invalid = aligned['rows'][0]['points']
    assert healthy['close'] == 12
    assert invalid['reason'] == 'integrity_blocked' and invalid['close'] is None
    assert aligned['coverage']['by_source']['kline_daily']['trade_date']['matched'] == 1


def test_market_page_and_cursor_binding(tmp_path, monkeypatch):
    http, market = client(tmp_path, monkeypatch)
    market.sessions = {date(2025, 2, 3), date(2025, 2, 5)}
    params = {'symbol': '600000.SH', 'start': '2025-02-01', 'end': '2025-02-10', 'limit': 1}
    first = http.get(BASE + '/bars/daily', params=params).json()
    assert first['rows'][0]['date'] == '2025-02-03'
    params['cursor'] = first['next_cursor']
    second = http.get(BASE + '/bars/daily', params=params).json()
    assert second['rows'][0]['date'] == '2025-02-05'
    assert second['next_cursor'] is None
    market.sessions.add(date(2025, 2, 4))
    assert http.get(BASE + '/bars/daily', params=params).json()['code'] == 'stale_cursor'
