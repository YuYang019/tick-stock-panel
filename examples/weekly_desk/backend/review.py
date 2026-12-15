"""Read-only, as-of review of weekly selections and their subsequent 26 closes."""

import hashlib
import json
from collections import defaultdict
from datetime import date

import numpy as np
import polars as pl
from fastapi import HTTPException

from . import extension, swing

HORIZON = 26


def read_board(path):
    stamp = path.parent.name
    obj = json.loads(path.read_bytes())
    digest = obj.pop("revision", None)
    actual = swing._digest(obj)
    if digest != actual or digest != path.stem:
        raise ValueError(f"{stamp} 归档 SHA-256 或文件名不匹配")
    if (
        obj["version"] != "swing-v1"
        or obj.get("ready", True) is not True
        or obj["day"] != stamp
        or obj["market"]["day"] != stamp
    ):
        raise ValueError(f"{stamp} 版本、就绪状态或市场日期不匹配")
    ranks = {r["symbol"]: r["trend_rank"] for r in obj["candidates"]}
    if len(ranks) != len(obj["candidates"]) or any(
        not isinstance(s, str)
        or not s
        or (rank is not None and (type(rank) is not int or rank < 1))
        for s, rank in ranks.items()
    ):
        raise ValueError(f"{stamp} 候选代码或趋势名次异常")
    trend = [s for s, rank in ranks.items() if rank is not None]
    if sorted(rank for rank in ranks.values() if rank is not None) != list(
        range(1, len(trend) + 1)
    ):
        raise ValueError(f"{stamp} 趋势排名不连续")
    trend.sort(key=ranks.get)
    for method in ("picks", "cap_picks", "focus_picks"):
        if method == "focus_picks" and method not in obj:
            continue
        names = obj[method]
        if (
            not isinstance(names, list)
            or len(names) > (8 if method == "focus_picks" else 3)
            or len(names) != len(set(names))
            or not set(names).issubset(trend)
        ):
            raise ValueError(f"{stamp} {method} 范围、数量或重复不符")
    reversal = obj.get("reversal")
    if reversal is not None and (
        not isinstance(reversal, list)
        or len(set(reversal)) != len(reversal)
        or not set(reversal).issubset(ranks)
    ):
        raise ValueError(f"{stamp} 收复名单异常")
    return dict(
        day=stamp,
        state=obj["market"]["state"],
        revision=digest,
        trend=trend,
        picks=obj["picks"],
        cap_picks=obj["cap_picks"],
        focus=obj.get("focus_picks"),
        reversal=reversal,
    )


def close_panel(weeks, symbols):
    ends = [w[-1][0].isoformat() for w in weeks]
    # Re-read BOTH the signal close and future closes from these adjusted files.
    # Archive initial_close can refer to another date and adjustment vintage.
    index = {s: j for j, s in enumerate(sorted(symbols))}
    close = np.full((len(ends), len(index)), np.nan)
    for i, w in enumerate(weeks):
        stamp, path = w[-1]
        bars = pl.read_parquet(path, columns=["date", "symbol", "volume", "close"])
        if (
            not len(bars)
            or bars["date"].null_count()
            or not (bars["date"].cast(pl.Date) == stamp).all()
            or bars["symbol"].n_unique() != len(bars)
        ):
            raise ValueError(f"{stamp} 周末分区缺失、日期不符或代码重复")
        valid = bars.filter(
            pl.col("volume").is_finite(),
            pl.col("volume") > 0,
            pl.col("close").is_finite(),
            pl.col("close") > 0,
        )
        for s, price in valid.select("symbol", "close").iter_rows():
            if s in index:
                close[i, index[s]] = price
    return index, close


def events(symbols, i, ends, index, close):
    """Only called once all 26 future market weeks have elapsed."""
    start = close[i, [index[s] for s in symbols]]
    if not np.isfinite(start).all():
        raise ValueError(f"{ends[i]} 缺少信号周收，不能核对原名单")
    future = close[i + 1 : i + 1 + HORIZON, [index[s] for s in symbols]]
    if future.shape[0] != HORIZON:
        raise ValueError("未到期")
    ratio = future / start
    up, down = ratio >= 1.5 - 1e-10, ratio <= 0.8 + 1e-10
    missing = np.isnan(ratio).sum(axis=0)
    for j, s in enumerate(symbols):
        u = ends[i + 1 + up[:, j].argmax()] if up[:, j].any() else ""
        d = ends[i + 1 + down[:, j].argmax()] if down[:, j].any() else ""
        outcome = "before" if u and (not d or u < d) else "risk" if d else "neither"
        yield dict(
            day=ends[i],
            symbol=s,
            base=start[j],
            up_day=u,
            down_day=d,
            outcome=outcome,
            end=int(up[-1, j]),
            missing=int(missing[j]),
        )


