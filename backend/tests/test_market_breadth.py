from datetime import date, datetime, timedelta
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import regime
from app.backtest.regime_alignment import build_regime_filter_mask
from app.backtest.strategy import StrategyBacktestService
from app.market_time import CN_TZ
from app.services import market_breadth, regime_builder
from app.services.daily_readiness import ready_stock_dates
from app.services.market_breadth import aggregate_daily, index_observations, with_breadth_history


def test_market_breadth_uses_traded_shanghai_shenzhen_stocks():
    day = date(2026, 5, 15)
    result = aggregate_daily(pl.DataFrame({
        "date": [day] * 7,
        "symbol": ["689009.SH", "302132.SZ", "300001.SZ", "688001.SH", "000002.SZ", "920001.BJ", "920002.BJ"],
        "change_pct": [.03, .02, -.05, 0., 0., -.03, .03],
        "volume": [100., 300., 400., 100., 0., 100., 100.],
        "close": [11., 12., 9., 10., 10., 11., 11.],
        "ma20": [10., None, 10., 10., 10., 10., 10.],
    })).row(0, named=True)
    assert result["breadth_sample_count"] == 4
    assert result["breadth_net_advances"] == 1
    assert result["breadth_up_pct"] == 50
    assert result["breadth_above_ma20_pct"] == pytest.approx(100 / 3)
    assert result["breadth_trin"] == 2


def test_close_equal_to_ma20_ignores_float_roundoff():
    frame = pl.DataFrame({
        "date": [date(2026, 11, 11)], "symbol": ["603681.SH"], "change_pct": [.01],
        "volume": [100.], "close": [15.58], "ma20": [15.58 - 2e-15],
    })
    assert aggregate_daily(frame)["breadth_above_ma20_pct"].item() == 0


def test_median_return_and_limit_down_share_use_their_own_samples():
    day = date(2026, 5, 15)
    frame = pl.DataFrame({
        "date": [day] * 8,
        "symbol": ["600001.SH", "300001.SZ", "000001.SZ", "688001.SH", "600002.SH", "600003.SH",
                   "600004.SH", "920001.BJ"],
        "change_pct": [-.05, -.1999, 0., .3, -.1, float("nan"), .01, -.3],
        "volume": [100., 100., 100., 100., 0., 100., 100., 100.],
        "close": [4.75, 4.005, 5., 6.5, 4.5, 5., 6., 3.5],
        "raw_close": [9.5, 8.01, 10., 13., 9., float("inf"), 0., 7.],
        "limit_down_price": [9.505, 8.005, 9.005, None, 9.005, 9.005, 9.005, 7.005],
    })
    row = aggregate_daily(frame).row(0, named=True)
    assert row["breadth_sample_count"] == 5
    assert row["breadth_median_return_pct"] == 0
    assert row["breadth_limit_down_sample_count"] == 3
    assert row["breadth_limit_down_pct"] == pytest.approx(100 / 3)

    no_hits = aggregate_daily(frame.slice(1, 2)).row(0, named=True)
    assert no_hits["breadth_median_return_pct"] == pytest.approx(-9.995)
    assert no_hits["breadth_limit_down_pct"] == 0
    for missing in (frame.drop("limit_down_price"), frame.drop("raw_close"), frame.slice(3, 1)):
        row = aggregate_daily(missing).row(0, named=True)
        assert row["breadth_limit_down_sample_count"] is None
        assert row["breadth_limit_down_pct"] is None


def test_turnover_concentration_counts_traded_rows_without_prior_close():
    day = date(2026, 5, 15)
    frame = pl.DataFrame({
        "date": [day] * 24,
        "symbol": [f"600{offset:03}.SH" for offset in range(24)],
        "change_pct": [.01] * 22 + [None, None],
        "volume": [100.] * 23 + [0.],
        "amount": [float(amount) for amount in range(1, 24)] + [0.],
    })
    assert aggregate_daily(frame)["breadth_top20_amount_pct"].item() == pytest.approx(100 * (276 - 6) / 276)
    incomplete = frame.with_columns(pl.when(pl.col("amount") == 23).then(None).otherwise(pl.col("amount")).alias("amount"))
    assert aggregate_daily(incomplete)["breadth_top20_amount_pct"].item() is None
    assert aggregate_daily(frame.head(19))["breadth_top20_amount_pct"].item() is None


