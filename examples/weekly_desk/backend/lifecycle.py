"""Dated market facts for the desk and public profile. No personal inputs."""

from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import math
from pathlib import Path

import numpy as np
from fastapi import HTTPException

from . import extension, priority_snapshot as priority, risk


def number(value):
    return float(value) if np.isfinite(value) else None


def structure(prices):
    """The final row always belongs to the last *completed* week."""
    ma = risk.aligned_mean(prices, 20)
    return ma[-1], ma[-5]


def events(close, high, volume, active, rps, markets, ten, thirty, tight):
    """Sparse week indices. A cross requires adjacent bars, never a future pivot."""
    n = len(close)
    twenty = risk.aligned_mean(close, 20)
    hot = risk.acceleration(close)
    masks = {
        k: np.zeros_like(active)
        for k in (
            "alert",
            "trend",
            "eligible",
            "excess",
            "lost10",
            "lost20",
            "recover",
            "breakout",
            "reset",
        )
    }
    for t in range(max(35, n - 53), n):
        x = close[t]
        barrier = high[t - 4 : t].max(0)
        rising = extension.above(ten[t], twenty[t]) & extension.above(
            twenty[t], twenty[t - 4]
        )
        up = extension.above(x, ten[t])
        over = extension.above(x, barrier)
        trend = (
            active[t]
            & extension.above(x, thirty[t])
            & extension.trend_signal(rps[t], rising, x, ten[t], barrier)
        )
        with np.errstate(invalid="ignore", divide="ignore"):
            rapid = extension.percentile(
                np.where(np.isfinite(rps[t]) | active[t], x / close[t - 2] - 1, np.nan)
            )
            gain = x / close[t - 13] - 1
            ratio = volume[t] / volume[t - 10 : t].mean(0)
            rebound = extension.reclaim_signal(close[: t + 1], volume[: t + 1])
            if t >= 48:
                rebound &= ~extension.reclaim_signal(close[: t - 12], volume[: t - 12])
        danger = hot[t - 3 : t + 1].any(0) & (x < close[t - 4 : t + 1].mean(0))
        previously = active[t - 1] & np.isfinite(ten[t - 1])
        masks["alert"][t] = (
            active[t]
            & up
            & over
            & (rapid >= 90)
            & (ratio >= 1.5)
            & ~trend
            & ~(rebound & up & extension.above(x, thirty[t]))
        )
        masks["trend"][t] = trend
        masks["eligible"][t] = trend & ~danger & (gain <= 0.5) & (markets[t] == "up")
        masks["excess"][t] = trend & (gain > 0.50)
        masks["lost10"][t] = (
            active[t] & previously & (close[t - 1] >= ten[t - 1]) & (x < ten[t])
        )
        masks["lost20"][t] = (
            active[t] & previously & (close[t - 1] >= twenty[t - 1]) & (x < twenty[t])
        )
        masks["recover"][t] = (
            active[t] & previously & (close[t - 1] < ten[t - 1]) & (x >= ten[t])
        )
        masks["breakout"][t] = active[t] & up & over & extension.above(x, thirty[t])
        masks["reset"][t] = trend & ~danger & tight[t] & (gain > 0.5)
    return masks


def rotate(rows, selected, recent):
    """Only release repeated slots from the first five. Preserve independent alerts."""
    seen = set(recent)
    seats = [i for i in reversed(range(min(5, len(selected)))) if selected[i] in seen][
        :2
    ]
    result = selected.copy()
    changes = []
    for row in rows:
        if not seats:
            break
        code = row["symbol"]
        if not row["alert"] or code in seen or code in selected:
            continue
        i = seats.pop(0)
        changes.append(dict(slot=i + 1, removed=selected[i], added=code))
        result[i] = code
    return dict(selected=result, changes=changes)


def recorded_in_week(frame):
    """A later batch run must not be mistaken for a contemporaneous list."""
    try:
        day = date.fromisoformat(frame["day"])
        start = datetime.combine(
            day + timedelta(days=4 - day.weekday()),
            datetime.min.time(),
            timezone(timedelta(hours=8)),
        ) + timedelta(hours=16)
        created = datetime.fromisoformat(frame["created_at"])
        return start <= created < start + timedelta(weeks=1)
    except (KeyError, TypeError, ValueError):
        return False


