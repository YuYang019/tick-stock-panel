"""Four completed trading weeks per flagged cohort, independent of page visits."""


def evidence(frame, groups):
    return {
        g["name"]: frame["cycles"][g["name"]]
        for g in groups
        if g["name"] in frame.get("cycles", {})
    }


def _flagged(record):
    yield from record.get("watch", {}).items()
    if record.get("scope"):
        yield from record["scope"]["flagged"].items()
    for group in record["groups"]:
        name = group["name"]
        if record.get("cycles", {}).get(name, {}).get("caution") is True:
            for code in group["candidates"]:
                yield code, name


def _state(frame, name, code, cleared):
    cycle = frame.get("cycles", {}).get(name)
    fact = frame["facts"].get(code)
    if not cycle or not cycle["known"] or not fact or fact.get("above10") is None:
        return "missing"
    if not fact.get("industry"):
        return "missing"
    if fact["industry"] != name:
        return "changed"
    if cycle["caution"]:
        return "caution"
    return "resume" if code in cleared and fact["above10"] else "line"


def check(frame, origins):
    """Evaluate original members even if the industry no longer triggers a batch."""
    rows = {}
    cleared = set(frame.get("cleared", ()))
    for age, day in enumerate(reversed(frame.get("previous_days", ())), 1):
        if day not in origins:
            continue
        items = {
            code: _state(frame, name, code, cleared)
            for code, name in _flagged(origins[day])
        }
        if items:
            rows[day] = dict(age=age, items=items)
    return rows


def project(frames, history, saved, events):
    """Reconstruct gaps only in memory. A saved decision always takes precedence."""
    by_day = {x["day"]: x for x in history}
    # Resolve the original risk date once. Never reset it on a repeat breakout.
    for row in history:
        row["reviews"] = {
            code: dict(
                state="watch",
                age=0,
                origin=row["day"],
                industry=name,
                day=row["day"],
                rebuilt=row["cycle_rebuilt"],
            )
            for code, name in _flagged(row)
        }
    recent = {f["day"]: f for f in frames}
    last = frames[-1]["day"]
    for row in history:
        day = row["day"]
        observations = saved.get(day, {}).get("checks", {})
        values = check(recent[day], by_day) if day in recent else {}
        for origin, step in (values | observations).items():
            if origin not in by_day or origin >= day:
                continue
            for code, reason in step["items"].items():
                seq = by_day[origin]["reviews"].get(code)
                if (
                    not seq
                    or seq["state"] == "resumed"
                    or not seq["age"] < step["age"] <= 4
                ):
                    continue
                state = (
                    "resumed"
                    if reason == "resume"
                    else (
                        "pending"
                        if reason == "missing"
                        else "expired"
                        if step["age"] == 4
                        else "watch"
                    )
                )
                seq.update(
                    day=day,
                    age=step["age"],
                    state=state,
                    reason=reason,
                    rebuilt=seq["rebuilt"] or origin not in observations,
                )
    # Multiple batches may flag the same member in successive weeks. Keep
    # their independent records but notify only on the change of risk state.
    prior_flags = set()
    if len(frames) >= 2:
        prior_flags = set(_flagged(by_day[frames[-2]["day"]]))
    for row in history:
        for code, seq in row["reviews"].items():
            if seq["state"] != "resumed" and seq["age"] < 4 and seq["day"] != last:
                seq["state"] = "pending"
            if seq["day"] != last or seq["state"] not in ("resumed", "watch"):
                continue
            if seq["age"] and seq["state"] == "watch":
                continue
            # Preserve independent price/line changes and their original targets.
            if not seq["age"] and (code, seq["industry"]) in prior_flags:
                continue
            kind = "cycleBack" if seq["state"] == "resumed" else "cycleRisk"
            event = events.get(code)
            if event and event["kind"] in ("risk", "missing"):
                continue
            if not event or event["kind"] in ("new", "cycleBack", "cycleRisk"):
                events[code] = dict(
                    kind=kind, origin=seq["origin"], industry=seq["industry"]
                )
            else:
                event["review"] = dict(
                    kind=kind, origin=seq["origin"], industry=seq["industry"]
                )


def valid(record):
    cycles = record.get("cycles", {})
    checks = record.get("checks", {})
    if not isinstance(cycles, dict) or not isinstance(checks, dict):
        return False
    if not all(
        isinstance(v, dict) and isinstance(v.get("caution"), bool)
        for v in cycles.values()
    ):
        return False
    for origin, row in checks.items():
        if not isinstance(row, dict) or origin >= record["day"]:
            return False
        age = row.get("age")
        if (
            type(age) is not int
            or not 1 <= age <= 4
            or not isinstance(row.get("items"), dict)
        ):
            return False
        if not all(
            value in ("resume", "missing", "changed", "caution", "line")
            for value in row["items"].values()
        ):
            return False
    return True
