from datetime import date, timedelta

import polars as pl
import pytest

from app.custom.observation_workbench import funding
from app.data_providers.base import ProviderNoDataError
from app.plugins.tushare import observations
from app.plugins.tushare.observations import read_margin


def test_tushare_calendar_requires_closed_days_and_complete_requested_span():
    class Client:
        def query(self, *_):
            return pl.DataFrame({'cal_date': ['20261125', '20261126', '20261127'], 'is_open': ['1', '0', '1']})

    start, end = date(2026, 11, 25), date(2026, 11, 27)
    assert observations.calendar(Client(), start, end) == {start, end}
    with pytest.raises(ValueError, match='不完整'):
        observations.calendar(Client(), start, end + timedelta(days=1))


def test_margin_requires_both_exchanges_and_converts_yuan():
    class Client:
        def query_all(self, *args, **kwargs):
            return pl.DataFrame({'trade_date': ['20261120', '20261120', '20261120', '20261123'],
                                 'exchange_id': ['SSE', 'SZSE', 'BSE', 'SSE'], 'rzye': [2e8, 3e8, 5e8, 1e8],
                                 'rzmre': [1e8, 3e8, 4e8, 2e8], 'rzche': [2e8, 1e8, 2e8, 1e8]})
    frame = read_margin(Client(), {'start_date': '20261120', 'end_date': '20261123'})
    assert frame['margin_balance'].to_list() == [5]
    assert frame['margin_net'].to_list() == [1]


def test_sync_aligns_on_next_session_keeps_gaps_and_protects_cache(tmp_path):
    days = [date(2026, 11, 20), date(2026, 11, 23), date(2026, 11, 24), date(2026, 11, 25)]
    frame = pl.DataFrame({'date': [days[0], days[2]], 'margin_balance': [12., 13.], 'margin_net': [-1., 2.]})
    funding.sync(tmp_path, 'margin', days, lambda *args: frame, 'fixture')
    history = funding.history(tmp_path, 'margin', days)
    assert history['margin_balance'].to_list() == [None, 12, None, 13]
    assert history['source_date'].to_list() == [None, days[0], None, days[2]]
    with pytest.raises(ValueError):
        funding.sync(tmp_path, 'margin', days, lambda *args: pl.concat([frame, frame]), 'fixture')
    assert funding.history(tmp_path, 'margin', days).equals(history)
    with pytest.raises(ProviderNoDataError):
        funding.sync(tmp_path, 'margin', days, lambda *args: frame.head(0), 'fixture')
    assert funding.history(tmp_path, 'margin', days).equals(history)


def test_share_change_requires_six_consecutive_values_without_adjustments(tmp_path):
    days = [date(2026, 11, 1) + timedelta(days=offset) for offset in range(10)]
    frame = pl.DataFrame({'date': days, 'etf300_shares': [1., 2., 3., 4., 5., 6., 7., 8., 9., 10.],
                          'adjustment': [1.] * 6 + [2.] * 4})
    funding.sync(tmp_path, 'etf300', days, lambda *args: frame, 'fixture')
    result = funding.history(tmp_path, 'etf300', days)
    assert result['etf300_share_change'].to_list() == [None] * 6 + [500.] + [None] * 3


def test_limit_events_split_saturated_windows_and_exclude_beijing():
    class Client:
        def query(self, api, params, fields):
            flag = params['limit_type']
            if params['start_date'] != params['end_date']:
                return pl.DataFrame({'cap': range(2000)})
            return pl.DataFrame({'trade_date': [params['start_date']] * 2, 'limit': [flag] * 2,
                                 'ts_code': ['600001.SH', '000001.SZ'] if flag == 'U' else ['600002.SH', '920001.BJ']})
    frame = observations.read(Client(), 'limits', date(2026, 11, 23), date(2026, 11, 24)).sort('date')
    assert frame['failed_limit_pct'].to_list() == pytest.approx([100 / 3, 100 / 3])


def test_far_quarter_contract_roll_gap_and_source_days(tmp_path):
    class Client:
        def query_all(self, api, params, fields, **kwargs):
            if api == 'fut_basic':
                return pl.DataFrame({'ts_code': ['IF2612.CFX', 'IF2703.CFX'], 'fut_code': ['IF'] * 2,
                                     'list_date': ['20260622', '20260921'], 'delist_date': ['20261218', '20270319']})
            rows = {'IF2612.CFX': ['20260929', '20260930'], 'IF2703.CFX': ['20261009', '20261012']}[params['ts_code']]
            return pl.DataFrame({'ts_code': [params['ts_code']] * 2, 'trade_date': rows, 'close': [100., 110.], 'vol': [1., 3.]})
    days = [date.fromisoformat(day) for day in ('2026-09-29', '2026-09-30', '2026-10-09', '2026-10-12', '2026-10-13')]
    funding.sync(tmp_path, 'if_quarter', days, lambda key, start, end: observations.read(Client(), key, start, end), 'fixture')
    result = funding.history(tmp_path, 'if_quarter', days)
    assert result['if_next_quarter_close'].to_list() == [None, 100., 110., None, 110.]
    assert result['if_days_left'][-1] == (date(2027, 3, 19) - days[-2]).days


def test_shibor_preserves_percentage_quotes_not_decimal(tmp_path):
    class Client:
        def query_all(self, api, params, fields, **kwargs):
            return pl.DataFrame({'date': ['20261123'], 'on': [1.1], '1w': [1.45], '3m': [1.66]})
    days = [date(2026, 11, 23), date(2026, 11, 24)]
    funding.sync(tmp_path, 'shibor', days, lambda key, start, end: observations.read(Client(), key, start, end), 'fixture')
    assert funding.history(tmp_path, 'shibor', days)['shibor_1w'].to_list() == [None, 1.45]


def test_convertible_premium_uses_traded_samples_and_keeps_missing():
    class Client:
        def query(self, api, params, fields):
            return pl.DataFrame({'ts_code': ['118001.SH', '128002.SZ', '128003.SZ', '118004.SH', '118001.SH'],
                                 'trade_date': ['20261123'] * 4 + ['20261124'], 'vol': [1, 1, 2, 0, 1],
                                 'close': [110, 96, 110, 180, 120], 'cb_value': [100, 80, 0, 100, None]})
    frame = observations.read(Client(), 'convertible', date(2026, 11, 23), date(2026, 11, 24)).sort('date')
    assert frame['cb_active_count'].to_list() == [3, 1]
    assert frame['cb_valid_count'].to_list() == [2, 0]
    assert frame['cb_premium_median'][0] == pytest.approx(15.)
    assert frame['cb_premium_median'][1] is None
