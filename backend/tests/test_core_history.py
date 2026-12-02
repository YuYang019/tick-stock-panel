import json
from datetime import date
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_trade_review import dated_rows, dated_statement

from app.api.core_data import PREFIX, router
from app.factors.relative_strength import INDUSTRY_FIELD, archive_industry_snapshot
from app.services.trade_review_store import Ledger

SYMBOL = '600000.SH'


@pytest.fixture
def http(tmp_path):
    app = FastAPI()
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    app.include_router(router)
    return TestClient(app, base_url='http://testserver' + PREFIX)


def test_financial_history_audits_dates_and_revisions(http, tmp_path):
    path = tmp_path / 'financials' / 'metrics' / 'part.parquet'
    path.parent.mkdir(parents=True)
    frame = pl.DataFrame({
        'symbol': [SYMBOL] * 4 + ['000001.SZ'],
        'period_end': ['2024-03-31', '2024-06-30', '2024-09-30', '2024-12-31', '2024-06-30'],
        'announce_date': [None, '2024-08-09', '2024-09-01', '2025-04-01', '2024-08-09'],
        'roe': [0.03, 0.04, float('nan'), 0.05, 0.06],
        'note': ['not a financial measure'] * 5,
    })
    frame.write_parquet(path)
    params = {'symbol': SYMBOL.lower(), 'limit': 1}
    res = http.get('financial/history', params=params)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data['rows'][0]['disclosure_date'] is None
    assert data['rows'][0]['disclosure_status'] == 'missing'
    assert data['coverage']['disclosure_counts'] == {'missing': 1, 'recorded': 2, 'invalid': 1}
    assert data['coverage']['point_in_time_supported'] is False
    assert data['coverage']['upstream_provider'] is None
    res = http.get('financial/history', params={**params, 'cursor': data['next_cursor']})
    assert res.json()['rows'][0]['disclosure_date'] == '2024-08-09'
    assert res.json()['rows'][0]['values'] == {'roe': 0.04}
    res = http.get('financial/history', params={'symbol': SYMBOL, 'disclosed_before': '2025-04-01'})
    assert [r['period_end'] for r in res.json()['rows']] == ['2024-06-30']
    assert res.json()['coverage']['excluded_by_disclosure_cutoff'] == 3
    res = http.get('financial/history', params={'symbol': SYMBOL, 'start': '2024-09-30', 'end': '2024-09-30'})
    assert res.json()['rows'][0]['values'] == {'roe': None}
    frame.with_columns(pl.lit(0.1).alias('roe')).write_parquet(path)
    res = http.get('financial/history', params={**params, 'cursor': data['next_cursor']})
    assert res.status_code == 409 and res.json()['code'] == 'stale_cursor'
    assert http.get('financial/history', params={'symbol': SYMBOL, 'table': 'shares'}).json()[
        'coverage']['status'] == 'no_local_table'
    (path.parent / 'part.parquet').write_bytes(b'bad parquet')
    assert http.get('financial/history', params=params).json()['code'] == 'financial_source_unavailable'


def test_industry_history_is_only_actual_archived_observations(http, tmp_path):
    params = {'symbol': SYMBOL}
    current = tmp_path / 'ext_data' / 'ext_hy_ths' / 'part.parquet'
    current.parent.mkdir(parents=True)
    pl.DataFrame({'symbol': [SYMBOL], INDUSTRY_FIELD: ['当前-分类-不回填']}).write_parquet(current)
    empty = http.get('industry/history', params=params).json()
    assert empty['rows'] == [] and empty['coverage']['status'] == 'no_usable_archive'
    for day, industry in [(date(2025, 5, 1), '银行-股份制银行-其他'), (date(2025, 5, 3), '金融-银行-其他')]:
        archive_industry_snapshot(pl.DataFrame({'symbol': [SYMBOL], INDUSTRY_FIELD: [industry]}), tmp_path, day)
    res = http.get('industry/history', params=params)
    assert res.status_code == 200, res.text
    assert [row['as_of'] for row in res.json()['rows']] == ['2025-05-01', '2025-05-03']
    assert all(row['industry'] for row in res.json()['rows'])
    assert res.json()['coverage']['effective_membership_supported'] is False
    res = http.get('industry/history', params={**params, 'start': '2025-05-02', 'end': '2025-05-02'})
    assert res.json()['rows'] == []
    assert res.json()['coverage']['status'] == 'no_matching_observations'
    assert http.get('industry/history', params={**params, 'snapshot_id': '0' * 32}).json()[
        'code'] == 'snapshot_dataset_unsupported'
    assert http.get('industry/history', params={**params, 'start': '2026-01-01', 'end': '2025-01-01'}).json()[
        'code'] == 'invalid_range'
    catalog = {r['dataset']: r for r in http.get('catalog').json()['datasets']}
    for dataset in ('financial.history', 'industry.history'):
        assert catalog[dataset]['scope'] == 'read:market'
        assert catalog[dataset]['snapshot_supported'] is False