@lru_cache(maxsize=110)
def compact(path, revision, stamp, day, version=priority.VERSION):
    frame = priority.load(Path(path), revision, version)
    if not frame or frame["day"] != day:
        return None
    return dict(
        version=version,
        recorded=recorded_in_week(frame),
        source_id=frame.get("source_id"),
        revision=revision,
        ranks={r["symbol"]: r["rank"] for r in frame["rows"]},
        selected=tuple(frame["selected"]),
        alerts=tuple(r["symbol"] for r in frame["rows"] if r["alert"]),
        leaders=tuple(
            r["symbol"] for r in frame["rows"] if r.get("ranks", {}).get("leaders")
        ),
    )


def archive(view, span=52):
    """Validate the archived frame against the same historical inputs as /priority."""
    try:
        inputs = priority._inputs(view.root, view.cut)
        versions = priority._revisions(inputs)
    except (HTTPException, OSError, ValueError):
        return {}
    result = {}
    legacy = {}
    for day in list(versions)[-span:]:
        if day > view.day:
            continue
        path = priority._folder(view.root) / (day + ".json")
        version, revision = priority.VERSION, versions[day]
        if day < view.day and not path.exists():
            # Keep the original archive visible, never use legacy scores for comparisons.
            parent = path.parent.parent
            path = parent / "priority-2" / path.name
            version = "priority-2"
            if not path.exists():
                path = parent / path.name
                version = priority.LEGACY
            if version not in legacy:
                legacy[version] = priority._revisions(inputs, version)
            revision = legacy[version][day]
        try:
            st = path.stat()
        except FileNotFoundError:
            result[day] = None
            continue
        result[day] = compact(
            str(path), revision, (st.st_mtime_ns, st.st_size), day, version
        )
    return result


def review_boards(snapshots, requested):
    """Preserve live lists. Replay late lists with a fixed four-week warm-up.

    A background block can begin at any date. Its first selected list then
    had no prior exclusions. Reconstruct from verified raw ranks and alerts
    in an identical window, without writing to the archive or changing ranks.
    An absent week invalidates a reconstruction, never a live publication.
    """
    days = sorted(snapshots)
    wanted = set(requested)
    prepared = {}
    result = {}

    def valid(row):
        return row and row.get("version") == priority.VERSION

    for i, day in enumerate(days):
        row = snapshots[day]
        if day not in wanted or not valid(row):
            continue
        if row.get("recorded"):
            result[day] = row
            continue
        if i < 4:
            continue
        window = days[i - 4 : i + 1]
        if not all(valid(snapshots[stamp]) for stamp in window):
            continue
        history = []
        for stamp in window:
            item = snapshots[stamp]
            if item.get("recorded"):
                selected = item["selected"]
            else:
                if stamp not in prepared:
                    alerted = set(item["alerts"])
                    prepared[stamp] = [
                        dict(symbol=k, alert=k in alerted)
                        for k in sorted(item["ranks"], key=item["ranks"].get)
                    ]
                selected = tuple(priority.choose(prepared[stamp], history))
            history.append(dict(selected=selected))
        result[day] = dict(row, selected=history[-1]["selected"], reconstructed=True)
    return result


def _previous_picks(frame, snapshots):
    """Carry just the membership of the verified previous board, never returns."""
    day = frame.get("previous_day")
    row = snapshots.get(day)
    if (
        not day
        or day >= frame["day"]
        or not row
        or row.get("version") != priority.VERSION
        or not row.get("source_id")
        or not row.get("revision")
    ):
        return None
    symbols, ranks = row["selected"], row["ranks"]
    if any(k not in ranks for k in symbols):
        return None
    return dict(
        day=day,
        version=priority.VERSION,
        source_id=row["source_id"],
        revision=row["revision"],
        reconstructed=bool(row.get("reconstructed")),
        page=1,
        full=len(ranks),
        total=len(symbols),
        selected=list(symbols),
        items=[dict(symbol=k, rank=ranks[k]) for k in symbols],
    )


