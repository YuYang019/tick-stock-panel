from datetime import date, datetime, timedelta

import polars as pl

from app.data_providers.base import (
    ProviderNoDataError,
    ProviderPermissionError,
    ProviderRateLimitError,
    ProviderRequestError,
    ProviderUnavailableError,
)

from .client import (
    TushareAuthError,
    TushareError,
    TusharePermissionError,
    TushareRateLimitError,
    TushareTransientError,
)


def _rows(client, api, params, fields):
    frame = client.query_all(api, params, fields, page_size=1000, max_pages=100)
    if frame.is_empty():
        raise ProviderNoDataError("所选区间没有来源数据")
    return frame.with_columns(pl.col("trade_date").str.to_date("%Y%m%d").alias("date"))


def read_margin(client, params):
    src = _rows(client, "margin", params, "trade_date,exchange_id,rzye,rzmre,rzche").filter(
        pl.col("exchange_id").is_in(["SSE", "SZSE"]))
    if src.select("date", "exchange_id").is_duplicated().any():
        raise ValueError("两融来源包含重复的交易所记录")
    fields = ["rzye", "rzmre", "rzche"]
    src = src.with_columns(pl.col(fields).cast(pl.Float64)).filter(
        pl.all_horizontal([pl.col(field).is_finite() & (pl.col(field) >= 0) for field in fields]))
    return (src.group_by("date").agg(pl.len().alias("markets"), pl.col(fields).sum())
            .filter(pl.col("markets") == 2).select("date", (pl.col("rzye") / 1e8).alias("margin_balance"),
                ((pl.col("rzmre") - pl.col("rzche")) / 1e8).alias("margin_net")).sort("date"))


def _etf(client, params, pack, symbol):
    spec = {**params, "ts_code": symbol}
    shares = _rows(client, "fund_share", spec, "trade_date,ts_code,fd_share").filter(pl.col("ts_code") == symbol)
    factors = _rows(client, "fund_adj", spec, "trade_date,ts_code,adj_factor").filter(pl.col("ts_code") == symbol)
    return (shares.join(factors.select("date", "adj_factor"), on="date", how="left", validate="1:1")
            .select("date", (pl.col("fd_share").cast(pl.Float64) / 10000).alias(f"{pack}_shares"),
                    pl.col("adj_factor").cast(pl.Float64).alias("adjustment")))


def _valuation(client, params):
    src = _rows(client, "index_dailybasic", {**params, "ts_code": "000300.SH"}, "ts_code,trade_date,pe_ttm,pb")
    return src.filter(pl.col("ts_code") == "000300.SH").select("date", pl.col("pe_ttm").alias("hs300_pe"), pl.col("pb").alias("hs300_pb"))


def _shibor(client, params):
    src = client.query_all("shibor", params, "date,on,1w,3m", page_size=1000)
    if src.is_empty():
        raise ProviderNoDataError("所选区间没有 Shibor 报价")
    return src.select(pl.col("date").str.to_date("%Y%m%d"), pl.col("on").alias("shibor_on"),
                      pl.col("1w").alias("shibor_1w"), pl.col("3m").alias("shibor_3m"))


