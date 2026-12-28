"""Public, read-only competitors to priority-3. No holdings or order inputs.

Only the existing unattended weekly close can freeze a new forward observation.
Browsing or reconstructing a past week can never create a live observation.
"""

from datetime import datetime, timedelta, timezone
from hashlib import sha256
from threading import Lock

from . import lifecycle, priority_snapshot as priority

VERSION = "reading-1"
CUTOFF = "2026-12-18"
WARMUP = 4
HISTORY = 2 * WARMUP + 1
# Four prior lists can themselves depend on earlier exclusions. Reuse the
# desk’s full annual archive when available instead of resetting at week nine.
LOOKBACK = 53
_lock = Lock()


def select(frame, seen):
    """S10. Keep five, prefer persistent price leaders among fresh names.

    Stable ordering within both preference groups is alert then original
    rank. A leader earns no points, and gets no exemption from duplication.
    """
    ranked = sorted(frame["ranks"], key=frame["ranks"].get)
    leaders = set(frame["leaders"])
    alerts = set(frame["alerts"])
    available = [k for k in ranked[5:] if k not in seen]
    available.sort(key=lambda k: (k not in leaders, k not in alerts))
    return ranked[:5] + available[:5]


def _path(root, day, frame):
    key = sha256(
        priority._encode(
            [VERSION, day, frame["revision"], frame["source_id"], frame["selected"]]
        )
    ).hexdigest()
    path = root / "research" / "weekly-comparison" / VERSION / day / (key + ".json")
    return path, key


def saved(root, day, frame):
    path, key = _path(root, day, frame)
    memo = priority.load(path, key, VERSION)
    if not memo or memo.get("day") != day:
        return None
    sample = memo.get("sample", {})
    if not isinstance(sample, dict) or sample.get("boards", {}).get("S0") != list(
        frame["selected"]
    ):
        return None
    return sample


def _current(row):
    return bool(
        row
        and row.get("version") == priority.VERSION
        and row.get("source_id")
        and row.get("revision")
    )


def _fresh(series):
    seen = {k for prior in series[-5:-1] for k in prior}
    return [k for k in series[-1] if k not in seen][:3]


def choices(root, snapshots, origin):
    """Use only frames through the start. Preserve actual captured orders."""
    days = sorted(k for k in snapshots if k <= origin)[-LOOKBACK:]
    if not days or days[-1] != origin or not _current(snapshots[origin]):
        return None
    saved_sample = saved(root, origin, snapshots[origin])
    # A sealed observation does not depend on later backfills. Reconstructed
    # primary lists are always rebuilt before they are used for comparison.
    if saved_sample and saved_sample.get("source") == "observed":
        return saved_sample
    official = lifecycle.review_boards(snapshots, days[-5:])
    if origin not in official:
        return None
    primary = []
    scores = []
    shadow = []
    for day in days:
        raw = snapshots[day]
        if not _current(raw):
            primary.clear()
            scores.clear()
            shadow.clear()
            continue
        if day in official:
            primary.append(list(official[day]["selected"]))
        else:
            primary.clear()
        scores.append(sorted(raw["ranks"], key=raw["ranks"].get)[:10])
        if "leaders" not in raw:
            shadow.clear()
            continue
        frozen = saved(root, day, raw) if day != origin else None
        if frozen and frozen["source"] == "observed":
            chosen = frozen["boards"]["S10"]
        else:
            seen = {k for prior in shadow[-WARMUP:] for k in prior}
            chosen = select(raw, seen)
        shadow.append(chosen)
    boards = {"S0": primary[-1], "S1": scores[-1]}
    fresh = {}
    if len(shadow) > WARMUP:
        boards["S10"] = shadow[-1]
    if len(primary) > WARMUP and len(scores) > WARMUP:
        fresh.update(S0=_fresh(primary), S1=_fresh(scores))
        if len(shadow) >= HISTORY:
            fresh["S10"] = _fresh(shadow)
    return dict(
        day=origin,
        version=VERSION,
        boards=boards,
        fresh=fresh,
        source="replay",
        covered=len(shadow),
        history_complete=len(shadow) == len(days),
        recorded_at=None,
    )


def freeze(root, snapshots, origin, timestamp):
    """Keep revisions separate. A late reconstruction never masquerades as live."""
    with _lock:
        sample = choices(root, snapshots, origin)
        if not sample or "S10" not in sample["boards"]:
            return sample
        frame = snapshots[origin]
        path, key = _path(root, origin, frame)
        previous = saved(root, origin, frame)
        if previous and previous["source"] == "observed":
            return previous
        current = frame.get("recorded") and not frame.get("reconstructed")
        in_week = lifecycle.recorded_in_week(dict(day=origin, created_at=timestamp))
        # Short warm-ups can reproduce the public list and still displace
        # different S10 names. Exclude them from newly sealed evidence.
        if (
            current
            and in_week
            and origin > CUTOFF
            and sample["history_complete"]
            and "S10" in sample["fresh"]
        ):
            sample["source"] = "observed"
        if (
            previous
            and previous["source"] == sample["source"]
            and previous.get("covered") == sample["covered"]
            and previous.get("history_complete") == sample["history_complete"]
            and previous["boards"] == sample["boards"]
            and previous["fresh"] == sample["fresh"]
        ):
            return previous
        sample["recorded_at"] = timestamp
        priority.publish(
            path,
            dict(
                day=origin,
                revision=key,
                version=VERSION,
                priority_revision=frame["revision"],
                source_id=frame["source_id"],
                sample=sample,
            ),
        )
        return sample


