"""Reproduce the weekly price-only feedback and analogue studies offline.

Run from the repository root, setting PYTHONPATH=. for the local extension.
The calculation never writes under the data root and never simulates orders.
"""

import argparse
import csv
import json
from collections import Counter, defaultdict
from datetime import date
from hashlib import sha256
from math import ceil
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from examples.weekly_desk.backend import extension, line_industry
from examples.weekly_desk.backend import guide_outcome_panel as panel
from examples.weekly_desk.backend import guide_outcomes as app

H = app.HORIZON
MARKET = [
    ("fail_4", 4, "failed_rate"),
    ("fail_2", 2, "failed_rate"),
    ("fail_8", 8, "failed_rate"),
    ("up_4", 4, "up_rate"),
    ("median_4", 4, "median"),
]
ANALOG = [("all", 7), ("omit_industry", 6), ("omit_volume", 5), ("omit_ma10", 3)]
OUTCOMES = ("up_rate", "big_up_rate", "big_down_rate", "median")
TRIAL_COUNT = len(MARKET) + len(ANALOG) * len(OUTCOMES)


def dump(path, rows):
    fields = list(dict.fromkeys(k for r in rows for k in r))
    with path.open("w", encoding="utf-8-sig", newline="") as fp:
        out = csv.DictWriter(fp, fieldnames=fields)
        out.writeheader()
        out.writerows(rows)


def _mean(values):
    return float(np.mean(values)) if len(values) else None


def _interval(series):
    # Moving-block resampling in calendar order, never individual signal rows.
    # Missing dates remain holes. Circular blocks give boundary dates equal mass.
    values = np.array(series)
    if len(values) < H or not np.isfinite(values).any():
        return None, None, None, None
    rng = np.random.default_rng(541)
    n = len(values)
    boot = []
    for _ in range(20):
        starts = rng.integers(0, n, size=(500, ceil(n / H), 1))
        sample = ((starts + np.arange(H)) % n).reshape(500, -1)[:, :n]
        rolls = values[sample]
        count = np.isfinite(rolls).sum(1)
        boot.extend((np.nansum(rolls, axis=1)[count > 0] / count[count > 0]).tolist())
    q = 0.025 / TRIAL_COUNT
    return tuple(map(float, np.quantile(boot, [0.025, 0.975, q, 1 - q])))


def summarize(name, criterion, rows, strata):
    output = []
    for by, selected in strata:
        part = [r for r in rows if selected(r)]
        kept = [r for r in part if r["status"] == "ok"]
        if not kept:
            output.append(
                {
                    "trial": name,
                    "metric": criterion,
                    "period": by,
                    "n": 0,
                    "offered": len(part),
                }
            )
            continue
        buckets = defaultdict(list)
        for row in kept:
            buckets[row["t"]].append(
                (row[criterion + "_base"], row[criterion + "_test"])
            )
        days = sorted(buckets)
        daily = np.array([np.mean(buckets[t], axis=0) for t in days])
        change = daily[:, 1] - daily[:, 0]
        data = np.full(days[-1] - days[0] + 1, np.nan)
        data[np.array(days) - days[0]] = change
        lower, upper, adj_lo, adj_hi = _interval(data) if by == "all" else (None,) * 4
        offsets = [
            np.mean(block[np.isfinite(block)])
            for i in range(H)
            if np.isfinite(block := data[i::H]).any()
        ]
        weights = [r.get("valid", 1) for r in kept]
        output.append(
            {
                "trial": name,
                "metric": criterion,
                "period": by,
                "offered": len(part),
                "n": len(kept),
                "weeks": len(days),
                "first": kept[0]["day"],
                "last": kept[-1]["day"],
                "base": float(daily[:, 0].mean()),
                "test": float(daily[:, 1].mean()),
                "delta": float(change.mean()),
                "ci_lo": lower,
                "ci_hi": upper,
                "adjusted_lo": adj_lo,
                "adjusted_hi": adj_hi,
                "event_delta": float(
                    np.average(
                        [r[criterion + "_test"] - r[criterion + "_base"] for r in kept],
                        weights=weights,
                    )
                ),
                "offsets": len(offsets),
                "improved_offsets": int((np.array(offsets) < 0).sum()),
                "offset_low": float(min(offsets)),
                "offset_high": float(max(offsets)),
            }
        )
    return output


def _strata(rows):
    yield "all", lambda r: True
    for year in sorted({r["year"] for r in rows}):
        yield str(year), lambda r, y=year: r["year"] == y
    for band in ("bull", "bear", "flat"):
        yield band, lambda r, b=band: r["band"] == b


