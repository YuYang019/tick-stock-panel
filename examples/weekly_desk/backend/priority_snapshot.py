"""Public weekly reading order. No account, preferences or custom weights."""

from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
import logging
import math
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Event, Lock
from typing import Literal

from fastapi import Depends, HTTPException, Query
import polars as pl
from . import advice, evidence, extension, scores, swing

VERSION = "priority-3"
LEGACY = "priority-1"
_lock = Lock()
_pending = {}
scheduled = False
_ZONE = timezone(timedelta(hours=8))


def order(stocks, study, quality, plans, routes):
    """Default wdPools() order. A repeated source never awards extra points."""
    trend, cycle, picks = routes
    lists = dict(
        picks=picks,
        trend=trend,
        alert=[],
        quality=[],
        near=[],
        cycle=cycle,
        leaders=[],
        custom=[],
        emerge=[],
        run=[],
        surge=[],
        rhythm=[],
        struct=[],
        early=[],
        shocks=[],
    )
    skip = set(trend) | set(cycle)
    for k in sorted(stocks):
        s, x, q, p = stocks[k], study[k], quality[k], plans[k]
        d = x["daily"]["stage"]
        f = set(x["signals"])
        if q.get("top") and q.get("intact"):
            lists["quality"].append(k)
            if (
                k not in trend
                and 0 < q["gap"] <= 0.03
                and s.get("prev_close")
                and s["close"] < s["prev_close"]
            ):
                lists["near"].append(k)
        if p["plan_trend"]:
            lists["custom"].append(k)
        elif (
            p["alert"]
            and k not in skip
            and all(s.get(key) is not None for key in ("vol", "close", "m10"))
            and p.get("h4")
            and p.get("alert_rps") is not None
        ):
            lists["alert"].append(k)
        flags = dict(
            leaders="leader" in f,
            emerge=d in ("突破启动", "再突破", "连续上攻", "反弹上攻"),
            run=d == "主升推进",
            surge=f & {"surge", "high"},
            rhythm=f & {"impulse", "wave", "weak5"},
            struct=f & {"retest", "c3", "breakout", "failure"},
            early=f & {"spring", "c1", "c2"},
            shocks=f & {"rebound", "weeklow"},
        )
        for key, match in flags.items():
            if match:
                lists[key].append(k)
    ranks = {}
    for key, keys in lists.items():
        if key == "alert":
            keys.sort(key=lambda k: -plans[k]["alert_rps"])
        elif key == "quality":
            keys.sort(key=lambda k: quality[k]["rank"])
        elif key == "near":
            keys.sort(key=lambda k: quality[k]["gap"])
        elif key not in ("picks", "trend", "cycle"):
            keys.sort(
                key=lambda k: (
                    -(stocks[k]["rps"] if stocks[k]["rps"] is not None else -1)
                )
            )
        for i, k in enumerate(keys, 1):
            ranks.setdefault(k, {})[key] = i

    rows = []
    for k, origins in ranks.items():
        s, x, p = stocks[k], study[k], plans[k]
        score = x["scores"]["general"]
        if (
            score["coverage"] < 80
            or score["total"] is None
            or not math.isfinite(score["total"])
        ):
            continue
        # The plan already excludes a known suspension and applies the four-week
        # intraperiod high. Never insert a future opening price into this test.
        alert = (
            "alert" in origins
            and p["alert_rps"] >= 90
            and s["close"] > p["h4"]
            and s["close"] > s["m10"]
            and s["vol"] >= 1.5
            and s["r13"] is not None
            and s["r13"] <= 0.50
        )
        rows.append(
            dict(
                symbol=k,
                ranks=origins,
                score=score,
                alert=alert,
                alert_rps=p["alert_rps"],
                h4=p["h4"],
                stage=x["daily"]["stage"],
            )
        )
    return sorted(rows, key=lambda r: -r["score"]["total"])


def choose(rows, history):
    """Allow repeats in the first five only. Fill after independent alerts."""
    seen = {k for frame in history[-4:] for k in frame["selected"]}
    result = {r["symbol"]: "top" for r in rows[:5]}
    for reason in ("alert", "fill"):
        for r in rows[5:]:
            if len(result) >= 10:
                return result
            if reason == "alert" and not r["alert"]:
                continue
            k = r["symbol"]
            if k not in seen:
                result.setdefault(k, reason)
    return result


