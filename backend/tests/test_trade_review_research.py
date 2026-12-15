"""Research projections share one ledger selection and never execute strategies on a public read."""
from datetime import date
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_core_data import BASE, client
from test_trade_review import BUY, SELL, dated_rows, statement
from test_trade_review_features import ENTRY, STOCK, fixture

from app.api.trade_review import router
from app.services import api_tokens
from app.services.trade_review_store import Ledger

EQUITY = BASE + '/ledger/equity'
MATCH = BASE + '/ledger/strategy-matches'


def broker(*rows):
    header = '成交日期\t证券代码\t证券名称\t业务名称\t成交数量\t成交均价\t成交金额\t股份余额\t清算金额\t成交编号\t清算日期\t资金本次余额'
    return '\n'.join([header, *['\t'.join(map(str, row)) for row in rows]]).encode('gb18030')


def private(market):
    app = FastAPI()
    app.include_router(router)
    app.state.repo = market
    return TestClient(app)


def test_equity_flows_mark_to_market_and_freeze(tmp_path, monkeypatch):
    http, market = client(tmp_path, monkeypatch)
    ui = private(market)
    ledger = Ledger(tmp_path)
    aid = ledger.create_account('Private')['id']
    buy, sell = dated_rows()
    # Opening 1000. Deposit 500 at start, withdraw 200 at end. Reverse file order.
    ledger.ingest(aid, 'file.xls', broker(
        ('20250205', '', '', '证券转银行', '', '', '', '', -200, '', '', 1317),
        (*sell, 1517), (*buy, 1399),
        ('20250203', '', '', '银行转证券', '', '', '', '', 500, '', '', 1500),
    ), commit=True)
    for d in [3, 4, 5]:
        day = date(2025, 2, d)
        market.sessions.add(day)
        part = tmp_path / 'kline_daily' / f'date={day}'
        part.mkdir(parents=True)
        (part / 'part.parquet').touch()

    def read(_sql, params):
        market.calls.append((_sql, params))
        return [(STOCK, d, v, v, v, v, 100., 1200., None)
                for d, v in zip(sorted(market.sessions), (10., 8., 12.), strict=True)
                if params[0] == [STOCK] and params[1] <= d <= params[2]]

    market.execute_all = read
    result = http.get(EQUITY)
    assert result.status_code == 200, result.text
    assert aid not in result.text and 'Private' not in result.text and 'file.xls' not in result.text
    payload = result.json()
    a, b, c = payload['rows']
    ref = ui.get('/api/trade-review/accounts').json()['accounts'][0]['account_ref']
    assert ref == a['account_id']
    assert [r['equity'] for r in (a, b, c)] == [1499, 1479, 1317]
    assert [r['pnl'] for r in (a, b, c)] == [-1, -20, 38]
    assert [r['net_flow'] for r in (a, b, c)] == [500, 0, -200]
    assert b['exposure'] == pytest.approx(80 / 1479)
    assert c['nav'] == pytest.approx(1517 / 1500)
    summary, = payload['coverage']['accounts']
    assert summary['opening_source'] == 'broker'
    assert summary['max_drawdown'] == pytest.approx(-21 / 1500)
    assert summary['total_return'] == pytest.approx(17 / 1500)
    assert summary['pnl'] == 17
    assert len(market.calls) == 1
    scope = {'start': '2025-02-04', 'end': '2025-02-04', 'account_id': ref}
    scoped, = http.get(EQUITY, params=scope).json()['rows']
    assert scoped['equity'] == 1479 and scoped['nav'] == pytest.approx(1479 / 1499)
    assert http.get(EQUITY, params={'symbol': STOCK}).status_code == 422
    sid = http.post(BASE + '/snapshots', json={}).json()['snapshot_id']
    market.execute_all = lambda *_: []
    frozen = http.get(EQUITY, params={'snapshot_id': sid, 'limit': 1}).json()
    assert frozen['rows'] == [a] and frozen['coverage']['accounts'] == [summary]
    assert http.get(EQUITY, params={'snapshot_id': sid, 'cursor': frozen['next_cursor']}).json()['rows'] == [b, c]
    assert http.get(EQUITY, params={'snapshot_id': sid, 'start': '2025-01-01'}).status_code == 422
    partial = http.get(EQUITY).json()
    assert partial['rows'][0]['equity'] is None
    assert partial['rows'][2]['equity'] == 1317 and partial['rows'][2]['daily_return'] is None
    assert partial['coverage']['accounts'][0]['total_return'] is None
    assert partial['coverage']['accounts'][0]['max_drawdown'] is None
    scoped_id = http.post(BASE + '/snapshots', json={'symbol': STOCK}).json()['snapshot_id']
    assert http.get(EQUITY, params={'snapshot_id': scoped_id}).status_code == 422