def _conditioned(rows):
    arms = defaultdict(lambda: [[], []])
    for r in rows:
        if r["status"] == "ok":
            arms[(r["year"], r["market"])][r["flag"]].append(r["failure"])
    contrasts = [(np.mean(y) - np.mean(x), len(y)) for x, y in arms.values() if x and y]
    if not contrasts:
        return None
    gaps, counts = zip(*contrasts, strict=True)
    return float(np.average(gaps, weights=counts))


def _market(p, meta):
    future = [app._weekly(p, slice(i, i + 1)) for i in range(len(p.days) - 1)]
    scored = []
    for name, window, field in MARKET:
        cohort = []
        for t in range(panel.FIRST + 2 * window, len(p.days) - 1):
            base = dict(**meta[t], trial=name, through=p.days[t + 1])
            past, older = app._block(p, t, window), app._block(p, t - window, window)
            complete = all(
                x["n"] >= 30
                and x["weeks"] >= ceil(window * 0.75)
                and x["n"] >= 0.8 * x["total"]
                for x in (past, older)
            )
            if not complete or not base["market"]:
                cohort.append({**base, "status": "thin_history"})
                continue
            signal = past[field] - older[field]
            nxt = future[t]
            row = dict(
                **base,
                flag=int(signal > 0 if field == "failed_rate" else signal < 0),
                current=past[field],
                prior=older[field],
                valid=nxt["n"],
                missing=nxt["missing"],
                failure=nxt["failed_rate"],
                up=nxt["up_rate"],
            )
            if not nxt["n"] or nxt["n"] < 0.8 * nxt["total"]:
                row["status"] = "thin_result"
            if t + H < len(p.days):
                cols = np.flatnonzero(np.isfinite(p.barriers[t]))
                path = app._paths(p, np.full(len(cols), t), cols)["path"]
                gains = path[:, -1] / path[:, 0] - 1
                row.update(
                    n13=len(path),
                    wins13=int((gains >= 0.3 - app.EPS).sum()),
                    loss13=int((gains <= -0.2 + app.EPS).sum()),
                )
            cohort.append(row)
        # Fix the forecast at the beginning of each year. The last prior
        # observation cannot enter training if its target closes this year.
        for row in cohort:
            year = row["year"]
            if year < 2020:
                continue
            if row.get("status"):
                scored.append(row)
                continue
            valid = [
                r
                for r in cohort
                if r["through"] < f"{year}-01-01"
                and "flag" in r
                and r.get("status") != "thin_result"
                and r["market"] == row["market"]
            ]
            matched = [r for r in valid if r["flag"] == row["flag"]]
            row.update(history=len(valid), flagged_history=len(matched))
            if row["t"] < panel.FIRST + 104 or len(valid) < 10 or len(matched) < 5:
                row["status"] = "thin_train"
            else:
                row["status"] = "ok"
                for key, train in (("base", valid), ("test", matched)):
                    prob = np.mean([r["failure"] for r in train])
                    row["fail_" + key] = float(
                        prob**2 + (1 - 2 * prob) * row["failure"]
                    )
            scored.append(row)
    return scored


def _coarse(p, t, j):
    # Exploratory reference. Do not require any exact fine-feature match on
    # that date. Thin across all members of the broad cell together.
    broad = p.profile[t, j] >> 3
    rows, cols = np.nonzero((p.profile[: t - H + 1] >> 3) == broad)
    keep = cols != j
    episodes = app._thin(rows[keep], cols[keep], len(p.codes))
    history = app._paths(p, *episodes)
    if app._enough(app._counts(history)):
        return app._stats(history)
    return None


def _calibration(rows):
    # These diagnostics were added after the main run. They are descriptive
    # and do not change the study arms, hypotheses, model, bands or gate.
    valid = [r for r in rows if r["status"] == "ok" and r["trial"] == "all"]

    def means(items):
        by_date = defaultdict(list)
        for r in items:
            by_date[r["t"]].append(r)

        def mean(field):
            return _mean(
                [np.mean([r[field] for r in records]) for records in by_date.values()]
            )

        labels = ["up_rate", "big_up_rate", "big_down_rate"]
        outcomes = ["actual_" + key for key in labels]
        probabilities = [key + "_prediction_test" for key in labels]
        fields = (
            outcomes
            + probabilities
            + ["inside_test", "inside_base", "flat", "width_test", "width_base"]
        )
        if items and all("up_rate_broad" in r for r in items):
            fields.extend(
                [key + "_" + arm for key in OUTCOMES for arm in ("test", "broad")]
            )
        return dict(
            count=len(items), weeks=len(by_date), **{k: mean(k) for k in fields}
        )

    return {
        "replay": means(valid),
        "coarse_reference": means([r for r in valid if "up_rate_broad" in r]),
    }


