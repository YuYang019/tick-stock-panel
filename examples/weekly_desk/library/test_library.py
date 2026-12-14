"""Native bundle dependencies, round trip and day-level, point-in-time semantics."""

import datetime
from types import SimpleNamespace

import polars as pl
import pytest

from app.config import settings
from app.factors import registry, store
from app.indicators import pipeline
from app.services import resource_bundle
from app.strategy import custom_signals
from app.strategy.engine import StrategyDataContext

from examples.weekly_desk.library.build_library import build, install, engine_for


@pytest.fixture
def sandbox(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    with registry.isolated_registry():
        pipeline.invalidate_custom_signals()
        yield tmp_path
        pipeline.invalidate_custom_signals()


def fixture_data(count=130, vol=150.0, baseline=100.0):
    rows = []
    for symbol in ("600001.SH", "600002.SH", "600003.SH"):
        for i in range(count):
            close = {
                "600001.SH": 100.0 if i < 75 else 90.0 if i < 125 else 110.0,
                "600002.SH": 100.0 + i / 4,
                "600003.SH": 140.0 - i / 4,
            }[symbol]
            rows.append(
                dict(
                    symbol=symbol,
                    date=datetime.date(2025, 1, 1) + datetime.timedelta(days=i),
                    close=close,
                    volume=baseline if i < 125 else vol,
                    amount=1e9,
                    raw_close=close,
                )
            )
    return pipeline.compute_signals(pl.DataFrame(rows), attach_extensions=False)


def run(engine, frame, key, asset="stock"):
    day = frame["date"].max()
    return engine.run(
        "custom_wd_" + key,
        StrategyDataContext(
            asset, "1d", day, current=frame.filter(pl.col("date") == day), history=frame
        ),
    )


def test_import_dependencies_and_reuse(sandbox):
    blob = build()
    engine = engine_for(sandbox)
    result = install(blob, engine)
    assert result["counts"] == {"factor": 3, "signal": 3, "strategy": 2}
    assert not result["drafts"]
    assert install(blob, engine)["reused"] == 8
    assert engine.has("custom_wd_trend")
    assert registry.get_factor("uf_wd_gap50")
    assert engine.get("custom_wd_reclaim").exit_signals == ["csg_wd_exit"]
    store.save_one(sandbox, {**store.load_all(sandbox)[0], "formula": "close"})
    with pytest.raises(resource_bundle.ResourceBundleError, match="同 ID"):
        install(blob, engine)


def test_daily_confirmation_and_causality(sandbox):
    engine = engine_for(sandbox)
    install(build(), engine)
    frame = fixture_data()
    end = frame.filter(pl.col("symbol") == "600001.SH").tail(1)
    assert end["uf_wd_volume"][0] == pytest.approx(1.5)
    assert end["uf_wd_gap50"][0] == pytest.approx(110 / 92 - 1)
    assert end["uf_wd_gap120"][0] == pytest.approx(
        110 / (100 * 65 + 90 * 50 + 110 * 5) * 120 - 1
    )
    assert [r["symbol"] for r in run(engine, frame, "reclaim").rows] == ["600001.SH"]
    trend = run(engine, frame, "trend")
    assert [r["symbol"] for r in trend.rows] == ["600002.SH"]
    assert [i["symbol"] for i in trend.exit_signal_hits] == ["600003.SH"]
    assert run(engine, fixture_data(vol=149.9), "reclaim").total == 0
    assert run(engine, fixture_data(baseline=0.0), "reclaim").total == 0
    assert run(engine, frame.with_columns(name=pl.lit("*ST样本")), "trend").total == 0
    assert run(engine, fixture_data(count=119), "trend").total == 0
    assert run(engine, fixture_data(count=131), "reclaim").total == 0
    # Appending tomorrow cannot change today's signal.
    subset = fixture_data(count=131).filter(pl.col("date") <= frame["date"].max())
    assert run(engine, subset, "reclaim").rows == run(engine, frame, "reclaim").rows
    with pytest.raises(ValueError):
        run(engine, frame, "reclaim", asset="etf")


def test_edit_reload_and_partial_import(sandbox):
    engine = engine_for(sandbox)
    blob = build()
    report = install(blob, engine, selected=["strategy:custom_wd_trend"])
    assert report["counts"] == dict(factor=2, signal=2, strategy=1)
    assert not engine.has("custom_wd_reclaim")
    assert run(engine, fixture_data(), "trend").total == 1
    signal = custom_signals.load_one(sandbox, "wd_trend")
    signal["conditions"][0]["right"] = 0.9
    custom_signals.save_one(sandbox, signal)
    pipeline.invalidate_custom_signals()
    assert run(engine_for(sandbox), fixture_data(), "trend").total == 0


def test_cold_screener_uses_trading_sessions(sandbox, monkeypatch):
    """Force the host's cold history path. 150 calendar days yield <120 sessions."""
    from app.services import screener

    engine = engine_for(sandbox)
    install(build(), engine)
    ids = ["custom_wd_reclaim", "custom_wd_trend"]
    for strategy_id in ids:
        assert engine.required_history_bars([strategy_id]) == 125
    # Avoid process-global history from a different temporary data directory.
    monkeypatch.setattr(screener, "_history_cache", {})
    repo = SimpleNamespace(
        store=SimpleNamespace(data_dir=sandbox),
        get_enriched_latest_asset=lambda *_: (None, None),
        get_enriched_history=lambda *args, **kwargs: None,
        get_instruments_asset=lambda *_: pl.DataFrame(),
    )
    service = screener.ScreenerService(repo)
    frame = fixture_data().select(
        "date", "symbol", "close", "volume", "amount", "raw_close"
    )
    sessions = [
        datetime.date(2024, 1, 1) + datetime.timedelta(days=i)
        for i in range(182)
        if i % 7 < 5
    ]
    assert len(sessions) == 130
    mapping = dict(zip(sorted(frame["date"].unique()), sessions, strict=True))
    frame = frame.with_columns(
        pl.col("date").replace_strict(mapping),
        open=pl.col("close"),
        high=pl.col("close"),
        low=pl.col("close"),
        raw_high=pl.col("close"),
        raw_low=pl.col("close"),
    )
    for (day,), part in frame.partition_by("date", as_dict=True).items():
        dst = sandbox / "kline_daily_enriched" / f"date={day}"
        dst.mkdir(parents=True)
        part.write_parquet(dst / "part.parquet")
    ctx = service.build_strategy_context(engine, sessions[-1], ids)
    assert ctx.history["date"].n_unique() >= 125
    assert [r["symbol"] for r in engine.run(ids[0], ctx).rows] == ["600001.SH"]
    assert [r["symbol"] for r in engine.run(ids[1], ctx).rows] == ["600002.SH"]
