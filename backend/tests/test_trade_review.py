from concurrent.futures import ThreadPoolExecutor
from datetime import date
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient


def statement(*rows):
    header = '证券代码\t证券名称\t操作\t成交数量\t成交均价\t成交金额\t股票余额\t发生金额\t合同编号\t交收日期'
    return '\n'.join([header, *['\t'.join(str(v) for v in row) for row in rows]]).encode('gb18030')


BUY = ('600000', '测试证券', '证券买入', 10, 10, 100, 10, -101, 'B1', '20250203')
SELL = ('600000', '测试证券', '证券卖出', 10, 12, 120, 0, 118, 'S1', '20250205')


def dated_statement(*rows):
    header = '成交日期\t证券代码\t证券名称\t业务名称\t成交数量\t成交均价\t成交金额\t股份余额\t清算金额\t成交编号\t清算日期'
    return '\n'.join([header, *['\t'.join(str(v) for v in row) for row in rows]]).encode('gb18030')


def dated_rows():
    # Broker trade date precedes settlement by one day; same economics as BUY/SELL.
    return [('20250203', '600000', '测试证券', '证券买入', 10, 10, 100, 10, -101, 'B1', '20250204'),
            ('20250205', '600000', '测试证券', '证券卖出', 10, 12, 120, 0, 118, 'S1', '20250206')]


def client(tmp_path):
    from app.api.trade_review import router

    app = FastAPI()
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    app.include_router(router)
    return TestClient(app)


def account(api, name='甲'):
    return api.post('/api/trade-review/accounts', json={'name': name}).json()['id']


def upload(api, aid, *rows, mode='commit', **form):
    return api.post(f'/api/trade-review/import/{mode}', data={'account_id': aid, **form},
                    files={'file': ('synthetic.xls', statement(*rows))}).json()


def test_legacy_coach_endpoints_are_retired(tmp_path):
    api = client(tmp_path)
    assert api.post('/api/trade-review/analysis', json={'mode': 'rules'}).status_code == 404
    assert api.post('/api/trade-review/coach/track', json={'drill_id': 'legacy'}).status_code == 404
    report = api.get('/api/trade-review/overview').json()
    assert 'summary' in report
    assert 'coach' not in report


def test_overview_groups_realized_pnl_by_close_period_and_account(tmp_path):
    api = client(tmp_path)
    a, b = account(api), account(api, '乙')
    upload(api, a, (*BUY[:-1], '20241231'), (*SELL[:-1], '20250102'))
    upload(api, b, (*BUY[:-1], '20250401'), (*SELL[:-1], '20250403'))
    upload(api, b, (*BUY[:-2], 'B2', '20250501'))
    url = '/api/trade-review/overview'
    groups = api.get(url).json()['realized_groups']
    assert groups == {
        'close_year': [{'key': '2025', 'count': 2, 'realized_pnl': 34}],
        'close_quarter': [{'key': '2025-Q1', 'count': 1, 'realized_pnl': 17},
                          {'key': '2025-Q2', 'count': 1, 'realized_pnl': 17}],
        'account': [{'key': key, 'count': 1, 'realized_pnl': 17} for key in sorted([a, b])],
    }
    scope = {'account_id': a, 'start': '2025-01-01', 'end': '2025-03-31'}
    assert api.get(url, params=scope).json()['realized_groups']['account'] == [
        {'key': a, 'count': 1, 'realized_pnl': 17},
    ]


def test_cross_batch_fees_selection_and_account_isolation(tmp_path):
    api = client(tmp_path)
    a, b = account(api), account(api, '乙')
    assert upload(api, a, BUY, mode='preview')['new_count'] == 1
    assert api.get('/api/trade-review/batches').json() == {'batches': []}
    upload(api, a, BUY)
    upload(api, b, BUY)
    imported = upload(api, a, BUY, SELL)
    assert (imported['new_count'], imported['duplicate_count']) == (1, 1)
    selected = api.get('/api/trade-review/overview', params={'batch_id': imported['batch_id']}).json()
    assert selected['summary'] == {'count': 1, 'realized_pnl': 17, 'fees': 3, 'open_count': 0, 'unknown_count': 0}
    assert [f['side'] for f in selected['trades'][0]['fills']] == ['buy', 'sell']
    assert selected['trades'][0]['fills'][0]['trade_date'] is None
    result = client(tmp_path).get('/api/trade-review/overview').json()
    assert result['summary']['open_count'] == 1
    assert result['summary']['realized_pnl'] == 17
    assert api.get('/api/trade-review/overview', params={'account_id': b, 'batch_id': imported['batch_id']}).status_code == 404


