from datetime import date, datetime, time, timedelta
from itertools import product
from math import log, sqrt
from statistics import stdev
from threading import Event
from types import SimpleNamespace

import polars as pl
import pytest
from anyio import to_thread
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from app.custom.observation_workbench import funding, research, routes, service
from app.factors.dsl import CROSS_OPERATORS, OPERATORS
from app.market_time import CN_TZ
from app.tickflow.repository import KlineRepository

API = "/api/observation-workbench"
TRIN = {"kind": "market", "field": "breadth_trin"}
AD_LINE = {"kind": "market", "field": "breadth_ad_line"}


def _index(symbol):
    return {"kind": "index", "field": "close", "symbol": symbol}


def _line(curve_id, formula="a", inputs=None, unit="倍"):
    return {"id": curve_id, "name": curve_id, "style": "line", "formula": formula,
            "unit": unit, "inputs": {"a": TRIN} if inputs is None else inputs}


def _clause(left, op, right):
    return {"label": left[:24], "left": left, "op": op, "right": right}


def _condition(curve_id, clauses, inputs, match="all"):
    return {"id": curve_id, "name": curve_id, "inputs": inputs, "style": "condition",
            "match": match, "clauses": clauses}


def _client(tmp_path):
    app = FastAPI()
    repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    repo.get_index_daily_close = lambda symbol, start, end: repo.get_daily_asset("index", symbol, start, end, ["date", "close"])
    app.state.repo = repo
    app.include_router(routes.router)
    return TestClient(app)


def _history(monkeypatch, days, **fields):
    history = pl.DataFrame({"date": days, "breadth_sample_count": [10] * len(days), **fields})
    monkeypatch.setattr(service.regime_builder, "load_regime_history", lambda _: history)
    monkeypatch.setattr(service.market_breadth, "market_trading_dates", lambda _: days)
    return history


def _preview(client, curves, **dates):
    response = client.post(f"{API}/preview", json={"series": curves, **dates})
    assert response.status_code == 200, response.text
    return response.json()


