"""Read-only follow-up of a weekly sample. No next-day data in its selection."""

import logging
from math import isfinite
from statistics import median

from fastapi import HTTPException
import polars as pl

from . import daily_watch, extension, line_scope


def pairs(groups):
    # Pair once, preferring shared leaders over coincidental overlap of big baskets.
    options = []
    for i, g in enumerate(groups):
        if not g["leaders"] or g.get("weak"):
            continue
        members = set(g["keys"])
        for j, f in enumerate(groups[:i]):
            if f.get("weak") or f["kind"] != g["kind"]:
                continue
            common = len(members.intersection(f["keys"]))
            leaders = len(set(g["leaders"]).intersection(f["leaders"]))
            if (
                leaders
                and common >= 10
                and common * 2 > min(len(members), len(f["keys"]))
            ):
                options.append((-leaders, -common, j, i))
    seen = set()
    result = []
    for _, _, j, i in sorted(options):
        if i not in seen and j not in seen:
            result.append((j, i))
            seen.update([j, i])
    return result


def _inputs(view, through):
    weeks = extension.calendar(view.root, through, count=3)
    sessions = [(d, p) for week in weeks for d, p in week if d.isoformat() >= view.day]
    if not sessions or sessions[0][0].isoformat() != view.day or len(sessions) > 6:
        raise ValueError("missing anchor")
    return sessions


def _read(view, sessions):
    paths = extension.archive_paths(view.root, view.day.replace("-", ""))
    extension.check_dates(view.root, paths, [sessions], sessions[-1][0], daily=True)
    result = []
    for day, path in sessions:
        df = pl.read_parquet(
            path, columns=["symbol", "date", "close", "raw_close", "amount"]
        )
        if (
            df.is_empty()
            or df["symbol"].n_unique() != df.height
            or not (df["date"] == day).all()
        ):
            raise ValueError("invalid daily quotes")
        result.append(
            {
                k: (c, raw, a)
                for k, _, c, raw, a in df.iter_rows()
                if all(v and isfinite(v) and v > 0 for v in [c, raw])
            }
        )
    return result


def _follow(snapshot, quotes):
    if len(quotes) < 2:
        return {}
    n = len(quotes) - 1
    changes = {}
    for k, row in snapshot["rows"].items():
        if k not in quotes[0] or k not in quotes[-1]:
            continue
        c, raw, _ = quotes[-1][k]
        scale = quotes[0][k][0] / row["last"]
        # Unchanged frozen reference in the original raw-price basis.
        if abs(quotes[0][k][1] - row["raw"]) > 1.0e-5:
            continue
        amounts = [day.get(k, (None, None, None))[2] for day in quotes[1:]]
        adv = (
            sum(amounts) / n
            if all(a and isfinite(a) and a >= 0 for a in amounts)
            else None
        )
        ratio = (
            adv * snapshot["sessions"] / row["recent"]
            if adv is not None and row["recent"]
            else None
        )
        changes[k] = dict(
            price=raw,
            change=c / quotes[0][k][0] - 1,
            ratio=ratio,
            adv=adv,
            above=c > row["ma"] * scale if row["ma"] else None,
            high=c > row["high"] * scale if row["high"] else None,
            lost=bool(
                row["lead"]
                and row["high"]
                and c < row["high"] * scale
                and k in quotes[-2]
                and quotes[-2][k][0] > row["high"] * scale
            ),
            level=row["high"] * scale * raw / c if row["high"] else None,
            average=row["ma"] * scale * raw / c if row["ma"] else None,
        )
    return changes


def phase(m, weak):
    if m["valid"] < 0.8 * m["total"] or m.get("volumes", m["valid"]) < 0.8 * m["total"]:
        return "待补"
    if weak:
        return "反弹" if m["up"] * 2 > m["valid"] else "仍弱"
    if m["up"] * 2 <= m["valid"] or not m["share"] or m["active"] * 2 <= m["valid"]:
        return "分化"
    return (
        "扩散"
        if m["high"] and m.get("comparable", m["total"]) >= 0.8 * m["total"]
        else "观察"
    )


