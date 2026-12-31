"""Weekly public watch windows. Only the existing scheduled close writes an origin."""

from datetime import datetime, timedelta, timezone
from threading import Lock
import re

from fastapi import HTTPException
import numpy as np
import polars as pl

from . import (
    extension,
    lifecycle,
    line_signals,
    priority_snapshot as journal,
    supply_market as market,
)

VERSION = "supply-1"
MODES = ("pre", "dual", "impact", "both")
ZONE = timezone(timedelta(hours=8))
_lock = Lock()


def pick(candidates, previous):
    skip = {s for batch in previous[-4:] for s in batch}
    return [s for s in candidates if s not in skip][:10]


def _file(root, day):
    return root / "research" / "weekly-supply" / VERSION / (day + ".json")


def _prior(root, day, cut):
    file = _file(root, day)
    if not file.exists():
        return None
    frame = journal.load(file, day, VERSION)
    if not frame or not lifecycle.recorded_in_week(frame) or frame["day"] != day:
        raise ValueError("原观察名单校验失败")
    if datetime.fromisoformat(frame["created_at"]).astimezone(ZONE).date() > cut:
        return None
    if not isinstance(frame.get("facts"), dict):
        raise ValueError("缺少原始证据")
    for key in MODES:
        group = frame["picks"][key]
        if (
            not isinstance(group, list)
            or len(group) > 10
            or any(not isinstance(frame["facts"].get(s), dict) for s in group)
            or len(group) != len(set(group))
            or any(not re.fullmatch(r"[0-9]{6}\.(SH|SZ|BJ)", s) for s in group)
        ):
            raise ValueError("原批次代码异常")
    return frame


def _inputs(view):
    weeks, _, _, revisions = line_signals._inputs(view, 5)
    weeks = weeks[-40:]
    if len(weeks) < 36:
        raise ValueError("不满三十六周")
    files = [p for w in weeks for _, p in w]
    files.extend(
        [
            _file(view.root, str(w[-1][0]))
            for w in weeks[26:]
            if _file(view.root, str(w[-1][0])).exists()
        ]
    )
    stamp = (view.stamp, extension._stamp(files), tuple(revisions.items()))
    return weeks, revisions, stamp


def _lists(m, t, info, history):
    pre = m.stages["pre"][t]
    ids = np.flatnonzero(pre)
    ids = ids[np.argsort(-m.stages["r13"][t, ids], kind="stable")]
    flags = (pre, info["dual"], info["impact"], info["dual"] & info["impact"])
    return {
        key: pick(
            [m.symbols[i] for i in ids if mask[i]], [q["picks"][key] for q in history]
        )
        for key, mask in zip(MODES, flags, strict=True)
    }


def _track(m, history, lookup):
    results = []
    end = len(m.days) - 1
    for frame in history[-5:]:
        t = m.days.index(frame["day"])
        links = {}
        for key, rows in frame["picks"].items():
            for s in rows:
                links.setdefault(s, []).append(key)
        for s, views in links.items():
            j = lookup.get(s)
            state = "waiting"
            change = None
            confirm = None
            if j is None or not m.active[t, j] or not np.isfinite(m.close[t, j]):
                state = "missing"
            else:
                for w in range(t + 1, end + 1):
                    if not m.active[w, j] or not np.isfinite(m.close[w, j]):
                        state = "missing"
                        break
                    if m.stages["fresh"][w, j]:
                        state = "confirmed"
                        confirm = m.days[w]
                        break
                if state == "waiting" and end - t == 4:
                    state = "expired"
                if state != "missing" and np.isfinite(m.close[end, j]):
                    change = float(m.close[end, j] / m.close[t, j] - 1)
            results.append(
                dict(
                    symbol=s,
                    views=views,
                    day=frame["day"],
                    age=end - t,
                    status=state,
                    confirmed=confirm,
                    source=frame["source"],
                    captured=frame.get("captured"),
                    change=change,
                    original=frame["facts"].get(s),
                )
            )
    return results