def compose(rows, day, revision, history):
    if any(
        a >= b
        for a, b in zip(
            [v["day"] for v in history], [v["day"] for v in history[1:]] + [day]
        )
    ):
        raise HTTPException(409, "优先研究周次不一致，请重新扫描")
    selected = choose(rows, history)
    seen = {k: v["day"] for v in history[-4:] for k in v["selected"]}
    prev = history[-1]["rows"] if history else []
    prior = {r["symbol"]: r for r in prev}
    current = {r["symbol"] for r in rows[:100]}
    dropped = [r["symbol"] for r in prev[:100] if r["symbol"] not in current]
    ranked = [
        dict(
            r,
            rank=i,
            reason=selected.get(r["symbol"]),
            previous=prior[r["symbol"]]["rank"] if r["symbol"] in prior else None,
            previous_score=prior[r["symbol"]]["score"]
            if r["symbol"] in prior
            else None,
            previous_stage=prior[r["symbol"]].get("stage")
            if r["symbol"] in prior
            else None,
            last_shown=seen.get(r["symbol"]),
        )
        for i, r in enumerate(rows, 1)
    ]
    return dict(
        day=day,
        revision=revision,
        version=VERSION,
        history_complete=len(history) >= 4,
        history=[v["day"] for v in history[-4:]],
        previous_day=history[-1]["day"] if history else None,
        rows=ranked,
        selected=list(selected),
        dropped=dropped,
    )


def projection(frame, view, page, size):
    rows = frame["rows"]
    lookup = {r["symbol"]: r for r in rows}
    team = [lookup[s] for s in frame["selected"]]
    if view == "picks":
        visible = team
    elif view == "extra":
        visible = [r for r in team if r["reason"] == "alert"]
    elif view == "scan":
        visible = rows[:100]
    elif view == "original":
        visible = rows[:10]
    elif view == "desk":
        # One transfer covers all tabs and includes old top-100 names that left.
        visible = list(
            dict.fromkeys(
                [r["symbol"] for r in rows[:100]]
                + frame["selected"]
                + frame["dropped"]
                + [r["symbol"] for r in rows if r["alert"]]
            )
        )
        visible = [lookup[k] for k in visible if k in lookup]
    else:
        visible = rows
    meta = {k: v for k, v in frame.items() if k != "rows"}
    start = (page - 1) * size
    return dict(
        **meta,
        total=len(visible),
        full=len(rows),
        page=page,
        size=size,
        items=visible[start : start + size],
    )


def _encode(value):
    return json.dumps(
        value, allow_nan=False, ensure_ascii=False, separators=(",", ":")
    ).encode()


def load(target, revision, version=VERSION):
    try:
        obj = json.loads(target.read_bytes())
        frame = obj["frame"]
        if sha256(_encode(frame)).hexdigest() != obj["sha256"]:
            return None
        if frame["revision"] == revision and frame["version"] == version:
            return frame
    except (OSError, ValueError, TypeError, KeyError):
        return None


def publish(target, frame):
    data = _encode(frame)
    target.parent.mkdir(exist_ok=True, parents=True)
    with NamedTemporaryFile(dir=target.parent, delete=False) as f:
        path = Path(f.name)
    try:
        path.write_bytes(_encode(dict(sha256=sha256(data).hexdigest(), frame=frame)))
        os.replace(path, target)
    finally:
        path.unlink(missing_ok=True)


def _folder(root):
    return root / "research/weekly-priority" / VERSION


def _inputs(root, cut):
    calendar = extension.calendar(root, cut)
    last = calendar[-1][-1][0]
    paths = extension.archive_paths(root, last.strftime("%Y%m%d"))
    if not paths or (cut - last).days >= 7:
        raise HTTPException(422, "本周归档未齐，暂用原分类榜")
    weeks, objects, stamp = swing.inputs(root, cut, paths)
    return weeks, objects, stamp, paths


def _revisions(inputs, version=VERSION):
    # A sector or a valuation corrected upstream may change the original tie order.
    # Include only the trading days and monthly files available to each week.
    weeks, objects, stamp, paths = inputs
    files = {path: (mtime, size) for path, mtime, size in stamp}
    sig = sha256(
        repr(
            (
                version,
                swing.VERSION,
                evidence.VERSION,
                scores.WEIGHTS,
                [(p.name, files[p]) for p in paths[1:]],
            )
        ).encode()
    )
    dates = {}
    months = set()
    for i, w in enumerate(weeks):
        for d, p in w:
            sig.update(repr((d, files[p])).encode())
        last = w[-1][0]
        month = last.strftime("%Y%m")
        if month not in months:
            for _, m, p in objects:
                if m == month:
                    sig.update(repr((p.name, files[p])).encode())
            months.add(month)
        if i >= 52 and last >= swing.START:
            dates[last.isoformat()] = sig.hexdigest()
    return dates


def _routes(inputs, needed):
    weeks, objects, stamp, paths = inputs
    history = swing._history(weeks, objects, paths[1:], stamp)
    p3, p8 = {}, {}
    result = {}
    for i, (stamp_day, items) in enumerate(history):
        _, rank, cycle, picks, _ = swing.week_lists(items, i, p3, p8)
        day = date.fromisoformat(stamp_day).isoformat()
        if day in needed:
            result[day] = (rank, cycle, picks)
    return result


def _build(v, revision, routes, previous):
    study = evidence.analysis(v)
    plans = v.plans(advice.Rules())
    if study["source_id"] != v.source or set(routes[1]) != set(v.base["reversal"]):
        raise HTTPException(409, "名单与周收版本不一致")
    rows = order(v.stocks, study["rows"], v.snap["quality_v1"]["rows"], plans, routes)
    frame = compose(rows, v.day, revision, previous)
    frame.update(
        source_id=v.source, created_at=datetime.now(_ZONE).isoformat(timespec="seconds")
    )
    return frame


