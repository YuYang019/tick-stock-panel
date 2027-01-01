"""Read-only weekly cross section. No orders or changes to the host's data."""

import json
import os
from concurrent.futures import Future
from hashlib import sha256
import re
from collections import OrderedDict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal

import numpy as np
import polars as pl
from fastapi import APIRouter, HTTPException, Query, Response

from . import mainlines, market, phase, quality, risk, swing

EXTENSION_ID = "research.weekly-desk"
EXTENSION_API_VERSION = 1
_context = None
_cache = OrderedDict()
_flights = {}
_lock = Lock()


def startup(context):
    global _context
    _context = context
    _cache.clear()


def register_scheduled_jobs(context):
    from . import daily_watch, priority_snapshot, validation, waves
    from functools import partial

    if context.register_interval is not None:
        context.register_interval(
            "research.weekly-desk.close",
            15,
            partial(daily_watch.run, Path(context.data_dir)),
        )
        daily_watch.scheduled = True
        context.register_interval(
            "research.weekly-desk.priority",
            15,
            partial(priority_snapshot.run, Path(context.data_dir)),
        )
        context.register_interval(
            "research.weekly-desk.validation",
            15,
            partial(validation.record_forward, Path(context.data_dir)),
        )
        context.register_interval(
            "research.weekly-desk.waves", 15, partial(waves.run, Path(context.data_dir))
        )
        priority_snapshot.scheduled = True
        validation.scheduled = True