def _sessions(count):
    start = date(2025, 1, 6)
    return [start + timedelta(weeks=index // 5, days=index % 5) for index in range(count)]


def test_index_preview_uses_raw_history_and_rejects_intraday_snapshot(monkeypatch, tmp_path):
    days = _sessions(4)
    _history(monkeypatch, days)
    client = _client(tmp_path)
    repo = client.app.state.repo
    repo.get_index_daily_close = KlineRepository.get_index_daily_close.__get__(repo)
    for day, close, clock in zip(days, [100.0, 103.0, 999.0, 105.0], [None, None, time(14), time(15, 30)], strict=True):
        path = tmp_path / "kline_index_daily" / f"date={day}"
        path.mkdir(parents=True)
        row = {"symbol": ["000300.SH"], "date": [day], "close": [close]}
        if clock is not None:
            row["quote_ts"] = [int(datetime.combine(day, clock, tzinfo=CN_TZ).timestamp() * 1000)]
        pl.DataFrame(row).write_parquet(path / "part.parquet")

    result = _preview(client, [_line("index", inputs={"a": _index("000300.SH")}, unit="点")], start=str(days[0]), end=str(days[-1]))
    assert result["series"][0]["values"] == [100.0, 103.0, None, 105.0]


@pytest.mark.parametrize('field, period', [(service.STOCK_MEDIAN_RETURN, 20), ('breadth_median_return_60d', 60),
                                           ('breadth_median_return_since_start', 20)])
def test_stock_median_joins_exact_endpoints_without_future_data(monkeypatch, tmp_path, field, period):
    days = _sessions(period + 2)
    _history(monkeypatch, days)
    client = _client(tmp_path)
    repo = client.app.state.repo
    repo._assert_daily_usable = lambda **_: None
    repo._enriched_glob = str(tmp_path / "kline_daily_enriched" / "**" / "*.parquet")
    repo.get_stock_return_median = KlineRepository.get_stock_return_median.__get__(repo)
    symbols = ["000001.SZ", "000002.SZ", "600001.SH", "800001.BJ"]
    for day, closes in [(days[0], [10.0, 20.0, 10.0, 1.0]), (days[period], [11.0, 24.0, None, 999.0]),
                        (days[period + 1], [30.0, 30.0, 30.0, 30.0])]:
        path = tmp_path / "kline_daily_enriched" / f"date={day}"
        path.mkdir(parents=True)
        pl.DataFrame({"date": [day] * len(symbols), "symbol": symbols, "close": closes}).write_parquet(path / "part.parquet")
    curves = [_line("median", inputs={"a": {"kind": "market", "field": field}}, unit="%")]
    full = _preview(client, curves, start=str(days[0]), end=str(days[period + 1]))["series"][0]
    cut = _preview(client, curves, start=str(days[0]), end=str(days[period]))["series"][0]
    if field.endswith('since_start'):
        assert full['values'] == [0.0] + [None] * (period - 1) + [pytest.approx(15.0), pytest.approx(200.0)]
        assert full['samples'] == [3] + [None] * (period - 1) + [2, 3]
    else:
        assert full["values"] == [None] * period + [pytest.approx(15.0), None]
        assert full["samples"] == [None] * period + [2, None]
    assert full["values"][:-1] == cut["values"]


def test_volatility_basis_and_derived_time_evidence(monkeypatch, tmp_path):
    days = _sessions(23)
    _history(monkeypatch, days)
    prices = [100 + index ** 2 / 2 for index in range(len(days))]
    frame = pl.DataFrame({'date': days, 'if_raw_close': [price * 1.02 for price in prices], 'if_days_left': [80] * len(days)})
    funding.sync(tmp_path, 'if_quarter', days, lambda *args: frame, 'fixture')
    client = _client(tmp_path)
    client.app.state.repo.get_daily_asset = lambda *_: pl.DataFrame({'date': days, 'close': prices})
    future = {'kind': 'market', 'field': 'if_next_quarter_close'}
    curves = [_line('vol', '100 * sqrt(252) * ts_std(log(a / ts_delay(a, 1)), 20)', {'a': _index('000300.SH')}, '%'),
              _line('basis', '100 * (a / ts_delay(b, 1) - 1)', {'a': future, 'b': _index('000300.SH')}, '%'),
              _line('lag', 'ts_delay(a, 1)', {'a': future}, '点'),
              _line('again', inputs={'a': {'kind': 'series', 'field': 'basis'}}, unit='%')]
    vol, basis, lag, again = _preview(client, curves)['series']
    assert vol['values'][:20] == [None] * 20
    assert vol['values'][20] == pytest.approx(100 * sqrt(252) * stdev(log(prices[pos] / prices[pos - 1]) for pos in range(1, 21)))
    assert basis['values'][1:] == pytest.approx([2.] * 22)
    assert all('source_dates' not in curve and '下一交易日' in curve['time_basis'] for curve in (basis, lag, again))


def test_rank_of_shared_series_uses_only_prior_window(monkeypatch, tmp_path):
    days = _sessions(7)
    _history(monkeypatch, days, breadth_up_pct=[2, 2, 4, 2, None, 5, 100])
    client = _client(tmp_path)
    base = _line("width", inputs={"a": {"kind": "market", "field": "breadth_up_pct"}})
    rank = _line("history", "100 * (ts_rank(a, 4) - 1) / 3", {"a": {"kind": "series", "field": "width"}})
    curves = [rank, base]
    assert _preview(client, curves)["series"][0]["values"] == [None, None, None, pytest.approx(100 / 3), None, None, None]
    short = _preview(client, curves, start=days[3].isoformat(), end=days[3].isoformat())
    assert short["series"][0]["values"] == [pytest.approx(100 / 3)]
    base["inputs"]["a"] = {"kind": "series", "field": "history"}
    assert client.post(f"{API}/preview", json={"series": curves}).status_code == 422


@pytest.mark.parametrize('period', [750, 1250])
def test_long_percentile_uses_only_the_selected_prior_window(monkeypatch, tmp_path, period):
    days = _sessions(period + 2)
    history = [2.0] * period + [2.0, 3.0]
    monkeypatch.setattr(service, 'cn_today', lambda: days[-1])
    _history(monkeypatch, days, breadth_up_pct=history)
    client = _client(tmp_path)
    curve = _line('rank', f'100 * (ts_rank(a, {period + 1}) - 1) / {period}',
                  {'a': {'kind': 'market', 'field': 'breadth_up_pct'}}, '分位')
    full = _preview(client, [curve], start=str(days[-3]), end=str(days[-1]))['series'][0]
    cut = _preview(client, [curve], start=str(days[-3]), end=str(days[-2]))['series'][0]
    assert full['values'] == [None, 50.0, 100.0]
    assert full['values'][:-1] == cut['values']


def test_event_study_counts_runs_missing_overlap_and_unfinished():
    result = research.event_study(list(range(9)), [1, 0, 1, 0, 1, 1, None, 0, 1], [100, 100, 100, 90, 115, 110, 120, 100, 98], 3)
    assert [case["status"] for case in result["cases"]] == ["起点未知", "已完成", "窗口重叠", "观察中"]
    assert result["events"] == {"count": 1, "up": 1, "worst": pytest.approx(-10), "median": pytest.approx(10)}
    assert result["baseline"]["count"] == 6


def test_ai_compose_only_accepts_catalog_objects_without_formulas(monkeypatch, tmp_path):
    client = _client(tmp_path)
    monkeypatch.setattr(routes.ai_provider, 'ai_configured', lambda: True)
    monkeypatch.setattr(service.regime_builder, 'index_observation_choices', lambda repo: {'indices': []})
    output = '{"intent":"trend","sources":["market:breadth_up_pct"]}'

    async def model(*args):
        return output

    monkeypatch.setattr(routes.ai_draft, '_request_model', model)
    response = client.post(f'{API}/ai/compose', json={'prompt': '看上涨占比的走势'})
    assert response.status_code == 200, response.text
    assert response.json()['sources'] == [{'kind': 'market', 'field': 'breadth_up_pct'}]
    for output in ('{"intent":"trend","sources":["market:fake"]}',
                   '{"intent":"trend","sources":["market:breadth_up_pct"],"formula":"a"}'):
        assert client.post(f'{API}/ai/compose', json={'prompt': '看上涨占比'}).status_code == 422


def test_events_endpoint_returns_sensitivity_for_a_percentile_threshold(monkeypatch, tmp_path):
    days = _sessions(8)
    _history(monkeypatch, days, breadth_up_pct=[0, 20, 85, 95, 88, 20, 95, 0])
    client = _client(tmp_path)
    client.app.state.repo.get_daily_asset = lambda *_: pl.DataFrame({"date": days, "close": [100, 100, 101, 102, 105, 108, 109, 112]})
    rank = _line("position", inputs={"a": {"kind": "market", "field": "breadth_up_pct"}}, unit="分位")
    rule = _condition("high", [_clause("a", ">=", 90)], {"a": {"kind": "series", "field": "position"}})
    response = client.post(f"{API}/events", json={"preview": {"series": [rank, rule]}, "condition": "high", "horizon": 1})
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["events"]["count"] == 2
    assert [(item["threshold"], item["events"]["count"]) for item in result["sensitivity"]] == [(80, 2), (100, 0)]
    assert len(result["subperiods"]) == 2


def test_events_endpoint_and_historical_interpretation(monkeypatch, tmp_path):
    days = _sessions(6)
    _history(monkeypatch, days, breadth_up_pct=[20, 80, 90, 20, None, 99])
    client = _client(tmp_path)
    client.app.state.repo.get_daily_asset = lambda *_: pl.DataFrame({"date": days, "close": [100, 100, 90, 120, 101, 200]})
    base = _line("width", inputs={"a": {"kind": "market", "field": "breadth_up_pct"}}, unit="%")
    rule = _condition("high", [_clause("a", ">", 70)], {"a": {"kind": "series", "field": "width"}})
    preview = {"series": [base, rule], "end": str(days[3])}
    response = client.post(f"{API}/events", json={"preview": preview, "condition": "high", "horizon": 2})
    assert response.status_code == 200, response.text
    assert response.json()["events"]["median"] == pytest.approx(20)
    monkeypatch.setattr(research.ai_provider, "ai_configured", lambda: False)
    body = {"preview": preview, "day": str(days[1]), "selected": ["width"], "question": "当天怎样"}
    report = client.post(f"{API}/ai/interpret", json=body).json()
    assert list(report["facts"]) == ["width"]
    assert report["facts"]["width"]["values"] == [20, 80] and report["status"] == "事实摘要"
    monkeypatch.setattr(research.ai_provider, "ai_configured", lambda: True)

    async def fake_model(*args, **kwargs):
        return '{"findings":[{"topic":"证据","text":"上涨广度增强","evidence":["absent"]}]}'

    monkeypatch.setattr(research.ai_provider, "generate_ai_text", fake_model)
    assert not client.post(f"{API}/ai/interpret", json=body).json()["findings"]


def test_ai_evidence_uses_only_prior_sessions_and_rejects_missing_value_citations(monkeypatch, tmp_path):
    days = _sessions(130)
    _history(monkeypatch, days, breadth_up_pct=list(range(130)),
             breadth_limit_down_pct=[3] * 124 + [None] * 6)
    client = _client(tmp_path)
    base = _line('width', inputs={'a': {'kind': 'market', 'field': 'breadth_up_pct'}}, unit='%')
    missing = _line('limit', inputs={'a': {'kind': 'market', 'field': 'breadth_limit_down_pct'}}, unit='%')

    async def model(*args, **kwargs):
        return '{"assessment":"偏强","findings":[{"topic":"证据","text":"没有跌停压力","evidence":["limit"]}]}'

    monkeypatch.setattr(research.ai_provider, 'ai_configured', lambda: True)
    monkeypatch.setattr(research.ai_provider, 'generate_ai_text', model)
    body = {'preview': {'series': [base, missing], 'days': 60}, 'day': str(days[124]),
            'selected': ['width', 'limit'], 'question': '当天怎样'}
    report = client.post(f'{API}/ai/interpret', json=body).json()
    fact = report['facts']['width']
    assert (fact['percentile'], fact['history_low'], fact['history_high'], fact['change_5']) == (100, 4, 123, 5)
    assert report['facts']['limit']['lag_sessions'] == 1 and report['facts']['limit']['status'] == 'missing'
    assert report['assessment'] == '等待确认' and report['findings'] == []


def test_preview_keeps_session_gaps_and_reuses_asset_reads(monkeypatch, tmp_path):
    days = _sessions(8)
    reads, history_reads = [], []
    monkeypatch.setattr(service.market_breadth, "market_trading_dates", lambda _: days)

    def history(data_dir):
        history_reads.append(data_dir)
        return pl.DataFrame()

    monkeypatch.setattr(service.regime_builder, "load_regime_history", history)
    client = _client(tmp_path)

    def daily(kind, symbol, start, end, columns):
        reads.append((kind, symbol, start, end, columns))
        return pl.DataFrame({"date": days, "close": [10, 12, 14, 20, None, 24, 26, 30]}).filter(
            pl.col("date").is_between(start, end) & pl.col("close").is_not_null(),
        )

    client.app.state.repo.get_daily_asset = daily
    target, other = _index("HSI.HK"), _index("399283.SZ")
    curves = [_line("delta", "ts_delta(a, 2)", {"a": target}),
              _line("ratio", "a / b", {"a": target, "b": other})]
    shortened = _preview(client, curves, start=days[3].isoformat(), end=days[-1].isoformat())
    assert shortened["dates"] == [day.isoformat() for day in days[3:]]
    assert shortened["series"][0]["warmup_bars"] == 3
    assert shortened["series"][0]["values"] == [8, None, 4, None, 6]
    assert shortened["series"][1]["values"] == [1, None, 1, 1, 1]
    assert reads == [("index", item["symbol"], days[0], days[-1], ["date", "close"]) for item in (target, other)]
    assert history_reads == [tmp_path]
    full = _preview(client, curves, end=days[-1].isoformat())
    assert shortened["series"][0]["values"] == full["series"][0]["values"][3:]


def test_catalog_only_lists_continuous_metrics_and_supported_functions(tmp_path):
    client = _client(tmp_path)
    client.app.state.repo.get_instruments_asset = lambda kind: pl.DataFrame({"symbol": ["HSI.HK"], "name": ["恒指"]})
    data = client.get(f"{API}/catalog").json()
    assert set(data) == {"metrics", "indices", "functions", "fund_disclosure_sources"}
    assert {item["id"] for item in data["metrics"]} == service.MARKET_FIELDS - {"breadth_trin", "breadth_ad_line", "breadth_net_advances_20d"}
    assert {item["name"] for item in data["functions"]} == OPERATORS.keys() - CROSS_OPERATORS
    assert {"name": "ts_mean", "parameters": ["x", "n"]} in data["functions"]
    assert {"symbol": "HSI.HK", "name": "恒指"} in data["indices"]


def test_chart_recipes_keep_relative_return_and_percentage_points_distinct(monkeypatch, tmp_path):
    days = _sessions(4)
    _history(monkeypatch, days, breadth_above_ma20_pct=[25.0, 26.0, 30.0, 28.0])
    client = _client(tmp_path)
    prices = {"000685.SH": [100, 105, 132, 120], "000300.SH": [200, 200, 220, 200]}
    client.app.state.repo.get_daily_asset = lambda kind, symbol, start, end, columns: pl.DataFrame({
        "date": days, "close": prices[symbol],
    })
    relative = _line("relative", "100 * ((a / b) / ts_delay(a / b, 2) - 1)",
                     {"a": _index("000685.SH"), "b": _index("000300.SH")}, "%")
    delta = _line("delta", "ts_delta(a, 2)",
                  {"a": {"kind": "market", "field": "breadth_above_ma20_pct"}}, "百分点")
    result = _preview(client, [relative, delta], end=days[-1].isoformat())
    assert result["series"][0]["values"][2:] == pytest.approx([20.0, 100 * (0.6 / 0.525 - 1)])
    assert result["series"][1]["values"] == [None, None, 5.0, 2.0]


def test_check_without_repository_returns_formula_errors_and_offsets():
    app = FastAPI()
    app.include_router(routes.router)
    response = TestClient(app).post(f"{API}/check", json={"inputs": ["a"], "formulas": [
        "ts_mean(a, 5)", "a + zz", "a + ts_delay(a, -1)", "a + )", "rank(a)", f"ts_delay(a, {'9' * 320})",
    ]})
    assert response.status_code == 200
    valid, *invalid = response.json()["formulas"]
    assert valid == {"ok": True, "errors": [], "warmup_bars": 6}
    assert all(not item["ok"] for item in invalid)
    errors = [item["errors"][0] for item in invalid]
    # Tivelo tokenizer points directly at the out-of-range numeric literal.
    assert [(item["code"], item["offset"]) for item in errors] == [
        ("E001", 4), ("E005", 4), ("E014", 4), ("E009", 0), ("E004", 12),
    ]


def test_bad_formula_and_failed_source_do_not_hide_other_series(monkeypatch, tmp_path):
    days = _sessions(3)
    _history(monkeypatch, days, breadth_sample_count=[10, 10, None], breadth_trin=[1., 1.25, 1.5],
             breadth_limit_down_sample_count=[5, 5, None])
    reads = []
    client = _client(tmp_path)

    def unavailable(kind, symbol, *_):
        reads.append((kind, symbol))
        raise OSError("unavailable")

    client.app.state.repo.get_daily_asset = unavailable
    unavailable_inputs = {"a": _index("000300.SH")}
    output = _preview(client, [
        _condition("bad", [_clause("a", ">", "a + zz")], {"a": TRIN}),
        _line("scoped-rank", "rank(a)", {"a": AD_LINE}),
        _line("asset", inputs=unavailable_inputs), _line("asset2", inputs=unavailable_inputs),
        _line("healthy"), _line("missing", inputs={"a": {"kind": "market", "field": "breadth_median_return_pct"}}),
    ])
    bad, rank, asset, asset2, healthy, missing = output["series"]
    assert bad["status"] == "error"
    assert bad["errors"] == [{"where": "clauses.0.right", "code": "E001", "offset": 4,
                               "message": "子条件 1 右侧：未知输入: zz"}]
    assert rank["errors"][0]["code"] == "E009"
    assert asset["status"] == asset2["status"] == "error"
    assert reads == [("index", "000300.SH")]
    assert healthy["values"] == [1., 1.25, None]
    assert missing["status"] == "empty" and missing["needs_recompute"]
    assert output["market_confirmation"] == {"date": days[1].isoformat(), "samples": 10, "limit_down_samples": 5}
    assert "market_readings" not in output and "steps" not in healthy


def test_condition_truth_tables_and_clause_values(monkeypatch, tmp_path):
    pairs = list(product((1, 0, None), repeat=2))
    first, second = map(list, zip(*pairs, strict=True))
    _history(monkeypatch, _sessions(9), breadth_trin=first, breadth_up_pct=second)
    inputs = {"a": TRIN, "b": {"kind": "market", "field": "breadth_up_pct"}}
    clauses = [_clause("a", ">", 0), _clause("b + 1", ">", "b * 0 + 1")]
    all_result, any_result = _preview(_client(tmp_path), [
        _condition("all", clauses, inputs), _condition("any", clauses, inputs, match="any"),
    ])["series"]
    assert all_result["values"] == [1, 0, None, 0, 0, 0, None, 0, None]
    assert any_result["values"] == [1, 1, 1, 1, 0, None, 1, None, None]
    assert all_result["clauses"] == any_result["clauses"] == [
        {"left": first, "right": 0, "result": first},
        {"left": [2, 1, None] * 3, "right": [1, 1, None] * 3, "result": second},
    ]


def test_ad_line_restarts_nested_windows_after_segment_break(monkeypatch, tmp_path):
    days = _sessions(8)
    _history(monkeypatch, days, breadth_ad_line=[10, 12, 14, None, 1, 3, 5, 7],
             breadth_segment_start=[True, False, False, None, True, False, False, False])
    output = _preview(_client(tmp_path), [
        _line("delta", "ts_delta(a, 2)", {"a": AD_LINE}),
        _line("nested", "ts_mean(ts_delta(a, 2), 2)", {"a": AD_LINE}),
    ])
    assert output["market_segment_starts"] == [days[0].isoformat(), days[4].isoformat()]
    assert output["series"][0]["values"] == [None, None, 4, None, None, None, 4, 4]
    assert output["series"][1]["values"] == [None, None, None, None, None, None, None, 4]


def _timing_templates(target_symbol, benchmark_symbol):
    width = {"kind": "market", "field": "breadth_above_ma20_pct"}
    net = {"kind": "market", "field": "breadth_net_advances_norm20_pct"}
    target, benchmark = _index(target_symbol), _index(benchmark_symbol)
    panic = "(w <= 15) and (n <= -10)"
    return [
        _condition("breadth_panic", [_clause("w", "<=", 15), _clause("n", "<=", -10)], {"w": width, "n": net}),
        _condition("breadth_tech_top_warning", [_clause("c / ts_max(c, 60)", ">=", .98), _clause("n", "<", -5)],
                   {"c": target, "n": net}),
        _condition("breadth_tech_weak_trend", [
            _clause("c - ts_mean(c, 20)", "<", 0), _clause("ts_delay(c - ts_mean(c, 20), 1)", "<", 0),
            _clause("100 * ((c / b) / ts_delay(c / b, 20) - 1)", "<", 0),
        ], {"c": target, "b": benchmark}),
        _condition("breadth_tech_repair", [
            _clause(panic, "==", 0), _clause(f"ts_max(ts_delay({panic}, 1), 10)", "==", 1),
            _clause("ts_delta(w, 5)", ">=", 5), _clause("c - ts_mean(c, 10)", ">", 0),
            _clause("ts_delay(c - ts_mean(c, 10), 1)", ">", 0),
        ], {"w": width, "n": net, "c": target}),
    ]


def test_condition_templates_match_legacy_when_inputs_are_complete(monkeypatch, tmp_path):
    days = _sessions(125)
    width = [28] * 70 + [12] * 20 + [55] * 35
    net = [-8] * 70 + [-15] * 20 + [8] * 35
    trend = [200 + index * .27 for index in range(70)] + [213 - index * 1.1 for index in range(20)]
    trend += [191 + index * 2.1 for index in range(35)]
    target, benchmark = "000685.SH", "000300.SH"
    client = _client(tmp_path)
    frames = {target: pl.DataFrame({"date": days, "close": trend}),
              benchmark: pl.DataFrame({"date": days, "close": [398.5 + index * .1 for index in range(len(days))]})}
    client.app.state.repo.get_daily_asset = lambda kind, symbol, *_: frames[symbol]
    for with_gap in (False, True):
        if with_gap:
            frames[benchmark] = frames[benchmark].filter(pl.col("date") != days[75])
        history = _history(monkeypatch, days, breadth_above_ma20_pct=width, breadth_net_advances_norm20_pct=net)
        observations = service.market_breadth.index_observations(days, frames[target], frames[benchmark])
        legacy = service.market_breadth._with_timing_signals(history.join(observations, on="date"), days).slice(60)
        result = _preview(client, _timing_templates(target, benchmark), start=days[60].isoformat(), end=days[-1].isoformat())
        for curve in result["series"]:
            assert curve["status"] == "ok"
            expected = legacy[curve["id"]].to_list()
            differences = [index + 60 for index, (old, new) in enumerate(zip(expected, curve["values"], strict=True)) if old != new]
            if with_gap and curve["id"] == "breadth_tech_weak_trend":
                assert differences and all(75 <= index <= 95 and expected[index - 60] is None for index in differences)
            else:
                assert not differences
                assert 1 in expected


@pytest.mark.parametrize("curves", [
    [_line(f"curve-{index}") for index in range(13)],
    [_line("inputs", inputs={f"a{index}": TRIN for index in range(7)})],
    [_line(f"curve-{index}", inputs={"a": _index(f"{index:06}.SH"), "b": _index(f"{index:06}.SZ")})
     for index in range(7)],
    [_condition("clauses", [_clause("a", ">", 0)] * 7, {"a": TRIN})],
    [_line("warmup", "ts_delay(ts_delay(a, 512), 8)")],
    [_line("legacy", inputs={"a": {"kind": "market", "field": "breadth_panic"}})],
    [_line("reserved", inputs={"ts_mean": TRIN})],
])
def test_preview_rejects_limits_before_loading_history(monkeypatch, tmp_path, curves):
    monkeypatch.setattr(service.regime_builder, "load_regime_history", lambda _: pytest.fail("accepted invalid request"))
    assert _client(tmp_path).post(f"{API}/preview", json={"series": curves}).status_code == 422


def test_empty_history_preserves_series_status(monkeypatch, tmp_path):
    _history(monkeypatch, [])
    client = _client(tmp_path)
    assert _preview(client, []) == {"dates": [], "series": []}
    assert _preview(client, [_line("empty")]) == {
        "dates": [], "series": [{"id": "empty", "status": "empty", "values": [], "warmup_bars": 1}],
    }


def _board(*curves, axis="raw"):
    panels = [{"id": "panel", "title": "", "axis": axis, "size": "main", "references": [],
               "series": [curve["id"] for curve in curves]}] if curves else []
    return {"id": "mine", "name": "我的观察", "view": {"series": list(curves), "panels": panels}}


def test_board_revision_restarts_when_v1_is_replaced(tmp_path):
    client = _client(tmp_path)
    url = f"{API}/boards"
    assert client.get(url).json() == {"schema_version": 3, "revision": 0, "boards": []}
    path = tmp_path / "user_data" / "observation_workbench.json"
    backup = path.with_suffix(".v1.bak.json")
    legacy = b'{"schema_version":1,"revision":5,"boards":[{"id":"old","view":{"lines":[]}}]}\r\n'
    path.parent.mkdir()
    path.write_bytes(legacy)
    assert client.get(url).json() == {"schema_version": 3, "revision": 0, "boards": []}
    assert path.read_bytes() == legacy and not backup.exists()
    body = {"schema_version": 3, "revision": 0, "boards": [_board(_line("trin"))]}
    assert client.put(url, json={**body, "revision": 4}).status_code == 409
    assert not backup.exists()
    saved = client.put(url, json=body)
    assert saved.status_code == 200
    assert client.get(url).json() == saved.json()
    assert saved.json()["revision"] == 1 and saved.json()["boards"][0]["id"] == "mine"
    assert client.put(url, json=body).status_code == 409
    assert not backup.exists()
    assert path.read_bytes() == legacy
    path = path.with_name('observation_research_boards.json')
    path.write_text('{"schema_version":4}', encoding="utf-8")
    assert client.put(url, json=saved.json()).status_code == 409
    assert path.read_text(encoding="utf-8") == '{"schema_version":4}'


def test_board_enforces_panel_membership_units_and_condition_limit(tmp_path):
    client = _client(tmp_path)
    url = f"{API}/boards"
    left, right = _line("left"), _line("right", unit="%")
    assert client.put(url, json={"boards": [_board(left, right)]}).status_code == 422
    board = _board(left, right, axis="base100")
    board["view"]["panels"][0]["series"] = ["left", "left"]
    assert client.put(url, json={"boards": [board]}).status_code == 422
    curves = [_condition(f"condition-{index}", [_clause("a", ">", 0)], {"a": TRIN}) for index in range(3)]
    assert client.put(url, json={"boards": [_board(*curves)]}).status_code == 422
    assert client.put(url, json={"boards": [_board(left, right, *curves[:2], axis="base100")]}).status_code == 200


def test_saved_board_round_trips_drag_order_and_groups(tmp_path):
    client = _client(tmp_path)
    board = _board(_line('left'), _line('right'))
    first = board['view']['panels'][0]
    board['view']['panels'] = [
        {**first, 'id': 'right-panel', 'series': ['right'], 'group': '资金'},
        {**first, 'id': 'left-panel', 'series': ['left'], 'group': '参与面'},
    ]
    url = f'{API}/boards'
    assert client.put(url, json={'boards': [board]}).status_code == 200
    panels = client.get(url).json()['boards'][0]['view']['panels']
    assert [(panel['id'], panel['group']) for panel in panels] == [('right-panel', '资金'), ('left-panel', '参与面')]


def test_failed_write_preserves_original(tmp_path, monkeypatch):
    path = tmp_path / "user_data" / "observation_research_boards.json"
    legacy = b'{"schema_version":3,"revision":0,"boards":[]}'
    path.parent.mkdir()
    path.write_bytes(legacy)

    def cannot_write(*_):
        raise PermissionError

    monkeypatch.setattr(routes, "atomic_write_text", cannot_write)
    assert _client(tmp_path).put(f"{API}/boards", json={"revision": 0, "boards": []}).status_code == 503
    assert path.read_bytes() == legacy


@pytest.mark.asyncio
async def test_disconnect_stops_preview_before_next_source(monkeypatch, tmp_path):
    started = Event()
    disconnected = Event()
    monkeypatch.setattr(routes, "Event", lambda: disconnected)
    repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    days = _sessions(1)
    _history(monkeypatch, days)

    def read(symbol, *_):
        assert symbol == "000300.SH"
        started.set()
        assert disconnected.wait(2)
        return pl.DataFrame({"date": days, "close": [100]})

    repo.get_index_daily_close = read
    app = FastAPI()
    app.state.repo = repo

    async def receive():
        assert await to_thread.run_sync(started.wait, 2)
        return {"type": "http.disconnect"}

    request = Request({"type": "http", "app": app}, receive)
    response = await routes.preview(request, service.Preview.model_validate({"series": [
        _line("first", inputs={"a": _index("000300.SH")}), _line("second", inputs={"a": _index("000905.SH")}),
    ]}))
    assert response.status_code == 499
