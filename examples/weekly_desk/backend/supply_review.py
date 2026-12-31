"""Attribute a single historical signal to the corresponding paper path only."""


def explain(report, origin, symbol, slots):
    x = next((r for r in report.get("opportunities", []) if r["day"] == origin), None)
    a = next(
        (
            a
            for a in report.get("parallel", [])
            if a["slots"] == slots and a["variant"] == "reference"
        ),
        None,
    )
    if not a or not x:
        return None
    point = next((r for r in a["curve"] if r["day"] == origin), None)
    if not point:
        return None
    trial = x["state"] == "transition" and not point["count"]
    group = x["cycle"] if trial else x["trend"]
    rank = group.index(symbol) + 1 if symbol in group else None
    tickets = [r for r in a["events"] if r["signal"] == origin and r["action"] == "buy"]
    queued = {r["symbol"] for r in tickets}
    opened = next((r for r in reversed(tickets) if r["symbol"] == symbol), None)
    held = next(
        (
            r
            for r in a["trades"]
            if r["symbol"] == symbol
            and r["buy"] <= origin
            and (not r["exit"] or r["exit"] > origin)
        ),
        None,
    )
    taken = point["count"]
    if held:
        reason = "held"
    elif opened:
        reason = opened["status"]
    elif point["paused"]:
        reason = "paused"
    elif not trial and x["state"] != "up":
        reason = "market"
    elif not trial and symbol in x["over"]:
        reason = "over"
    elif not rank:
        reason = "criteria"
    elif taken >= slots:
        reason = "full"
    elif len(queued) >= (1 if trial else slots - taken):
        reason = "rank"
    else:
        reason = "budget"
    trade = held or next(
        (r for r in a["trades"] if r["symbol"] == symbol and r["signal"] >= origin),
        None,
    )
    sale = trade and trade["exit"]
    follow = [
        f["change"]
        for row in report["opportunities"]
        for f in row.get("follow", [])
        if f["slots"] == slots and f["symbol"] == symbol and f["exit"] == sale
    ]
    return dict(
        slots=slots,
        reason=reason,
        rank=rank,
        count=taken,
        trial=trial,
        queued=len(queued),
        over=symbol in x["over"],
        problem=opened["reason"] if opened else None,
        bought=trade and trade["buy"],
        sold=sale,
        observed=len(follow),
        after=follow[-1] if len(follow) == 13 and None not in follow else None,
    )


def compare(accounts, slots):
    """Same signal and stock, otherwise classify as a different opportunity."""

    def keyed(a):
        return {(p["symbol"], p["signal"]): p for p in a["trades"]}

    subset = [a for a in accounts if a["slots"] == slots]
    if not subset:
        return []
    ref = next(a for a in subset if a["variant"] == "reference")
    old = keyed(ref)
    result = []
    for a in subset:
        if a is ref:
            continue
        new = keyed(a)
        rows = []
        for k in sorted(
            old.keys() | new.keys(), key=lambda k: (k[1], k[0]), reverse=True
        ):
            before = old.get(k, {}).get("pnl", 0)
            after = new.get(k, {}).get("pnl", 0)
            if k in old and k in new and before == after:
                continue
            kind = "extra" if k not in old else "absent" if k not in new else "changed"
            rows.append(
                dict(
                    symbol=k[0],
                    name=(old.get(k) or new[k])["name"],
                    signal=k[1],
                    kind=kind,
                    diff=after - before,
                )
            )
        if abs(sum(p["diff"] for p in rows) - (a["nav"] - ref["nav"])) > 0.01:
            raise ValueError("shadow return mismatch")
        result.append(dict(variant=a["variant"], rows=rows))
    return result
