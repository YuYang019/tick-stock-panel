"""Review-only evidence of published studies, recent runs and frozen reading lists."""

from datetime import datetime
import json
import logging
from pathlib import Path

from fastapi import HTTPException
import polars as pl

from . import extension, lifecycle, reading_lab, review, study_evidence

log = logging.getLogger(__name__)
HORIZON = 13
STUDY_WEEKS = 52


def record(folder: Path, kind, limit, job, now, force, *, head=None, error=None):
    """Retain each completed experiment or failed attempt, not idle timer ticks."""
    from . import validation

    if head is None and not error:
        return
    at = now.isoformat(timespec="seconds")
    name = now.strftime("%Y%m%d-%H%M%S-") + job + ".json"
    entry = dict(
        kind=kind,
        at=at,
        requested=str(limit),
        manual=force,
        job=job,
        version=validation.VERSION,
        engine=validation.engine.VERSION,
        state="failed" if error else "published",
        error=error,
    )
    if head:
        entry.update(
            {
                k: head.get(k)
                for k in ("day", "start", "revision", "signature", "diagnostics")
            }
        )
    try:
        validation._atomic(folder / "attempts" / name, validation._encode(entry))
    except OSError:
        # The independent execution ledger remains authoritative even on
        # audit-storage failure. It must never be marked as a failed trade.
        log.exception("模拟任务记录写入失败")


def recent(root, cut):
    from . import validation

    entries = []
    damaged = 0
    for kind in ("historical", "forward"):
        folder = validation._ledger(root, kind) / "attempts"
        files = (
            p
            for p in folder.glob("*.json")
            if not cut or p.name[:8] <= cut.strftime("%Y%m%d")
        )
        for file in sorted(files, reverse=True)[:12]:
            try:
                row = json.loads(file.read_bytes())
                if (
                    row["kind"] != kind
                    or row["state"] not in ("published", "failed")
                    or not datetime.fromisoformat(row["at"])
                    or cut
                    and (row["at"][:10] > str(cut) or row.get("day", "") > str(cut))
                ):
                    raise ValueError()
                # Read only these audit fields, never the underlying positions.
                entries.append(
                    {
                        k: row.get(k)
                        for k in (
                            "at",
                            "kind",
                            "state",
                            "requested",
                            "manual",
                            "day",
                            "job",
                            "revision",
                            "signature",
                            "error",
                            "engine",
                            "start",
                        )
                    }
                )
            except (OSError, KeyError, ValueError, TypeError):
                damaged += 1
    return dict(
        entries=sorted(entries, key=lambda x: x["at"], reverse=True)[:12],
        unreadable=damaged,
    )


def tally(prices, ids, periods, observations):
    """No early marks: both extremes require a complete 13-week path."""
    from .continuity import outcomes

    totals = []
    for t, sample in observations:
        if t + HORIZON >= len(periods):
            continue
        group = {}
        for budget, source in ((3, "fresh"), (10, "boards")):
            original, comparison = [sample[source][k] for k in ("S0", "S10")]
            n = min(budget, len(original), len(comparison))
            a, b = original[:n], comparison[:n]
            data = outcomes(
                periods[t : t + HORIZON + 1],
                prices[t : t + HORIZON + 1],
                {k: ids[k] for k in set(a + b)},
                {},
            )

            def count(listing, event):
                return sum(data[k]["verdict"] == event for k in listing)

            group[str(budget)] = dict(
                n=n,
                added=len(set(b) - set(a)),
                wins=count(b, "win") - count(a, "win"),
                losses=count(b, "loss") - count(a, "loss"),
                missing=count(a, "missing") + count(b, "missing"),
            )
        totals.append(dict(day=periods[t], due=periods[t + HORIZON], groups=group))
    return totals


def progress(view):
    calendar = extension.calendar(view.root, view.cut, count=STUDY_WEEKS + HORIZON)
    dates = [str(w[-1][0]) for w in calendar]
    if dates[-1] != view.day:
        raise HTTPException(409, "观察周已变化，请重新核对")
    snapshots = lifecycle.archive(view, len(calendar))
    observed = []
    for i, day in enumerate(dates):
        item = snapshots.get(day)
        if not item or not item.get("recorded") or day <= reading_lab.CUTOFF:
            continue
        rec = reading_lab.saved(view.root, day, item)
        if (
            rec
            and rec.get("source") == "observed"
            and rec.get("history_complete")
            and lifecycle.recorded_in_week(dict(day=day, created_at=rec["recorded_at"]))
        ):
            observed.append((i, rec))
    records = []
    if observed and observed[0][0] + HORIZON < len(dates):
        symbols = {
            k
            for _, rec in observed
            for method in ("S0", "S10")
            for k in rec["boards"][method]
        }
        paths = [p for w in calendar for _, p in w]
        before = extension._stamp(paths)
        verified = extension.archive_paths(view.root, view.day.replace("-", ""))
        extension.check_dates(view.root, verified, calendar, view.cut)
        ids, prices = review.close_panel(calendar, symbols)
        records = tally(prices, ids, dates, observed)
        if before != extension._stamp(paths):
            raise HTTPException(409, "复核期间行情已变化")
    last = snapshots.get(view.day)
    current = reading_lab.choices(view.root, snapshots, view.day) if last else None
    if current:
        before = current["boards"]["S0"]
        after = current["boards"].get("S10")

        def names(allowed, excluded):
            return [
                dict(
                    symbol=k,
                    name=view.stocks[k].get("name") or k,
                    rank=last["ranks"][k],
                )
                for k in allowed
                if k not in excluded and k in view.stocks
            ]

        current = dict(
            source=current["source"],
            ready=after is not None,
            covered=current["covered"],
            history_complete=current["history_complete"],
            recorded_at=current.get("recorded_at"),
            differs=len(set(after) - set(before)) if after is not None else None,
            added=names(after, before) if after is not None else [],
            removed=names(before, after) if after is not None else [],
        )
    return dict(
        first=dates[0],
        through=view.day,
        observed=len(observed),
        records=records,
        current=current,
        pending=len(observed) - len(records),
    )


def report(view, cut):
    from . import priority_snapshot

    evidence = None
    if view.day >= reading_lab.CUTOFF:
        evidence = dict(
            source=study_evidence.SOURCE,
            registry=study_evidence.REGISTRY_SHA256,
            protocol=study_evidence.PROTOCOL_SHA256,
            inputs=study_evidence.INPUTS_SHA256,
            rows=study_evidence.trials(),
        )
    try:
        monitor = progress(view)
    except (
        HTTPException,
        OSError,
        TypeError,
        KeyError,
        ValueError,
        pl.exceptions.PolarsError,
    ):
        monitor = None
    return view.reply(
        cutoff=reading_lab.CUTOFF,
        version=reading_lab.VERSION,
        scheduled=priority_snapshot.scheduled,
        study=evidence,
        progress=monitor,
        attempts=recent(view.root, cut),
    )
