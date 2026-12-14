"""周线候选的日线反转确认，可单独运行。"""

import polars as pl

META = {
    "id": "custom_wd_reclaim",
    "name": "反转日线确认",
    "description": "五个交易日前收盘不高于半年线，现收于半年线上方、不低于 50 日线，近五日均量至少为此前二十日的 1.5 倍。日线结构过滤，可与周线候选取交集。",
    "tags": ["观察台", "反转", "日线"],
    "asset_types": ["stock"],
    "timeframes": ["1d"],
    "basic_filter": {
        "exclude_st": True,
        "price_min": None,
        "price_max": None,
        "amount_min": None,
        "market_cap_min": None,
    },
    "params": [],
    "scoring": {"amount": 1.0},
    "limit": 0,
}
# 日线历史未缓存时，单日即时计算仅回读 150 个自然日，可能不足 120 根。
# 两条策略共用同一宿主窗口，实际条件仍由用户在信号库维护。
EXECUTION_BACKEND = "python_history_legacy"
LOOKBACK_DAYS = 125
ENTRY_SIGNALS = ["csg_wd_reclaim"]
EXIT_SIGNALS = ["csg_wd_exit"]
REQUIRED_FEATURES = [*ENTRY_SIGNALS, *EXIT_SIGNALS]
RULES = """
1. 应用信号库中的五日内放量收复半年线条件。
2. 按成交额降序展示，交集计算前不截断。
3. 共用收盘低于 50 日线的离场信号。
"""


def filter_history(df: pl.DataFrame, params: dict) -> pl.DataFrame:
    return df.filter(pl.col("csg_wd_reclaim").fill_null(False))
