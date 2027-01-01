"""Isolated paper experiments. No access to lots, user settings or order APIs."""

from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import gzip
from hashlib import sha256
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
from tempfile import NamedTemporaryFile
from threading import Lock, Thread
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict

from . import (
    advice,
    supply_review,
    fragility,
    validation_data,
    validation_engine as engine,
)

ZONE = timezone(timedelta(hours=8))
VERSION = "desk510-v1"
FIRST = date(2017, 12, 29)
Kind = Literal["historical", "forward"]
Group = Literal["A", "B", "C"]
scheduled = False
_mutex = Lock()
_jobs = {}
log = logging.getLogger(__name__)


def _home(root):
    return root / "research" / "weekly-validation" / VERSION


def _ledger(root, kind):
    # Keep old immutable forward sequences readable by the matching release.
    # A new entry universe needs a new live inception, not backdated fills.
    return _home(root) / ("forward-512" if kind == "forward" else kind)


def raw_path(root):
    folder = root / "research" / "weekly-validation-inputs"
    pointer = folder / "current.json"
    if pointer.is_file():
        folder = folder / _digest(json.loads(pointer.read_bytes())["revision"])
    return folder


def _digest(value):
    if not isinstance(value, str) or not re.fullmatch("[a-f0-9]{64}", value):
        raise ValueError("invalid digest")
    return value