def recent_picks(view, snapshots=None):
    """Return four prior verified lists, without scores, account or outcomes."""
    if snapshots is None:
        snapshots = archive(view, 9)
    days = sorted(d for d in snapshots if d < view.day)[-4:]
    verified = review_boards(snapshots, days)
    return [
        item
        for day in days
        if (item := _previous_picks(dict(day=view.day, previous_day=day), verified))
    ]


def fill_recent(view):
    """Finish a cold watch window after the current list is already visible.

    At most two five-week blocks cover the preceding eight trading weeks.
    Only request absent raw archives. Never rerank today's list or substitute
    a later one. A concurrent scheduled job may finish
    the same work before this call obtains the writer lock.
    """
    from .agent import View

    snapshots = archive(view, 9)
    for _ in range(2):
        missing = [
            d
            for d, row in snapshots.items()
            if d < view.day and (row or {}).get("version") != priority.VERSION
        ]
        if not missing or len(recent_picks(view, snapshots)) == 4:
            break
        stamp = max(missing)
        day = date.fromisoformat(stamp)
        prior = View(view.root, day + timedelta(days=4 - day.weekday()))
        if prior.day != stamp:
            raise HTTPException(409, "交易周发生变化，请重新扫描")
        priority.read(prior)
        snapshots = archive(view, 9)
    return recent_picks(view, snapshots)


def reading(view, frame):
    snapshots = archive(view, 53)
    verified = recent_picks(view, snapshots)
    past = []
    for day, row in snapshots.items():
        if day == view.day:
            break
        if row is None:
            past = []
            continue
        recent = {s for group in past[-4:] for s in group}
        alt = rotate(
            (dict(symbol=s, alert=True) for s in row["alerts"]),
            list(row["selected"]),
            recent,
        )
        past.append(alt["selected"])
    complete = len(past) >= 4 and len(frame["selected"]) == 10
    fresh = (
        rotate(
            frame["rows"], frame["selected"], {s for group in past[-4:] for s in group}
        )
        if complete
        else dict(selected=frame["selected"], changes=[])
    )
    first100 = []
    prev = {
        r["symbol"]
        for r in frame["rows"]
        if r.get("previous") is not None and r["previous"] <= 100
    }
    for r in frame["rows"][:100]:
        if frame.get("previous_day") and r["symbol"] not in prev:
            first100.append(r["symbol"])
    seen = {
        s
        for row in list(snapshots.values())[-52:]
        if row
        for s in list(row["ranks"])[:100]
    }
    return dict(
        rotation=fresh,
        rotation_ready=complete,
        previous_picks=next(
            (r for r in verified if r["day"] == frame.get("previous_day")), None
        ),
        recent_picks=verified,
        entered100=first100,
        watched100=sorted(seen),
    )


def milestones(rows):
    """Within the published window only. Never count an archive gap as a rank."""
    result = {}
    for key in (
        "trend",
        "top100",
        "short",
        "breakout",
        "sustained",
        "lifting",
        "shift",
        "shift_held",
    ):
        dates = [r["day"] for r in rows if key in r["events"]]
        if dates:
            result[key] = dict(first=dates[0], latest=dates[-1], weeks=len(dates))
    ranks = [r["rank"] for r in rows if r["rank"]]
    result["best_rank"] = min(ranks, default=None)
    return result