def test_group_scope_and_unique_file_source(tmp_path):
    api = client(tmp_path)
    a, b = account(api), account(api, '乙')
    buy = upload(api, a, BUY)['batch_id']
    sell = upload(api, b, SELL)['batch_id']
    url = '/api/trade-review/overview'
    report = api.get(url, params={'batch_ids': [sell, buy]}).json()
    assert report['summary'] == {'count': 2, 'realized_pnl': 0, 'fees': 3, 'open_count': 1, 'unknown_count': 1}
    assert report['evidence_version'] == api.get(url, params={'batch_ids': [buy, sell, buy]}).json()['evidence_version']
    assert api.get(url, params={'batch_ids': [buy, 'missing']}).status_code == 404
    assert api.get(url, params={'batch_id': sell, 'batch_ids': [buy]}).status_code == 422
    c = account(api, '丙')
    upload(api, c, (*BUY[:-1], '20250303'), (*SELL[:-1], '20250305'))
    assert api.get(url, params={'batch_ids': [sell, buy]}).json()['summary'] == report['summary']
    assert api.get(url).json()['summary']['realized_pnl'] == 17

    def detect():
        response = api.post('/api/trade-review/import/preview', files={'file': ('renamed.tsv', statement(BUY))})
        assert response.status_code == 200
        return response.json()

    assert detect()['account_id'] == a
    assert detect()['preview']['duplicate_count'] == 1
    assert detect()['has_unverified_trade_dates'] is True
    assert upload(api, b, BUY)['new_count'] == 1
    assert detect()['account_id'] is None
    assert detect()['preview'] is None

    renamed = api.patch(f'/api/trade-review/accounts/{a}', json={'name': '主账户'})
    assert renamed.status_code == 200
    assert renamed.json()['name'] == '主账户'
    assert 'dates_confirmed' not in renamed.json()
    assert api.get(url, params={'batch_id': buy}).json()['trades'][0]['account_id'] == a


def test_parallel_identical_commit_and_conflicting_row(tmp_path):
    api = client(tmp_path)
    a = account(api)
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: upload(api, a, BUY), range(2)))
    assert sorted(r['new_count'] for r in results) == [0, 1]
    assert results[0]['batch_id'] == results[1]['batch_id']
    changed = (*BUY[:7], -102, *BUY[8:])
    preview = upload(api, a, changed, mode='preview')
    assert (preview['new_count'], preview['uncertain_count']) == (0, 1)
    assert upload(api, a, changed)['uncertain_count'] == 1
    assert api.get('/api/trade-review/overview').json()['trades'][0]['fees'] == 1


def test_missing_opening_and_corporate_action_fail_closed(tmp_path):
    api = client(tmp_path)
    a = account(api)
    dividend = ('600000', '测试证券', '红利入账', 0, 0, 0, 10, 5, 'D1', '20250204')
    transfer = ('', '', '银行转证券', 0, 0, 0, 0, 500, 'T1', '20250204')
    upload(api, a, dividend, SELL, transfer)
    report = api.get('/api/trade-review/overview').json()
    assert report['summary']['unknown_count'] == 1
    assert report['trades'][0]['pnl'] is None
    assert {'missing_opening_cost', 'corporate_action'} <= set(report['trades'][0]['cost_flags'])
    assert report['transfers'][0]['amount'] == 500
    upload(api, a, BUY)
    assert api.get('/api/trade-review/overview').json()['trades'][0]['cost_flags'] == ['corporate_action']