def setup(registrar):
    router = APIRouter(prefix=f"/api/extensions/{EXTENSION_ID}")

    @router.get("/discover")
    def discover(as_of: date | None = None):
        if _context is None:
            raise HTTPException(503, "观察台尚未启动")
        try:
            content = snapshot(Path(_context.data_dir), as_of)
        except (OSError, ValueError, KeyError, pl.exceptions.PolarsError) as exc:
            raise HTTPException(
                422, "无法生成周线截面，请核对完整日线、P0 行业归档及日期。"
            ) from exc
        return Response(
            content,
            media_type="application/json",
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/plans")
    def weekly_plans(
        as_of: date | None = None,
        alert_weeks: Annotated[int, Query(ge=2, le=8)] = 2,
        trend_weeks: Annotated[int, Query(ge=4, le=26)] = 13,
        exit_weeks: Annotated[int, Query(ge=5, le=20)] = 10,
        cycle_weeks: Annotated[int, Query(ge=12, le=30)] = 24,
    ):
        from . import history

        if _context is None:
            raise HTTPException(503, "观察台尚未启动")
        try:
            result = history.plans(
                Path(_context.data_dir),
                as_of,
                alert_weeks=alert_weeks,
                trend_weeks=trend_weeks,
                exit_weeks=exit_weeks,
                cycle_weeks=cycle_weeks,
            )
        except (OSError, ValueError, KeyError, pl.exceptions.PolarsError) as exc:
            raise HTTPException(
                422, "启动预警和交易建议需要完整周线及 P0 历史股票池。"
            ) from exc
        return Response(
            result, media_type="application/json", headers={"Cache-Control": "no-store"}
        )

    @router.get("/swing")
    def weekly_selection(as_of: date | None = None, include_context: bool = False):
        if _context is None:
            raise HTTPException(503, "观察台尚未启动")
        try:
            result = swing.read(
                Path(_context.data_dir), as_of, include_context=include_context
            )
        except (OSError, ValueError, KeyError, pl.exceptions.PolarsError) as exc:
            raise HTTPException(
                422, "历史精选不可用，请核对历史行情和 P0 归档。"
            ) from exc
        return Response(
            result, media_type="application/json", headers={"Cache-Control": "no-store"}
        )

    @router.get("/changes")
    def changes_feed(as_of: date | None = None):
        from . import changes

        if _context is None:
            raise HTTPException(503, "观察台尚未启动")
        try:
            content = changes.read(Path(_context.data_dir), as_of)
        except (OSError, ValueError, KeyError, pl.exceptions.PolarsError) as exc:
            raise HTTPException(
                422, "本周变化需要完整周线及历史 P0 行业归档，请核对同步情况。"
            ) from exc
        return Response(
            content,
            media_type="application/json",
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/review")
    def weekly_review(
        as_of: date | None = None,
        bucket: Literal["picks", "focus", "trend", "reversal", "lead"] = "picks",
        origin: Literal["rebuild", "archive"] = "rebuild",
        outcome: Literal[
            "all", "mature", "before", "risk", "neither", "pending"
        ] = "all",
        q: Annotated[str, Query(max_length=64)] = "",
        page: Annotated[int, Query(ge=1, le=1000000)] = 1,
        size: Annotated[int, Query(ge=1, le=100)] = 10,
    ):
        from . import review as history_review

        if _context is None:
            raise HTTPException(503, "观察台尚未启动")
        try:
            result = history_review.read(
                Path(_context.data_dir),
                as_of,
                bucket=bucket,
                origin=origin,
                outcome=outcome,
                q=q,
                page=page,
                size=size,
            )
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            pl.exceptions.PolarsError,
        ) as exc:
            raise HTTPException(
                422, "无法复核原名单，请核对周线归档、P0 和复权行情。"
            ) from exc
        return Response(
            json.dumps(result, ensure_ascii=False, allow_nan=False),
            media_type="application/json",
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/risk")
    def review(
        symbol: str,
        as_of: date | None = None,
        peak_drop: Annotated[float, Query(ge=0.05, le=0.5)] = 0.2,
    ):
        if _context is None:
            raise HTTPException(503, "观察台尚未启动")
        try:
            result = risk_history(
                Path(_context.data_dir), symbol, as_of, peak_drop=peak_drop
            )
        except (OSError, ValueError, KeyError, pl.exceptions.PolarsError) as exc:
            raise HTTPException(422, "无法读取风险复核所需的日线及交易日历。") from exc
        return Response(
            json.dumps(result, allow_nan=False),
            media_type="application/json",
            headers={"Cache-Control": "no-store"},
        )

    from . import agent

    agent.register(router, lambda: _context)
    registrar.include_router(router)


def complete_friday(as_of=None, now=None):
    now = now or datetime.now(timezone(timedelta(hours=8)))
    limit = now.date() - timedelta(days=int(now.hour < 16))
    d = min(as_of or limit, limit)
    return d - timedelta(days=(d.weekday() - 4) % 7)


def calendar(data, cut, count=50):
    groups = {}
    for p in sorted((data / "kline_daily_enriched").glob("date=*/part.parquet")):
        d = date.fromisoformat(p.parent.name[5:])
        if d > cut:
            break
        groups.setdefault(d + timedelta(days=4 - d.weekday()), []).append((d, p))
    if len(groups) < 36:
        raise HTTPException(422, "发现功能需要至少 36 个已完成交易周的全市场日线。")
    weeks = list(groups.values())[-count:]
    return weeks


def archive_paths(data, day):
    home = data / "research/p0"
    current = home / "current.json"
    if not current.exists():
        return []
    doc = json.loads(current.read_bytes())
    parts = doc["files"]
    keys = ["features/" + day[:6], "index_member_all/Y", "index_member_all/N"]
    if day > doc["end"] or not all(k in parts for k in keys):
        return []
    result = []
    for k in keys:
        digest = parts[k]["sha256"]
        if not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError("Invalid archive key")
        result.append(home / "objects" / (digest + ".parquet"))
    return result


def dated_membership(info, history, day):
    pool = info.filter(
        (pl.col("trade_date") == day) & pl.col("listed") & ~pl.col("is_st")
    ).select(pl.col("ts_code").alias("symbol"))
    if pool.is_empty():
        raise HTTPException(422, "选定周末缺少 P0 上市及风险警示截面。")
    if "l3_code" not in history.columns:
        history = history.with_columns(l3_code=pl.lit(None, dtype=pl.String))
    members = (
        history.filter(
            (pl.col("in_date") <= day)
            & (pl.col("out_date").fill_null("99999999") >= day)
        )
        .sort(["ts_code", "in_date", "l3_code"])
        .unique("ts_code", keep="last")
        .select(
            pl.col("ts_code").alias("symbol"),
            "name",
            "l1_name",
            "l2_name",
            "l3_name",
            "l3_code",
        )
    )
    return pool.join(members, on="symbol", how="left", validate="1:1")


def membership(paths, day, ths, latest):
    if paths:
        return dated_membership(
            pl.read_parquet(paths[0]),
            pl.concat(
                [pl.read_parquet(path) for path in paths[1:]], how="vertical_relaxed"
            ),
            day,
        ), "申万 · 按当日有效成分"
    if not latest or not ths.is_file():
        raise HTTPException(
            422, "缺少该日期的 P0 行业归档。当前同花顺快照仅限最新一周使用。"
        )
    # Snapshot only. Do not use it to assign industries to earlier weeks.
    group = pl.col("所属同花顺行业")
    names = pl.col("股票简称")
    return (
        pl.read_parquet(ths)
        .filter(~names.str.contains(r"^(?:SST|S\*ST|\*ST|ST|退)"))
        .select(
            "symbol",
            names.alias("name"),
            group.str.split("-").list.first().alias("l1_name"),
            group.alias("l2_name"),
            group.alias("l3_name"),
        )
        .unique("symbol")
    ), "同花顺 · 当前快照，按简称排除 ST"


def name_periods(data):
    """Prefer the P0 effective name over a later label in a SW membership record."""
    root = data / "research/p0"
    files = json.loads((root / "current.json").read_bytes())["files"]
    item = files.get("namechange/all")
    if not item:
        return None
    digest = item["sha256"]
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("invalid name history key")
    return (
        pl.read_parquet(root / "objects" / (digest + ".parquet"))
        .select(
            "ts_code",
            "name",
            pl.max_horizontal("start_date", "ann_date").alias("in_date"),
            pl.col("end_date").alias("out_date"),
        )
        .drop_nulls(["ts_code", "name", "in_date"])
        .sort("in_date", descending=True)
    )


def dated_labels(pool, periods, day):
    if periods is None:
        return pool
    current = (
        periods.filter(
            (pl.col("in_date") <= day)
            & (pl.col("out_date").fill_null("99999999") >= day)
        )
        .unique("ts_code", keep="first")
        .select(symbol="ts_code", label="name")
    )
    return (
        pool.join(
            current, on="symbol", how="left", validate="1:1", maintain_order="left"
        )
        .with_columns(name=pl.coalesce("label", "name"))
        .drop("label")
    )


def concept_snapshot(data, day):
    """Optional dated display metadata. Never infer past themes from today's constituents."""
    return concept_catalogue(data, day)[0]


def _concept_files(data, day):
    root = data / "research/p0"
    try:
        files = json.loads((root / "current.json").read_bytes())["files"]
        eligible = [
            key[10:]
            for key in files
            if re.fullmatch(r"dc_member/[0-9]{8}", key)
            and key[10:] <= day
            and "dc_index/" + key[10:] in files
        ]
        if not eligible:
            return ()
        stamp = max(eligible)
        pair = []
        for kind in ("dc_index", "dc_member"):
            digest = files[kind + "/" + stamp]["sha256"]
            if not re.fullmatch(r"[0-9a-f]{64}", digest):
                raise ValueError("invalid concept archive key")
            pair.append(root / "objects" / (digest + ".parquet"))
        return stamp, *pair
    except (KeyError, TypeError, OSError, ValueError):
        return ()


def concept_catalogue(data, day, *, files=None):
    """Audit catalogue codes before style filters, listing filters or name compression."""
    files = _concept_files(data, day) if files is None else files
    if not files:
        return None, None
    try:
        stamp, catalogue, holdings = files
        observed = datetime.strptime(stamp, "%Y%m%d").date()
        sources = []

        def read(path, columns):
            payload = path.read_bytes()
            sources.append(sha256(payload).hexdigest())
            return pl.read_parquet(payload, columns=columns).filter(
                pl.col("trade_date") == stamp
            )

        index = read(catalogue, ["trade_date", "ts_code", "idx_type", "name"])
        members = read(holdings, ["trade_date", "ts_code", "con_code"])
        names = (
            index.filter(pl.col("idx_type") == "概念板块")
            .select("ts_code", pl.col("name").str.strip_chars().alias("name"))
            .drop_nulls()
            .filter(pl.col("name") != "", pl.col("ts_code") != "")
            .unique()
        )
        if names.is_empty():
            return None, None
        members = members.filter(
            pl.col("con_code").str.contains(r"^[0-9]{6}\.(SH|SZ|BJ)$")
        )
        source_codes = {}
        for code, name in names.sort("ts_code").iter_rows():
            source_codes.setdefault(name, []).append(code)
        declared = set(names["ts_code"])
        missing = len(declared.difference(members["ts_code"]))
        info = dict(
            codes=source_codes,
            coverage=dict(
                status="stale" if stamp < day else "partial" if missing else "complete",
                as_of=observed.isoformat(),
                source_id=sha256("".join(sources).encode()).hexdigest(),
                expected=len(declared),
                covered=len(declared) - missing,
                missing=missing,
            ),
        )
        # Show narrower themes first. Keep style, index and ownership tags
        # searchable and visible in the expanded list.
        general = (
            r"风格|成份|指数|重仓|持股|股权集中|股东户数|百元股|股通|融资融券|"
            r"大盘|中盘|小盘|背景|昨日|涨停|龙虎榜|AH股|私募|创业板综|深成|市盈率|市净率|季报|年报|半年报|预增|扭亏|"
            r"高成长股|趋势股|高股息|上证|沪深|中证|央视|北证|深证|富时|MSCI"
        )
        joined = (
            members.join(names, on="ts_code", how="inner", validate="m:1")
            .select("con_code", "name")
            .unique()
            .with_columns(
                size=pl.len().over("name"), other=pl.col("name").str.contains(general)
            )
            .sort(["other", "size", "name"])
        )
        if joined.is_empty():
            return None, info
        # Encode names once so large memberships do not dominate the snapshot.
        labels = joined["name"].unique(maintain_order=True).to_list()
        codes = pl.DataFrame({"name": labels}).with_row_index("key")
        groups = (
            joined.join(codes, on="name", maintain_order="left")
            .group_by("con_code")
            .agg("key")
        )
        result = dict(
            day=observed.isoformat(), names=labels, members=dict(groups.iter_rows())
        )
        return result, info
    except (KeyError, TypeError, OSError, ValueError, pl.exceptions.PolarsError):
        return None, None


def phase_enabled():
    return os.environ.get("WEEKLY_DESK_PHASE", "1").lower() not in {"0", "false", "off"}


def _quotes(paths, optional):
    # Mixed generations of enriched partitions can omit low, high or turnover.
    scan = pl.scan_parquet(paths)
    if not optional:
        return scan
    schema = scan.collect_schema()
    for field in optional:
        schema.setdefault(field, pl.Float64)
    return pl.scan_parquet(
        paths, schema=schema, missing_columns="insert", extra_columns="ignore"
    )


def _extreme(field):
    x = pl.col(field)
    op = x.max() if field == "high" else x.min()
    return (
        pl.when((x.is_finite() & (x > 0)).fill_null(False).all()).then(op).alias(field)
    )


def price_arrays(
    weeks,
    pool,
    *,
    include_amount=False,
    include_low=False,
    barrier=False,
    include_open=False,
    include_coverage=False,
):
    # Use the actual last session of holiday-shortened weeks. Do not forward-fill.
    ends = [w[-1][0] for w in weeks]
    paths = [p for w in weeks for _, p in w]
    fields = ["close", "high", "volume", "raw_close"]
    optional = ["high", "low"] if include_low else ["high"]
    if include_open:
        optional.append("open")
    scan = _quotes(paths, optional + (["amount"] if include_amount else []))
    totals = []
    if include_low:
        # Preserve the legacy max on partial data, but do not publish an
        # incomplete high as a known barrier in the evidence panel.
        fields.extend(["low", "phase_high"])
        totals.extend([_extreme("low"), _extreme("high").alias("phase_high")])
    elif barrier:
        fields.append("phase_high")
        totals.append(_extreme("high").alias("phase_high"))
    if include_open:
        fields.append("open")
        totals.append(pl.col("open").sort_by("date").first())
    if include_amount:
        # Older partitions can lack turnover. A partial sum is not a weekly total.
        fields.append("amount")
        amount = pl.col("amount")
        totals.append(
            pl.when(amount.is_finite().fill_null(False).all())
            .then(amount.sum())
            .alias("amount")
        )
    if include_coverage:
        # Only for optional paper-study signals. Leave the original price gates unchanged.
        fields.append("valid_sessions")
        good = (
            pl.all_horizontal(
                [
                    pl.col(k).is_finite() & (pl.col(k) > 0)
                    for k in ("close", "volume", "high", "low", "amount")
                ]
            )
            & (pl.col("high") >= pl.col("close") - 1e-6)
            & (pl.col("low") <= pl.col("close") + 1e-6)
        )
        totals.append(pl.col("date").filter(good).n_unique().alias("valid_sessions"))
    week_index = (
        pl.DataFrame({"end": ends})
        .with_row_index("i")
        .with_columns(week=pl.col("end").dt.truncate("1w"))
    )
    aggregated = (
        scan.select(
            "date",
            "symbol",
            *[f for f in fields if f not in ("phase_high", "valid_sessions")],
        )
        .filter((pl.col("volume") > 0) & (pl.col("close") > 0))
        .group_by(pl.col("date").dt.truncate("1w").alias("week"), "symbol")
        .agg(
            pl.col("date").max(),
            pl.col("close", "raw_close").sort_by("date").last(),
            pl.col("high").max(),
            pl.col("volume").mean(),
            *totals,
        )
        .collect()
        .join(week_index, on="week")
        .join(pool.select("symbol").with_row_index("j"), on="symbol")
    )
    i, j = aggregated["i"].to_numpy(), aggregated["j"].to_numpy()
    on_end = (aggregated["date"] == aggregated["end"]).to_numpy()
    for col in fields:
        x = np.full((len(weeks), pool.height), np.nan)
        # A suspension on the last session does not erase turnover earlier that week.
        values = aggregated[col].to_numpy()
        x[i, j] = values if col == "amount" else np.where(on_end, values, np.nan)
        yield x


def rolling(a, n):
    return np.lib.stride_tricks.sliding_window_view(a, n, axis=0).mean(axis=-1)


def above(value, reference):
    """A few ULPs of moving-average noise do not constitute a breakout."""
    return value > reference * (1 + 1e-12)


def reclaim_signal(close, volume):
    m24 = rolling(close, 24)
    ratio = volume[-1] / volume[-11:-1].mean(axis=0)
    return (
        above(close[-1], m24[-1])
        & above(m24[-13:-1], close[-13:-1]).all(axis=0)
        & (ratio >= 1.5)
        & np.isfinite(close[-14])
    )


def percentile(returns):
    # Best rank 1 for ties. Exclude missing returns from the denominator.
    ordered = np.sort(returns[np.isfinite(returns)])
    rps = np.full_like(returns, np.nan)
    if len(ordered) > 1:
        mask = np.isfinite(returns)
        rps[mask] = (
            100
            * (np.searchsorted(ordered, returns[mask], side="right") - 1)
            / (len(ordered) - 1)
        )
    return rps


def trend_signal(rps, rising, close, m10, h4):
    return (rps >= 90) & rising & above(close, m10) & above(close, h4)


def indicators(close, high, volume, raw):

    c = close[-1]
    m10, m20, m30 = [rolling(close, n) for n in (10, 20, 30)]
    r4, r13, r26 = [c / close[-1 - n] - 1 for n in (4, 13, 26)]
    rps = percentile(r13)
    vol = volume[-1] / volume[-11:-1].mean(axis=0)
    rising = above(m10[-1], m20[-1]) & above(m20[-1], m20[-5])
    reclaim = reclaim_signal(close, volume)
    # The previous 12 weeks all closed below their means. Only week -13
    # can be another crossover inside the 13-week cooldown.
    repeated = (
        reclaim_signal(close[:-13], volume[:-13])
        if len(close) >= 49
        else np.zeros(len(c), bool)
    )
    accelerated = risk.acceleration(close)
    accel = accelerated[-4:].any(axis=0)
    aligned10 = risk.aligned_mean(close, 10)
    twice = risk.below_twice(close, aligned10)
    setup = risk.return_setup(close, aligned10, risk.aligned_mean(close, 30))
    danger = accel & (c < close[-5:].mean(axis=0))
    trend = trend_signal(rps, rising, c, m10[-1], high[-5:-1].max(axis=0))
    pull = (rps >= 95) & rising & (c >= m10[-1]) & (c <= m10[-1] * 1.05)
    retry = (
        (m30[-1] > m30[-5])
        & (c > m10[-1])
        & (c > close[-5:-1].max(axis=0))
        & (close[-14:-1] < m10[-14:-1]).any(axis=0)
    )
    return dict(
        close=c,
        raw_close=raw[-1],
        danger=danger,
        accelerated=accelerated[-1],
        twice=twice[-1],
        prev_close=close[-2],
        prev_m10=m10[-2],
        return_watch=setup[-1] & twice[-14:-1].any(axis=0),
        repeated=repeated & reclaim,
        r4=r4,
        r13=r13,
        r26=r26,
        rps=rps,
        vol=vol,
        m10=m10[-1],
        m5=close[-5:].mean(axis=0),
        m24=rolling(close, 24)[-1],
        m30=m30[-1],
        reclaim=reclaim,
        trend=trend,
        pull=pull,
        retry=retry,
    )


def rows_frame(pool, arrays, *, days=None, low=None, phase_high=None, full_phase=True):
    arrays = tuple(arrays)
    with np.errstate(divide="ignore", invalid="ignore"):
        values = indicators(*arrays)
    for value in values.values():
        if value.dtype.kind == "f":
            value[~np.isfinite(value)] = np.nan
    if days is not None:
        close, high, volume, _ = arrays
        routes = {key: values[key] for key in ("return_watch", "trend", "retry")}
        routes["reclaim"] = values["reclaim"] & ~values["repeated"]
        # Intermediate history only needs the candidates used by the event panel.
        # Preserve the full same-route denominator before any industry filtering.
        mask = (
            np.ones(pool.height, bool)
            if full_phase
            else np.logical_or.reduce(list(routes.values()))
        )
        if mask.any():
            records = phase.records(
                days,
                close[:, mask],
                (high if phase_high is None else phase_high)[:, mask],
                low[:, mask],
                volume[:, mask],
                {route: flags[mask] for route, flags in routes.items()},
            )
            subset = iter(records)
            facts = [next(subset) if keep else None for keep in mask]
            pool = pool.with_columns(phase_v1=pl.Series(facts, strict=False))
    rows = pool.with_columns(
        **{k: pl.Series(v, nan_to_null=True) for k, v in values.items()}
    ).sort("symbol")
    if rows.height - rows["r13"].null_count() < 2:
        raise HTTPException(422, "全市场可用报价不足，请先同步行情。")
    return rows


def assemble(pool, arrays, source, day, *, days=None):
    arrays = tuple(arrays)
    rows = rows_frame(
        pool,
        arrays[:4],
        days=days,
        low=arrays[4] if days is not None else None,
        phase_high=arrays[5] if len(arrays) > 5 else None,
    )
    # Preserve 2.3 columns and avoid repeating the same field names thousands
    # of times. The extra symbol is a check against accidental row misalignment.
    extra = {}
    if days is not None:
        facts = rows.select("symbol", "phase_v1").unnest("phase_v1")
        extra["phase_v1"] = dict(columns=facts.columns, rows=facts.rows())
        rows = rows.drop("phase_v1")
    valid = rows.filter(pl.col("r13").is_not_null())
    return dict(
        **extra,
        day=day.isoformat(),
        source=source,
        total=len(rows),
        valid=len(valid),
        median=valid["r13"].median(),
        columns=rows.columns,
        rows=rows.rows(),
    )


def _singleflight(key, compute):
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
        owner = key not in _flights
        task = _flights.setdefault(key, Future())
    if not owner:
        return task.result(timeout=55)
    try:
        result = compute()
        with _lock:
            _cache[key] = result
            if len(_cache) > 4:
                _cache.popitem(last=False)
        task.set_result(result)
        return result
    except Exception as exc:
        task.set_exception(exc)
        raise
    finally:
        with _lock:
            _flights.pop(key, None)


def _stamp(paths):
    return tuple((p, st.st_mtime_ns, st.st_size) for p in paths for st in [p.stat()])


def check_dates(data, paths, weeks, cut, *, daily=False):
    # Never infer a completed shortened week just from a missing Friday partition.
    last = weeks[-1][-1][0]
    end = last if daily else last + timedelta(days=4 - last.weekday())
    if not paths:
        if last != end:
            raise HTTPException(
                422, "本周没有周五行情，且无法用 P0 核对短周，请先同步。"
            )
        return
    doc = json.loads((data / "research/p0/current.json").read_bytes())
    if doc["end"] < end.strftime("%Y%m%d"):
        raise HTTPException(422, "P0 尚不能确认该周最后的交易日，请先同步。")
    actual = {d.strftime("%Y%m%d") for w in weeks for d, _ in w}
    first = min(actual)
    limit = cut.strftime("%Y%m%d")
    parts = []
    for k, v in doc["files"].items():
        if k.startswith("features/") and first[:6] <= k[9:] <= limit[:6]:
            digest = v["sha256"]
            if not re.fullmatch("[0-9a-f]{64}", digest):
                raise ValueError("invalid feature key")
            parts.append(paths[0].parent / (digest + ".parquet"))
    expected = set(
        # Other P0 fields (e.g. suspension flags) may differ by archive month.
        pl.scan_parquet(parts, schema={"trade_date": pl.String}, extra_columns="ignore")
        .filter(pl.col("trade_date").is_between(pl.lit(first), pl.lit(limit)))
        .select("trade_date")
        .unique()
        .collect()["trade_date"]
    )
    if expected != actual:
        raise HTTPException(422, "日线分区与 P0 交易日不一致，请补齐日线和历史状态。")


def risk_history(
    data, symbol, as_of=None, now=None, *, peak_drop=0.2, include_bars=False
):
    """Keep completed-week decisions separate from subsequent daily marks."""
    if not re.fullmatch(r"[0-9]{6}\.(SH|SZ|BJ)", symbol):
        raise HTTPException(422, "需要有效的 A 股代码。")
    now = now or datetime.now(timezone(timedelta(hours=8)))
    last_close = now.date() - timedelta(days=int(now.hour < 16))
    until = min(as_of or last_close, last_close)
    cut = complete_friday(until, now)
    weeks = calendar(data, cut, count=156)
    end = weeks[-1][-1][0]
    paths = archive_paths(data, end.strftime("%Y%m%d"))
    extra = []
    cursor = cut + timedelta(days=1)
    while cursor <= until:
        path = (
            data
            / "kline_daily_enriched"
            / f"date={cursor.isoformat()}"
            / "part.parquet"
        )
        if path.is_file():
            extra.append((cursor, path))
        cursor += timedelta(days=1)
    sessions = [pair for week in weeks for pair in week] + extra
    files = [p for _, p in sessions]
    days = [d for d, _ in sessions]
    refs = files + ([data / "research/p0/current.json"] if paths else [])
    stamp = _stamp(refs)
    check_dates(data, paths, weeks, cut)
    if extra and paths:
        check_dates(data, paths, weeks + [extra], extra[-1][0], daily=True)
    enabled = phase_enabled()
    optional = ["high", "low"] if enabled or include_bars else []
    if include_bars:
        optional.extend(["open", "amount"])
    quotes = (
        _quotes(files, optional)
        .filter(
            (pl.col("symbol") == symbol)
            & (pl.col("volume") > 0)
            & (pl.col("close") > 0)
        )
        .select("date", "close", *(["volume", *optional] if optional else []))
        .collect()
    )
    if quotes.is_empty():
        raise HTTPException(422, "该代码缺少可用日线。")
    if quotes["date"].n_unique() != len(quotes):
        raise HTTPException(422, "日期重复，请检查行情。")
    prices = dict(quotes.select("date", "close").iter_rows())
    close = np.asarray([prices.get(d, np.nan) for d in days], dtype=float)
    ends = np.cumsum([len(w) for w in weeks]) - 1
    result = risk.review_sessions(days, close, ends, peak_drop=peak_drop)
    if include_bars:
        weekly = (
            quotes.sort("date")
            .group_by(pl.col("date").dt.truncate("1w").alias("week"))
            .agg(
                pl.col("date").last(),
                pl.col("open").first(),
                _extreme("high"),
                _extreme("low"),
                pl.col("volume").sum(),
                pl.when(pl.col("amount").is_finite().fill_null(False).all())
                .then(pl.col("amount").sum())
                .alias("amount"),
            )
            .drop("week")
        )
        by_end = {week[-1][0]: i for i, week in enumerate(weeks)}
        for row in weekly.iter_rows(named=True):
            d = row.pop("date")
            if d in by_end:
                result["weeks"][by_end[d]].update(
                    {
                        k: v if v is not None and np.isfinite(v) else None
                        for k, v in row.items()
                    }
                )
    if enabled:
        # Daily guard can include this week. Phase must stop at the last closed week.
        by_day = {
            d: (h, lo, v)
            for d, v, h, lo in quotes.select(
                "date", "volume", "high", "low"
            ).iter_rows()
        }
        bars = np.full((len(weeks), 3), np.nan)
        for i, w in enumerate(weeks):
            if w[-1][0] not in by_day:
                continue
            h, lo, v = np.array([by_day[d] for d, _ in w if d in by_day], dtype=float).T
            bars[i] = (
                h.max() if (h > 0).all() else np.nan,
                lo.min() if (lo > 0).all() else np.nan,
                v.mean(),
            )
        result["phase_v1"] = phase.records(
            [w[-1][0].isoformat() for w in weeks],
            close[ends, None],
            bars[:, 0:1],
            bars[:, 1:2],
            bars[:, 2:3],
        )[0]
    if _stamp(refs) != stamp:
        raise HTTPException(409, "行情已更新，请重试。")
    return dict(symbol=symbol, week=end.isoformat(), verified=bool(paths), **result)


def snapshot(data, as_of=None):
    cut = complete_friday(as_of)
    window = calendar(data, cut, count=52)
    weeks = window[-50:]  # Preserve every existing signal and snapshot window.
    last = weeks[-1][-1][0]
    day = last.strftime("%Y%m%d")
    manifest = data / "research/p0/current.json"
    manifest_stamp = _stamp([manifest]) if manifest.exists() else ()
    paths = archive_paths(data, day)
    ths = data / "ext_data/ext_hy_ths/part.parquet"
    latest = cut == complete_friday() and 0 <= (cut - last).days < 7
    if not paths and (not latest or not ths.exists()):
        raise HTTPException(
            422, "缺少该日 P0 行业归档。同花顺行业快照仅供最新一周使用。"
        )
    refs = (paths or [ths]) + [p for w in window for _, p in w]
    stamps = _stamp(refs)

    def index_stamp():
        return _stamp([p for p in market.index_paths(data, weeks) if p.is_file()])

    index = index_stamp()
    pair = _concept_files(data, day) if paths else ()

    def concept_stamp():
        # Objects can be repaired in-place while current.json remains unchanged.
        try:
            return _stamp(pair[1:])
        except OSError:
            return ()

    concepts = concept_stamp()
    enabled = phase_enabled()

    def compute():
        check_dates(data, paths, weeks, cut)
        pool, source = membership(paths, day, ths, latest)
        periods = name_periods(data) if paths else None
        pool = dated_labels(pool, periods, day)
        # A prior peer may have since delisted or become ST. Use the union for
        # storage only and restore the exact stock order before any legacy signal.
        from . import history

        pools = [pool]
        if paths and len(weeks) >= 40:
            try:
                pools = history._pools(
                    data, weeks, cut, len(weeks) - min(13, len(weeks) - 35)
                )
            except HTTPException as exc:
                if exc.status_code != 422:
                    raise
        symbols = history._axis(pools).sort("symbol")
        axis = {key: i for i, key in enumerate(symbols["symbol"])}
        idx = [axis[s] for s in pool["symbol"]]
        history_window = weeks
        if paths and len(window) == 52:
            try:
                check_dates(data, paths, window, cut)
                history_window = window
            except HTTPException as exc:
                if exc.status_code != 422:
                    raise
                # Missing older sessions only suppress the optional annual high.
        full = list(
            price_arrays(history_window, symbols, include_low=True, include_open=True)
        )
        arrays = [a[-50:] for a in full]
        result = assemble(
            pool,
            [np.ascontiguousarray(x[:, idx]) for x in arrays[:6]],
            source,
            last,
            days=[w[-1][0].isoformat() for w in weeks] if enabled else None,
        )
        result["swing"] = swing.context(data, cut, weeks, paths, result)
        if not paths:
            end = json.loads(manifest.read_bytes())["end"] if manifest_stamp else None
            if end and end < day:
                covered = date.fromisoformat(end)
                result["swing"]["reason"] = (
                    f"行情已到 {last}，历史股票池和市值仅更新至 {covered}。本周精选暂停。"
                )
                for week in reversed(weeks[:-1]):
                    prior = week[-1][0]
                    friday = prior + timedelta(days=4 - prior.weekday())
                    if friday <= covered and archive_paths(
                        data, prior.strftime("%Y%m%d")
                    ):
                        result["swing"]["available_week"] = friday.isoformat()
                        break
            else:
                result["swing"]["reason"] = (
                    f"{last} 缺少历史股票池或行业成分，请同步周线研究数据。"
                )
        if paths:
            result["quality_v1"] = quality.project(
                weeks, pools, axis, arrays, highs=full[5]
            )
            result["quality_v1"]["valuations"] = quality.valuations(data, day)
            result["quality_v1"]["directions"] = quality.directions(
                pool, axis, arrays[0], result["swing"]["market"], weeks
            )
            result["quality_v1"]["tracking_only"] = mainlines.enrich(
                result["quality_v1"]["directions"],
                weeks,
                pools,
                axis,
                arrays[0],
                result["swing"]["market"],
            )
        result["concepts"], result["concept_metadata"] = concept_catalogue(
            data, day, files=pair
        )
        result["name_history"] = periods is not None
        result["weeks"] = len(weeks)
        result["evidence_version"] = "structure-1"
        result["lag"] = (cut - last).days
        if (
            index != index_stamp()
            or concepts != concept_stamp()
            or _stamp(refs) != stamps
            or manifest_stamp != (_stamp([manifest]) if manifest.exists() else ())
        ):
            raise HTTPException(409, "行情或归档刚完成更新，请重新扫描。")
        return json.dumps(
            result, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).encode()

    return _singleflight(
        (data, cut, enabled, manifest_stamp, stamps, index, concepts), compute
    )
