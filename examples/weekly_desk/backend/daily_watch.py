"""After-close observations, stored separately from immutable Friday snapshots."""

from datetime import datetime, timedelta, timezone
from threading import Lock
from pathlib import Path
from tempfile import NamedTemporaryFile
import hashlib
import logging
import json
import os
import re

import numpy as np
import polars as pl

from . import changes, evidence, extension, market, scores, momentum

_lock = Lock()
scheduled = False
_ZONE = timezone(timedelta(hours=8))


def _folder(root):
    return Path(root) / "research/weekly-daily"


def latest_day():
    now = datetime.now(_ZONE)
    return now.date() - timedelta(days=int(now.hour < 16))


def _state(root):
    try:
        data = json.loads((_folder(root) / "status.json").read_bytes())
        if not isinstance(data, dict):
            return {}
        return data
    except (OSError, ValueError):
        return {}


def _publish(root, status, name="status.json"):
    folder = _folder(root)
    folder.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=folder, delete=False) as f:
        f.write(json.dumps(status, allow_nan=False).encode())
    try:
        os.replace(f.name, folder / name)
    finally:
        Path(f.name).unlink(missing_ok=True)


def observations(bars, symbols):
    """Facts from contiguous sessions, including symbols with no alert event."""
    if len(bars) < 20:
        return {}
    rows = {}
    for key, block in zip(symbols, bars[-20:].transpose(1, 0, 2), strict=True):
        if not np.isfinite(block).all() or (block[:, 3:] <= 0).any():
            continue
        c, v = block[:, 3], block[:, 4]
        ma = [float(c[-n:].mean()) for n in (5, 10, 20)]
        if c[-1] > max(ma) and c[-1] > c[-2] > c[-3]:
            state = "日线修复" if c[-3] < min(ma) else "连续走强"
        elif c[-1] < min(ma) and c[-1] < c[-2]:
            state = "日线转弱"
        elif c[-1] > max(ma):
            state = "日线守住均线"
        else:
            state = "日线分歧"
        rows[key] = dict(
            state=state,
            close=float(c[-1]),
            change=float(c[-1] / c[-2] - 1),
            two=float(c[-1] / c[-3] - 1),
            ma=ma,
            ratio=float(v[-1] / v[-2]),
            ratio5=float(v[-1] / v[-6:-1].mean()),
            recent=c[-7:].tolist(),
            lows=block[-7:, 2].tolist(),
            recent20=c.tolist(),
        )
    return rows


def _tracking(root, now):
    # The stock and benchmark price calendars must agree. A delay in P0
    # membership publication must not disable tracking a held symbol.
    limit = now.date() - timedelta(days=int(now.hour < 16))
    limit -= timedelta(days=max(0, limit.weekday() - 4))
    output = _folder(root) / "tracking.json"
    try:
        old = json.loads(output.read_bytes())
        if not isinstance(old.get("rows"), dict):
            old = {}
    except (OSError, ValueError, AttributeError):
        old = {}
    try:
        weeks = extension.calendar(root, limit, 7)
        sessions = [pair for week in weeks for pair in week][-20:]
        first, last = sessions[0][0], sessions[-1][0]
        index = sorted(
            p
            for p in (root / "kline_index_enriched").glob("date=*/part.parquet")
            if str(first) <= p.parent.name[5:] <= str(limit)
        )
        if len(sessions) != 20 or index != market.index_paths(root, [sessions]):
            raise ValueError("行情日历不一致")
        if str(last) < old.get("day", ""):
            raise ValueError("行情日倒退")
        files = [p for _, p in sessions] + index
        stamp = extension._stamp(files)
        rev = hashlib.sha256(repr(("prices-3", stamp)).encode()).hexdigest()[:24]
        if rev == old.get("revision") and old.get("rows"):
            return
        market._daily(root, [sessions])
        symbols = pl.read_parquet(sessions[-1][1], columns=["symbol"])[
            "symbol"
        ].to_list()
        dates, bars, _ = evidence.load([sessions], symbols)
        rows = observations(bars, symbols)
        if not rows or extension._stamp(files) != stamp:
            raise ValueError("行情不完整")
        result = dict(day=str(last), revision=rev, days=dates[-7:], rows=rows)
    except Exception:
        result = dict(old, error="日线跟踪暂不可用，请检查个股与指数日线", revision="")
    _publish(root, result, "tracking.json")


def _read_tracking(root):
    try:
        data = json.loads((_folder(root) / "tracking.json").read_bytes())
        now = datetime.now(_ZONE)
        limit = now.date() - timedelta(days=int(now.hour < 16))
        limit -= timedelta(days=max(0, limit.weekday() - 4))
        if not isinstance(data.get("rows"), dict) or not data.get("days"):
            raise ValueError("无有效价格")
        data["stale"] = bool(data.get("error")) or data["day"] != str(limit)
        return data
    except (OSError, ValueError, KeyError, AttributeError):
        return dict(stale=True, rows={})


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
    return dict(
        **state,
        momentum=momentum.recent(root, day)
        if state.get("momentum_ready") and not state.get("error")
        else [],
        scheduled=scheduled,
        busy=_lock.locked(),
        events=tape,
        tracking=_read_tracking(root),
    )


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


def run(root, now=None, *, manual=False):
    if not _lock.acquire(blocking=False):
        return
    try:
        now = now or datetime.now(_ZONE)
        _tracking(root, now)
        old = _state(root)
        try:
            new = _tick(root, now, old)
        except Exception:
            new = dict(
                old, error="盘后更新失败，请核对日线、指数、P0 和存储空间", stale=True
            )
            new["checked_at"] = now.isoformat(timespec="seconds")
        if not new.get("error") and not new.get("stale"):
            try:
                if old.get("revision") != new["revision"]:
                    # Keep the original after-close tape available during a cold replay.
                    _publish(root, dict(new, momentum_ready=False))
                momentum.update(root, new["day"], new["revision"], manual=manual)
                new["momentum_ready"] = True
            except Exception:
                logging.getLogger(__name__).warning(
                    "持续走强档案未更新，沿用原周中名单", exc_info=True
                )
                new["momentum_ready"] = False
        _publish(root, new)
    finally:
        _lock.release()