def test_market_reads_raw_bars_for_settlement_proxy(tmp_path):

    api = client(tmp_path)
    a = account(api)
    upload(api, a, BUY, SELL)
    trade = api.get('/api/trade-review/overview').json()['trades'][0]
    url = f'/api/trade-review/trades/{trade["id"]}/market'
    lookups = []

    def candles(sql, params):
        lookups.append(sql)
        symbol = params[0][0]
        return [(symbol, date(2025, 2, d), v, v, v, v, 100, 1000, None)
                for d, v in ((3, 10), (5, 12))]

    api.app.state.repo.execute_all = candles
    api.app.state.repo.resolve_asset_type = lambda _: 'stock'
    # No confirmation step: settlement-only fills load bars as a labeled proxy.
    market = api.get(url).json()
    assert len(market['stock']) == len(market['index']) == 2
    assert market['marker_dates'] == ['2025-02-03', '2025-02-05']
    assert market['marker_basis'] == {'2025-02-03': 'settlement_proxy', '2025-02-05': 'settlement_proxy'}
    assert lookups
    assert market['price_basis'] == 'raw'


def test_partial_commit_can_later_confirm_same_export(tmp_path):
    api = client(tmp_path)
    a = account(api)
    upload(api, a, BUY)
    no_id_buy = (*BUY[:8], '', BUY[-1])
    committed = upload(api, a, no_id_buy, SELL)
    assert (committed['new_count'], committed['uncertain_count']) == (1, 1)
    p = upload(api, a, no_id_buy, SELL, mode='preview')
    assert p['confirmable_lines'] == [2]
    response = upload(api, a, no_id_buy, SELL, confirm_lines='2', preview_token=p['preview_token'])
    assert (response['new_count'], response['uncertain_count']) == (1, 0)
    assert upload(api, a, no_id_buy, SELL)['new_count'] == 0
    replay = upload(api, a, no_id_buy, SELL, confirm_lines='2', preview_token=p['preview_token'])
    assert replay['batch_id'] == response['batch_id'] and replay['new_count'] == 0


def test_historical_recurrence_and_date_cutoff(tmp_path):
    api = client(tmp_path)
    a = account(api)
    b = account(api, '乙')
    loss = (*SELL[:4], 9, 90, 0, 88, *SELL[8:])
    upload(api, a, BUY, loss)
    next_buy = (*BUY[:-1], '20250206')
    next_sell = (*SELL[:-1], '20250207')
    batch = upload(api, a, next_buy, next_sell)['batch_id']
    upload(api, b, BUY, SELL)
    p = api.get('/api/trade-review/overview', params={'batch_id': batch}).json()
    loss_rule = next(f for f in p['findings'] if f['id'] == 'net-loss')
    assert (loss_rule['count'], loss_rule['total'], loss_rule['history_count'], loss_rule['history_total']) == (0, 1, 1, 1)
    assert (loss_rule['recurrence_rate'], loss_rule['history_recurrence_rate'], loss_rule['control_mean_pnl']) == (0, 1, 17)
    p = api.get('/api/trade-review/overview', params={'start': '2025-02-05', 'end': '2025-02-05'}).json()
    assert p['summary']['realized_pnl'] == 4
    p = api.get('/api/trade-review/overview', params={'start': '2025-02-06', 'end': '2025-02-06'}).json()
    assert (p['summary']['open_count'], p['summary']['realized_pnl']) == (1, 0)