def test_equity_permission_is_separate_for_live_and_snapshot_queries(tmp_path, monkeypatch):
    http, ui, _, _, _, _ = fixture(tmp_path, monkeypatch)
    _, original = api_tokens.create_token(tmp_path, 'existing', ['read:ledger'])
    _, balance = api_tokens.create_token(tmp_path, 'equity', ['read:equity'])
    original_headers = {'Authorization': 'Bearer ' + original}
    balance_headers = {'Authorization': 'Bearer ' + balance}
    assert http.get(BASE + '/schema/ledger.equity').json()['scope'] == 'read:equity'
    sid = http.post(BASE + '/snapshots', json={}, headers=original_headers).json()['snapshot_id']
    for params in ({}, {'snapshot_id': sid}):
        assert http.get(EQUITY, params=params, headers=original_headers).status_code == 403
        assert http.get(EQUITY, params=params, headers=balance_headers).json()['rows']
    for path in ('/ledger/executions', '/ledger/summary', '/snapshots'):
        assert http.get(BASE + path, headers=balance_headers).status_code == 403
    assert ui.get('/api/trade-review/equity', params={'market': 'SH'}).status_code == 422


def test_discontinuous_cash_resumes_from_broker_balance_without_filling_the_gap(tmp_path, monkeypatch):
    http, market = client(tmp_path, monkeypatch)
    ledger = Ledger(tmp_path)
    aid = ledger.create_account('Test')['id']
    ledger.ingest(aid, 'cash.xls', broker(
        ('20250203', '', '', '银行转证券', '', '', '', '', 500, '', '', 500),
        ('20250204', '', '', '银行转证券', '', '', '', '', 100, '', '', 900),
        ('20250205', '', '', '银行转证券', '', '', '', '', 100, '', '', 1000),
        ('20250206', '', '', '银行转证券', '', '', '', '', 100, '', '', 1100),
    ), commit=True)
    result = http.get(EQUITY).json()
    a, b, c, d = result['rows']
    assert a['nav'] == 1 and b['equity'] is None and b['reason'] == 'cash_discontinuity'
    assert c['equity'] == 1000 and c['reason'] == 'missing_previous_close'
    assert d['daily_return'] == 0 and d['nav'] == 1
    assert result['coverage']['accounts'][0]['total_return'] is None
    assert not market.calls


def test_legacy_opening_cash_and_account_isolation(tmp_path, monkeypatch):
    http, ui, _, ledger, aid, _ = fixture(tmp_path, monkeypatch)
    path = f'/api/trade-review/accounts/{aid}/opening-cash'
    assert http.get(EQUITY).json()['rows'][0]['reason'] == 'missing_opening_cash'
    assert http.put(path, json={'amount': 1000}).status_code == 403
    assert ui.put(path, json={'amount': -100}).status_code == 422
    assert ui.put(path, json={'amount': '1000.00'}).status_code == 200
    second = ledger.create_account('other')['id']
    ledger.ingest(second, 'new.xls', statement(BUY, SELL), commit=True)
    all_data = http.get(EQUITY).json()
    assert len(all_data['coverage']['accounts']) == 2
    result = http.get(EQUITY, params={'account_id': aid}).json()
    assert result['coverage']['accounts'][0]['opening_source'] == 'manual'
    assert result['rows'][-1]['equity'] == 1017
    assert result['rows'][-1]['nav'] == pytest.approx(1.017)
    assert ui.put(path, json={'amount': None}).status_code == 200
    assert http.get(EQUITY, params={'account_id': aid}).json()['rows'][-1]['nav'] is None