def _audit(root, plan, p):
    from datetime import timedelta

    from examples.weekly_desk.backend import swing

    tested = []
    dates = [
        "2018-01-12",
        "2018-08-31",
        "2019-07-05",
        "2021-05-07",
        "2022-05-13",
        "2023-05-19",
        "2024-03-29",
        "2025-02-14",
        "2025-06-27",
        "2026-09-24",
        "2026-12-04",
        "2026-12-25",
    ]
    for day in dates:
        if day not in p.days:
            continue
        t = p.days.index(day)
        if t < swing.WARMUP:
            continue
        window = plan.weeks[t - swing.WARMUP : t + 1]
        items = swing._block(
            window, tuple(swing._objects(root, window)), plan.members, (day,)
        )[0][1]
        target = {k for k in items if items[k][2]}
        observed = {p.codes[j] for j in np.flatnonzero(np.isfinite(p.barriers[t]))}
        assert target == observed, (day, len(target ^ observed))
        tested.append((day, len(target)))
    clipped = []
    for day in ("2025-06-27", "2026-09-24"):
        if day not in p.days:
            continue
        t = p.days.index(day)
        if t < panel.FIRST:
            continue
        dt = date.fromisoformat(day)
        cut = dt + timedelta(days=4 - dt.weekday())
        then = panel.read(SimpleNamespace(root=root, day=day, cut=cut), True)
        cols = np.searchsorted(p.codes, then.codes)
        start = then.days.index(p.days[0])
        assert np.array_equal(then.profile[start:], p.profile[: t + 1, cols])
        assert np.array_equal(
            then.barriers[start:], p.barriers[: t + 1, cols], equal_nan=True
        )
        clipped.append(day)
    return {"trend": tested, "cutoffs": clipped}


def _analog(p, meta):
    output = []
    for t in range(panel.FIRST + 104, len(p.days) - H):
        if meta[t]["year"] < 2020:
            continue
        available = np.flatnonzero(np.isfinite(p.barriers[t]))
        chosen = available[
            np.linspace(0, len(available) - 1, min(len(available), 10), dtype=int)
        ]
        for j in chosen:
            path = p.close[t : t + H + 1, j]
            known = np.isfinite(path).all() and (path > 0).all()
            gain = float(path[-1] / path[0] - 1) if known else None
            shared = dict(
                **meta[t],
                symbol=p.codes[j],
                through=p.days[t + H],
                profile=int(p.profile[t, j]),
                outcome=gain,
            )
            for name, bits in ANALOG:
                row = dict(**shared, trial=name)
                output.append(row)
                groups = app._pair(p, t, j, bits)
                if not groups:
                    row.update(status="missing_features")
                    continue
                stats = [app._counts(q) for q in groups]
                row.update(
                    matched=stats[0]["n"],
                    control=stats[1]["n"],
                    periods=stats[0]["periods"],
                )
                if not all(app._enough(q) for q in stats):
                    row.update(status="thin_history")
                    continue
                if not known:
                    row.update(status="thin_result")
                    continue
                for item in groups:
                    assert item["rows"].max() + H <= t
                    assert not np.any(item["columns"] == j)
                row.update(status="ok")
                realised = {
                    "up_rate": gain > app.EPS,
                    "big_up_rate": gain >= 0.30 - app.EPS,
                    "big_down_rate": gain <= -0.20 + app.EPS,
                    "median": gain,
                }
                for key, item in zip(("test", "base"), groups, strict=True):
                    estimates = app._stats(item)
                    if name == "all":
                        row["inside_" + key] = (
                            estimates["p25"] <= gain <= estimates["p75"]
                        )
                        row["width_" + key] = estimates["p75"] - estimates["p25"]
                    for label, truth in realised.items():
                        error = estimates[label] - truth
                        row[label + "_" + key] = (
                            abs(error) if label == "median" else error * error
                        )
                        row[label + "_prediction_" + key] = estimates[label]
                if name == "all":
                    row.update(
                        {"actual_" + key: value for key, value in realised.items()}
                    )
                    row["flat"] = abs(gain)
                    broad = _coarse(p, t, j)
                    if broad is not None:
                        for label, truth in realised.items():
                            gap = broad[label] - truth
                            row[label + "_broad"] = (
                                abs(gap) if label == "median" else gap * gap
                            )
        if t % 50 == 0:
            print(p.days[t], len(output), "queries", flush=True)
    return output


def _sha(p):
    h = sha256()
    for items in (p.days, p.codes):
        h.update("|".join(items).encode())
    for arr in (p.close, p.barriers, p.profile):
        h.update(np.nan_to_num(arr, nan=-999).tobytes())
    return h.hexdigest()