def capture(view, now=None):
    history = lifecycle.archive(view, LOOKBACK)
    if view.version() != view.stamp:
        return
    stamp = (now or datetime.now(timezone(timedelta(hours=8)))).isoformat(
        timespec="seconds"
    )
    freeze(view.root, history, view.day, stamp)


def with_strength(view, snapshots, sample):
    """RPS order is equivalent to sorting 13-week gains within the same pool."""
    from . import extension, review

    import numpy as np

    if not sample:
        return None
    first = sample["day"]
    window = [
        w
        for w in extension.calendar(view.root, view.cut, count=52)
        if str(w[-1][0]) <= first
    ][-18:]
    if len(window) < 14 or str(window[-1][-1][0]) != first:
        return sample
    history = []
    relevant = [snapshots.get(str(w[-1][0])) for w in window[13:]]
    symbols = {k for row in relevant if _current(row) for k in row["ranks"]}
    index, prices = review.close_panel(window, symbols)
    for t, frame in enumerate(relevant):
        if not _current(frame):
            history.clear()
            continue
        with np.errstate(divide="ignore", invalid="ignore"):
            gains = prices[t + 13] / prices[t] - 1
        ranked = [k for k in frame["ranks"] if np.isfinite(gains[index[k]])]
        history.append(sorted(ranked, key=lambda k: (-gains[index[k]], k))[:10])
    if not history:
        return sample
    fresh = dict(sample["fresh"])
    if len(history) > WARMUP:
        fresh["S2"] = _fresh(history)
    return dict(sample, boards={**sample["boards"], "S2": history[-1]}, fresh=fresh)


def active_dates(days, sessions, symbols):
    """First qualifying close and the *next* session. Never assume a fill."""
    from . import validation_engine

    seen = {}
    qualified = {}
    pending = []
    for bar in sessions:
        day = str(bar.day)
        if day > days[-1]:
            break
        for k in pending:
            check = validation_engine._gate(bar.quote(k), False)
            qualified[k].update(next_day=day, status=check or "open")
        pending = []
        if bar.week is None or day not in days:
            continue
        seen[day] = bar.state
        if bar.state != "up":
            continue
        for rank, k in enumerate(bar.trend, 1):
            if k in symbols and k not in qualified:
                qualified[k] = dict(day=day, rank=rank, status="pending", next_day=None)
                pending.append(k)
    if list(seen) != days:
        raise ValueError("趋势许可的周次与复盘窗口不一致")
    return dict(through=days[-1], states=seen, signals=qualified, opening=True)


def _without_openings(view, days, symbols):
    """Price-only path, using the same signal calculation without raw opens."""
    from . import extension, swing, validation_data

    import polars as pl

    paths = extension.archive_paths(view.root, days[-1].replace("-", ""))
    weeks, objects, stamp = swing.inputs(view.root, view.cut, paths)
    weeks = weeks[-(len(days) + swing.WARMUP) :]
    if (
        len(weeks) != len(days) + swing.WARMUP
        or [str(w[-1][0]) for w in weeks[-len(days) :]] != days
    ):
        return None
    extension.check_dates(view.root, paths, weeks, view.cut)
    items = list(swing._history(weeks, objects, paths[1:], stamp))
    if [d for d, _ in items] != [d.replace("-", "") for d in days]:
        return None
    states = validation_data._market(view.root, weeks)[-len(days) :]
    keys = sorted({k for _, g in items for k in g if k in symbols})
    found = {}
    if keys:
        ids = {k: i for i, k in enumerate(keys)}
        eligible = validation_data._signals(weeks, pl.DataFrame({"symbol": keys}))[3][
            -len(days) :
        ]
        for i, (_, g) in enumerate(items):
            if states[i] != "up":
                continue
            # A rank within the origin universe would differ from the
            # current week's rank. Only keep the date in price-only mode.
            for k, item in g.items():
                if k in ids and k not in found and item[2] and eligible[i, ids[k]]:
                    found[k] = dict(
                        day=days[i], rank=None, status="unknown", next_day=None
                    )
    return dict(
        through=days[-1],
        states=dict(zip(days, states, strict=True)),
        signals=found,
        opening=False,
    )


def participation(view, days, symbols):
    """The optional execution tape can be absent even when price paths are complete."""
    from datetime import date
    import polars as pl
    from fastapi import HTTPException

    from . import validation, validation_data, extension

    recoverable = (
        HTTPException,
        ValueError,
        OSError,
        KeyError,
        ArithmeticError,
        pl.exceptions.PolarsError,
    )
    try:
        raw = validation.raw_path(view.root)

        def stamp():
            source = [
                view.root / "research/weekly-validation-inputs/current.json",
                raw / "cal.parquet",
            ]
            source.extend(sorted(raw.glob("*/*.parquet")))
            source.extend(
                view.root / "kline_daily" / path.parent.name / path.name
                for week in extension.calendar(
                    view.root, view.cut, count=len(days) + 48
                )
                for _, path in week
            )
            return extension._stamp([path for path in source if path.is_file()])

        before = stamp()
        tape = validation_data.sessions(
            view.root, view.cut, date.fromisoformat(days[0]), raw
        )
        result = active_dates(days, tape, symbols)
        if before == stamp() and raw == validation.raw_path(view.root):
            return result
    except recoverable:
        pass
    try:
        return _without_openings(view, days, symbols)
    except recoverable:
        return None
