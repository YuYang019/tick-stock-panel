"""半年线二次探底放量反转。收盘确认，下一可成交时点执行。"""

import numpy as np

from app.backtest.matrix import (
    MarketDataMatrix,
    SignalMatrix,
    make_signal_matrix,
    matrix_feature,
    valid_shift,
)

META = {
    "id": "custom_ma120_reversal",
    "name": "半年线二次探底放量反转",
    "description": "连续 60 日收在 MA120 下方，多次试探回落，二次探底后放量收过半年线。",
    "tags": ["半年线", "反转", "双底", "放量"],
    "asset_types": ["stock"],
    "timeframes": ["1d"],
    "basic_filter": {"price_min": 3, "amount_min": 1e8, "exclude_st": True, "exclude_new_days": 180},
    "params": [
        {"id": "near_pct", "label": "试探及昨收距线最大幅度%", "type": "float", "default": 5.0, "min": 1.0, "max": 10.0, "step": 0.5},
        {"id": "bottom_gap_pct", "label": "两底最大价差%", "type": "float", "default": 5.0, "min": 1.0, "max": 15.0, "step": 0.5},
        {"id": "require_undercut", "label": "二次必须跌破前低（1 是，0 否）", "type": "int", "default": 0, "min": 0, "max": 1, "step": 1},
        {"id": "max_decline_pct", "label": "半年线近 5 日最大跌幅%", "type": "float", "default": 1.0, "min": 0.0, "max": 5.0, "step": 0.1},
        {"id": "breakout_pct", "label": "收盘高于半年线至少%", "type": "float", "default": 1.0, "min": 0.5, "max": 5.0, "step": 0.5},
        {"id": "min_vol_ratio", "label": "前 20 日均量最低倍数", "type": "float", "default": 1.8, "min": 1.0, "max": 5.0, "step": 0.1},
        {"id": "min_change_pct", "label": "最低涨幅%", "type": "float", "default": 4.0, "min": 1.0, "max": 15.0, "step": 0.5},
        {"id": "min_close_position", "label": "收盘位置下限（0 最低，1 最高）", "type": "float", "default": 0.7, "min": 0.5, "max": 1.0, "step": 0.05},
    ],
    "scoring": {"close_position": 1.0},
    "order_by": "score",
    "descending": True,
    "limit": 100,
}

EXECUTION_BACKEND = "matrix_native"
ENTRY_SIGNALS = ["signal_ma120_reversal"]
EXIT_SIGNALS = ["signal_breakout_fail", "signal_ma10_breakdown"]
STOP_LOSS = -0.06
MAX_HOLD_DAYS = 20

RULES = """
1. 前 60 个有效交易日均收在半年线下。最高价进入距线 5% 以内后退出才算一次试探。
2. 第一次回落探底后再次试探，反弹幅度至少为两底较高价的 5%。两底相差不超过 5%，昨收高于前低且距线不超过 5%。
3. MA120 较 5 日前跌幅不超过 1%。收盘高于线至少 1%，涨幅至少 4%，收在日内振幅上方 30%，成交量至少为此前 20 日均量的 1.8 倍。
4. 收盘回到 MA120 下方或跌破 MA10 离场。默认止损 6%，最长持有 20 日。以上为默认参数。
"""


def _double_bottom(high, low, close, line, near, tolerance, require_undercut):
    """仅接收突破前的 60 根日 K。按低点、反弹峰值、再探底的时间顺序核对。"""
    if not (np.all(close < line) and np.isfinite(high).all() and np.isfinite(low).all()):
        return False
    probing = high >= line * (1 - near)
    # 记录每段贴线之后第一根退离日，不把最后尚未退离的贴线算进来。
    retreats = np.flatnonzero(probing[:-1] & ~probing[1:]) + 1
    if retreats.size < 2:
        return False

    second = len(low) - 10 + np.argmin(low[-10:-1])
    peak = second - 15 + np.argmax(high[second - 15:second - 1])
    first = peak - 8 + np.argmin(low[peak - 8:peak])
    if not (retreats[0] <= first and probing[peak] and np.any((retreats > peak) & (retreats <= second))):
        return False
    return (
        low[first] > 0
        and abs(low[second] - low[first]) <= tolerance * low[first]
        and (not require_undercut or low[second] < low[first])
        and high[peak] >= 1.05 * max(low[first], low[second])
        and close[-1] > low[first]
    )


class MA120ReversalStrategy:
    def required_fields(self) -> frozenset[str]:
        return frozenset({"close", "high", "low", "volume"})

    def required_warmup_bars(self, params: dict) -> int:
        return 179  # 突破前 60 根各自需要完整的 MA120。

    def compute_signals(self, market: MarketDataMatrix, params: dict) -> SignalMatrix:
        close = market.close
        line = matrix_feature(market, "ma120")
        ma10 = matrix_feature(market, "ma10")
        yesterday = valid_shift(close)
        prev_line = valid_shift(line)
        near = float(params.get("near_pct", 5.0)) / 100
        tolerance = float(params.get("bottom_gap_pct", 5.0)) / 100
        require_undercut = int(params.get("require_undercut", 0))
        ratio = float(params.get("min_vol_ratio", 1.8))
        candidates = (
            (yesterday < prev_line)
            & (yesterday >= prev_line * (1 - near))
            & (line >= valid_shift(line, 5) * (1 - float(params.get("max_decline_pct", 1.0)) / 100))
            & (close >= line * (1 + float(params.get("breakout_pct", 1.0)) / 100))
            & (close >= yesterday * (1 + float(params.get("min_change_pct", 4.0)) / 100))
            & (market.high > market.low)
            & (matrix_feature(market, "close_position") >= float(params.get("min_close_position", 0.7)))
            & np.isfinite(market.volume)
        )

        # 仅遍历已完成价位突破的候选，按个股有效日定位窗口，跳过停牌空行。
        entry = np.zeros(market.shape, dtype=bool)
        bars = market.valid_bars
        for t, col in zip(*np.nonzero(candidates), strict=True):
            rows = bars.rows[bars.offsets[col]:bars.offsets[col + 1]]
            end = np.searchsorted(rows, t)
            if end < self.required_warmup_bars(params):
                continue
            prior = rows[end - 60:end]
            volume = market.volume[prior[-20:], col]
            if not (np.isfinite(volume).all() and np.all(volume > 0)):
                continue
            if market.volume[t, col] < ratio * volume.mean(dtype=np.float64):
                continue
            entry[t, col] = _double_bottom(
                market.high[prior, col], market.low[prior, col], close[prior, col],
                line[prior, col], near, tolerance, require_undercut,
            )

        fail = (yesterday >= prev_line) & (close < line)
        lose_ma10 = (yesterday >= valid_shift(ma10)) & (close < ma10)
        return make_signal_matrix(
            market.shape,
            entry=entry.astype(np.uint8),
            exit=(fail | lose_ma10).astype(np.uint8),
            entry_signal_code=np.where(entry, 0, -1).astype(np.int16),
            exit_signal_code=np.where(fail, 0, np.where(lose_ma10, 1, -1)).astype(np.int16),
            entry_signal_ids=tuple(ENTRY_SIGNALS),
            exit_signal_ids=tuple(EXIT_SIGNALS),
        )


MATRIX_STRATEGY = MA120ReversalStrategy()