def test_tengluo_uses_trading_dates_and_restarts_after_gap():
    days = [date(2026, 1, 5) + timedelta(days=offset) for offset in range(35)]
    trading = [day for day in days if day.weekday() < 5]
    gap = trading[21]
    observed = [day for day in trading if day != gap]
    history = with_breadth_history(
        pl.DataFrame({
            "date": observed, "breadth_net_advances": [2] * len(observed),
            "breadth_sample_count": [100] * 19 + [200] * (len(observed) - 19),
        }), trading,
    )
    assert history["breadth_ad_line"][19:22].to_list() == [40, 42, 2]
    assert history["breadth_net_advances_20d"][18:22].to_list() == [None, 40, 40, None]
    assert history["breadth_net_advances_norm20_pct"][19] == pytest.approx(100 * 40 / 2100)
    assert history["breadth_net_advances_norm20_pct"][21] is None


def test_timing_uses_only_known_data_and_resets_panic_after_gap():
    days = [date(2026, 1, 1) + timedelta(days=offset) for offset in range(80)]
    closes = [100. + offset for offset in range(63)] + [100.] * 7 + [130.] * 10
    index = index_observations(days, pl.DataFrame({"date": days, "close": closes}),
                               pl.DataFrame({"date": days, "close": [100.] * 80}))
    assert index["breadth_tech_relative_20d_pct"][20] == pytest.approx(20.)
    frame = index.with_columns(
        pl.lit(100).alias("breadth_sample_count"), pl.lit(-15).alias("breadth_net_advances"),
        pl.Series("breadth_above_ma20_pct", [30.] * 68 + [10.] * 2 + [30.] * 10),
    )
    result = with_breadth_history(frame, days)
    assert result["breadth_tech_top_warning"][62] == 1
    assert result["breadth_tech_weak_trend"][62:65].to_list() == [0, 0, 1]
    assert result["breadth_panic"][67:71].to_list() == [0, 1, 1, 0]
    assert result["breadth_tech_repair"][70:76].to_list() == [0, 0, 0, 1, 1, 0]
    assert with_breadth_history(frame.head(74), days[:74]).row(-1) == result.row(73)
    gap = frame.filter(pl.col("date") != days[70])
    assert with_breadth_history(gap, days).filter(pl.col("date") == days[71])["breadth_tech_repair"].item() is None


def test_missing_benchmark_preserves_market_panic_but_not_weak_trend():
    days = [date(2026, 1, 1) + timedelta(days=offset) for offset in range(31)]
    frame = index_observations(days, pl.DataFrame({"date": days, "close": [100.] * 31}), pl.DataFrame())
    result = with_breadth_history(frame.with_columns(
        pl.lit(100).alias("breadth_sample_count"), pl.lit(-15).alias("breadth_net_advances"),
        pl.lit(10.).alias("breadth_above_ma20_pct"),
    ), days).row(-1, named=True)
    assert result["breadth_tech_relative_20d_pct"] is None
    assert result["breadth_tech_weak_trend"] is None
    assert result["breadth_panic"] == 1


def test_regime_batch_recovers_prior_bar_after_long_suspension(tmp_path):
    resumed = date(2026, 5, 15)
    previous = [date(2026, 1, 1) + timedelta(days=offset) for offset in range(19)]
    for day in [*previous, resumed]:
        partition = tmp_path / f"date={day}"
        partition.mkdir()
        pl.DataFrame({
            "date": [day], "symbol": ["002731.SZ"], "close": [11. if day == resumed else 10.],
            "consecutive_limit_ups": [0],
        }).write_parquet(partition / "part.parquet")
    result = regime_builder._compute_batch(None, tmp_path, None, None, resumed, resumed, 40)
    assert result["change_pct"].item() == pytest.approx(.1)
    assert result["ma20"].item() == pytest.approx(10.05)