def _group(g, snapshot, changes, amount, previous):
    keys = g["keys"]
    rows = [snapshot["rows"][k] for k in keys]
    recent = sum(r["recent"] or 0 for r in rows)
    live = [changes[k] for k in keys if k in changes]
    trail = []
    for i, stamp in enumerate(snapshot["weeks"]):
        items = [r["width"][i] for r in rows if r["width"][i] is not None]
        trail.append([stamp, sum(items), len(items)])
    m = dict(
        total=len(rows),
        valid=len(live),
        week=trail[-1][1],
        live=sum(r["above"] is True for r in live),
        priced=sum(r["above"] is not None for r in live),
        up=sum(r["change"] > 0 for r in live),
        active=sum((r["ratio"] or 0) > 1 for r in live),
        volumes=sum(r["ratio"] is not None for r in live),
        high=sum(r["high"] is True for r in live),
        comparable=sum(r["high"] is not None for r in live),
        share=bool(
            amount
            and sum(r["adv"] or 0 for r in live) / amount > recent / snapshot["total"]
        ),
    )
    before = previous.get((g["kind"], g["name"]))
    stage = phase(m, g["weak"]) if amount else ("仍弱" if g["weak"] else "观察")
    return dict(
        **g,
        stats=m,
        trail=trail,
        stage=stage,
        gain=median(r["gain"] for r in rows),
        prior=before,
        typical=median(r["change"] for r in live) if live else None,
    )


def _focus(bundle, dates, periods, same_day):
    """Only price evidence crosses the API. User-specific seat selection stays local."""
    first = bundle[0]
    spread = [g.pop("_spread", []) for g in bundle]
    if first["weak"] or not first["leaders"]:
        return
    if any(
        g["kind"] == "概念" and (not same_day or line_scope.style(g["name"]))
        for g in bundle
    ):
        return
    checks = []
    first["focus"] = {"checks": checks}
    if len(dates) != len(periods):
        return
    for i, day in enumerate(dates):
        if not spread[0][i]:
            continue
        eligible = {}
        facts = periods[i][0]
        # A joint direction needs its own breadth AND confirmation in the
        # member's actual parent. A member can lead only one of the parents.
        for j in range(1, len(bundle)) if len(bundle) > 1 else (0,):
            if not spread[j][i]:
                continue
            for code in bundle[j]["leaders"]:
                r = facts.get(code)
                if r and r["high"] and (r["ratio"] or 0) > 1:
                    eligible[code] = dict(
                        price=r["price"], level=r["level"], ratio=r["ratio"], part=j
                    )
        if eligible:
            checks.append(dict(day=day, codes=eligible))


def _public(snapshot, quotes, stamp, old, dates=()):
    # Recreate transitions for the few trading days since the anchor rather
    # than generating a fresh alert on every visit. Use the identical pool
    # for the numerator and both turnover-share denominators.
    universe = set(snapshot["universe"])
    periods = []
    for end in range(2, len(quotes) + 1):
        amount = sum(
            a
            for day in quotes[1:end]
            for k, (_, _, a) in day.items()
            if k in universe and a and a > 0 and isfinite(a)
        ) / (end - 1)
        periods.append((_follow(snapshot, quotes[:end]), amount))
    changes = periods[-1][0] if periods else {}
    prior = {
        (g["kind"], g["name"]): g["leaders"] for g in (old or {}).get("groups", [])
    }

    def details(g):
        values = [_group(g, snapshot, facts, total, prior) for facts, total in periods]
        if not values:
            return _group(g, snapshot, {}, 0, prior)
        last = values[-1]
        last["_spread"] = [v["stage"] == "扩散" for v in values]
        prev = values[-2]["stats"] if len(values) > 1 else None
        m = last["stats"]
        if last["stage"] == "扩散" and not any(
            x["stage"] == "扩散" for x in values[:-1]
        ):
            last["change"] = "首次扩散"
        elif (
            not last["weak"]
            and m["priced"] >= 0.8 * m["total"]
            and 2 * m["live"] <= m["priced"]
            and (
                not prev
                or prev["priced"] >= 0.8 * m["total"]
                and 2 * prev["live"] > prev["priced"]
            )
        ):
            last["change"] = "跟涨家数收缩"
        return last

    rows = snapshot["rows"]
    # Previously sealed records can contain style labels. Keep their original
    # archive but do not let them claim a new intersection or a home seat.
    groups = [
        details(g)
        for g in snapshot["groups"]
        if g["kind"] != "概念" or not line_scope.style(g["name"])
    ]
    matches = pairs(groups)
    used = set()
    bundles = []
    for i, j in matches:
        a, b = groups[i], groups[j]
        keys = sorted(set(a["keys"]) & set(b["keys"]))
        leaders = [k for k in a["leaders"] if k in keys]
        shared = details(
            dict(name="共同成分", kind="交集", keys=keys, leaders=leaders, weak=False)
        )
        bundles.append([shared, a, b])
        used.update([i, j])
    for i, g in enumerate(groups):
        if i not in used:
            bundles.append([g])

    def order(bundle):
        g = bundle[0]
        rank = ["扩散", "观察", "分化", "待补", "反弹", "仍弱"].index(g["stage"])
        return (rank, not g["leaders"], -g["stats"]["high"], -g["gain"], g["name"])

    for bundle in bundles:
        _focus(bundle, dates, periods, snapshot["concept_day"] == snapshot["day"])
    bundles.sort(key=order)
    facts = {}
    for k, r in rows.items():
        basis = r["raw"] / r["last"]
        item = dict(
            price=r["raw"],
            level=r["high"] * basis if r["high"] else None,
            average=r["ma"] * basis if r["ma"] else None,
            streak=r["streak"],
            series=r.get("series", []),
            recent=r["recent"],
            gain=r["gain"],
        )
        if k in changes:
            item.update(changes[k])
        elif stamp:
            item.update(price=None, level=None, average=None)
        facts[k] = item
    return dict(
        day=snapshot["day"],
        concept_day=snapshot["concept_day"],
        follow=stamp,
        sessions=snapshot["sessions"],
        bundles=bundles,
        stocks=facts,
    )


