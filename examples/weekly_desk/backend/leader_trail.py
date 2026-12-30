"""Read-only price paths of the leaders retained on each completed week.

Store only a public price step per code and week. A step always divides two
closes from the same adjusted series. A later split must not appear as a fall.
"""

from bisect import bisect_right
import logging
from math import isclose, isfinite

from fastapi import HTTPException
import polars as pl

from . import extension, line_signals, review

PRIOR = 13


def _positive(q):
    return type(q) in (int, float) and isfinite(q) and q > 0


def _raw(weeks, symbols, frames):
    """Raw closes certify the shared endpoint between separate vintages."""
    data = pl.scan_parquet(
        [w[-1][1] for w in weeks],
        schema={"date": pl.Date, "symbol": pl.String, "raw_close": pl.Float64},
        hive_partitioning=False,
        extra_columns="ignore",
        missing_columns="insert",
    )
    rows = data.filter(
        pl.col("symbol").is_in(sorted(symbols)),
        pl.col("raw_close").is_finite(),
        pl.col("raw_close") > 0,
    ).collect()
    result = {(d.isoformat(), k): raw for d, k, raw in rows.iter_rows()}
    for frame in frames:
        for k in symbols:
            raw = frame["facts"].get(k, {}).get("close")
            if _positive(raw):
                result.setdefault((frame["day"], k), raw)
    return result


def _prices(view, frames, symbols, *, sealing=False):
    """Each mark stores raw close, weekly factor, 13-week return, prior raw close."""
    if not symbols:
        return {}
    # All inputs are covered by the enclosing line_signals revision checks.
    # Read only weekly endpoints and never repeat the scan for each cohort.
    try:
        weeks = extension.calendar(view.root, view.cut, count=line_signals.WINDOW)
        if weeks[-1][-1][0].isoformat() != view.day:
            raise HTTPException(409, "周收刚更新，请重新核对")
        if sealing:
            weeks = [weeks[-PRIOR - 1], weeks[-2], weeks[-1]]
        index, close = review.close_panel(weeks, symbols)
        prices = _raw(weeks[1 if sealing else PRIOR - 1 :], symbols, frames)
    except (OSError, ValueError, pl.exceptions.PolarsError, HTTPException) as error:
        if isinstance(error, HTTPException) and error.status_code == 409:
            raise
        logging.getLogger(__name__).warning("原批周收行情暂不可用", exc_info=True)
        return {}

    marks = {}
    for t in range(2 if sealing else PRIOR, len(weeks)):
        day = weeks[t][-1][0].isoformat()
        previous = weeks[t - 1][-1][0].isoformat()
        rows = {}
        for k, j in index.items():
            q = float(close[t, j])
            if not _positive(q):
                rows[k] = None
                continue
            prev = float(close[t - 1, j])
            base = float(close[0 if sealing else t - PRIOR, j])
            rows[k] = [
                prices.get((day, k)),
                q / prev if _positive(prev) else None,
                q / base - 1 if _positive(base) else None,
                prices.get((previous, k)),
            ]
        marks[day] = dict(previous=previous, rows=rows)
    return marks


def capture(view, frame, scopes):
    symbols = {
        k
        for scope in scopes
        if scope
        for g in scope["groups"]
        if not g["weak"]
        for k in g["leaders"]
    }
    return _prices(view, [frame], symbols, sealing=True).get(view.day)


def _row(mark, k, prior):
    if not isinstance(mark, dict) or not isinstance(mark.get("rows"), dict):
        return None
    if prior and mark.get("previous") != prior:
        return None
    row = mark["rows"].get(k)
    if not isinstance(row, list) or len(row) not in (3, 4):
        return None
    raw, step, rise = row[:3]
    if raw is not None and not _positive(raw):
        return None
    if (prior or step is not None) and not _positive(step):
        return None
    if rise is not None and (
        type(rise) not in (int, float) or not isfinite(rise) or rise <= -1
    ):
        return None
    return row


