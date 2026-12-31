"""Revisit a public cohort without substituting the survivors of a later week."""

from datetime import date, datetime, timedelta, timezone
from math import isfinite
from types import SimpleNamespace

from fastapi import HTTPException
import polars as pl

from . import extension, line_log, line_signals

HORIZON = 13


def _prices(pairs, symbols):
    # Require an exact partition date. Two rows for a code are not a usable quote.
    batches = []
    for day, path in pairs:
        frame = pl.scan_parquet(path, hive_partitioning=False)
        if not {"symbol", "date", "close", "volume"} <= set(frame.collect_schema()):
            continue
        batches.append(
            frame.filter(
                pl.col("symbol").is_in(symbols) & (pl.col("date") == day)
            ).select(
                "symbol",
                "date",
                pl.col("close", "volume").cast(pl.Float64, strict=False),
            )
        )
    ticks = {}
    if batches:
        quotes = (
            pl.concat(batches)
            .group_by("symbol", "date")
            .agg(pl.len().alias("n"), pl.col("close", "volume").first())
            .filter(
                (pl.col("n") == 1)
                & pl.col("close").is_finite()
                & (pl.col("close") > 0)
                & pl.col("volume").is_finite()
                & (pl.col("volume") > 0)
            )
            .collect()
        )
        ticks = {(k, day): p for k, day, _, p, _ in quotes.iter_rows()}
    result = {}
    for k in symbols:
        base = ticks.get((k, pairs[0][0]))
        values = []
        for d, _ in pairs:
            price = ticks.get((k, d))
            normalized = price / base * 100 if base and price else None
            values.append(normalized if normalized and isfinite(normalized) else None)
        result[k] = values
    return result


def _saved_stamp(view, day):
    path = line_log._folder(view.root) / (day + ".json")
    return extension._stamp([path])[0] if path.is_file() else None


def _inputs(view, target):
    weeks = extension.calendar(view.root, view.cut, count=10000)
    if weeks[-1][-1][0].isoformat() != view.day:
        raise HTTPException(409, "交易周已变化，请重新扫描")
    if target and (target > date.fromisoformat(view.day) or target < weeks[0][-1][0]):
        raise HTTPException(422, "请选择当前周收及以前有行情的日期")
    # A mid-week date can only select an already completed weekly close.
    idx = (
        max(i for i, w in enumerate(weeks) if w[-1][0] <= target)
        if target
        else max(35, len(weeks) - 1 - HORIZON)
    )
    window = weeks[idx : idx + HORIZON + 1]
    first = window[0][-1][0]
    prior = SimpleNamespace(
        root=view.root, day=str(first), cut=first + timedelta(days=4 - first.weekday())
    )
    revisions = line_signals.revisions(prior, 1)
    pairs = [window[0][-1]] + [item for week in window[1:] for item in week]
    stamp = (
        _saved_stamp(view, str(first)),
        tuple(revisions.items()),
        extension._stamp([p for _, p in pairs]),
    )
    return window, prior, pairs, stamp


def read(view, origin: date | None = None, industry: str | None = None):
    window, prior, pairs, stamp = _inputs(view, origin)
    archive = extension.archive_paths(view.root, pairs[-1][0].strftime("%Y%m%d"))
    extension.check_dates(view.root, archive, window, window[-1][-1][0], daily=True)
    saved = line_log._saved(stamp[0][0], stamp[0]) if stamp[0] else None
    if stamp[0] and not saved:
        raise HTTPException(422, "该周留存名单损坏，不能用事后重建覆盖")
    # A Friday's list can be filed over the weekend or on the following workdays.
    # Never let a later capture replace the list on an earlier replay.
    captured = None
    if saved:
        registered = datetime.fromisoformat(saved["created_at"])
        filed = registered.astimezone(timezone(timedelta(hours=8))).date()
        if filed > view.cut:
            saved = None
        else:
            captured = filed.isoformat()
    frame = line_signals.frames(prior, 1)[-1]
    if frame["day"] != prior.day or dict(stamp[1]).get(prior.day) != frame["revision"]:
        raise HTTPException(409, "原周行情有变化，请重新核对")
    current = line_log._groups(frame)
    rows = saved["groups"] if saved else current
    facts = saved["facts"] if saved else frame["facts"]
    selected = (
        next((g for g in rows if g["name"] == industry), None) if industry else None
    )
    if industry and not selected:
        raise HTTPException(404, "该周没有这个原始批次")
    selected = selected or max(rows, key=lambda g: len(g["candidates"]), default=None)
    names = [dict(name=g["name"], size=len(g["candidates"])) for g in rows]
    source = "rebuilt"
    if saved:
        source = (
            "observed"
            if current == rows and saved["input_id"] == frame["revision"]
            else "revised"
        )
    symbols = selected["candidates"] if selected else []
    prices = _prices(pairs, symbols) if symbols else {}
    if _inputs(view, origin)[-1] != stamp or view.version() != view.stamp:
        raise HTTPException(409, "行情或原始批次已更新，请重新核对")
    return dict(
        day=view.day,
        source_id=view.source,
        origin=prior.day,
        origin_type=source,
        captured=captured,
        through=str(pairs[-1][0]),
        periods=len(window) - 1,
        days=[str(d) for d, _ in pairs],
        week_ends=[str(week[-1][0]) for week in window],
        groups=names,
        industry=selected["name"] if selected else None,
        ready=bool(symbols),
        reason=""
        if symbols
        else (
            "这一周没有主线突破批次，请换一个日期。"
            if frame["queue_ready"]
            else "这周的行业或突破排序资料不足。"
        ),
        members=[
            dict(symbol=k, name=facts[k]["name"] or k, values=prices[k])
            for k in symbols
        ],
    )