def main():
    arg = argparse.ArgumentParser(description=__doc__)
    arg.add_argument("--root", type=Path, required=True)
    arg.add_argument(
        "--audit",
        action="store_true",
        help="Cross-check the documented original weekly pool and cutoffs",
    )
    arg.add_argument("--cut", type=date.fromisoformat, required=True)
    arg.add_argument("--out", type=Path, required=True)
    opt = arg.parse_args()
    root = opt.root.resolve()
    out = opt.out.resolve()
    if out.is_relative_to(root) or opt.cut.weekday() != 4:
        arg.error(
            "choose an output folder outside the data root and a completed Friday"
        )
    out.mkdir(parents=True, exist_ok=True)
    weeks = extension.calendar(root, opt.cut, count=panel.SPAN)
    view = SimpleNamespace(root=root, cut=opt.cut, day=weeks[-1][-1][0].isoformat())
    plan = panel._inputs(view, True)
    p = panel.read(view, True)
    if p.days[0] > "2017-01-01" or p.days[-1] < "2026-09-24":
        arg.error(
            "For this validation use the documented historical panel including warm-up and evaluation dates"
        )
    markets = panel._markets(root, plan.weeks)
    index = line_industry.benchmark(root, plan.weeks)
    dates = []
    for t, day in enumerate(p.days):
        prior = index[t - 26] if t >= 26 else np.nan
        change = index[t] / prior - 1 if prior > 0 else np.nan
        band = (
            "missing"
            if not np.isfinite(change)
            else ("bull" if change >= 0.10 else "bear" if change <= -0.10 else "flat")
        )
        dates.append(
            {
                "day": day,
                "t": t,
                "year": int(day[:4]),
                "market": markets[t],
                "band": band,
            }
        )
    available = {
        "first": p.days[0],
        "last": p.days[-1],
        "weeks": len(p.days),
        "days": sum(map(len, plan.weeks)),
        "symbols": len(p.codes),
        "profiles": int((p.profile >= 0).sum()),
        "trend": int(np.isfinite(p.barriers).sum()),
        "first_raw": plan.weeks[0][0][0].isoformat(),
        "signal_start": p.days[panel.FIRST],
        "input_digest": _sha(p),
        "p0_digest": sha256(
            (root / "research/p0/current.json").read_bytes()
        ).hexdigest(),
        "feedback": {},
        "analogs": {},
    }
    assert not np.any(np.isfinite(p.barriers[: panel.FIRST]))
    quick = panel.read(view, False)
    lookup = {key: j for j, key in enumerate(p.codes)}
    cols = [lookup[k] for k in quick.codes]
    assert np.array_equal(quick.barriers[-9:], p.barriers[-9:, cols], equal_nan=True)
    assert np.isfinite(quick.barriers[-9:]).sum() == np.isfinite(p.barriers[-9:]).sum()
    print("Market evidence", available, flush=True)
    results = []
    events = _market(p, dates)
    dump(out / "feedback-dates.csv", events)
    for name, _, _ in MARKET:
        group = [r for r in events if r["trial"] == name]
        rows = summarize(name, "fail", group, _strata(group))
        results.extend(rows)
        flags = [r for r in group if r["status"] == "ok"]
        available["feedback"][name] = {
            "statuses": dict(Counter(r["status"] for r in group)),
            "matched_failure_gap": _conditioned(group),
            "arms": [],
        }
        for flag in (0, 1):
            arm = [r for r in flags if r["flag"] == flag]
            later = [r for r in arm if r.get("n13")]
            available["feedback"][name]["arms"].append(
                {
                    "flagged": bool(flag),
                    "weeks": len(arm),
                    "failure": _mean([r["failure"] for r in arm]),
                    "majority_up": _mean([float(r["up"] > 0.5) for r in arm]),
                    "events": sum(r["valid"] for r in arm),
                    "missing": sum(r["missing"] for r in arm),
                    "wins13": sum(r["wins13"] for r in later),
                    "loss13": sum(r["loss13"] for r in later),
                    "n13": sum(r["n13"] for r in later),
                }
            )
        print(name, rows[0], flush=True)
    queries = _analog(p, dates)
    dump(out / "analog-queries.csv", queries)
    available["exploratory"] = _calibration(queries)
    if opt.audit:
        available["audit"] = _audit(root, plan, p)
    for name, _ in ANALOG:
        group = [r for r in queries if r["trial"] == name]
        available["analogs"][name] = dict(Counter(r["status"] for r in group))
        for label in OUTCOMES:
            rows = summarize(name, label, group, _strata(group))
            results.extend(rows)
            print(name, label, rows[0], flush=True)
    assert panel._inputs(view, True) == plan
    dump(out / "outcome_trials.csv", results)
    (out / "outcome_summary.json").write_text(
        json.dumps(available, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    )
    print(len(results), "rows", flush=True)


if __name__ == "__main__":
    main()
