from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from threading import Lock

import polars as pl

from app.data_providers import observation
from app.data_providers.base import ProviderNoDataError
from app.services.fs_utils import atomic_write_parquet

from . import routing


@dataclass(frozen=True)
class Pack:
    title: str
    columns: tuple[str, ...]
    metrics: dict[str, tuple[str, str, str]]
    flows: tuple[str, ...] = ()
    derive: Callable[[pl.DataFrame], pl.DataFrame] | None = None
    coverage: dict[str, tuple[str, str, str]] = field(default_factory=dict)


def _etf(key, name, symbol):
    def derive(frame):
        shares, factor = pl.col(f"{key}_shares"), pl.col("adjustment")
        valid = ((shares.rolling_min(6, min_samples=6) > 0) & (factor.rolling_min(6, min_samples=6) > 0)
                 & (factor.rolling_min(6, min_samples=6) == factor.rolling_max(6, min_samples=6)))
        return frame.with_columns(pl.when(valid).then(100 * (shares / shares.shift(5) - 1)).alias(f"{key}_share_change"))

    return Pack(f"{name} ETF · {symbol}", (f"{key}_shares", "adjustment"), {
        f"{key}_shares": (f"{name} ETF 份额（{symbol}）", "亿份", "单只产品的期末份额，不代表该指数的全部 ETF。"),
        f"{key}_share_change": (f"{name} ETF 近 5 日份额变化", "%", "较五个交易日前的份额增幅；窗口缺数或复权因子变化时留空，不是资金净流入金额。"),
    }, derive=derive)


PACKS = {
    "convertible": Pack("沪深转债行情样本", ("cb_premium_median", "cb_valid_count", "cb_active_count"), {
        "cb_premium_median": ("成交转债转股溢价率中位数", "%", "每只债以收盘价 / 转股价值 − 1 计算百分数，取有成交且价格和转股价值均有效的沪深转债行情样本中位数。不是所有存续债券，也不是债底溢价。"),
        "cb_valid_count": ("转债溢价率有效样本数", "只", "实际参与转股溢价率计算的债券数；没有有效样本时，中位数留空。"),
        "cb_active_count": ("转债行情成交样本数", "只", "当日来源行情中沪深有成交的转债数，包含缺转股价值的记录。"),
    }, coverage={"cb_premium_median": ("cb_valid_count", "cb_active_count", "只")}),
    "if_quarter": Pack("沪深300股指期货 · 下一自然季度末合约", ("if_raw_close", "if_days_left"), {
        "if_next_quarter_close": ("IF 下季末合约收盘价", "点", "按来源日选择下一自然季度末交割合约，仅使用有成交的收盘价；每季度换约首日留空，不是主连或恒定期限价格。"),
        "if_days_left": ("IF 下季末合约剩余天数", "天", "从行情归属日到合约最后交易日的自然日数。期限变化、分红及套保都可能影响基差。"),
    }, derive=lambda frame: frame.with_columns(pl.when(pl.col("date").dt.quarter().diff().fill_null(0) == 0)
          .then(pl.col("if_raw_close")).alias("if_next_quarter_close"))),
    "shibor": Pack("人民币银行间拆借报价", ("shibor_on", "shibor_1w", "shibor_3m"), {
        f"shibor_{key}": (f"{name} Shibor", "%", "人民币银行间无担保拆借的年化报价；不是实际成交利率，也不是长期国债收益率。")
        for key, name in (("on", "隔夜"), ("1w", "一周"), ("3m", "三个月"))}),
    "margin": Pack("沪深融资", ("margin_balance", "margin_net"), {
        "margin_balance": ("沪深融资余额", "亿元", "沪深交易所融资余额合计（含融资标的证券），不含北交所。"),
        "margin_net": ("沪深融资净买入", "亿元", "沪深融资买入额减偿还额。正值表示融资净买入。"),
        "margin_net_5d": ("沪深近 5 日融资净买入", "亿元", "最近五个完整交易日的融资净买入额之和。"),
    }, ("margin_net", "margin_net_5d"), derive=lambda frame: frame.with_columns(pl.col("margin_net").rolling_sum(5, min_samples=5).alias("margin_net_5d"))),
    "etf300": _etf("etf300", "沪深300", "510300.SH"), "etf500": _etf("etf500", "中证500", "510500.SH"),
    "etf1000": _etf("etf1000", "中证1000", "512100.SH"),
    "limits": Pack("沪深非 ST 触板", ("failed_limit_pct",), {
        "failed_limit_pct": ("非 ST 炸板率", "%", "未封住的触板股票数 / 曾触及涨停的股票数；按股票去重，不含 ST、北交所。"),
    }),
    "valuation": Pack("沪深300估值", ("hs300_pe", "hs300_pb"), {
        "hs300_pe": ("沪深300滚动市盈率", "倍", "指数口径 PE-TTM，不是成分股市盈率中位数。"),
        "hs300_pb": ("沪深300市净率", "倍", "沪深300指数口径的市净率。"),
    }),
}
FIELD_PACK = {field: key for key, pack in PACKS.items() for field in pack.metrics}
_locks = {key: Lock() for key in PACKS}


