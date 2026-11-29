from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any

import numpy as np

from app.services.market_breadth import IndexPair, MarketCondition, parse_market_conditions

RegimePoint = tuple[str, float]

REGIME_THREE_LEVEL_MAP = {
    "strong": "strong",
    "lean_strong": "strong",
    "range": "range",
    "lean_weak": "weak",
    "weak": "weak",
}


def three_level_regime(state: str) -> str:
    return REGIME_THREE_LEVEL_MAP.get(state, state)


def _date_text(value: object) -> str:
    return str(value)[:10]


def _normalize_regime_point(value: Any) -> RegimePoint:
    if isinstance(value, Mapping):
        state = str(value.get("state", ""))
        score = float(value.get("score", 0) or 0)
        return state, score
    if isinstance(value, (tuple, list)) and len(value) >= 2:
        return str(value[0]), float(value[1] or 0)
    raise ValueError("市场环境数据格式无效")


def regime_filter_active(regime_filter: Mapping[str, Any] | None) -> bool:
    """过滤是否实际启用。"""
    if not regime_filter:
        return False
    return _legacy_filter_active(regime_filter) or regime_filter.get("market_conditions") not in (None, [])


def _legacy_filter_active(regime_filter: Mapping[str, Any]) -> bool:
    return bool(
        regime_filter.get("states")
        or regime_filter.get("min_score") is not None
        or regime_filter.get("phases")
    )


def clamp_formal_start_for_regime(
    labels: Sequence[str],
    required_start: date | None,
    regime_filter: Mapping[str, Any] | None,
) -> date | None:
    """正式首日无前驱交易日时, 把首日让渡为预热, 返回顺延后的正式起点。

    触发条件: 环境过滤实际启用, 且面板首日 >= 正式起点 (数据边界即正式起点,
    典型如「全部」范围从本地数据第一天开始)。此时首日的 T-1 环境所需的
    上一交易日不在面板内, fail-closed 校验会直接拒绝; 把首日降级为预热、
    正式起点顺延到第二个交易日, 首日环境即成为次日的 T-1。
    其余情况 (有预热日 / 过滤未启用 / 标签不足两天) 原样返回 required_start,
    无法顺延时由后续校验给出明确报错。
    """
    if not regime_filter or required_start is None:
        return required_start
    if not _legacy_filter_active(regime_filter):
        return required_start
    if len(labels) < 2:
        return required_start
    if _date_text(labels[0]) < str(required_start):
        return required_start
    try:
        return date.fromisoformat(_date_text(labels[1]))
    except ValueError:
        return required_start


def align_regime_t_minus_one(
    labels: Sequence[str],
    regime_by_date: Mapping[object, Any],
    required_start: date | None,
    required_end: date | None,
    *,
    first_day_boundary_ok: bool = False,
) -> list[RegimePoint | None]:
    """Align each label with the preceding label's regime without any I/O.

    first_day_boundary_ok: 统计类调用方 (因子环境分组) 允许首日无前驱环境 ——
    数据边界即正式首日 (本地数据从正式首日开始) 时首日没有 T-1 环境属正常,
    跳过首日不参与分组即可, 不应阻断整个回测。内部缺口仍 fail-closed。
    """
    regime_map = {
        _date_text(key): _normalize_regime_point(value)
        for key, value in regime_by_date.items()
    }
    if not regime_map:
        raise ValueError("市场环境数据为空, 请先在数据页完成市场环境计算后再回测")

    aligned: list[RegimePoint | None] = [None] * len(labels)
    required_start_text = str(required_start) if required_start is not None else None
    required_end_text = str(required_end) if required_end is not None else None
    missing_dates: list[str] = []
    if labels and required_start_text is not None and not first_day_boundary_ok:
        first_label = _date_text(labels[0])
        if first_label >= required_start_text and (
            required_end_text is None or first_label <= required_end_text
        ):
            raise ValueError(
                f"市场环境数据覆盖不完整: 正式首日 {first_label} 缺少前一交易日环境, "
                "请把前一交易日行情包含在预热区间"
            )
    for index in range(1, len(labels)):
        current_label = _date_text(labels[index])
        previous_label = _date_text(labels[index - 1])
        point = regime_map.get(previous_label)
        if point is not None:
            aligned[index] = point
            continue
        required = (
            (required_start_text is None or current_label >= required_start_text)
            and (required_end_text is None or current_label <= required_end_text)
        )
        if required:
            missing_dates.append(previous_label)

    if missing_dates:
        first_missing = missing_dates[0]
        suffix = f" 等 {len(missing_dates)} 天" if len(missing_dates) > 1 else ""
        raise ValueError(
            f"市场环境数据覆盖不完整: 缺少前一交易日环境 {first_missing}{suffix}, "
            "请先补算对应区间"
        )
    return aligned


