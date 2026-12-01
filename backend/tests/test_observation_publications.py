from copy import deepcopy
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.custom.observation_workbench import routes


def test_publish_freezes_dependency_closure_and_old_board_version(tmp_path):
    app = FastAPI()
    app.include_router(routes.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    http = TestClient(app)
    url = '/api/observation-workbench/publications'
    raw = dict(id='raw', style='line', name='成交额', formula='a', unit='元', inputs={'a': {'kind': 'market', 'field': 'breadth_amount'}})
    mean = {**raw, 'id': 'mean', 'name': '交易额均线', 'formula': 'ts_mean(a, 5)', 'inputs': {'a': {'kind': 'series', 'field': 'raw'}}}
    def publish(curve):
        return http.post(url, json={'root': 'mean', 'series': [raw, curve]})
    first = publish(mean).json()
    assert publish(mean).json() == first
    other = publish({**mean, 'formula': 'ts_mean(a, 10)'}).json()
    assert other['root'] != first['root'] and other['series'][0] == first['series'][0]
    assert len(http.get(url).json()) == 2
    assert publish({**mean, 'unit': '点'}).status_code == 422
    assert publish({**mean, 'formula': 'ts_sum(a, 10)'}).status_code == 422
    panels = [dict(id='p', title='', size='main', axis='raw', series=[first['root']], references=[])]
    board = {'id': 'b', 'name': '固定版本', 'view': {'series': deepcopy(first['series']), 'panels': panels}}
    boards = '/api/observation-workbench/boards'
    assert http.put(boards, json={'boards': [board]}).status_code == 200
    board['view']['series'][0]['name'] = '改过的输入'
    assert http.put(boards, json={'revision': 1, 'boards': [board]}).status_code == 422
    assert http.get(boards).json()['boards'][0]['view']['series'] == first['series']


def test_publish_checks_comparable_price_ratio_types(tmp_path):
    app = FastAPI()
    app.include_router(routes.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    http = TestClient(app)
    ratio = dict(id='ratio', style='line', name='小盘指数相对大盘', formula='a / b', unit='倍', inputs={
        'a': {'kind': 'index', 'field': 'close', 'symbol': '000852.SH'},
        'b': {'kind': 'index', 'field': 'close', 'symbol': '000300.SH'},
    })
    url = '/api/observation-workbench/publications'
    assert http.post(url, json={'root': 'ratio', 'series': [ratio]}).status_code == 200
    ratio['inputs']['b'] = {'kind': 'market', 'field': 'shibor_1w'}
    assert http.post(url, json={'root': 'ratio', 'series': [ratio]}).status_code == 422
