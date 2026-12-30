"""Read-only industry cohorts. Only the existing weekly close may seal an origin."""

from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import re
from threading import Lock

from fastapi import HTTPException

from . import (
    extension,
    leader_trail,
    lifecycle,
    line_review,
    line_scope,
    line_pulse,
    line_signals,
    priority_snapshot as journal,
)

VERSION = "line-log-1"
WINDOW = 13
_seal = Lock()


def _folder(root):
    return root / "research" / "weekly-mainlines" / VERSION


def _check(view):
    if view.version() != view.stamp:
        raise HTTPException(409, "行业归档刚更新，请重新核对。")


def _groups(frame):
    if not frame["queue_ready"]:
        return []
    return [
        g
        for g in frame["industries"]
        if (g["early"] or g["lasting"]) and g["candidates"]
    ]


def _members(groups):
    return {k for g in groups for k in g["candidates"]}


@lru_cache(maxsize=256)
def _saved(path, stamp, compact=True):
    saved = journal.load(path, path.stem, VERSION)
    if (
        not saved
        or saved.get("day") != path.stem
        or not lifecycle.recorded_in_week(saved)
        or not isinstance(saved.get("input_id"), str)
        or not isinstance(saved.get("groups"), list)
        or not isinstance(saved.get("facts"), dict)
    ):
        return None
    # The envelope checksum cannot guarantee a complete, usable cohort.
    seen = set()
    for g in saved["groups"]:
        if (
            not isinstance(g, dict)
            or not isinstance(g.get("name"), str)
            or not g["name"]
        ):
            return None
        if not isinstance(g.get("candidates"), list) or not g["candidates"]:
            return None
        for k in g["candidates"]:
            if (
                not isinstance(k, str)
                or not re.fullmatch(r"[0-9]{6}\.(SH|SZ|BJ)", k)
                or k in seen
            ):
                return None
            fact = saved["facts"].get(k)
            if (
                not isinstance(fact, dict)
                or not {"name", "gain13", "rank", "above10", "leader", "over", "spread"}
                <= fact.keys()
            ):
                return None
            seen.add(k)
    # Pre-cycle records have neither optional field. Reject malformed extensions
    # without ever rewriting the original on disk.
    if not line_review.valid(saved):
        return None
    if "scope" in saved:
        saved["scope"] = line_scope.retained(saved["scope"], path.stem, compact)
    return saved if seen == saved["facts"].keys() else None


def _catalog(view):
    files = []
    for path in sorted(_folder(view.root).glob("????-??-??.json")):
        if path.stem > view.day:
            continue
        try:
            if date.fromisoformat(path.stem).isoformat() == path.stem:
                files.append(path)
        except ValueError:
            continue
    try:
        return extension._stamp(files)
    except FileNotFoundError as exc:
        raise HTTPException(409, "留存名单已变化，请重新核对。") from exc


def _origin(frame):
    groups = _groups(frame)
    symbols = _members(groups)
    return dict(
        day=frame["day"],
        input_id=frame["revision"],
        groups=groups,
        cycles=line_review.evidence(frame, groups),
        facts={k: frame["facts"][k] for k in sorted(symbols)},
    )


def _scopes(view, snapshot):
    yield snapshot
    for item in _catalog(view):
        prior = _saved(item[0], item)
        if prior:
            yield prior.get("scope")


def capture(view, now=None):
    """Freeze this completed week's first valid membership, never backfill visits."""
    stamp = (now or datetime.now(timezone(timedelta(hours=8)))).isoformat(
        timespec="seconds"
    )
    if not lifecycle.recorded_in_week(dict(day=view.day, created_at=stamp)):
        return False
    path = _folder(view.root) / (view.day + ".json")
    if path.is_file():
        # Do not replace a damaged original with a later reconstruction.
        return bool(_saved(path, extension._stamp([path])[0]))
    frames = line_signals.frames(view, 4)
    if not frames:
        return False
    frame = frames[-1]
    if (
        frame["day"] != view.day
        or not frame["queue_ready"]
        or not any(g["early_known"] or g["lasting_known"] for g in frame["industries"])
    ):
        return False
    prior = {}
    for day in frame.get("previous_days", ()):
        older = path.with_name(day + ".json")
        if older.is_file():
            value = _saved(older, extension._stamp([older])[0])
            if value:
                prior[day] = value
    record = dict(
        **_origin(frame),
        checks=line_review.check(frame, prior),
        scope=line_scope.freeze(view, frames),
        version=VERSION,
        revision=view.day,
        source_id=view.source,
        created_at=stamp,
    )
    step = leader_trail.capture(view, frame, _scopes(view, record["scope"]))
    if step:
        record["leader_step"] = step
    _check(view)
    if line_signals.revisions(view, 1).get(view.day) != frame["revision"]:
        raise HTTPException(409, "行情已更新，等待下一次周收核对。")
    with _seal:
        if path.exists():
            return bool(_saved(path, extension._stamp([path])[0]))
        journal.publish(path, record)
    return True