def _lead_board(path):
    from . import changes

    day = path.parent.name
    data = json.loads(path.read_bytes())
    digest = data.pop("revision", None)
    if (
        digest != path.stem
        or digest != hashlib.sha256(changes._encode(data)).hexdigest()
    ):
        raise ValueError(f"{day} 归档 SHA-256 或文件名不匹配")
    watch = data.get("lead")
    stocks = watch.get("stocks") if watch else None
    if data["day"] != day or data["rule"] != changes.VERSION:
        raise ValueError("行业归档版本或日期不匹配")
    if stocks is None:
        return None
    if watch["day"] != day or stocks["day"] != day or stocks["rule"] != "stock-lead-1":
        raise ValueError("背离轮动版本或日期不匹配")
    # Pre-phase stock-lead-1 lists have ordered items but no numeric rank.
    items = stocks["items"]
    names = [r["symbol"] for r in items]
    if (
        len(names) > 10
        or len(names) != len(set(names))
        or not all(isinstance(s, str) and s for s in names)
        or any(row.get("rank", i) != i for i, row in enumerate(items, 1))
    ):
        raise ValueError("背离轮动归档名次异常")
    return dict(lead=names, revision=digest)


def _boards(source, weeks, objects, members, stamp, archived):
    boards = {}
    conflicts = 0
    if source == "rebuild":
        last3, last8 = {}, {}
        for i, (d, items) in enumerate(swing._history(weeks, objects, members, stamp)):
            _, trend, reversal, picks, focus = swing.week_lists(items, i, last3, last8)
            boards[date.fromisoformat(d).isoformat()] = dict(
                trend=trend, reversal=reversal, picks=picks, focus=focus
            )
    else:
        by_day = defaultdict(list)
        for file, *_ in archived:
            by_day[file.parent.name].append(file)
        for day, paths in by_day.items():
            # Never choose the most favorable result or the most recent revision.
            if len(paths) != 1:
                conflicts += 1
                continue
            record = _lead_board(paths[0]) if source == "lead" else read_board(paths[0])
            if record:
                boards[day] = record
    return boards, conflicts


def _names(members, periods=None):
    intervals = defaultdict(list)
    if periods is not None:
        for sym, name, start, end in periods.iter_rows():
            intervals[sym].append((start, end or "99999999", name))
    rows = (
        pl.concat(
            [
                pl.read_parquet(p, columns=["ts_code", "name", "in_date", "out_date"])
                for p in members
            ],
            how="vertical_relaxed",
        )
        .drop_nulls(["name", "in_date"])
        .sort("in_date", descending=True)
    )
    for sym, name, start, end in rows.iter_rows():
        intervals[sym].append((start, end or "99999999", name))
    return intervals


_SCHEMA = dict(
    day=pl.String,
    symbol=pl.String,
    name=pl.String,
    rank=pl.Int64,
    base=pl.Float64,
    through=pl.String,
    up_day=pl.String,
    down_day=pl.String,
    outcome=pl.String,
    missing=pl.Int64,
    revision=pl.String,
)