def _if_quarter(client, params):
    master = client.query_all("fut_basic", {"exchange": "CFFEX", "fut_type": "1", "fut_code": "IF"},
                              "ts_code,fut_code,list_date,delist_date", page_size=1000, max_pages=10)
    start, end = [datetime.strptime(params[key], "%Y%m%d").date() for key in ("start_date", "end_date")]
    frames = []
    while start <= end:
        month = 3 * ((start.month - 1) // 3 + 1)
        boundary = date(start.year + (month == 12), month % 12 + 1, 1)
        stop = min(end, boundary - timedelta(days=1))
        code = f"IF{boundary.year % 100:02}{boundary.month + 2:02}.CFX"
        spec = master.filter((pl.col("ts_code") == code) & (pl.col("fut_code") == "IF")) if not master.is_empty() else master
        if spec.height != 1:
            raise ValueError(f"缺少唯一的 {code} 合约定义，未替换数据")
        listing, expiry = [datetime.strptime(spec[field][0], "%Y%m%d").date() for field in ("list_date", "delist_date")]
        rows = client.query_all("fut_daily", {"ts_code": code, "start_date": start.strftime("%Y%m%d"), "end_date": stop.strftime("%Y%m%d")},
                                "ts_code,trade_date,close,vol", page_size=1000, max_pages=2)
        if not rows.is_empty():
            valid = rows.with_columns(pl.col("trade_date").str.to_date("%Y%m%d").alias("date")).filter(
                (pl.col("ts_code") == code) & pl.col("date").is_between(max(start, listing), min(stop, expiry))
                & (pl.col("vol").cast(pl.Float64) > 0) & (pl.col("close").cast(pl.Float64) > 0))
            frames.append(valid.select("date", pl.col("close").alias("if_raw_close"), (pl.lit(expiry) - pl.col("date")).dt.total_days().alias("if_days_left")))
        start = boundary
    if not frames:
        raise ProviderNoDataError("所选区间没有 IF 下季末合约成交行情")
    return pl.concat(frames, how="vertical_relaxed")


def _fund_disclosure(client, symbol, period):
    stamp = period.strftime("%Y%m%d")
    holdings = client.query_all("fund_portfolio", {"ts_code": symbol, "period": stamp},
                                "ts_code,end_date,ann_date,symbol,mkv", page_size=1000, max_pages=10)
    nav = client.query_all("fund_nav", {"ts_code": symbol, "start_date": stamp, "end_date": stamp},
                           "ts_code,nav_date,ann_date,total_netasset", page_size=1000, max_pages=2)
    ann = pl.col("ann_date").str.to_date("%Y%m%d")
    if holdings.is_empty():
        raise ProviderNoDataError("未取得所选基金该季持仓")
    scoped = holdings.filter((pl.col("ts_code") == symbol) & (pl.col("end_date") == stamp))
    if scoped.select('ann_date', 'symbol').is_duplicated().any():
        raise ValueError("基金同一公告批次存在重复股票记录")
    hk_code = pl.col('symbol').str.extract(r'^(\d{1,5})\.HK$', 1)
    scoped = scoped.with_columns(pl.when(hk_code.is_not_null()).then(hk_code.str.pad_start(5, '0') + '.HK')
                                 .otherwise(pl.col('symbol')).alias('symbol')).unique(subset=['ann_date', 'symbol', 'mkv'])
    if scoped.select('ann_date', 'symbol').is_duplicated().any():
        raise ValueError("同一港股不同代码写法的持仓市值冲突")
    assets = (nav.filter((pl.col("ts_code") == symbol) & (pl.col("nav_date") == stamp))
              .select(ann, pl.col("total_netasset").cast(pl.Float64).alias("portfolio_nav_yuan")) if not nav.is_empty()
              else pl.DataFrame(schema={"ann_date": pl.Date, "portfolio_nav_yuan": pl.Float64}))
    return scoped.select(ann, "symbol", pl.col("mkv").cast(pl.Float64).alias("market_value_yuan")), assets


def _dated_pages(client, api, params, fields, **filters):
    def pages(start, end):
        bounds = {"start_date": start.strftime("%Y%m%d"), "end_date": end.strftime("%Y%m%d"), "limit": 2000, **filters}
        frame = client.query(api, bounds, fields)
        if frame.height < 2000:
            yield frame
            return
        if start == end:
            raise ValueError("单日记录达到上限，未发布不完整数据")
        mid = start + timedelta(days=(end - start).days // 2)
        yield from pages(start, mid)
        yield from pages(mid + timedelta(days=1), end)

    start, end = [datetime.strptime(params[key], "%Y%m%d").date() for key in ("start_date", "end_date")]
    yield from pages(start, end)


def _convertible(client, params):
    frames = [frame for frame in _dated_pages(client, "cb_daily", params, "trade_date,ts_code,vol,close,cb_value") if not frame.is_empty()]
    if not frames:
        raise ProviderNoDataError("所选区间没有转债行情")
    quotes = pl.concat(frames, how="vertical_relaxed").filter(pl.col('ts_code').str.contains(r'^\d{6}\.(SH|SZ)$'))
    if quotes.select('trade_date', 'ts_code').is_duplicated().any():
        raise ValueError("同一交易日出现重复转债记录")
    quotes = quotes.with_columns(pl.col('close', 'cb_value', 'vol').cast(pl.Float64))
    active = pl.col('vol').is_finite() & (pl.col('vol') > 0)
    valid = active & pl.col('close').is_finite() & (pl.col('close') > 0) & pl.col('cb_value').is_finite() & (pl.col('cb_value') > 0)
    premium = pl.when(valid).then(100 * (pl.col('close') / pl.col('cb_value') - 1))
    return quotes.group_by('trade_date').agg(active.sum().alias('cb_active_count'), valid.sum().alias('cb_valid_count'),
                                            premium.median().alias('cb_premium_median')).rename({'trade_date': 'date'}).with_columns(pl.col('date').str.to_date('%Y%m%d'))


def _limits(client, params):
    frames = []
    for flag in ("U", "Z"):
        for frame in _dated_pages(client, "limit_list_d", params, "trade_date,ts_code,limit", limit_type=flag):
            if frame.is_empty():
                continue
            if not frame["limit"].eq(flag).all():
                raise ValueError("涨停事件分类不符")
            frames.append(frame.filter(pl.col("ts_code").str.contains(r"^\d{6}\.(SH|SZ)$")))
    if not frames:
        raise ProviderNoDataError("所选区间没有触板数据")
    events = pl.concat(frames)
    if events.select("trade_date", "ts_code").is_duplicated().any():
        raise ValueError("触板事件存在重复证券")
    return events.group_by("trade_date").agg((100 * (pl.col("limit") == "Z").mean()).alias("failed_limit_pct")).select(
        pl.col("trade_date").str.to_date("%Y%m%d").alias("date"), "failed_limit_pct")


READERS = {"margin": read_margin, "etf300": lambda client, params: _etf(client, params, "etf300", "510300.SH"),
           "etf500": lambda client, params: _etf(client, params, "etf500", "510500.SH"),
           "etf1000": lambda client, params: _etf(client, params, "etf1000", "512100.SH"),
           "valuation": _valuation, "limits": _limits, "shibor": _shibor, "if_quarter": _if_quarter, "convertible": _convertible}


def _request(reader, *args):
    try:
        return reader(*args)
    except (TusharePermissionError, TushareAuthError) as exc:
        raise ProviderPermissionError("数据源未授权，请检查凭据与此数据集的访问权限") from exc
    except TushareRateLimitError as exc:
        raise ProviderRateLimitError("数据源已限频，请稍后重试") from exc
    except TushareTransientError as exc:
        raise ProviderUnavailableError("数据源连接失败或上游暂不可用，请稍后重试") from exc
    except TushareError as exc:
        raise ProviderRequestError("数据源暂时不可用，请稍后重试") from exc


def read(client, pack: str, start: date, end: date) -> pl.DataFrame:
    return _request(READERS[pack], client, {"start_date": start.strftime("%Y%m%d"), "end_date": end.strftime("%Y%m%d")})


def fund_disclosure(client, symbol, period):
    return _request(_fund_disclosure, client, symbol, period)


def _calendar(client, start, end):
    dates = client.query('trade_cal', {'exchange': 'SSE', 'start_date': start.strftime('%Y%m%d'),
                                      'end_date': end.strftime('%Y%m%d')}, 'cal_date,is_open')
    if not {'cal_date', 'is_open'} <= set(dates.columns):
        raise ProviderNoDataError('未取得完整交易日历')
    records = dates.select(pl.col('cal_date').str.to_date('%Y%m%d'), pl.col('is_open').cast(pl.Int8))
    expected = {start + timedelta(days=offset) for offset in range((end - start).days + 1)}
    if records.height != len(expected) or set(records['cal_date']) != expected or not set(records['is_open']) <= {0, 1}:
        raise ValueError('交易日历不完整或存在重复日期')
    return set(records.filter(pl.col('is_open') == 1)['cal_date'])


def calendar(client, start, end):
    return _request(_calendar, client, start, end)