def test_reported_trade_date_is_not_settlement_date(tmp_path):
    api = client(tmp_path)
    a = account(api)
    data = ('成交日期\t成交时间\t证券代码\t证券名称\t买卖标志\t成交数量\t成交编号\t成交价格\t成交金额'
            '\t股份余额\t清算金额\t清算日期\t业务名称\t交易所名称\t币种类别\n'
            '20250203\t09:35:00\t600000\t测试证券\t买入\t10\tB1\t10\t100\t10\t-101\t20250204\t证券买入\t上海Ａ股\t人民币').encode('gb18030')
    assert api.post('/api/trade-review/import/commit', data={'account_id': a}, files={'file': ('synthetic.xls', data)}).json()['new_count'] == 1
    url = '/api/trade-review/overview'
    trade = api.get(url).json()['trades'][0]
    fill = trade['fills'][0]
    assert (fill['settlement_date'], fill['trade_date']) == ('2025-02-04', '2025-02-03')
    assert (fill['review_date'], fill['review_basis'], trade['review_basis']) == ('2025-02-03', 'trade_date', 'trade_date')
    assert not {'date', 'source_date', 'reported_trade_date', 'date_status'}.intersection(fill)
    assert api.patch(f'/api/trade-review/accounts/{a}', json={'dates_confirmed': True}).status_code == 422
    assert api.get(url).json()['trades'][0]['fills'][0] == fill


def test_settlement_only_fill_is_proxy_without_confirmation_and_original_fields_kept(tmp_path):
    api = client(tmp_path)
    a = account(api)
    upload(api, a, BUY, SELL)
    trade = api.get('/api/trade-review/overview').json()['trades'][0]
    buy, sell = trade['fills']
    assert (buy['trade_date'], buy['settlement_date']) == (None, '2025-02-03')
    assert (buy['review_date'], buy['review_basis']) == ('2025-02-03', 'settlement_proxy')
    assert (sell['review_date'], sell['review_basis'], trade['review_basis']) == ('2025-02-05', 'settlement_proxy', 'settlement_proxy')
    assert 'date_status' not in trade


def test_mixed_basis_and_non_trading_review_date(tmp_path):
    api = client(tmp_path)
    a = account(api)
    # Dated buy, settlement-only sell on a Saturday: the proxy keeps its own date, labeled as such.
    api.post('/api/trade-review/import/commit', data={'account_id': a},
             files={'file': ('d.xls', dated_statement(dated_rows()[0]))})
    upload(api, a, (*SELL[:-1], '20250208'))
    trade, = api.get('/api/trade-review/overview').json()['trades']
    assert [f['review_basis'] for f in trade['fills']] == ['trade_date', 'settlement_proxy']
    assert trade['review_basis'] == 'mixed'
    assert [f['review_date'] for f in trade['fills']] == ['2025-02-03', '2025-02-08']

    def candles(_sql, params):
        symbol = params[0][0]
        return [(symbol, date(2025, 2, d), 10, 10, 10, 10, 1, 10, None) for d in (3, 7, 10)]

    api.app.state.repo.execute_all = candles
    api.app.state.repo.resolve_asset_type = lambda _: 'stock'
    market = api.get(f'/api/trade-review/trades/{trade["id"]}/market').json()
    assert market['marker_dates'] == ['2025-02-03']  # Saturday is not moved to Friday or Monday
    assert market['marker_basis'] == {'2025-02-03': 'trade_date'}
    assert '不平移' in market['reason']


def test_warnings_state_proxy_and_unknown_cost_once(tmp_path):
    api = client(tmp_path)
    a = account(api)
    upload(api, a, SELL, ('600001', *BUY[1:]))  # sell without opening cost; one open settlement-only buy
    report = api.get('/api/trade-review/overview').json()
    assert report['summary']['unknown_count'] == 1 and report['trades'][0]['pnl'] is None
    assert sum('交收日代理' in w or '代理' in w for w in report['warnings']) == 1
    assert sum('不可核算' in w for w in report['warnings']) == 1
    assert not any('未核实' in w or '联网检索' in w for w in report['warnings'])


def test_missing_close_does_not_taint_next_verified_flat_to_flat_cycle(tmp_path):
    api = client(tmp_path)
    a = account(api)
    new_buy = (*BUY[:-1], '20250206')
    new_sell = (*SELL[:-1], '20250207')
    upload(api, a, BUY, new_buy, new_sell)
    report = api.get('/api/trade-review/overview').json()
    assert (report['summary']['count'], report['summary']['realized_pnl']) == (2, 17)
    assert {t['status'] for t in report['trades']} == {'closed', 'unknown'}