def test_regime_disk_batch_calculates_limit_without_custom_signal(tmp_path, monkeypatch):
    previous, day = date(2026, 5, 14), date(2026, 5, 15)
    for trade_date, price in ((previous, 10.), (day, 9.5)):
        partition = tmp_path / f"date={trade_date}"
        partition.mkdir()
        pl.DataFrame({
            "date": [trade_date], "symbol": ["600001.SH"], "close": [price / 2], "raw_close": [price],
            "volume": [100.], "consecutive_limit_ups": [0],
        }).write_parquet(partition / "part.parquet")
    from app.indicators import pipeline

    monkeypatch.setattr(pipeline, "_get_custom_signal_exprs", dict)
    instruments = pl.DataFrame({"symbol": ["600001.SH"], "name": ["*ST甲"]})
    result = regime_builder._compute_batch(None, tmp_path, instruments, None, day, day, 40)
    metrics = aggregate_daily(result).row(0, named=True)
    assert metrics["breadth_median_return_pct"] == pytest.approx(-5)
    assert metrics["breadth_limit_down_pct"] == 100
    assert metrics["breadth_limit_down_count"] == 1
    assert metrics["breadth_limit_up_count"] == 0


@pytest.mark.parametrize("entry_fill, expected", [("open_t+1", [True, False]), ("close_t", [False, True])])
def test_breadth_uses_market_axis_when_candidate_skips_session(entry_fill, expected):
    friday = date(2026, 5, 15)
    monday, tuesday, wednesday = (date(2026, 5, day) for day in (18, 19, 20))
    rows = {
        friday: {"breadth_sample_count": 100, "breadth_trin": 1.2},
        monday: {"breadth_sample_count": 100, "breadth_trin": .8},
        tuesday: {"breadth_sample_count": 100, "breadth_trin": .7},
        wednesday: {"breadth_sample_count": 100, "breadth_trin": 1.3},
    }
    conditions = {"market_conditions": [{"metric_id": "breadth_trin", "op": "<=", "threshold": 1}]}
    mask = build_regime_filter_mask(
        (str(monday), str(wednesday)), conditions, rows,
        market_dates=[friday, monday, tuesday, wednesday], entry_fill=entry_fill,
    )
    assert mask.tolist() == expected


def test_breadth_gap_is_distinct_from_undefined_trin():
    friday, monday = date(2026, 5, 15), date(2026, 5, 18)
    kwargs = {"market_dates": [friday, monday], "required_start": monday}
    conditions = {"market_conditions": [{"metric_id": "breadth_trin", "op": "<=", "threshold": 1}]}
    labels = (str(friday), str(monday))
    mask = build_regime_filter_mask(labels, conditions, {friday: {"breadth_sample_count": 100}}, **kwargs)
    assert mask.tolist() == [True, False]
    with pytest.raises(ValueError, match=str(friday)):
        build_regime_filter_mask(labels, conditions, {}, **kwargs)


def test_breadth_only_publishes_ready_partitions(tmp_path):
    day = date(2026, 5, 15)
    daily = tmp_path / "kline_daily" / f"date={day}"
    enriched = tmp_path / "kline_daily_enriched" / f"date={day}"
    daily.mkdir(parents=True)
    enriched.mkdir(parents=True)
    bars = pl.DataFrame({"symbol": ["600001.SH", "000001.SZ"], "close": [10., 12.]})
    bars.write_parquet(daily / "part.parquet")
    bars.head(1).write_parquet(enriched / "part.parquet")
    assert ready_stock_dates(tmp_path, [day]) == []
    bars.write_parquet(enriched / "part.parquet")
    assert ready_stock_dates(tmp_path, [day]) == [day]


