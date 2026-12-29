"""Three optional price trends and board participation. Never grant trading access."""

from math import isfinite
from statistics import fmean

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension, history, market

VERSION = "market-cycle-1"
# The Shanghai breadth universe includes STAR shares. It is not an index roster.
INDICES = (
    ("000001.SH", "上证综指", r"^6[0-9]{5}\.SH$"),
    ("399006.SZ", "创业板指", r"^30[0-9]{4}\.SZ$"),
    ("000688.SH", "科创50", r"^68[0-9]{4}\.SH$"),
)
STAR_FIRST = "2020-07-23"
WINDOW = 40
LAG = 4
MIN_STOCKS = 10
_ERRORS = (
    OSError,
    KeyError,
    ValueError,
    TypeError,
    ArithmeticError,
    HTTPException,
    pl.exceptions.PolarsError,
)


def _ends(pairs, fields):
    """Match observations to their actual week-ending partitions, never a prior bar."""
    days, paths = zip(*pairs, strict=True)
    if len(set(days)) != len(days) or list(days) != sorted(days):
        raise ValueError("交易周重复或乱序")
    schema = pl.read_parquet_schema(paths[0])
    expected = pl.DataFrame({"_path": [p.as_posix() for p in paths], "date": days})
    return (
        pl.scan_parquet(
            list(paths),
            include_file_paths="_path",
            hive_partitioning=False,
            schema={k: schema[k] for k in ("date", "symbol", "close", *fields)},
            extra_columns="ignore",
        )
        .join(expected.lazy(), on=["_path", "date"], how="inner")
        .drop("_path")
    )


def _index_rows(root, pairs):
    """Each series must independently supply all 44 public closes."""
    paths = [(d, market.index_paths(root, [[(d, p)]])[0]) for d, p in pairs]
    quotes = (
        _ends(paths, ())
        .filter(pl.col("symbol").is_in([row[0] for row in INDICES]))
        .sort("date")
        .collect()
    )
    outputs = {}
    for symbol, _, _ in INDICES:
        rows = quotes.filter(pl.col("symbol") == symbol)
        if symbol == "000688.SH":
            rows = rows.filter(pl.col("date") >= pl.lit(STAR_FIRST).str.to_date())
        prices = rows["close"].to_list()
        if (
            len(prices) != WINDOW + LAG
            or rows["date"].n_unique() != len(prices)
            or not all(x and isfinite(x) and x > 0 for x in prices)
        ):
            continue
        close = prices[-1]
        ma = fmean(prices[-WINDOW:])
        before = fmean(prices[:-LAG])
        phase = (
            "up" if close > ma > before else "down" if close < ma < before else "mixed"
        )
        outputs[symbol] = dict(
            state=phase, close=close, ma40=ma, prior_ma40=before, reason=None
        )
    return outputs


def _participation(root, pairs):
    """Use this week's membership and a complete forty-close history for each stock."""
    day = pairs[-1][0].strftime("%Y%m%d")
    archive = extension.archive_paths(root, day)
    if not archive or len(pairs) < WINDOW:
        return {}
    pool = (
        history._statuses(archive[0], [day])
        .filter(
            pl.col("listed") & ~pl.col("is_st") & ~pl.col("suspended").fill_null(False)
        )
        .select(pl.col("ts_code").alias("symbol"))
    )
    if not pool.height or pool["symbol"].n_unique() != pool.height:
        return {}
    close, volume = pl.col("close"), pl.col("volume")
    valid = (
        close.is_finite() & (close > 0) & volume.is_finite() & (volume > 0)
    ).fill_null(False)
    eligible = (
        _ends(pairs[-WINDOW:], ("volume",))
        .join(pool.lazy(), on="symbol", how="semi")
        .group_by("symbol")
        .agg(
            rows=pl.len(),
            days=pl.col("date").n_unique(),
            valid=valid.all(),
            prices=close.sort_by("date"),
        )
        .filter(
            (pl.col("rows") == WINDOW) & (pl.col("days") == WINDOW) & pl.col("valid")
        )
        .collect()
    )
    # A chronological weeks × stocks matrix uses the same reduction order as
    # the research series. Parallel group means can flip near-equal prices.
    if not eligible.height:
        return {}
    prices = np.ascontiguousarray(eligible["prices"].list.to_array(WINDOW).to_numpy().T)
    eligible = eligible.with_columns(above=pl.Series(prices[-1] > prices.mean(axis=0)))
    results = {}
    for symbol, _, pattern in INDICES:
        subset = eligible.filter(pl.col("symbol").str.contains(pattern))
        n = subset.height
        above = int(subset["above"].sum())
        results[symbol] = dict(
            above=above, total=n, width=above / n if n >= MIN_STOCKS else None
        )
    return results


def _result(day, prices, boards):
    indices = []
    for symbol, name, _ in INDICES:
        row = dict(
            symbol=symbol,
            name=name,
            state="missing",
            close=None,
            ma40=None,
            prior_ma40=None,
            reason="连续 44 周指数收盘资料不足",
            width=None,
            above=None,
            total=None,
        )
        row.update(prices.get(symbol, {}))
        row.update(boards.get(symbol, {}))
        indices.append(row)
    up, wide, thin, state = None, None, None, "missing"
    if len(prices) == len(INDICES):
        up = sum(x["state"] == "up" for x in indices)
        down = sum(x["state"] == "down" for x in indices)
        state = "up" if up >= 2 else "down" if down >= 2 else "mixed"
        if all(x["width"] is not None for x in indices):
            wide = sum(x["width"] > 0.5 for x in indices)
            thin = up >= 2 and wide < 2
    comparable = [
        r for r in indices if r["state"] != "missing" and r["width"] is not None
    ]
    narrow = (
        2 * sum(r["width"] < 0.5 for r in comparable) > len(comparable)
        if len(comparable) >= 2
        else None
    )
    return dict(
        narrow=narrow,
        version=VERSION,
        day=day,
        state=state,
        up=up,
        wide=wide,
        thin=thin,
        indices=indices,
    )


def read(view):
    """Return evidence as of the completed week in View. Width is a decimal ratio."""
    try:
        weeks = extension.calendar(view.root, view.cut, count=WINDOW + LAG)
        pairs = [w[-1] for w in weeks]
        if not pairs or pairs[-1][0].isoformat() != view.day or pairs[-1][0] > view.cut:
            return _result(view.day, {}, {})
    except _ERRORS:
        return _result(view.day, {}, {})
    try:
        prices = _index_rows(view.root, pairs)
    except _ERRORS:
        prices = {}
    try:
        boards = _participation(view.root, pairs)
    except _ERRORS:
        boards = {}
    return _result(view.day, prices, boards)
