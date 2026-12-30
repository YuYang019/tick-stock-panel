"""Price-only context added after the existing weekly selection. No personal inputs."""

from collections import defaultdict
from hashlib import sha256
import json
import logging
from math import isfinite
from statistics import median

from fastapi import HTTPException
import numpy as np
import polars as pl

from . import history

MINIMUM = 10


def identity(kind, name, codes=()):
    """Names can change. A legacy label is deliberately distinct from a verified code."""
    prefix = {"三级行业": "sw3", "概念": "dc", "交集": "pair"}.get(kind, "group")
    keys = sorted({str(code) for code in codes if code})
    if not keys:
        keys = [name]
        prefix = "legacy-" + prefix
    data = json.dumps(keys, ensure_ascii=False, separators=(",", ":"))
    return prefix + ":" + sha256(data.encode()).hexdigest()


def scope_id(g):
    raw = g.get("scope_id")
    if isinstance(raw, str) and raw:
        return raw
    return identity(g["kind"], g["name"])


def member_version(g):
    if "keys" not in g:
        return g.get("member_version")
    return sha256(json.dumps(sorted(g["keys"])).encode()).hexdigest()


def coverage(day, concept_day, metadata):
    """Old archives do not prove completeness, even when a catalogue now exists."""
    value = metadata if isinstance(metadata, dict) else {}
    stamp = value.get("as_of")
    expected = value.get("expected")
    observed = value.get("covered")
    source = value.get("source_id")
    if (
        isinstance(stamp, str)
        and stamp <= day
        and (not concept_day or stamp == concept_day)
        and isinstance(source, str)
        and source
        and type(expected) is int
        and type(observed) is int
        and 0 <= observed <= expected
        and expected > 0
        and value.get("missing") == expected - observed
    ):
        missing = expected - observed
        return dict(
            status="stale" if stamp < day else "partial" if missing else "complete",
            expected=expected,
            covered=observed,
            missing=missing,
            source_id=source,
            as_of=stamp,
        )
    status = (
        "missing" if not concept_day else "stale" if concept_day < day else "unknown"
    )
    return dict(
        status=status,
        as_of=concept_day,
        source_id=None,
        expected=None,
        covered=None,
        missing=None,
    )


def gate(valid, above, rising, prior, recent, base, total):
    """One weekly admission rule for the visible slice and its four prior slices."""
    n = len(recent)
    if (
        n < MINIMUM
        or valid < n * 0.8
        or not base
        or not total
        or any(sum(bool(a) for a in amounts) < n * 0.9 for amounts in (prior, recent))
    ):
        return None, None
    share = sum(a or 0 for a in recent) / total
    return bool(
        2 * above > valid
        and 2 * rising > n
        and share > sum(a or 0 for a in prior) / base
    ), share


def pools(view, weeks):
    try:
        # The same in-market / non-ST and effective-date inputs as line_signals.
        return history._pools(view.root, weeks, view.cut, warmup=len(weeks) - 5)[:-1]
    except HTTPException as exc:
        if exc.status_code == 409:
            raise
    except (ValueError, KeyError, OSError, TypeError, pl.exceptions.PolarsError):
        logging.getLogger(__name__).warning("新入围所需的历史成分待补")
    return []


def weekly_states(pools, axis, close, raw, amount):
    """Compare each prior week using its own membership and market denominator."""
    index = {k: i for i, k in enumerate(axis["symbol"])}
    states = []
    for t, pool in enumerate(pools, len(close) - 5):
        groups = defaultdict(list)
        codes = defaultdict(set)
        good = (
            np.isfinite(close[[t, t - 4, t - 13]]).all(axis=0)
            & np.isfinite(raw[t])
            & (raw[t] > 0)
        )
        old = amount[t - 7 : t - 3].sum(axis=0)
        now = amount[t - 3 : t + 1].sum(axis=0)
        mean = close[t - 9 : t + 1].mean(axis=0)
        known = np.isfinite(mean) & (mean > 0)
        above = close[t] > mean
        up = close[t] > close[t - 4]
        old = np.where(np.isfinite(old) & (old > 0), old, 0.0)
        now = np.where(np.isfinite(now) & (now > 0), now, 0.0)
        current = []
        for k, name, code in (
            pool.sort("symbol").select("symbol", "l3_name", "l3_code").iter_rows()
        ):
            j = index[k]
            if not good[j]:
                continue
            current.append(j)
            if name:
                groups[name].append(j)
                if code:
                    codes[name].add(code)
        base = sum(old[current].tolist())
        total = sum(now[current].tolist())
        state = {}
        for name, ids in groups.items():
            key = identity("三级行业", name, codes[name])
            active, _ = gate(
                int(known[ids].sum()),
                int(above[ids].sum()),
                int(up[ids].sum()),
                old[ids].tolist(),
                now[ids].tolist(),
                base,
                total,
            )
            # A source-ID collision cannot establish an unambiguous prior observation.
            state[key] = active if key not in state else None
        states.append(state)
    return states