def _status(now, before, entering):
    # Keep the risk ahead of a simultaneous leadership signal. A missing
    # comparison cannot certify emergence or recovery.
    if not now or now.get("above10") is None:
        return (
            "missing"
            if entering or before and before.get("above10") is not None
            else None
        )
    if now["above10"] is False and (
        entering or before and before.get("above10") is True
    ):
        return "risk"
    if entering:
        return "new"
    if not before or before.get("above10") is None:
        return None
    if before.get("above10") is False and now["above10"]:
        return "recovered"
    if before.get("leader") is False and now.get("leader") is True and now["above10"]:
        return "leader"
    if before.get("leader") is True and now.get("leader") is False:
        return "lost"
    if before.get("rank") is None and now.get("rank") and now["above10"]:
        return "again"
    return None


def _summary(facts):
    return {
        k: facts.get(k)
        for k in ("leader", "above10", "over", "rank", "spread", "power")
    }


def _project(frames, entries):
    by_day = {f["day"]: f for f in frames}
    latest = frames[-1]
    previous = frames[-2] if len(frames) > 1 else None
    rebuilt = {f["day"]: _origin(f) for f in frames}
    origins = rebuilt | entries
    history = []
    first = {}
    tracked = set()
    for day, origin in sorted(origins.items()):
        frame = by_day.get(day)
        source = "rebuilt"
        if day in entries:
            # A monthly file can be extended without changing this week's facts.
            changed = frame and any(
                rebuilt[day][field] != origin[field] for field in ("groups", "facts")
            )
            source = "revised" if changed else "observed"
        groups = origin["groups"]
        for g in groups:
            for symbol in g["candidates"]:
                first.setdefault(symbol, (day, g["name"]))
                tracked.add(symbol)
        facts = {
            k: _summary(frame["facts"][k])
            for k in sorted(tracked)
            if frame and k in frame["facts"]
        }
        # The trail and events use the same reconstruction. Frozen facts never
        # fill a gap in the comparable history or overwrite a revised state.
        initial = {}
        for k, f in origin["facts"].items():
            initial[k] = {**_summary(f), "name": f["name"], "gain13": f["gain13"]}
            if k in facts:
                current = frame["facts"][k]
                facts[k].update(name=current["name"], gain13=current["gain13"])
        history.append(
            dict(
                day=day,
                source=source,
                groups=groups,
                cycles=origin.get("cycles", rebuilt.get(day, {}).get("cycles", {})),
                cycle_rebuilt=day not in entries or "cycles" not in origin,
                facts=facts,
                origin_facts=initial,
                recent=frame is not None,
                queue_ready=frame["queue_ready"] if frame else True,
            )
        )
    active = tracked | _members(latest["industries"])
    current = {k: latest["facts"][k] for k in sorted(active) if k in latest["facts"]}
    events = {}
    for k, (day, name) in first.items():
        before = previous and previous["facts"].get(k)
        kind = _status(current.get(k), before, day == latest["day"])
        if kind == "again" and (
            not previous["queue_ready"] or not latest["queue_ready"]
        ):
            continue
        if kind:
            events[k] = dict(kind=kind, origin=day, industry=name)
    line_review.project(frames, history, entries, events)
    return dict(
        day=latest["day"],
        cycles=latest.get("cycles", {}),
        benchmark=latest.get("benchmark"),
        version=VERSION,
        industries=latest["industries"],
        queue_ready=latest["queue_ready"],
        facts=current,
        history=history,
        events=events,
    )


def read(view, *, live=False):
    """Recent weeks can be rebuilt from prices. Older frozen groups stay accessible."""
    _check(view)
    stamps = line_signals.revisions(view, WINDOW)
    if not stamps or next(reversed(stamps)) != view.day:
        raise HTTPException(409, "主线周收与所选日期不一致。")

    def compute():
        frames = line_signals.frames(view, WINDOW)
        if {f["day"]: f["revision"] for f in frames} != stamps:
            raise HTTPException(409, "行业资料刚更新，请重试。")
        saved = {}
        errors = 0
        for item in catalog:
            prior = _saved(item[0], item, item[0].stem != view.day)
            if prior:
                saved[prior["day"]] = prior
            else:
                errors += 1
        result = _project(frames, saved)
        result["invalid"] = errors
        scope = line_scope.resolve(view, frames, saved)
        batches = line_pulse.archive(scope, saved, frames)
        if scope or batches:
            leader_trail.project(view, frames, saved, batches)
            result["_discovery"] = (scope, saved, batches)
        return result

    for _ in range(2):
        catalog = _catalog(view)
        key = (
            VERSION,
            view.root,
            view.source,
            view.stamp,
            line_scope.concept_version(view),
            tuple(stamps.items()),
            catalog,
        )
        result = extension._singleflight(key, compute)
        _check(view)
        if stamps != line_signals.revisions(view, WINDOW):
            raise HTTPException(409, "行业资料刚更新，请重试。")
        if catalog == _catalog(view):
            break
    else:
        raise HTTPException(409, "留存名单已变化，请重新核对。")
    result = dict(result)
    scope = result.pop("_discovery", None)
    if scope:
        anchor, saved, batches = scope
        pulse = line_pulse.project(view, anchor, saved, live)
        if not pulse:
            # Missing turnover this week cannot erase earlier leaders.
            pulse = dict(
                day=view.day,
                concept_day=None,
                follow=None,
                sessions=0,
                bundles=[],
                stocks={},
                error=True,
                saved=False,
            )
        result["pulse"] = dict(**pulse, archive=batches)
        _check(view)
    return dict(
        **result,
        scheduled=journal.scheduled,
        recorded=any(
            r["day"] == view.day and r["source"] != "rebuilt" for r in result["history"]
        ),
    )