def test_strategy_matches_use_only_prior_data_and_share_scope(tmp_path, monkeypatch):
    http, ui, _, ledger, aid, bars = fixture(tmp_path, monkeypatch)
    ledger.ingest(aid, 'proxy.xls', statement((*BUY[:-2], 'B2', '20250207'), (*SELL[:-2], 'S2', '20250210')), commit=True)
    # The last previous close is high on twice the usual volume. Future changes must not affect membership.
    prev = date(2025, 1, 31)
    bars[STOCK, prev] = (STOCK, prev, 97, 100, 96, 98, 200, 500, None)
    result = http.get(MATCH)
    assert result.status_code == 200, result.text
    assert aid not in result.text and 'private.xls' not in result.text
    detail = result.json()
    row = next(r for r in detail['rows'] if r['strategy_id'] == 'volume_momentum')
    assert row['matched']['cycles'] == 1 and row['control']['cycles'] == 0
    assert row['excluded'] == {'unverified_dates': 1}
    assert row['matched']['win_rate'] == 1 and row['matched']['realized_pnl'] == 17
    assert row['matched']['mean_excess_5d'] == pytest.approx(.05)
    assert row['control']['win_rate'] is None
    cid, = row['matched']['cycle_ids']
    assert cid == http.get(BASE + '/ledger/cycles', params={'cycle_id': cid}).json()['rows'][0]['cycle_id']
    assert ui.get('/api/trade-review/strategy-matches').json()['rows'] == detail['rows']
    assert 'cycle_ids' not in http.get(MATCH, params={'compact': True}).text
    assert http.get(MATCH, params={'strategy_id': 'volume_momentum'}).json()['rows'] == [row]
    assert http.get(MATCH, params={'strategy_id': 'x'}).status_code == 404
    sid = http.post(BASE + '/snapshots', json={}).json()['snapshot_id']
    del bars[STOCK, ENTRY]
    same, = http.get(MATCH, params={'strategy_id': 'volume_momentum'}).json()['rows']
    assert same['matched']['cycle_ids'] == [cid] and same['matched']['mean_excess_5d'] is None
    del bars[STOCK, prev]
    assert http.get(MATCH, params={'snapshot_id': sid}).json()['rows'] == detail['rows']
    missing, = http.get(MATCH, params={'strategy_id': 'volume_momentum'}).json()['rows']
    assert missing['matched']['cycles'] == missing['control']['cycles'] == 0
    _, token = api_tokens.create_token(tmp_path, 'market-only', ['read:market'])
    for endpoint in (MATCH, EQUITY):
        assert http.get(endpoint, headers={'Authorization': 'Bearer ' + token}).status_code == 403


def test_library_replay_requires_private_action_and_freezes_result(tmp_path, monkeypatch):
    from app.services.screener import ScreenerService

    http, ui, _, _, _, _ = fixture(tmp_path, monkeypatch)
    calls = []
    prev = date(2025, 1, 31)
    strategy = SimpleNamespace(meta={'id': 'private_rule', 'name': 'hidden name'}, file_path=None)

    def run(sid, ctx, **kwargs):
        calls.append((sid, ctx.as_of))
        return SimpleNamespace(as_of=ctx.as_of, entry_signal_hits=[{'symbol': STOCK}])

    engine = SimpleNamespace(get=lambda sid: strategy, run=run)
    ui.app.state.strategy_engine = engine
    monkeypatch.setattr(ScreenerService, 'build_strategy_context', lambda self, engine, as_of, *a, **kw:
                        SimpleNamespace(as_of=as_of, current=pl.DataFrame({'date': [as_of], 'symbol': [STOCK]})))
    path = '/api/trade-review/strategy-snapshot'
    body = {'strategy_id': 'private_rule'}
    assert http.post(path, json=body).status_code == 403
    assert http.post(BASE + '/snapshots', json=body).status_code == 422
    assert not calls
    result = ui.post(path, json=body)
    assert result.status_code == 201, result.text
    assert calls == [('private_rule', prev)]
    sid = result.json()['snapshot_id']
    frozen = http.get(MATCH, params={'snapshot_id': sid, 'strategy_id': 'library_entry'})
    assert frozen.status_code == 200 and 'hidden name' not in frozen.text and 'private_rule' not in frozen.text
    row, = frozen.json()['rows']
    assert row['matched']['cycles'] == 1 and row['source'] == 'strategy_engine'
    assert len(calls) == 1
    strategy.meta['research_only'] = True
    assert ui.post(path, json=body).status_code == 422


