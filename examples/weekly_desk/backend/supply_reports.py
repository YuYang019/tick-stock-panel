"""Actual publication dates only. Prices and company facts have independent coverage."""

from bisect import bisect_left, bisect_right
from datetime import date, timedelta
from hashlib import sha256
import json
import re
from statistics import median

from fastapi import HTTPException
import polars as pl

from . import extension, guide_cohort, history

STEPS = (1, 3, 5, 10, 20)


def _announcement(root, symbol, cutoff):
    # When the canonical financial tables are absent the P0 calendar can
    # still establish an actual disclosure, never a scheduled release.
    base = root / "research/p0"
    manifest = base / "current.json"
    if not manifest.is_file():
        return None
    files = json.loads(manifest.read_bytes())["files"]
    through = cutoff.strftime("%Y%m%d")
    for key in sorted(files, reverse=True):
        if not re.fullmatch(r"disclosure_date/[0-9]{8}", key):
            continue
        period = key.split("/")[1]
        if period >= through:
            continue
        digest = files[key]["sha256"]
        if not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError("invalid disclosure")
        content = (base / "objects" / (digest + ".parquet")).read_bytes()
        if sha256(content).hexdigest() != digest:
            raise ValueError("invalid disclosure")
        df = pl.read_parquet(content, columns=["ts_code", "end_date", "actual_date"])
        dates = df.filter(
            (pl.col("ts_code") == symbol) & (pl.col("end_date") == period)
        )["actual_date"].to_list()
        known = {d for d in dates if d and period < d <= through}
        if len(known) > 1:
            raise ValueError("conflicting dates")
        if known:
            return date.fromisoformat(known.pop()), str(date.fromisoformat(period))
    return None


def _point(prices, symbol, n, day):
    if day is None:
        return dict(step=n, state="pending")

    def change(k):
        x = prices[k][: abs(n) + 1]
        if len(x) != abs(n) + 1 or None in x:
            return None
        return x[-1] / x[0] - 1

    stock = change(symbol)
    other = [v for k in prices if k != symbol and (v := change(k)) is not None]
    rel = stock - median(other) if len(other) >= 10 and stock is not None else None
    return dict(
        step=n,
        day=str(day),
        state="ok" if stock is not None else "missing",
        peers=len(other),
        gain=stock,
        relative=rel,
    )


def _path(view, symbol, day, period):
    weeks = extension.calendar(view.root, view.cut, count=10000)
    last = day - timedelta(days=(day.weekday() - 4) % 7 or 7)
    prev = next(w for w in reversed(weeks) if w[-1][0] <= last)
    pool = history._pools(view.root, [prev], last, warmup=0)[0].filter(
        ~pl.col("suspended").fill_null(False)
    )
    group = pool.filter(pl.col("symbol") == symbol)["l2_name"].item()
    if not group:
        raise ValueError("missing industry")
    codes = pool.filter(pl.col("l2_name") == group)["symbol"].to_list()
    dates = [p for w in weeks for p in w]
    days = [d for d, _ in dates]
    start = bisect_right(days, day) - 1
    before = bisect_left(days, day) - 1
    if start < 0 or before < 0 or days[-1] != date.fromisoformat(view.day):
        raise ValueError("unavailable date")
    pre = dates[max(0, before - 20) : before + 1]
    after = dates[start : start + 21]
    window = dates[max(0, before - 20) : start + 21]
    end = window[-1][0]
    paths = extension.archive_paths(view.root, end.strftime("%Y%m%d"))
    if not paths:
        raise ValueError("unverified date")
    extension.check_dates(view.root, paths, [window], end, daily=True)
    files = [p for _, p in window]
    stamp = extension._stamp(files)
    old = _point(guide_cohort._prices(pre, codes), symbol, -20, pre[-1][0])
    prices = guide_cohort._prices(after, codes)
    rows = [
        _point(prices, symbol, n, after[n][0] if n < len(after) else None)
        for n in STEPS
    ]
    if stamp != extension._stamp(files):
        raise HTTPException(409, "公告窗口行情已变化")
    return dict(
        published=str(day),
        period=period,
        base=str(days[start]),
        industry=group,
        pool=str(prev[-1][0]),
        pre=old,
        rows=rows,
    )


def reaction(view, symbol, rows, cutoff):
    manifest = view.root / "research/p0/current.json"
    if not manifest.is_file():
        return None
    stamp = extension._stamp([manifest])
    try:
        latest = max(
            ((date.fromisoformat(str(x["published"])), x["period"]) for x in rows),
            default=None,
        )
        if latest is None:
            latest = _announcement(view.root, symbol, cutoff)
        if not latest or latest[0] > cutoff:
            return None
        result = _path(view, symbol, *latest)
    except HTTPException as exc:
        if exc.status_code == 409:
            raise
        return None
    except (
        ValueError,
        IndexError,
        StopIteration,
        OSError,
        KeyError,
        TypeError,
        pl.exceptions.PolarsError,
    ):
        return None
    if stamp != extension._stamp([manifest]):
        raise HTTPException(409, "公告资料已变化")
    return result