def _evaluate(weeks, boards, members, buckets, conflicts, periods=None):
    """One point-in-time panel, shared across budgets, filters and pages."""
    # Sparse archives need no prices before their first eligible observation.
    window = len(weeks)
    first = min(boards, default="9999-12-31")
    weeks = [w for w in weeks if w[-1][0].isoformat() >= first]
    ends = [w[-1][0].isoformat() for w in weeks]
    symbols = {s for b in boards.values() for k in buckets for s in (b.get(k) or [])}
    index, close = close_panel(weeks, symbols) if symbols else ({}, None)
    names = _names(members, periods) if symbols else {}
    periods = defaultdict(int)
    available = defaultdict(int)
    rows = defaultdict(list)
    for i in reversed(range(len(ends))):
        day = ends[i]
        board = boards.get(day)
        if board is None:
            continue
        stamp = day.replace("-", "")
        through = ends[i + HORIZON] if i + HORIZON < len(ends) else None
        pool = list(dict.fromkeys(s for k in buckets for s in (board.get(k) or [])))
        scored = {}
        if through and pool:
            scored = {r["symbol"]: r for r in events(pool, i, ends, index, close)}
        for bucket in buckets:
            if board.get(bucket) is None:
                continue
            available[bucket] += 1
            periods[bucket] += int(through is not None)
            for rank, s in enumerate(board[bucket], 1):
                record = scored.get(s, {})
                base = close[i, index[s]]
                if not np.isfinite(base):
                    raise ValueError(f"{day} 缺少信号周收，不能核对原名单")
                name = next((n for a, b, n in names[s] if a <= stamp <= b), s)
                rows[bucket].append(
                    (
                        day,
                        s,
                        name,
                        rank,
                        base,
                        through,
                        record.get("up_day") or None,
                        record.get("down_day") or None,
                        record.get("outcome", "pending"),
                        record.get("missing"),
                        board.get("revision"),
                    )
                )
    results = {}
    for bucket in buckets:
        frame = pl.DataFrame(rows[bucket], schema=_SCHEMA, orient="row")
        counts = dict(frame.group_by("outcome").len().iter_rows())
        hits = frame.filter(pl.col("outcome") == "before")["day"].n_unique()
        summary = dict(
            weeks=periods[bucket],
            hit_weeks=hits,
            n=len(frame) - counts.get("pending", 0),
            **{k: counts.get(k, 0) for k in ("pending", "before", "risk", "neither")},
            unavailable_weeks=window - available[bucket],
            conflict_weeks=conflicts,
        )
        results[bucket] = (frame, summary)
    return results


def read(
    root,
    as_of=None,
    *,
    bucket="picks",
    origin="rebuild",
    outcome="all",
    q="",
    page=1,
    size=10,
):
    if bucket == "lead" and origin != "archive":
        raise HTTPException(422, "背离与轮动只复核实际留存的周线归档。")
    cut = extension.complete_friday(as_of)
    source = "lead" if bucket == "lead" else origin
    buckets = ("lead",) if source == "lead" else ("picks", "focus", "trend", "reversal")

    def prepare():
        weeks = extension.calendar(root, cut)
        paths = extension.archive_paths(root, weeks[-1][-1][0].strftime("%Y%m%d"))
        if not paths:
            raise HTTPException(422, "缺少 P0 交易日历与历史成分，无法复核。")
        weeks, objects, stamp = swing.inputs(root, cut, paths)
        start = next(
            (
                i
                for i, w in enumerate(weeks)
                if w[-1][0] >= swing.START
                and (source != "rebuild" or i >= swing.WARMUP)
            ),
            None,
        )
        if start is None:
            raise HTTPException(422, "可用历史过短，暂无可复核信号周。")
        dates = {w[-1][0].isoformat() for w in weeks[start:]}
        archived = ()
        if source != "rebuild":
            base = (
                root
                / "research"
                / ("weekly-desk" if source == "lead" else "weekly-swing")
            )
            archived = extension._stamp(
                sorted(
                    p for p in base.glob("????-??-??/*.json") if p.parent.name in dates
                )
            )
        return weeks, objects, paths, start, stamp, archived

    weeks, objects, paths, start, stamp, archived = prepare()

    def compute():
        extension.check_dates(root, paths, weeks, cut)
        boards, conflicts = _boards(source, weeks, objects, paths[1:], stamp, archived)
        data = _evaluate(
            weeks[start:],
            boards,
            paths[1:],
            buckets,
            conflicts,
            extension.name_periods(root),
        )
        if (stamp, archived) != prepare()[-2:]:
            raise HTTPException(409, "行情或归档已更新，请重试。")
        return data

    cached = extension._singleflight(
        ("review", root, cut, source, stamp, archived), compute
    )
    rows, summary = cached[bucket]
    if outcome == "mature":
        rows = rows.filter(pl.col("through").is_not_null())
    elif outcome != "all":
        rows = rows.filter(pl.col("outcome") == outcome)
    if keyword := q.strip().lower():
        rows = rows.filter(
            pl.any_horizontal(
                pl.col("name", "symbol", "day")
                .str.to_lowercase()
                .str.contains(keyword, literal=True)
            )
        )
    return dict(
        day=weeks[-1][-1][0].isoformat(),
        since=weeks[start][-1][0].isoformat(),
        bucket=bucket,
        origin=origin,
        summary=summary,
        total=len(rows),
        page=page,
        size=size,
        rows=rows.slice((page - 1) * size, size).to_dicts(),
    )