def _read(v, scheduled=False):
    from .agent import View

    root = v.root
    inputs = _inputs(root, v.cut)
    revisions = _revisions(inputs)
    if not revisions or next(reversed(revisions)) != v.day:
        raise HTTPException(422, "优先研究需要至少 53 个完整交易周")
    folder = _folder(root)

    def target(day):
        return folder / (day + ".json")

    def cached(day):
        frame = load(target(day), revisions[day])
        if (
            frame
            and frame["day"] == day
            and (day != v.day or frame["source_id"] == v.source)
        ):
            return frame

    # Browsing a distant historical week must not create a multi-year backlog.
    # Only unattended runs advance the catch-up checkpoint.
    pointer = folder / "scheduled.json"
    checkpoint = load(pointer, VERSION) if scheduled else None
    days = list(revisions)
    first = max(0, len(days) - 5)
    if checkpoint and checkpoint["day"] in revisions:
        first = min(first, days.index(checkpoint["day"]) + 1)
    frame = cached(v.day)
    if frame and (not scheduled or checkpoint and checkpoint["day"] == v.day):
        return frame

    previous = []
    for day in reversed(days[max(0, first - 4) : first]):
        old = cached(day)
        if not old:
            break
        previous.insert(0, old)
    frames = {day: cached(day) for day in days[first:]}
    missing = {day for day, old in frames.items() if not old}
    routes = _routes(inputs, missing) if missing else {}
    for day, old in frames.items():
        if old:
            frame = old
        else:
            session = date.fromisoformat(day)
            prior = (
                v
                if day == v.day
                else View(root, session + timedelta(days=4 - session.weekday()))
            )
            if prior.day != day or day not in routes:
                raise HTTPException(409, "优先研究缺少连续的交易周")
            frame = _build(prior, revisions[day], routes[day], previous)
            if (
                v.version() != v.stamp
                or extension._stamp([p for p, _, _ in inputs[2]]) != inputs[2]
            ):
                raise HTTPException(409, "构建期间行情已更新，请重试")
            publish(target(day), frame)
        previous = [*previous[-3:], frame]
        if scheduled and (not checkpoint or checkpoint["day"] < day):
            publish(pointer, dict(version=VERSION, revision=VERSION, day=day))
    return frame


def read(v, *, scheduled=False):
    # Keep file I/O outside the mutex. Requests for one store share its
    # publication, while different users' stores never share state.
    while True:
        with _lock:
            task = _pending.get(v.root)
            if task is None:
                _pending[v.root] = Event()
                break
        if scheduled:
            return
        if not task.wait(timeout=150):
            raise HTTPException(503, "本周归档仍在构建，可稍后重试")
    try:
        return _read(v, scheduled)
    finally:
        with _lock:
            _pending.pop(v.root).set()


def run(root, now=None):
    from .agent import View

    root = Path(root)
    cut = extension.complete_friday(now=now)
    if not (root / "research/p0/current.json").is_file():
        return
    from . import line_log, reading_lab, supply

    view = View(root, cut)
    frame = read(view, scheduled=True)
    if frame:
        # The observation journal is downstream of the public archive.
        # A failure must never roll back the selected ten or change a score.
        try:
            reading_lab.capture(view, now)
        except (HTTPException, OSError, ValueError, KeyError, TypeError):
            logging.getLogger(__name__).exception("周线并行名单暂未保存，将在下次核对")
        try:
            line_log.capture(view, now)
        except (
            HTTPException,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            pl.exceptions.PolarsError,
        ):
            logging.getLogger(__name__).exception(
                "产业主线未留存，将在下次周收任务重试"
            )
        try:
            supply.capture(view, now)
        except (
            HTTPException,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            pl.exceptions.PolarsError,
        ):
            logging.getLogger(__name__).exception(
                "突破前名单未留存，将在下次周收任务重试"
            )
    return frame["day"] if frame else None


def register(internal, view, context):
    @internal.get("/priority", include_in_schema=False)
    def priority(
        v=Depends(view),
        selection: Literal["picks", "extra", "original", "scan", "all", "desk"] = Query(
            "picks", alias="view"
        ),
        page: int = Query(1, ge=1, le=10000),
        size: int = Query(10, ge=1, le=10000),
        source_id: str | None = Query(None, max_length=128),
        revision: str | None = Query(None, max_length=128),
    ):
        if source_id and source_id != v.source:
            raise HTTPException(409, "周收版本已更改，请重新扫描")
        from . import lifecycle

        frame = read(v)
        if (revision and revision != frame["revision"]) or v.version() != v.stamp:
            raise HTTPException(409, "优先研究版本已更新，请重新扫描")
        return dict(
            **projection(frame, selection, page, size),
            **(lifecycle.reading(v, frame) if selection == "all" and page == 1 else {}),
            scheduled=scheduled,
        )