def test_regime_api_and_filter_share_metric_definitions(tmp_path, monkeypatch):
    day = date(2026, 5, 15)
    metric = market_breadth.MarketMetric("breadth_example", "测试指标", "%", "测试", ">=")
    monkeypatch.setattr(market_breadth, "METRICS", (*market_breadth.METRICS, metric))
    monkeypatch.setitem(market_breadth._FILTER_METRICS, metric.id, metric.op)
    monkeypatch.setattr(regime, "METRICS", market_breadth.METRICS)
    app = FastAPI()
    app.include_router(regime.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    client = TestClient(app)
    regime_builder.upsert_regime_history(tmp_path, pl.DataFrame({"date": [day], "state": ["range"]}))
    assert "market_metrics" not in client.get("/api/regime/history").json()["rows"][0]
    regime_builder.upsert_regime_history(tmp_path, pl.DataFrame({
        "date": [day], "state": ["range"], "breadth_sample_count": [100], "breadth_example": [55.],
    }))
    assert client.get("/api/regime/metrics").json()["metrics"][-1]["id"] == metric.id
    row = client.get("/api/regime/history").json()["rows"][0]
    assert row["market_metrics"][metric.id] == 55.
    mask = build_regime_filter_mask(
        (str(day),), {"market_conditions": [{"metric_id": metric.id, "op": ">=", "threshold": 54}]},
        {day: {**row, **row["market_metrics"]}}, market_dates=[day], entry_fill="open_t+1",
    )
    assert mask.tolist() == [True]


def test_observation_metrics_api_keeps_old_history_readable(tmp_path):
    day = date(2026, 5, 15)
    app = FastAPI()
    app.include_router(regime.router)
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path))
    client = TestClient(app)
    metric_ids = {"breadth_median_return_pct", "breadth_limit_down_pct"}
    definitions = {metric["id"]: metric for metric in client.get("/api/regime/metrics").json()["metrics"]}
    assert all(definitions[metric_id]["unit"] == "%" and definitions[metric_id]["op"] is None
               for metric_id in metric_ids)
    regime_builder.upsert_regime_history(tmp_path, pl.DataFrame({
        "date": [day - timedelta(days=1)], "state": ["range"], "breadth_sample_count": [1],
    }))
    old_row = client.get("/api/regime/history").json()["rows"][0]
    assert all(old_row["market_metrics"][metric_id] is None for metric_id in metric_ids)
    metrics = aggregate_daily(pl.DataFrame({
        "date": [day], "symbol": ["600001.SH"], "change_pct": [-.05], "volume": [100.],
        "raw_close": [9.5], "limit_down_price": [9.505],
    }))
    regime_builder.upsert_regime_history(tmp_path, metrics.with_columns(pl.lit("range").alias("state")))
    row = client.get("/api/regime/history").json()["rows"][-1]
    assert row["market_metrics"]["breadth_median_return_pct"] == -5
    assert row["market_metrics"]["breadth_limit_down_pct"] == 100
    assert row["breadth_limit_down_sample_count"] == 1