def build_regime_filter_mask(
    labels: Sequence[str],
    regime_filter: Mapping[str, Any] | None,
    regime_by_date: Mapping[object, Any],
    *,
    required_start: date | None = None,
    required_end: date | None = None,
    market_dates: Sequence[date] = (),
    entry_fill: str = "close_t",
    index_history: Mapping[IndexPair, Mapping[date, Mapping[str, Any]]] | None = None,
) -> np.ndarray | None:
    """Build a T-1 regime filter mask from caller-supplied regime data.

    States are matched against the raw five-level labels, so each regime
    level can be filtered on its own. Callers that want the aggregated
    three-level view must list the raw states explicitly, e.g.
    ``["strong", "lean_strong"]`` for the strong bucket.

    ``phases`` 按情绪周期阶段 (market_phase: ice/ignite/rally/climax/ebb/repair)
    白名单过滤, 与 states/min_score 取交集; regime_by_date 的值需带 ``phase`` 键。
    同样按 T-1 对齐 (今日开仓只看昨日收盘后已知的阶段), 覆盖校验与 state 共用。
    """
    if not regime_filter_active(regime_filter):
        return None
    allowed_states = {
        str(state)
        for state in (regime_filter.get("states") or [])
    }
    allowed_phases = {
        str(phase)
        for phase in (regime_filter.get("phases") or [])
    }
    min_score = regime_filter.get("min_score")
    conditions = parse_market_conditions(regime_filter.get("market_conditions"))
    mask = _market_metric_mask(
        labels, conditions, regime_by_date, market_dates, entry_fill, required_start, required_end, index_history or {},
    ) if conditions else np.ones(len(labels), dtype=bool)
    if not (allowed_states or allowed_phases or min_score is not None):
        return mask

    aligned = align_regime_t_minus_one(
        labels,
        regime_by_date,
        required_start,
        required_end,
    )
    phase_by_date = {
        _date_text(key): str(value.get("phase") or "")
        for key, value in regime_by_date.items()
        if isinstance(value, Mapping)
    }
    for index, point in enumerate(aligned):
        if point is None:
            continue
        state, score = point
        keep = (
            (not allowed_states or state in allowed_states)
            and (min_score is None or score >= float(min_score))
        )
        if keep and allowed_phases:
            # aligned[index] 有值即前一交易日环境存在; 阶段缺失 (旧数据未重标) 视为不满足
            keep = phase_by_date.get(_date_text(labels[index - 1]), "") in allowed_phases
        mask[index] &= keep
    return mask


def _market_metric_mask(
    labels: Sequence[str],
    conditions: list[MarketCondition],
    regime_by_date: Mapping[object, Any],
    market_dates: Sequence[date],
    entry_fill: str,
    required_start: date | None,
    required_end: date | None,
    index_history: Mapping[IndexPair, Mapping[date, Mapping[str, Any]]],
) -> np.ndarray:
    dates = sorted(set(market_dates))
    prior_date = dict(zip(dates[1:], dates[:-1], strict=True))
    sessions = set(dates)
    rows = {_date_text(key): value for key, value in regime_by_date.items()}
    mask = np.ones(len(labels), dtype=bool)
    available = set()
    checked = False
    for index, label in enumerate(labels):
        signal_day = date.fromisoformat(_date_text(label))
        if (required_start and signal_day < required_start) or (required_end and signal_day > required_end):
            continue
        observation_day = signal_day if entry_fill == "open_t+1" else prior_date.get(signal_day)
        row = rows.get(str(observation_day))
        if signal_day not in sessions or not isinstance(row, Mapping) or row.get("breadth_sample_count") is None:
            missing_day = observation_day or signal_day
            raise ValueError(f"市场宽度数据覆盖不完整: {missing_day} 缺少已确认的收盘数据，请先补算对应区间")
        checked = True
        for condition in conditions:
            source = row
            if condition.pair is not None:
                source = index_history.get(condition.pair, {}).get(observation_day, {})
            value = source.get(condition.metric_id)
            has_value = value is not None and np.isfinite(value)
            if has_value and condition.pair is not None:
                available.add((condition.pair, condition.metric_id))
            if not has_value or not (
                value >= condition.threshold if condition.op == ">=" else value <= condition.threshold
            ):
                mask[index] = False
    if checked:
        for condition in conditions:
            pair = condition.pair
            if pair is not None and (pair, condition.metric_id) not in available:
                raise ValueError(
                    f"指数观察数据不足：{pair.symbol} / {pair.benchmark} 在回测区间没有可用的 {condition.metric_id}，"
                    "请同步两个指数的收盘日线并检查预热窗口"
                )
    return mask