def project(view, snapshot, history, live):
    if not snapshot:
        return None
    last = snapshot["day"]
    old = history.get(snapshot["weeks"][-2], {}).get("scope")
    quotes = []
    stamp = None
    error = False
    if live:
        limit = min(view.request_day, daily_watch.latest_day())
        if (
            view.cut == extension.complete_friday(limit)
            and view.day < limit.isoformat()
        ):
            try:
                sessions = _inputs(view, limit)
                if len(sessions) > 1:
                    signature = extension._stamp([p for _, p in sessions])
                    quotes = _read(view, sessions)
                    if signature != extension._stamp(
                        [p for _, p in _inputs(view, limit)]
                    ):
                        raise HTTPException(409, "盘后行情刚更新，请重试")
                    stamp = sessions[-1][0].isoformat()
            except (
                ValueError,
                OSError,
                KeyError,
                TypeError,
                pl.exceptions.PolarsError,
                HTTPException,
            ):
                logging.getLogger(__name__).warning("盘后主线资料待补", exc_info=True)
                quotes = []
                error = True
    dates = [d.isoformat() for d, _ in sessions[1:]] if stamp else []
    result = _public(snapshot, quotes, stamp, old, dates)
    result["error"] = error or bool(
        stamp and not any("change" in r for r in result["stocks"].values())
    )
    result["saved"] = bool(history.get(last, {}).get("scope"))
    return result


def archive(snapshot, history, frames):
    """Retain the actual weekly leaders and levels even after a direction leaves."""
    from . import line_review

    incumbent = {
        day: record["scope"] for day, record in history.items() if record.get("scope")
    }
    if snapshot:
        incumbent.setdefault(snapshot["day"], snapshot)
    records = [
        dict(
            day=d,
            groups=[],
            watch=v["flagged"],
            cycle_rebuilt=not history.get(d, {}).get("scope"),
        )
        for d, v in sorted(incumbent.items())
    ]
    if not records:
        return []
    by_day = {r["day"]: r for r in records}
    for day in history:
        by_day.setdefault(day, dict(day=day, groups=[], cycle_rebuilt=True))
    for f in frames:
        by_day.setdefault(f["day"], dict(day=f["day"], groups=[], cycle_rebuilt=True))
    line_review.project(frames, [by_day[d] for d in sorted(by_day)], history, {})
    output = []
    for record in reversed(records):
        day = record["day"]
        seed = incumbent[day]
        groups = [
            dict(name=g["name"], kind=g["kind"], leaders=g["leaders"])
            for g in seed["groups"]
            if g["leaders"] and not g["weak"]
        ]
        tracked = {k for g in groups for k in g["leaders"]}
        values = {}
        for k in sorted(tracked):
            r = seed["rows"][k]
            values[k] = dict(
                price=r["raw"],
                level=r["high"] * r["raw"] / r["last"] if r["high"] else None,
                review=record["reviews"].get(k),
            )
        if groups:
            output.append(
                dict(
                    day=day,
                    groups=groups,
                    values=values,
                    rebuilt=record["cycle_rebuilt"],
                )
            )
    return output