def path(root, key):
    if key not in PACKS:
        raise ValueError("未知数据包")
    route = routing.routes(root).get(key)
    return routing.file(root, key, route.active if route else None, route.legacy if route else None)


@observation.discovery()
def catalog(root):
    result = []
    for key, pack in PACKS.items():
        exists = path(root, key).is_file()
        providers = sources(key)
        for metric_id, (label, unit, description) in pack.metrics.items():
            result.append(dict(id=metric_id, label=label, unit=unit, op=None, pack=key, pack_title=pack.title,
                               frequency="daily", definition_version=1, flow=metric_id in pack.flows, synced=exists, providers=providers, description=description + " 按下一交易日展示，历史按现存数据重算。"))
    return result


def sources(key):
    return observation.plugins_for(observation.DAILY, key)


def sync(root, key, days, fetch, provider, *, destination=None, publish=nullcontext):
    file = destination if destination is not None else path(root, key)
    lock = _locks[key]
    if not lock.acquire(blocking=False):
        raise BlockingIOError("该数据包正在同步")
    try:
        if not days:
            raise ValueError("没有本地交易日，请先同步日线")
        columns = PACKS[key].columns
        old = pl.read_parquet(file) if file.exists() else None
        if old is not None and set(old['provider']) != {provider}:
            raise ValueError('现有快照来自其他或未知来源，已保留原文件，不混合历史')
        frame = fetch(key, days[0], days[-1])
        if frame.is_empty():
            raise ProviderNoDataError("所选区间暂无有效记录，已保留原快照")
        if not {"date", *columns} <= set(frame.columns):
            raise ValueError("来源字段不完整，已保留原快照")
        frame = frame.select(pl.col("date").cast(pl.Date), pl.col(columns).cast(pl.Float64)).filter(pl.col("date").is_in(days))
        if frame["date"].is_duplicated().any():
            raise ValueError("来源含重复交易日，已保留原快照")
        frame = frame.with_columns([pl.when(pl.col(field).is_finite()).then(pl.col(field)).alias(field) for field in columns])
        frame = frame.filter(pl.any_horizontal([pl.col(field).is_not_null() for field in columns if field != "adjustment"]))
        if frame.is_empty():
            raise ProviderNoDataError("所选区间暂无有效读数，已保留原快照")
        rows = frame.height
        complete = frame.filter(pl.all_horizontal(pl.col(columns).is_not_null())).height
        frame = frame.with_columns(pl.lit(provider).alias("provider"), pl.lit(datetime.now(UTC)).alias("fetched_at"))
        if old is not None:
            overlap = old.filter(pl.col("date").is_between(days[0], days[-1]))
            for field in columns:
                if set(overlap.filter(pl.col(field).is_not_null())["date"]) - set(frame.filter(pl.col(field).is_not_null())["date"]):
                    raise ValueError("本次返回的历史覆盖不完整，已保留原快照")
            if overlap.sort('date').drop('fetched_at').equals(frame.sort('date').drop('fetched_at')):
                return {'pack': key, 'rows': rows, 'complete': complete, 'sessions': len(days), 'latest': old['date'].max(), 'message': '读数未变化'}
            frame = pl.concat([old.filter(~pl.col("date").is_between(days[0], days[-1])), frame], how="vertical_relaxed")
        file.parent.mkdir(parents=True, exist_ok=True)
        with publish():
            atomic_write_parquet(frame.sort("date"), file)
        return {"pack": key, "rows": rows, "complete": complete, "sessions": len(days), "latest": frame["date"].max()}
    finally:
        lock.release()


def history(root, key, sessions: list[date]):
    file = path(root, key)
    if not file.exists():
        return pl.DataFrame()
    axis = pl.DataFrame({"date": sessions}, schema={"date": pl.Date})
    snapshot = pl.read_parquet(file)
    owners = set(snapshot['provider'])
    if len(owners) != 1 or not all(owners):
        raise ValueError('已有快照来源不明确，请核查历史来源')
    frame = axis.join(snapshot, on="date", how="left", maintain_order="left")
    if derive := PACKS[key].derive:
        frame = derive(frame)
    return frame.select("date", pl.col('provider').shift(1), pl.when(pl.col("provider").is_not_null()).then(pl.col("date")).shift(1).alias("source_date"),
                        pl.col(list(PACKS[key].metrics)).shift(1))
