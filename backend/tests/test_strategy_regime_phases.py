"""显式回测环境过滤与旧策略择时迁移。"""
from __future__ import annotations

from datetime import date

import polars as pl
import pytest

from app.backtest.regime_alignment import build_regime_filter_mask, regime_filter_active
from app.strategy.engine import StrategyDataContext, StrategyEngine
from app.strategy.legacy_migrate import archive_unloadable_strategies

LABELS = ("2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08")
REGIME = {
    "2026-01-05": {"state": "strong", "score": 80, "phase": "rally"},
    "2026-01-06": {"state": "strong", "score": 75, "phase": "ebb"},
    "2026-01-07": {"state": "weak", "score": 20, "phase": "ignite"},
    "2026-01-08": {"state": "range", "score": 50, "phase": "repair"},
}


def test_phase_mask_uses_previous_day_phase():
    mask = build_regime_filter_mask(LABELS, {"phases": ["rally", "ignite"]}, REGIME)
    # 首日无 T-1 → 放行; 01-06 看 01-05(rally) 放行; 01-07 看 01-06(ebb) 拦; 01-08 看 01-07(ignite) 放行
    assert mask.tolist() == [True, True, False, True]


def test_phase_mask_intersects_with_states():
    mask = build_regime_filter_mask(LABELS, {"phases": ["rally", "ignite"], "states": ["strong"]}, REGIME)
    # 01-08 的 T-1 (01-07) 阶段 ignite 但 state=weak → 拦
    assert mask.tolist() == [True, True, False, False]


def test_phase_missing_on_previous_day_blocks_when_phases_required():
    regime = {k: {key: v for key, v in val.items() if key != "phase"} for k, val in REGIME.items()}
    mask = build_regime_filter_mask(LABELS, {"phases": ["rally"]}, regime)
    assert mask.tolist() == [True, False, False, False]


def test_regime_filter_active():
    assert not regime_filter_active(None)
    assert not regime_filter_active({})
    assert regime_filter_active({"phases": ["rally"]})
    assert regime_filter_active({"min_score": 0})


def _strategy_code(phases: str) -> str:
    return f'''import polars as pl
META = {{
    "id": "custom_phase_gate", "name": "t", "asset_types": ["stock"], "timeframes": ["1d"],
    "scoring": {{"close": 1.0}},
}}
EXECUTION_BACKEND = "polars_expr"
EXIT_SIGNALS = ["signal_exit_x"]
REGIME_PHASES = {phases}
def filter(df, params):
    return pl.lit(True)
'''


def _engine(tmp_path, phases: str) -> StrategyEngine:
    custom = tmp_path / "strategies" / "custom"
    custom.mkdir(parents=True)
    (custom / "custom_phase_gate.py").write_text(_strategy_code(phases), encoding="utf-8")
    return StrategyEngine(strategy_dirs=[custom])


def _context(as_of: date) -> StrategyDataContext:
    return StrategyDataContext(
        asset_type="stock", timeframe="1d", as_of=as_of,
        current=pl.DataFrame({
            "symbol": ["000001.SZ", "600000.SH"],
            "date": [as_of, as_of],
            "close": [10.0, 20.0],
            "signal_exit_x": [True, False],
        }),
    )


@pytest.mark.parametrize("phases", ['["rally", "ignite"]', '["rally", "moon"]'])
def test_legacy_gate_is_rejected_without_blocking_other_strategies(tmp_path, phases):
    engine = _engine(tmp_path, phases)
    assert not engine.has("custom_phase_gate")
    custom = tmp_path / "strategies" / "custom"
    legacy_code = (custom / "custom_phase_gate.py").read_text(encoding="utf-8")
    safe_code = _strategy_code("[]").replace("custom_phase_gate", "custom_normal")
    (custom / "custom_normal.py").write_text(safe_code, encoding="utf-8")
    engine.reload()
    assert engine.has("custom_normal") and not engine.has("custom_phase_gate")
    assert any("REGIME_PHASES" in error["error"] and "因子" in error["error"] for error in engine.load_errors())
    assert (custom / "custom_phase_gate.py").read_text(encoding="utf-8") == legacy_code


def test_no_regime_phases_means_no_gate(tmp_path):
    engine = _engine(tmp_path, "[]")
    result = engine.run("custom_phase_gate", _context(date(2026, 1, 9)),
                        overrides={"basic_filter": {"enabled": False}})
    assert result.total == 2
    assert [hit["symbol"] for hit in result.exit_signal_hits] == ["000001.SZ"]


def test_reload_disables_legacy_gate_and_dependent_composite_in_place(tmp_path):
    engine = _engine(tmp_path, "[]")
    custom = tmp_path / "strategies" / "custom"
    composite = custom / "custom_composite.py"
    composite.write_text('''
META = {
    "id": "custom_composite", "asset_types": ["stock"], "timeframes": ["1d"],
    "children": [{"strategy_id": "custom_phase_gate", "weight": 1.0}],
}
EXECUTION_BACKEND = "composite"
''', encoding="utf-8")
    engine.reload()
    assert engine.has("custom_composite")

    (custom / "custom_phase_gate.py").write_text(_strategy_code('["rally"]'), encoding="utf-8")
    engine.reload()
    assert not engine.has("custom_phase_gate")
    assert not engine.has("custom_composite")
    assert len(engine.load_errors()) == 2
    assert archive_unloadable_strategies(engine.load_errors()) == []
    assert composite.exists()