def test_cross_day_add_below_cost_excludes_same_day_splits(tmp_path):
    api = client(tmp_path)
    a = account(api)
    add = ('600000', '测试证券', '证券买入', 10, 8, 80, 20, -81, 'B2', '20250204')
    exit_all = ('600000', '测试证券', '证券卖出', 20, 12, 240, 0, 238, 'S2', '20250205')
    same_day = ('600001', '对照证券', '证券买入', 10, 8, 80, 20, -81, 'B4', '20250203')
    upload(api, a, BUY, add, exit_all, ('600001', *BUY[1:]), same_day, ('600001', *exit_all[1:]))
    report = api.get('/api/trade-review/overview').json()
    finding = next(f for f in report['findings'] if f['id'] == 'adds-below-cost')
    assert (finding['count'], finding['total'], finding['matched_mean_pnl']) == (1, 2, 56)
    assert finding['by_account'] == [dict(account_id=a, count=1, total=2, pnl=56)]
    win = next(f for f in report['findings'] if f['id'] == 'net-win')
    assert win['largest_share'] == 0.5


def comprehensive_statement(*rows):
    header = (
        '清算日期\t交收日期\t操作日期\t发生日期\t发生时间\t业务说明\t资金发生数\t资金本次余额'
        '\t股份发生数\t股份本次余额\t合同序号\t证券代码\t证券名称\t买卖类别\t成交数量\t成交价格'
        '\t成交金额\t港股通结算汇率\t货币代码\t市场代码\t证券全称\t备注\t'
    )
    lines = [header.encode('gb18030')]
    for row in rows:
        if isinstance(row, bytes):
            lines.append(row)
        else:
            lines.append('\t'.join(str(v) for v in row).encode('gb18030'))
    return b'\n'.join(lines)


def test_23col_comprehensive_statement_hk_market_codes_and_truncated_repo(tmp_path):
    api = client(tmp_path)
    a = account(api)
    hk_buy = ('20250805', '20250807', '20250807', '20250805', '09:49:33', '港股通买入', '-70205.14', '1000',
              '1000', '1000', 'HKB1', '06855', '亚盛医药', '买入', '1000', '70.000', '69999.80', '0.92', '人民币', '8', '', '', '')
    hk_sell = ('20250808', '20250812', '20250812', '20250808', '13:32:06', '港股通卖出', '74800.00', '75800',
               '-1000', '0', 'HKS1', '06855', '亚盛医药', '卖出', '1000', '75.000', '75000.00', '0.92', '人民币', '8', '', '', '')
    hk_fee = ('20250808', '20250808', '20250808', '0', '00:00:00', '港股通组合费', '-0.08', '75799.92',
              '0', '0', '', '', '', '', '0', '0', '0.08', '0', '人民币', '8', '', '', '')
    sz_buy = ('20250805', '20250805', '20250805', '20250805', '10:00:00', '证券买入', '-1005.00', '0',
              '100', '100', 'SZ1', '300604', '长川科技', '买入', '100', '10.00', '1000.00', '0', '人民币', '1', '', '', '')
    bj_buy = ('20250805', '20250805', '20250805', '20250805', '10:01:00', '证券买入', '-1005.00', '0',
              '100', '100', 'BJ1', '830799', '艾融软件', '买入', '100', '10.00', '1000.00', '0', '人民币', ':', '', '', '')
    sh_tax = ('20250806', '20250806', '20250806', '0', '10:02:25', '股息红利差异扣税', '-52.75', '0',
              '0', '0', '', '688525', '佰维存储', '', '0', '0', '0', '0', '人民币', '2', '', '', '')
    truncated_repo = (
        b'20261123\t20261123\t20261116\t20261116\t00:00:00\t'
        b'\xcd\xa8\xd3\xc3\xbb\xd8\xb9\xba\xc4\xe6\xbb\xd8\xb9\xba\xb9\xba\xbb'
        b'\t1062279.03\t0\t0\t0\tDE00003334\t131801\tR-007\t\x82\xb9\xbb\xd8\t10620\t1.37\t1062279.03\t0\t\xc8\xcb\xc3\xf1\xb1\xd2\t1\t\t\t'
    )
    payload = comprehensive_statement(hk_buy, hk_sell, hk_fee, sz_buy, bj_buy, sh_tax, truncated_repo)
    res = api.post('/api/trade-review/import/commit', data={'account_id': a},
                   files={'file': ('comp.xls', payload)}).json()
    assert (res['new_count'], res['uncertain_count']) == (7, 0)
    report = api.get('/api/trade-review/overview').json()
    by_sym = {t['symbol']: t for t in report['trades']}
    assert set(by_sym) == {'06855.HK', '300604.SZ', '830799.BJ'}
    hk = by_sym['06855.HK']
    assert (hk['status'], hk['cash_currency'], hk['review_basis']) == ('closed', 'CNY', 'trade_date')
    assert (hk['start'], hk['end'], hk['pnl']) == ('2025-08-05', '2025-08-08', 4594.86)
    assert (hk['fills'][0]['trade_date'], hk['fills'][0]['settlement_date']) == ('2025-08-05', '2025-08-07')
    assert report['corporate_actions'][0]['symbol'] == '688525.SH'