def annotate(groups, stocks, concept_codes, history_states):
    for g in groups:
        industry = g["kind"] == "三级行业"
        codes = (
            (stocks[k].get("l3_code") for k in g["keys"])
            if industry
            else concept_codes.get(g["name"], ())
        )
        key = g["scope_id"] = identity(g["kind"], g["name"], codes)
        g["member_version"] = member_version(g)
        previous = [entry.get(key) for entry in history_states]
        g["first_in_4w"] = (
            not any(previous)
            if industry
            and not g["weak"]
            and len(previous) == 4
            and None not in previous
            else None
        )


def past(snapshot, group):
    """Fixed members, with each valid week compared at the prior exchange close."""
    rows = [snapshot["rows"][k] for k in group["keys"]]
    width = []
    for pos in range(-4, 0):
        known = [r["width"][pos] for r in rows if r["width"][pos] is not None]
        if len(known) >= len(rows) * 0.8:
            width.append(2 * sum(known) > len(known))
    result = dict(
        weeks_above=sum(width) if len(width) == 4 else None,
        down_weeks=None,
        beat_weeks=None,
    )
    # line_cycle.chart stores cumulative returns from the first close.
    idx = snapshot.get("benchmark")
    if (
        not isinstance(idx, list)
        or len(idx) < 14
        or not all(_finite(v) and v > -1 for v in idx[-14:])
    ):
        return result
    paths = [r.get("series") or r.get("tail") or [] for r in rows]
    paths = [p for p in paths if isinstance(p, list) and len(p) >= 14]
    outcomes = []
    for i in range(-13, 0):
        if idx[i] >= idx[i - 1]:
            continue
        gains = [
            p[i] / p[i - 1] - 1
            for p in paths
            if _finite(p[i]) and _finite(p[i - 1]) and min(p[i], p[i - 1]) > 0
        ]
        if len(gains) >= len(rows) * 0.8:
            outcomes.append(median(gains) > (1 + idx[i]) / (1 + idx[i - 1]) - 1)
    result.update(
        down_weeks=len(outcomes),
        beat_weeks=sum(outcomes) if len(outcomes) >= 3 else None,
    )
    return result


def _finite(n):
    return type(n) in (int, float) and isfinite(n)


def joint(group, periods, dates):
    """No later entrants. Missing evidence never implies entry or exit."""
    if not periods:
        return None

    def select(data):
        matching = [
            k
            for k in group["keys"]
            if k in data and data[k]["high"] is not None and _finite(data[k]["ratio"])
        ]
        return matching, [
            k for k in matching if data[k]["high"] and data[k]["ratio"] > 1
        ]

    last = periods[-1][0]
    can, hits = select(last)
    leaders = set(group["leaders"])
    result = dict(
        comparable=can,
        hits=hits,
        outside=[k for k in hits if k not in leaders],
        previous=None,
        previous_hits=None,
        paired=None,
        added=None,
        exited=None,
        exit_reasons=None,
    )
    if len(periods) < 2 or len(dates) != len(periods):
        return result
    before, prior = select(periods[-2][0])
    paired = set(before).intersection(can)
    added = paired.intersection(hits).difference(prior)
    exited = paired.intersection(prior).difference(hits)
    reasons = {}
    for k in sorted(exited):
        row = last[k]
        reasons[k] = (
            "volume" if row["high"] else "price" if row["ratio"] > 1 else "both"
        )
    result.update(
        previous=dates[-2],
        previous_hits=prior,
        paired=sorted(paired),
        added=sorted(added),
        exited=sorted(exited),
        exit_reasons=reasons,
    )
    return result