def _changed(original, current):
    return any(
        a is not None
        and b is not None
        and not isclose(a, b, rel_tol=1e-8, abs_tol=1e-10)
        for a, b in zip(original[:3], current[:3], strict=True)
    )


def _continuous(k, row, raw, previous, fresh, frozen, prior_frozen):
    if len(row) == 4:
        base = row[3]
    elif frozen:
        # Historical three-field marks only connect to another sealed mark.
        return prior_frozen
    else:
        preceding = _row(fresh.get(previous), k, None)
        base = preceding and preceding[0]
    return _positive(base) and _positive(raw) and isclose(raw, base, abs_tol=1e-5)


def _walk(k, entry, dates, sealed, fresh):
    first = peak_day = last = dates[0]
    raw = peak_price = entry
    rise = gap = None
    peak = value = 1.0
    high_at = age = 0
    episodes = []
    rebuilt = revised = False
    prior_frozen = False
    for i, day in enumerate(dates):
        previous = dates[i - 1] if i else None
        mark = sealed.get(day)
        frozen = _row(mark, k, previous)
        latest = _row(fresh.get(day), k, previous)
        # A missing historical field can be reconstructed. A recorded gap
        # was a real observation and must never become a first recovery.
        if (
            not frozen
            and isinstance(mark, dict)
            and isinstance(mark.get("rows"), dict)
            and k in mark["rows"]
        ):
            gap = day
            revised |= bool(latest)
            break
        row = frozen or latest
        if not row:
            # Even legacy records certify the starting close. No price gap
            # certifies the path, let alone the first week of a recovery.
            if not previous:
                continue
            gap = day
            break
        if not frozen:
            rebuilt = True
        if frozen and day in fresh and (not latest or _changed(frozen, latest)):
            revised = True
        if previous and not _continuous(
            k, row, raw, previous, fresh, bool(frozen), prior_frozen
        ):
            gap, revised = day, True
            break
        prior_frozen = bool(frozen)
        if not previous:
            rise = row[2]
            if row[0] and not isclose(row[0], entry, abs_tol=1e-5):
                revised = True
            continue
        _, step, gain13 = row[:3]
        if not _positive(value * step):
            gap = day
            break
        value *= step
        raw = row[0]
        age, last = i, day
        if value >= peak or isclose(value, peak, rel_tol=1e-12):
            if episodes and not episodes[-1]["recovered"]:
                episodes[-1]["recovered"] = day
            peak_day, peak_price, rise, high_at, peak = day, raw, gain13, i, value
        else:
            if not episodes or episodes[-1]["recovered"]:
                episodes.append(
                    dict(
                        peak_day=peak_day,
                        peak_price=peak_price,
                        rise13=rise,
                        start=day,
                        low_day=day,
                        loss=0.0,
                        recovered=None,
                    )
                )
            if 1 - value / peak > episodes[-1]["loss"]:
                episodes[-1].update(low_day=day, loss=1 - value / peak)
    return dict(
        origin=first,
        last_day=last,
        gap=gap,
        peak_day=peak_day,
        peak_price=peak_price,
        level=raw * peak / value if raw else None,
        rise13=rise,
        weeks=age - high_at,
        drawdown=1 - value / peak,
        episodes=episodes,
        reconstructed=rebuilt,
        revised=revised,
    )


def attach(batches, sealed, fresh, through):
    """Annotate only the newly projected public copy, never cached originals."""
    days = sorted({d for d in sealed.keys() | fresh.keys() if d <= through} | {through})
    for batch in batches:
        day = batch["day"]
        if day > through or batch["rebuilt"]:
            continue
        dates = [day] + days[bisect_right(days, day) :]
        for k, v in batch["values"].items():
            v["tracking"] = _walk(k, v["price"], dates, sealed, fresh)


def project(view, frames, saved, batches):
    symbols = {k for a in batches if not a["rebuilt"] for k in a["values"]}
    if symbols:
        fresh = _prices(view, frames, symbols)
        attach(
            batches,
            {d: rec.get("leader_step") for d, rec in saved.items()},
            fresh,
            view.day,
        )
