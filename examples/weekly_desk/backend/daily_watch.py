"""After-close observations, stored separately from immutable Friday snapshots."""

from datetime import datetime, timedelta, timezone
from threading import Lock
from pathlib import Path
from tempfile import NamedTemporaryFile
import hashlib
import json
import os
import re

from . import changes, evidence, extension, market, scores

_lock = Lock()
scheduled = False
_ZONE = timezone(timedelta(hours=8))


def _folder(root):
    return Path(root) / "research/weekly-daily"


def _state(root):
    try:
        data = json.loads((_folder(root) / "status.json").read_bytes())
        if not isinstance(data, dict):
            return {}
        return data
    except (OSError, ValueError):
        return {}


def _publish(root, status):
    folder = _folder(root)
    folder.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=folder, delete=False) as f:
        f.write(json.dumps(status, allow_nan=False).encode())
    try:
        os.replace(f.name, folder / "status.json")
    finally:
        Path(f.name).unlink(missing_ok=True)


def status(root):
    state = _state(root)
    day = state.get("day", "")
    revision = state.get("revision", "")
    tape = []
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) and re.fullmatch(
        "[0-9a-f]{24}", revision
    ):
        try:
            doc = json.loads((_folder(root) / day / (revision + ".json")).read_bytes())
            if doc["revision"] == revision and doc["day"] == day:
                tape = doc["events"]
        except (OSError, ValueError, KeyError):
            state["error"] = "上期文件不可用，请重新计算"
    return dict(**state, scheduled=scheduled, busy=_lock.locked(), events=tape)


def _tick(root, now, old):
    limit = now.date() - timedelta(days=int(now.hour < 16))
    weeks = extension.calendar(root, limit, 84)
    latest = weeks[-1][-1][0]
    if old.get("day", "") > str(latest):
        raise ValueError("数据日期倒退")
    day = latest.strftime("%Y%m%d")
    paths = extension.archive_paths(root, day)
    if not paths:
        raise ValueError("P0 未到齐")
    files = (
        [p for w in weeks for _, p in w]
        + paths
        + [root / "research/p0/current.json"]
        + market.index_paths(root, weeks)
    )
    stamp = extension._stamp(files)
    revision = hashlib.sha256(repr((evidence.VERSION, stamp)).encode()).hexdigest()[:24]
    stale = latest < limit - timedelta(
        days=2 if limit.weekday() == 6 else 1 if limit.weekday() == 5 else 0
    )
    meta = dict(
        day=str(latest),
        revision=revision,
        stale=stale,
        checked_at=now.isoformat(timespec="seconds"),
    )
    dest = _folder(root) / str(latest) / (revision + ".json")
    if revision == old.get("revision") and dest.is_file():
        try:
            if json.loads(dest.read_bytes())["revision"] == revision:
                return meta
        except (KeyError, ValueError):
            raise ValueError("归档损坏") from None
    extension.check_dates(root, paths, weeks, latest, daily=True)
    market._daily(root, weeks[-24:])
    pool, _ = extension.membership(paths, day, None, False)
    symbols = pool["symbol"].to_list()
    dates, bars, ends = evidence.load(weeks, symbols)
    if not (bars[-1, :, 3] > 0).any():
        raise ValueError("缺少有效行情")
    start = next(
        (i for i, d in enumerate(dates) if d > old.get("day", str(latest))),
        len(dates) - 1,
    )
    # Include the current week on a cold start or correction. Missing days since the
    # previous successful publication are replayed from their own closing prices.
    start = min(start, int(ends[-2]) + 1)
    items = evidence.events(bars, dates, ends, scores.Settings(), first=start)
    tape = [
        dict(symbol=k, **e)
        for k, seq in zip(symbols, items, strict=True)
        for e in seq
        if e["type"] in evidence.ALERTS
    ]
    # The partial week is never used for these structural transitions.
    actions = evidence.motion.sequence(bars, dates)
    for k, action in zip(symbols, actions, strict=True):
        for field, kind in (
            ("lost", "lost"),
            ("pause", "range"),
            ("advance", "advance"),
            ("breakout", "break"),
        ):
            if action.get(field) == str(latest):
                tape.append(
                    dict(
                        symbol=k,
                        type=kind,
                        observed_on=str(latest),
                        confirmed_on=str(latest),
                        level=action.get("level"),
                    )
                )
                break
    tape.sort(key=lambda e: (e["confirmed_on"], e["symbol"], e["type"]))
    if extension._stamp(files) != stamp:
        raise ValueError("档案更新")
    changes.publish(
        _folder(root), dict(day=str(latest), revision=revision, events=tape)
    )
    return meta


def run(root, now=None):
    if not _lock.acquire(blocking=False):
        return
    try:
        now = now or datetime.now(_ZONE)
        old = _state(root)
        try:
            new = _tick(root, now, old)
        except Exception:
            new = dict(
                old, error="盘后更新失败，请核对日线、指数、P0 和存储空间", stale=True
            )
            new["checked_at"] = now.isoformat(timespec="seconds")
        _publish(root, new)
    finally:
        _lock.release()