def profile(view, symbol):
    from . import waves

    view.stock(symbol)
    wave = waves.projection(view)
    entry = wave["rows"].get(symbol)
    if entry is None:
        raise HTTPException(422, "个股周线资料不足")
    dates = wave["ends"]
    first = max(35, len(dates) - 52)
    history = archive(view, 53)
    rows = []
    flags = entry["events"]
    data = wave.get("trace", {}).get(symbol)
    for i in range(first, len(dates)):
        day = dates[i]
        frame = history.get(day)
        rank = frame["ranks"].get(symbol) if frame else None
        tags = [k for k, indices in flags.items() if i in indices]
        if frame and rank and rank <= 100:
            tags.append("top100")
        if frame and symbol in frame["selected"]:
            tags.append("short")
        rows.append(
            dict(
                day=day,
                events=tags,
                rank=rank,
                market=wave["regimes"][i],
                archived=bool(frame),
                rank_version=frame.get("version") if frame else None,
                **(
                    dict(
                        zip(
                            ("close", "ma10", "ma20", "rps", "volume_ratio", "gain13"),
                            data[i - first],
                            strict=True,
                        )
                    )
                    if data
                    else {}
                ),
            )
        )
    return dict(
        version="life-1",
        day=view.day,
        source_id=view.source,
        symbol=symbol,
        price_basis="qfq",
        weeks=rows,
        leadership=entry.get("leadership"),
        shift=entry.get("shift"),
        companions=entry.get("companions"),
        milestones=milestones(rows),
        ma20=entry["ma20"],
        ma20_prior=entry["ma20_prior"],
        archive_weeks=sum(x["archived"] for x in rows),
        coverage="historical_rules",
        permission="market_and_stock_only",
    )


def pressure(stock, qty, assets):
    """Convert the weekly adjusted support level to the current raw price basis."""
    close, raw, level = (stock.get(k) for k in ("close", "raw_close", "ma20"))
    if not all(
        isinstance(x, (int, float)) and math.isfinite(x) and x > 0
        for x in (close, raw, level, qty)
    ):
        return None
    loss = max(0.0, 1 - level / close) * raw * qty
    return dict(
        line=level,
        raw_line=raw * level / close,
        below=close < level,
        loss=loss,
        weight=loss / assets if assets and assets > 0 else None,
    )


def holding_path(report, symbol, days, slots):
    """Describe only orders and completed-day cash visible on these dates."""
    if not report:
        return []
    account = next(
        (a for a in report["accounts"] if a["group"] == "A" and a["slots"] == slots),
        None,
    )
    if not account:
        return []
    equity = {a["day"]: a for a in account["curve"]}
    if not days:
        return []
    events = [
        r for r in account["events"] if r["symbol"] == symbol and r["day"] <= days[-1]
    ]
    occupied = set()
    for trade in account["trades"]:
        if trade["symbol"] == symbol:
            occupied.update(
                d
                for d in days
                if trade["buy"] <= d and (not trade["exit"] or d < trade["exit"])
            )
    # A Monday fill belongs to that completed week, never to the previous signal.
    weekly = {}
    for event in events:
        week = date.fromisoformat(event["day"]).isocalendar()[:2]
        weekly.setdefault(week, []).append(event)
    result = []
    for day in days:
        if day not in equity:
            continue
        point = equity[day]
        seen = [
            event
            for event in weekly.get(date.fromisoformat(day).isocalendar()[:2], [])
            if event["day"] <= day
        ]
        reason = (
            "owned"
            if day in occupied
            else "pause"
            if point["paused"]
            else "full"
            if point["count"] >= slots
            else "cash"
            if point["cash"] <= 0
            else "queue"
        )
        item = dict(day=day, count=point["count"], slots=slots, reason=reason)
        if seen:
            item["orders"] = [
                dict(day=r["day"], status=r["status"], action=r["action"]) for r in seen
            ]
        result.append(item)
    return result


def review(view, symbol, slots):
    from . import validation

    life = profile(view, symbol)
    dates = [r["day"] for r in life["weeks"]]
    status, report = validation._status(view.root, "historical", None)
    details = holding_path(report, symbol, dates, slots)
    return view.reply(
        symbol=symbol,
        slots=slots,
        rows=details,
        version=status.get("head", {}).get("revision") if status.get("head") else None,
    )


def warm_history(root, cut):
    """Backfill at most one missing block (five weeks) per scheduled check."""
    from .agent import View
    from datetime import date, timedelta

    view = View(root, cut)
    for day, found in reversed(archive(view, 53).items()):
        if not found or found.get("version") != priority.VERSION:
            session = date.fromisoformat(day)
            prior = View(root, session + timedelta(days=4 - session.weekday()))
            if prior.day != day:
                return
            priority.read(prior, scheduled=False)
            return