def test_23col_reimport_over_legacy_statement_deduplicates_without_conflicts(tmp_path):
    api = client(tmp_path)
    a = account(api)
    legacy_buy = ('600000', '测试证券', '证券买入', 10, 10, 100, 10, -101, 'B1', '20250701')
    legacy_transfer = ('', '', '银行转证券', 0, 0, 0, 0, 5000, '', '20250701')
    legacy_repo = ('131801', 'R-007', '通用回购逆回', 100, 1.3, 10000, 0, 10002, 'R1', '20250708')
    assert upload(api, a, legacy_buy, legacy_transfer, legacy_repo)['new_count'] == 3

    comp_buy = ('20250701', '20250701', '20250701', '20250701', '09:34:50', '证券买入', '-101', '0',
                '10', '10', 'B1', '600000', '测试证券', '买入', '10', '10', '100', '0', '人民币', '2', '', '', '')
    comp_transfer = ('20250701', '20250701', '20250701', '20250701', '09:33:33', '银行转证券', '5000', '5000',
                     '0', '0', '', '', '', '', '0', '0', '0', '0', '人民币', '', '', '', '')
    comp_repo = ('20250708', '20250708', '20250701', '20250701', '00:00:00', '通用回购逆回购', '10002', '15002',
                 '0', '0', 'R1', '131801', 'R-007', '', '100', '1.3', '10002', '0', '人民币', '1', '', '', '')
    comp_hk = ('20250702', '20250704', '20250704', '20250702', '10:00:00', '港股通买入', '-2005', '2894',
               '100', '100', 'HK1', '01810', '小米集团', '买入', '100', '20', '2000', '0.92', '人民币', '8', '', '', '')
    res = api.post(
        '/api/trade-review/import/commit',
        data={'account_id': a},
        files={'file': ('comp.xls', comprehensive_statement(comp_buy, comp_transfer, comp_repo, comp_hk))},
    ).json()
    assert res['new_count'] == 1
    assert res['duplicate_count'] == 1
    assert res['confirmable_lines'] == [3, 4]
    assert set(res['uncertain_lines']) == {3, 4}

    # Genuine conflict on same identity with changed net must still fail closed into uncertain.
    conflict_buy = ('20250701', '20250701', '20250701', '20250701', '09:34:50', '证券买入', '-102', '0',
                    '10', '10', 'B1', '600000', '测试证券', '买入', '10', '10', '100', '0', '人民币', '2', '', '', '')
    bad = api.post(
        '/api/trade-review/import/preview',
        data={'account_id': a},
        files={'file': ('conflict.xls', comprehensive_statement(conflict_buy))},
    ).json()
    assert (bad['new_count'], bad['duplicate_count'], bad['uncertain_lines'], bad['confirmable_lines']) == (0, 0, [2], [])