def test_index_observation_and_backtest_share_selected_pair(tmp_path):
    start = date(2026, 1, 5)
    days = [start + timedelta(days=offset) for offset in range(35)
            if (start + timedelta(days=offset)).weekday() < 5]
    for day in days:
        partition = tmp_path / "kline_index_daily" / f"date={day}"
        partition.mkdir(parents=True)
        (partition / "part.parquet").touch()
    regime_builder.upsert_regime_history(tmp_path, pl.DataFrame({
        "date": days, "state": ["range"] * len(days), "breadth_sample_count": [100] * len(days),
        "breadth_tech_relative_20d_pct": [55.] * len(days),
    }))
    prices = {
        "000001.SH": [100.] * 22 + [120., 130., 140.],
        "000300.SH": [100.] * 25,
        "000905.SH": [100.] * 22 + [110., 110., 110.],
    }

    def get_index_daily(symbol, start, end, columns):
        if symbol not in prices:
            return pl.DataFrame()
        snapshot = int(datetime(2026, 2, 6, 14, 30, tzinfo=CN_TZ).timestamp() * 1000)
        return pl.DataFrame({
            "date": days, "close": prices[symbol], "quote_ts": [None] * 24 + [snapshot],
        }).filter(pl.col("date").is_between(start, end)).select(columns)

    app = FastAPI()
    app.include_router(regime.router)
    repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path), get_index_daily=get_index_daily)
    app.state.repo = repo
    client = TestClient(app)
    params = {"index_symbol": "000001.SH", "benchmark_symbol": "000300.SH", "start": str(days[-3]), "end": str(days[-1])}
    result = client.get("/api/regime/index-observation", params=params)
    assert result.status_code == 200
    rows = result.json()["rows"]
    assert [row["index_relative_20d_pct"] for row in rows[:2]] == pytest.approx([20, 30])
    assert rows[-1]["index_relative_20d_pct"] is None
    alternate = client.get("/api/regime/index-observation", params={**params, "benchmark_symbol": "000905.SH"})
    assert alternate.json()["rows"][0]["index_relative_20d_pct"] == pytest.approx(100 * (1.2 / 1.1 - 1))
    missing = client.get("/api/regime/index-observation", params={**params, "benchmark_symbol": "000906.SH"})
    assert all(row["index_relative_20d_pct"] is None for row in missing.json()["rows"])
    assert client.get("/api/regime/index-observation", params={**params, "benchmark_symbol": "000001.SH"}).status_code == 422

    labels = tuple(map(str, days[-3:]))
    condition = {
        "metric_id": "index_relative_20d_pct", "op": ">=", "threshold": 25,
        "index_symbol": "000001.SH", "benchmark_symbol": "000300.SH",
    }
    for fill, expected in (("open_t+1", [False, True, False]), ("close_t", [False, False, True])):
        mask = StrategyBacktestService._build_regime_mask(
            labels, {"market_conditions": [condition]}, tmp_path, repo=repo, entry_fill=fill,
        )
        assert mask.tolist() == expected
    with pytest.raises(ValueError, match=r"000001\.SH / 000906\.SH.*预热"):
        StrategyBacktestService._build_regime_mask(
            labels, {"market_conditions": [{**condition, "benchmark_symbol": "000906.SH"}]},
            tmp_path, repo=repo, entry_fill="open_t+1",
        )
    legacy = {"metric_id": "breadth_tech_relative_20d_pct", "op": ">=", "threshold": 50}
    assert StrategyBacktestService._build_regime_mask(
        labels, {"market_conditions": [legacy]}, tmp_path, entry_fill="open_t+1",
    ).tolist() == [True, True, True]
    with pytest.raises(ValueError, match="观察指数和比较基准"):
        market_breadth.parse_market_conditions([{"metric_id": "index_weak_trend", "op": "<=", "threshold": 0}])


def test_observation_distribution_and_complete_amount():

    days = [date(2025, 1, 1) + timedelta(days=offset) for offset in range(23)]
    rows = [{"date": day, "symbol": symbol, "change_pct": change, "volume": 1, "amount": amount}
            for day in days for symbol, change, amount in [("600001.SH", -0.1, 20 if day == days[20] else 10),
                ("000001.SZ", 0.1, None if day == days[21] else 10)]]
    daily = market_breadth.aggregate_daily(pl.DataFrame(rows)).sort("date")
    assert daily["breadth_return_p10"][0] == pytest.approx(-8)
    assert daily["breadth_return_p90"][0] == pytest.approx(8)
    assert daily["breadth_amount"][21] is None
    values = market_breadth.with_breadth_history(daily, days)["breadth_relative_amount"].to_list()
    assert values == [None] * 20 + [1.5, None, None]


def test_amount_percentile_needs_120_prior_sessions_and_uses_midrank():
    days = [date(2025, 1, 6) + timedelta(weeks=index // 5, days=index % 5) for index in range(122)]
    frame = pl.DataFrame({'date': days, 'breadth_net_advances': [1] * 122, 'breadth_sample_count': [3] * 122,
                          'breadth_amount': [100.] * 120 + [100., 200.]})
    values = market_breadth.with_breadth_history(frame, days)['breadth_amount_rank120'].to_list()
    assert values == [None] * 120 + [50., 100.]
    interrupted = frame.filter(pl.col('date') != days[4])
    assert market_breadth.with_breadth_history(interrupted, days)['breadth_amount_rank120'][-1] is None