def _build(view, weeks, revisions):
    m = market.read_window(view, weeks)
    history = []
    lookup = {s: j for j, s in enumerate(m.symbols)}
    for t in range(26, len(weeks)):
        day = m.days[t]
        old = _prior(view.root, day, getattr(view, "request_day", view.cut))
        x = market.reactions(m, t)
        if old:
            source = "saved" if old["input_id"] == revisions.get(day) else "revised"
            history.append(
                dict(
                    day=day,
                    source=source,
                    picks=old["picks"],
                    captured=old["created_at"],
                    facts=old["facts"],
                )
            )
        else:
            picks = _lists(m, t, x, history)
            facts = {}
            for code in dict.fromkeys(k for block in picks.values() for k in block):
                j = lookup[code]
                facts[code] = dict(
                    gain=float(m.stages["r13"][t, j]),
                    gap=float(m.close[t, j] / m.stages["high"][t, j] - 1),
                    **market.reaction(x, j),
                )
            history.append(dict(day=day, source="rebuilt", picks=picks, facts=facts))
    stage, flags = market.price_context(m)
    prior = market.reactions(m, len(weeks) - 5) if m.ends[-5] >= 40 else None
    details = {}
    candidates = []
    over = []
    risks = {}
    for s, j in lookup.items():
        if not m.active[-1, j] or s not in view.stocks:
            continue
        q = market.review(m, j, stage, flags, x, prior)
        if q is None:
            continue
        price = view.stocks[s].get("close")
        if price and not np.isclose(m.close[-1, j], price, rtol=1e-8):
            raise HTTPException(409, "个股价格与周收不一致")
        details[s] = q
        if q["pre"]:
            candidates.append(
                dict(symbol=s, gain=q["gain"], gap=q["near"], **q["response"])
            )
        if q["gain"] is not None and q["gain"] > 0:
            over.append(dict(symbol=s, gain=q["gain"], phase=q["phase"]))
        z = q["dispute"]
        if z:
            risks[s] = {
                key: z[key] for key in ("day", "age", "low", "high", "repeat", "status")
            }
    candidates.sort(key=lambda x: (-x["gain"], x["symbol"]))
    speed = ["restart", "base", "dip", "fast", "watch", None]
    over.sort(key=lambda x: (speed.index(x["phase"]), -x["gain"], x["symbol"]))
    tracked = _track(m, history, lookup)
    return dict(
        ready=True,
        picks=history[-1]["picks"],
        facts=history[-1]["facts"],
        candidates=candidates,
        over=over,
        tracked=tracked,
        risks=risks,
        coverage=len(details),
        source=history[-1]["source"],
        saved_on=history[-1].get("captured"),
        revision=revisions.get(view.day),
        weeks=m.days[-5:],
        details=details,
    )


def _data(view):
    weeks, revs, stamp = _inputs(view)
    key = (
        VERSION,
        view.root,
        view.cut,
        getattr(view, "request_day", view.cut),
        view.day,
        view.source,
        stamp,
    )
    result = extension._singleflight(key, lambda: _build(view, weeks, revs))
    if _inputs(view)[2] != stamp or view.version() != view.stamp:
        raise HTTPException(409, "行情或名单有变，等待重新核对")
    return result


def read(view, symbol=None):
    base = dict(day=view.day, source_id=view.source)
    if symbol:
        base["symbol"] = symbol
    try:
        data = _data(view)
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
    except (KeyError, ValueError, OSError, TypeError, pl.exceptions.PolarsError):
        pass
    else:
        if not symbol:
            return dict(base, **{k: v for k, v in data.items() if k != "details"})
        q = data["details"].get(symbol)
        if q is not None:
            return dict(
                base,
                ready=True,
                **q,
                tracked=[x for x in data["tracked"] if x["symbol"] == symbol],
            )
    return dict(
        base,
        ready=False,
        reason="行业、周内量价或当周原名单不全，暂无法核对。原参与路径仍可使用。",
    )


def capture(view, now=None):
    now = now or datetime.now(ZONE)
    created = now.isoformat(timespec="seconds")
    if not lifecycle.recorded_in_week(dict(day=view.day, created_at=created)):
        return False
    path = _file(view.root, view.day)
    with _lock:
        if path.exists():
            return bool(_prior(view.root, view.day, now.astimezone(ZONE).date()))
        data = _data(view)
        if not data["revision"] or data["coverage"] < len(view.stocks) * 0.8:
            return False
        record = dict(
            day=view.day,
            revision=view.day,
            version=VERSION,
            created_at=created,
            source_id=view.source,
            input_id=data["revision"],
            picks=data["picks"],
            facts=data["facts"],
        )
        journal.publish(path, record)
    return True