def test_cycle_metrics_and_close_quarter_outcomes(http, tmp_path):
    ledger = Ledger(tmp_path)
    account = ledger.create_account('Synthetic')['id']
    buy, sell = dated_rows()
    ledger.ingest(account, 'synthetic.xls', dated_statement(
        buy, sell,
        ('20250210', *buy[1:-2], 'B2', '20250211'),
        ('20250212', *sell[1:6], 90, 0, 89, 'S2', '20250213'),
        ('20250214', *buy[1:-2], 'B3', '20250217'),
        ('20250218', *sell[1:6], 102, 0, 101, 'S3', '20250219'),
        ('20250401', *buy[1:-2], 'B4', '20250402'),
    ), commit=True)
    res = http.get('ledger/cycles')
    cycles = sorted(res.json()['rows'], key=lambda row: row['start'])
    assert [(r['net_outcome'], r['holding_calendar_days']) for r in cycles] == [
        ('win', 2), ('loss', 2), ('flat', 4), (None, None),
    ]
    assert cycles[0]['unit_capital_return'] == pytest.approx(17 / 101)
    assert cycles[-1]['unit_capital_return'] is None
    assert all(not {'buy_capital', 'pnl', 'fees', 'qty'} & row.keys() for row in cycles)
    summary = http.get('ledger/summary', params={'group_by': 'close_quarter'}).json()['rows']
    row, = summary
    assert row['group'] == '2025-Q1' and row['date_basis'] == 'trade_date'
    assert (row['net_win_cycles'], row['net_loss_cycles'], row['net_flat_cycles']) == (1, 1, 1)
    assert (row['avg_net_win'], row['avg_net_loss']) == (17, -12)
    assert row['avg_win_unit_capital_return'] == pytest.approx(17 / 101)
    assert row['avg_loss_unit_capital_return'] == pytest.approx(-12 / 101)


def test_web_and_core_share_explicit_cash_currency(http, tmp_path):
    from test_trade_review import client as web_client

    ledger = Ledger(tmp_path)
    account = ledger.create_account('Synthetic')['id']
    buy, sell = dated_rows()
    header = dated_statement(buy).decode('gb18030').splitlines()[0]

    def hong_kong_statement(code, currency):
        rows = [(row[0], code, *row[2:], '沪HK', currency) for row in (buy, sell)]
        return '\n'.join([header + '\t交易所名称\t币种类别', *(
            '\t'.join(map(str, row)) for row in rows
        )]).encode('gb18030')

    verified = hong_kong_statement('00001', '人民币')
    ledger.ingest(account, 'known.xls', verified, commit=True)
    ledger.ingest(account, 'unknown.xls', hong_kong_statement('00002', ''), commit=True)
    assert ledger.ingest(account, 'known.xls', verified, commit=True)['new_count'] == 0
    overview = web_client(tmp_path).get('/api/trade-review/overview').json()
    assert overview['summary']['realized_pnl'] == 17
    assert any('缺少可核验的结算币种' in warning for warning in overview['warnings'])
    assert len(overview['trades']) == 2
    summary = http.get('ledger/summary').json()['rows']
    assert {row['currency']: row['realized_pnl'] for row in summary} == {'CNY': 17, 'unverified': None}


def test_unverified_flat_cycle_does_not_claim_a_holding_period(http, tmp_path):
    ledger = Ledger(tmp_path)
    account = ledger.create_account('Synthetic')['id']
    ledger.ingest(account, 'missing-opening.xls', dated_statement(dated_rows()[1]), commit=True)
    cycle, = http.get('ledger/cycles').json()['rows']
    assert cycle['closed'] is True and cycle['status'] == 'unknown'
    assert cycle['holding_calendar_days'] is None
    assert cycle['unit_capital_return'] is None and cycle['net_outcome'] is None
    row, = http.get('ledger/summary').json()['rows']
    assert row['cycles'] == 1 and row['realized_cycles'] == 0
    assert row['net_win_cycles'] == row['net_loss_cycles'] == row['net_flat_cycles'] == 0
    assert row['avg_net_win'] is None and row['avg_net_loss'] is None


def test_legacy_snapshot_does_not_claim_zero_outcomes(http, tmp_path):
    sid = 'a' * 32
    snapshot = tmp_path / 'user_data' / 'core_snapshots_v1' / (sid + '.json')
    snapshot.parent.mkdir(parents=True)
    snapshot.write_text(json.dumps({'version': 1, 'datasets': {
        'ledger.cycles': [[{'closed': True}], {}],
        'ledger.summary': [{'close_year': [{'group': '2025', 'realized_cycles': 4}]}, {}],
    }}))
    params = {'snapshot_id': sid}
    cycle, = http.get('ledger/cycles', params=params).json()['rows']
    row, = http.get('ledger/summary', params=params).json()['rows']
    assert cycle['unit_capital_return'] is None
    assert row['realized_cycles'] == 4 and row['net_win_cycles'] is None