def _atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def _encode(value):
    return json.dumps(
        value, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()


def _read(path):
    return json.loads(path.read_bytes()) if path.exists() else {}


def _now():
    return datetime.now(ZONE)


def _today(now):
    return now.date() - timedelta(days=int(now.hour < 16))


def _end(root, limit):
    # Ignore a price-only update if the point-in-time universe has not caught up.
    doc = _read(root / "research/p0/current.json")
    if not doc.get("end"):
        raise ValueError("P0 missing")
    return min(date.fromisoformat(doc["end"]), limit)


def _signature(root, raw, cut):
    # Snapshot all local dependencies before and after a run. Versioned P0
    # partitions are content-addressed. An input swap cancels publication.
    paths = [
        root / "research/p0/current.json",
        raw / "cal.parquet",
        raw / "coverage.json",
    ]
    for folder in ("stk_limit", "suspend_d"):
        paths.extend(sorted((raw / folder).glob("*.parquet")))
    for folder in ("kline_daily", "kline_daily_enriched", "kline_index_enriched"):
        paths.extend(
            p
            for p in sorted((root / folder).glob("date=*/part.parquet"))
            if p.parent.name[5:] <= cut.isoformat()
        )
    h = sha256((VERSION + engine.VERSION).encode())
    for p in paths:
        st = p.stat()
        h.update(f"{p.relative_to(root)}:{st.st_mtime_ns}:{st.st_size}\n".encode())
    h.update(paths[0].read_bytes())
    return h.hexdigest()


@contextmanager
def _owner(home):
    # A process crash releases the lock. The lock DB contains no account data.
    home.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(home / "worker.sqlite", timeout=0)
    try:
        db.execute("BEGIN IMMEDIATE")
        yield
    finally:
        db.close()


def _load(folder, head):
    payload = (folder / (_digest(head["revision"]) + ".json.gz")).read_bytes()
    if sha256(payload).hexdigest() != head["revision"]:
        raise ValueError("checksum mismatch")
    return json.loads(gzip.decompress(payload))


def _check(report):
    expected = {(group, n) for group in "ABC" for n in (2, 3)}
    if (
        len(report["accounts"]) != 6
        or {(a["group"], a["slots"]) for a in report["accounts"]} != expected
    ):
        raise ValueError("incomplete comparison")
    variants = report.get("experiments", [])
    if variants and (
        len(variants) != 18
        or {(a["variant"], a["group"], a["slots"]) for a in variants}
        != {(v, g, n) for v in ("sold", "reset", "both") for g, n in expected}
    ):
        raise ValueError("incomplete reentry comparison")
    added = report.get("comparisons", [])
    if added and (
        len(added) != 6
        or {(a["variant"], a["slots"], a["group"]) for a in added}
        != {(v, n, "A") for n in (2, 3) for v in ("twenty", "half20", "recover13")}
    ):
        raise ValueError("incomplete exit comparison")
    shadow = report.get("parallel", [])
    if report.get("parallel_version"):
        if (
            report["parallel_version"] != engine.PARALLEL
            or len(shadow) != 8
            or any(
                q["group"] != ("C" if q["variant"] == "linked" else "A") for q in shadow
            )
            or {(q["variant"], q["slots"]) for q in shadow}
            != {(v, n) for v in engine.SHADOW for n in (2, 3)}
            or any(
                not q["curve"] or q["curve"][0]["day"] != report["parallel_start"]
                for q in shadow
            )
        ):
            raise ValueError("incomplete shadow accounts")
        if any(
            not report["parallel_start"] <= z["day"] <= report["day"]
            for z in report["opportunities"]
        ):
            raise ValueError("wrong paper cutoff")
    for a in report["accounts"] + variants + added + shadow:
        if a["cash"] < -0.01 or a["nav"] < a["cash"] - 0.01:
            raise ValueError("cash mismatch")
        curve = a["curve"]
        if curve and (
            curve[-1]["day"] != report["day"] or abs(curve[-1]["nav"] - a["nav"]) > 0.01
        ):
            raise ValueError("equity mismatch")
        if any(r["day"] > report["day"] for r in a["events"]):
            raise ValueError("future event")


def _consistent(old, fresh):
    # Forward decisions are sealed. Do not replace a previously observed
    # position path after a provider revision or a change to a rule.
    if bool(old.get("experiments")) != bool(fresh.get("experiments")):
        return False
    if bool(old.get("comparisons")) != bool(fresh.get("comparisons")):
        return False
    if old.get("parallel_version") and (
        old["parallel_version"] != fresh.get("parallel_version")
        or old["parallel_start"] != fresh.get("parallel_start")
        or old["opportunities"]
        != fresh.get("opportunities", [])[: len(old["opportunities"])]
    ):
        return False
    by = {
        (a.get("variant", "base"), a["group"], a["slots"]): a
        for a in fresh["accounts"]
        + fresh.get("experiments", [])
        + fresh.get("comparisons", [])
        + fresh.get("parallel", [])
    }
    for before in (
        old["accounts"]
        + old.get("experiments", [])
        + old.get("comparisons", [])
        + old.get("parallel", [])
    ):
        after = by[before.get("variant", "base"), before["group"], before["slots"]]
        for key in ("events", "curve"):
            prev = before[key]
            if prev != after[key][: len(prev)]:
                return False
    return True


def _publish(root, kind, cut, job, now, force):
    folder = _ledger(root, kind)
    status = folder / "status.json"
    current = _read(status)
    old = current.get("head")
    raw = raw_path(root)
    if not (raw / "cal.parquet").exists():
        raise ValueError("no calendar")
    stamp = _signature(root, raw, cut)
    prior = None
    if old and kind == "forward":
        prior = _load(folder, old)
        if old["day"] >= str(cut):
            if old["day"] == str(cut) and old["signature"] != stamp:
                raise ValueError("forward conflict")
            return
    if (
        old
        and not force
        and old["cut"] == str(cut)
        and old["signature"] == stamp
        and (
            kind != "historical"
            or old.get("diagnostics") == fragility.VERSION
            and old.get("parallel") == engine.PARALLEL
        )
        and not current.get("error")
    ):
        _load(folder, old)
        return
    if kind == "historical":
        from . import extension, swing

        weeks = extension.calendar(root, cut, 10000)
        if len(weeks) <= swing.WARMUP:
            raise ValueError("insufficient warm-up")
        start = max(FIRST, weeks[swing.WARMUP][-1][0])
    else:
        start = date.fromisoformat(old["start"]) if old else cut
    if not raw.joinpath("coverage.json").is_file():
        raise ValueError("missing coverage")
    coverage = _read(raw / "coverage.json")
    if date.fromisoformat(coverage["through"]) < cut:
        raise ValueError("raw inputs late")
    if raw.name != "weekly-validation-inputs":
        files = {p.relative_to(raw).as_posix(): p for p in raw.rglob("*.parquet")}
        if (
            sha256((raw / "coverage.json").read_bytes()).hexdigest() != raw.name
            or set(files) != set(coverage["files"])
            or any(
                sha256(path.read_bytes()).hexdigest() != coverage["files"][name]
                for name, path in files.items()
            )
        ):
            raise ValueError("validation input checksum mismatch")
    # Never manufacture a pre-upgrade forward position for an added trial.
    parallel_start = (
        date.fromisoformat(prior.get("parallel_start", str(cut))) if prior else start
    )
    extra = {"parallel_start": parallel_start} if parallel_start != start else {}
    report = engine.run(root, cut, start, raw=raw, **extra)
    _check(report)
    if kind == "historical":
        fragility.replay(report, validation_data.sessions(root, cut, start, raw))
    if raw_path(root) != raw or _signature(root, raw, cut) != stamp:
        raise ValueError("inputs changed")
    day = date.fromisoformat(report["day"])
    if day > cut or (kind == "forward" and day != cut):
        raise ValueError("as-of mismatch")
    if prior and not _consistent(prior, report):
        raise ValueError("forward conflict")
    if kind == "forward" and prior and report["day"] == prior["day"]:
        return
    gaps = list(old.get("gaps", [])) if old and kind == "forward" else []
    if prior:
        gaps.extend(
            x["day"]
            for x in report["accounts"][0]["curve"]
            if old["day"] < x["day"] < str(day)
        )
    blob = gzip.compress(_encode(report), compresslevel=3, mtime=0)
    rev = sha256(blob).hexdigest()
    head = dict(
        day=str(day),
        start=str(start),
        cut=str(cut),
        revision=rev,
        signature=stamp,
        created=now.isoformat(timespec="seconds"),
        job=job,
        parallel=report.get("parallel_version"),
        gaps=gaps,
    )
    if kind == "historical":
        head["diagnostics"] = fragility.VERSION
    _atomic(folder / (rev + ".json.gz"), blob)
    _load(folder, head)
    # A historical replay for an older week has its own pointer. It must not
    # roll the current board back or leak newer fills into a historical view.
    info = dict(head=head)
    _atomic(folder / "dates" / (str(cut) + ".json"), _encode(info))
    if not old or old["cut"] <= str(cut):
        _atomic(status, _encode(info))
    return head


def _work(root, kind, limit, job, now, force):
    from . import trialbook

    folder = _ledger(root, kind)
    status = folder / "status.json"
    try:
        with _owner(_home(root)):
            try:
                cut = _end(root, limit)
                if kind == "forward" and cut != limit:
                    raise ValueError("P0 late")
                published = _publish(root, kind, cut, job, now, force)
                trialbook.record(folder, kind, limit, job, now, force, head=published)
            except Exception as exc:
                log.warning(
                    "weekly validation %s failed (%s)", kind, type(exc).__name__
                )
                error = "未能核对行情、P0、限价、停牌或日历，请检查本地输入及存储空间。"
                if str(exc) == "forward conflict":
                    error = "新数据改变了已封存路径，暂停发布，保留上期记录。"
                if str(exc) == "P0 late":
                    error = "尚未收到对应交易日的 P0，未追认前瞻成绩。"
                if not (root / "research/weekly-validation-inputs").is_dir():
                    error = "请先同步验证所需的交易日历、涨跌停价和停牌记录。"
                if kind == "historical" and limit < _today(now):
                    status = folder / "dates" / (str(limit) + ".json")
                state = _read(status)
                state.update(
                    error=error, failed_at=now.isoformat(timespec="seconds"), job=job
                )
                _atomic(status, _encode(state))
                trialbook.record(folder, kind, limit, job, now, force, error=error)
    except sqlite3.OperationalError:
        log.info("weekly validation worker busy")
    finally:
        with _mutex:
            _jobs.pop(root, None)


def _begin(root, kind, limit, now, *, background=False, force=False):
    with _mutex:
        if root in _jobs:
            return _jobs[root]
        job = uuid4().hex
        _jobs[root] = dict(job=job, kind=kind, limit=str(limit))
    args = (root, kind, limit, job, now, force)
    if background:
        try:
            Thread(
                target=_work, args=args, daemon=True, name="weekly-validation"
            ).start()
        except Exception:
            with _mutex:
                _jobs.pop(root, None)
            raise
    else:
        _work(*args)
    return dict(job=job, kind=kind, limit=str(limit))


def record_forward(root, now=None):
    now = now or _now()
    # Forward starts on a live closing session only. Never backdate it to
    # installation with an older frozen data set.
    if now.hour >= 16 and now.weekday() < 5:
        _begin(root, "forward", now.date(), now)


def run(root, now=None):
    """Preserve the explicit research entry point, independent of scheduling."""
    now = now or _now()
    record_forward(root, now)
    _begin(root, "historical", _today(now), now)


class Rebuild(BaseModel):
    model_config = ConfigDict(extra="forbid")
    as_of: date | None = None
    version: Literal["desk510-v1"] = VERSION


def _status(root, kind, cut):
    home = _ledger(root, kind)
    state = _read(home / "status.json")
    head = state.get("head")
    if head and cut and head["day"] > str(cut):
        state = _read(home / "dates" / (str(cut) + ".json"))
        head = state.get("head")
    if head and cut and head["day"] > str(cut):
        raise HTTPException(409, "记录晚于所选截止日")
    with _mutex:
        busy = _jobs.get(root)
    result = dict(
        kind=kind,
        scheduled=scheduled,
        version=VERSION,
        head=head,
        busy=busy,
        error=state.get("error"),
        failed_at=state.get("failed_at"),
    )
    if not head:
        return result, None
    try:
        report = _load(home, head)
    except (OSError, ValueError, KeyError, EOFError):
        return dict(result, error="版本校验失败，请重新核对归档。"), None
    return result, report


def paired_exits(report, slots):
    accounts = [a for a in report["accounts"] if a["slots"] == slots]
    indexed = [
        {(r["symbol"], r["signal"]): r for r in a.get("trades", []) if r["exit"]}
        for a in accounts
    ]
    if len(indexed) != 3:
        return []
    return [
        dict(indexed[2][k], base=indexed[0][k]["ret"], weekly=indexed[1][k]["ret"])
        for k in sorted(
            set.intersection(*(set(m) for m in indexed)),
            key=lambda k: (k[1], k[0]),
            reverse=True,
        )
    ]


def compare_paths(report, slots):
    if not report.get("comparisons"):
        return []
    base = next(
        a for a in report["accounts"] if a["group"] == "A" and a["slots"] == slots
    )
    branch = [
        a
        for a in report["experiments"]
        if a["variant"] == "sold" and a["group"] == "A" and a["slots"] == slots
    ]

    def trades(a):
        return {(t["symbol"], t["signal"]): t["pnl"] for t in a["trades"]}

    old = trades(base)
    rows = []
    for a in [base, *report["comparisons"], *branch]:
        if a["slots"] != slots:
            continue
        new = trades(a)
        same = new.keys() & old.keys()
        common = sum(new[k] - old[k] for k in same)
        extra = sum(new[k] for k in new.keys() - old.keys())
        dropped = sum(old[k] for k in old.keys() - new.keys())
        if abs(common + extra - dropped - (a["nav"] - base["nav"])) > 0.01:
            raise ValueError("unbalanced substitution")
        rows.append(
            dict(
                variant=a["variant"],
                cagr=a["cagr"],
                dd=a["dd"],
                closed=a["closed"],
                losses=sum(r["ret"] < -0.2 for r in a["trades"]),
                winners=sum(r["ret"] >= 0.5 for r in a["trades"]),
                shared=len(same),
                common=common,
                extra=extra,
                dropped=dropped,
                net=a["nav"] - base["nav"],
                days_full=sum(p["count"] >= slots for p in a["curve"]),
            )
        )
    return rows


def summary(root, kind, cut=None, slots=2):
    result, report = _status(root, kind, cut)
    if report is None:
        return result

    def slim(a):
        row = {
            k: v
            for k, v in a.items()
            if k not in ("curve", "trades", "events", "pending")
        }
        row["curve"] = [
            [p["day"], round(p["nav"], 2), round(p["drawdown"], 7)] for p in a["curve"]
        ]
        row["recent"] = [
            p for p in a["events"] if p["action"] == "half" and p["status"] == "filled"
        ][-3:][::-1]
        special = [
            r for r in a.get("trades", []) if r.get("entry") in ("reentry", "reset")
        ]
        row["entries"] = len(special)
        row["direct_pnl"] = sum(r["pnl"] for r in special)
        row["pending_count"] = len(a.get("pending", []))
        row["risk_review"] = fragility.describe(a)
        return row

    pair = {k: v for k, v in report["paired"].items() if k != "rows"}
    return dict(
        result,
        accounts=[slim(a) for a in report["accounts"] if a["slots"] == slots],
        experiments=[
            slim(a) for a in report.get("experiments", []) if a["slots"] == slots
        ],
        parallel=[slim(a) for a in report.get("parallel", []) if a["slots"] == slots],
        differences=supply_review.compare(report.get("parallel", []), slots),
        parallel_start=report.get("parallel_start"),
        parallel_version=report.get("parallel_version"),
        comparison=paired_exits(report, slots),
        paths=compare_paths(report, slots),
        paired=pair,
        weeks=report["weeks"],
        engine=report["version"],
    )


def register(router, context):
    def folder():
        ctx = context()
        if ctx is None:
            raise HTTPException(503, "周线观察台尚未启动")
        return Path(ctx.data_dir)

    @router.get("/validation", include_in_schema=False)
    def get_validation(
        kind: Kind = "historical",
        slots: int = Query(2, ge=2, le=3),
        as_of: date | None = None,
    ):
        return summary(folder(), kind, as_of, slots)

    @router.get("/validation/review", include_in_schema=False)
    def review(origin: date, as_of: date, symbol: advice.Symbol):
        if origin > as_of:
            raise HTTPException(422, "起点不能晚于复盘日")
        status, report = _status(folder(), "historical", as_of)
        if not report or report["day"] != str(as_of):
            return dict(ready=False)
        rows = [supply_review.explain(report, str(origin), symbol, n) for n in (2, 3)]
        return dict(
            ready=all(rows),
            origin=str(origin),
            day=str(as_of),
            symbol=symbol,
            rows=rows,
            revision=status["head"]["revision"],
        )

    @router.get("/validation/events", include_in_schema=False)
    def events(
        kind: Kind,
        group: Group,
        variant: Literal[
            "base", "sold", "reset", "both", "reference", "tight", "repeat", "linked"
        ] = "base",
        revision: str = Query(pattern="^[0-9a-f]{64}$"),
        slots: int = Query(2, ge=2, le=3),
        book: Literal["events", "pending", "trades", "paired", "renewed"] = "events",
        as_of: date | None = None,
        cursor: int = Query(0, ge=0),
        size: int = Query(20, ge=1, le=100),
    ):
        status, report = _status(folder(), kind, as_of)
        if not report or status["head"]["revision"] != revision:
            raise HTTPException(409, "模拟版本已变更，请刷新对照")
        a = next(
            (
                a
                for a in report["accounts"]
                + report.get("experiments", [])
                + report.get("parallel", [])
                if a["group"] == group
                and a["slots"] == slots
                and a.get("variant", "base") == variant
            ),
            None,
        )
        if not a:
            raise HTTPException(409, "请先生成新版验证账本")
        if book == "renewed":
            rows = [r for r in a["events"] if r["action"] == "review"]
        else:
            rows = report["paired"]["rows"] if book == "paired" else a[book]
        return dict(
            revision=revision,
            cursor=cursor,
            total=len(rows),
            items=rows[::-1][cursor : cursor + size],
        )

    @router.post("/validation/rebuild", include_in_schema=False, status_code=202)
    def rebuild(request: Request, payload: Rebuild):
        # Same-origin host sessions only. This route is not in the /v1 allowlist.
        if request.headers.get("sec-fetch-site") == "cross-site" or request.headers.get(
            "authorization", ""
        ).lower().startswith("bearer "):
            raise HTTPException(403, "请在宿主页面重建历史验证")
        now = _now()
        limit = payload.as_of or _today(now)
        if not FIRST <= limit <= _today(now):
            raise HTTPException(422, "截止日超出可验证范围")
        return _begin(folder(), "historical", limit, now, background=True, force=True)