def test_daily_marks_are_account_local_and_leave_original_entries_untouched(tmp_path, monkeypatch):
    http, ui, _, ledger, aid, _ = fixture(tmp_path, monkeypatch)
    base = f'/api/trade-review/accounts/{aid}/equity-marks'
    raw = ledger.snapshot()[1]
    payload = {'rows': [{'date': '2025-02-03', 'equity': '1000.00'}, {'date': '2025-02-04', 'equity': '950'}]}
    assert http.put(base, json=payload).status_code == 403
    assert ui.put(base, json={'rows': payload['rows'] * 2}).status_code == 422
    too_early = {'rows': [payload['rows'][0], {'date': '2025-02-02', 'equity': '800'}]}
    assert ui.put(base, json=too_early).status_code == 422
    assert http.get(EQUITY).json()['rows'][0]['equity'] is None
    assert ui.put(base, json=payload).status_code == 200
    private_data = ui.get('/api/trade-review/equity').json()
    assert private_data['rows'] == http.get(EQUITY).json()['rows']
    a, b, c = private_data['rows']
    assert a['valuation_source'] == b['valuation_source'] == 'reported'
    assert a['daily_return'] is None and b['daily_return'] == pytest.approx(-0.05)
    assert b['cash'] is None and b['market_value'] is None and c['equity'] is None
    assert ledger.snapshot()[1] == raw
    assert ui.put(base, json={'rows': [{'date': a['date'], 'equity': None}]}).status_code == 200
    assert http.get(EQUITY).json()['rows'][0]['equity'] is None


def test_share_action_balance_allows_later_recovery(tmp_path, monkeypatch):
    http, ui, _, ledger, aid, _ = fixture(tmp_path, monkeypatch)
    ui.put(f'/api/trade-review/accounts/{aid}/opening-cash', json={'amount': '1000'})
    ledger.ingest(aid, 'corp.xls', broker(('20250204', '600001', '转出', '托管转出', '', '', '', '0', '0',
                                          '', '20250204', '899')), commit=True)
    _, b, c = http.get(EQUITY).json()['rows']
    assert b['equity'] is None and b['reason'] == 'share_action'
    assert c['equity'] == 1017 and c['reason'] == 'missing_previous_close'


def test_library_uses_saved_parameters_with_real_engine(tmp_path, monkeypatch):
    from test_strategy_saved_params import _make_engine

    from app.strategy import config

    http, ui, market, _, _, _ = fixture(tmp_path, monkeypatch)
    engine, _ = _make_engine()
    ui.app.state.strategy_engine = engine
    prev = date(2025, 1, 31)
    frame = pl.DataFrame({'symbol': [STOCK, '600001.SH'], 'date': [prev, prev], 'value': [2, 4]})
    market.get_enriched_latest_asset = lambda asset: (frame, prev)
    path = '/api/trade-review/strategy-snapshot'
    request = {'strategy_id': 'saved_params'}
    decisions = []
    for value in (2, 3):
        config.save_override(tmp_path, 'saved_params', {'params': {'min_value': value}})
        response = ui.post(path, json=request)
        assert response.status_code == 201, response.text
        result, = http.get(MATCH, params={'snapshot_id': response.json()['snapshot_id'],
                                         'strategy_id': 'library_entry'}).json()['rows']
        assert result['eligible'] == 1, result
        decisions.append(result['matched']['cycles'])
    assert decisions == [1, 0]
