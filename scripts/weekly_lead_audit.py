"""Independent paired weekly checks for the 2.3 industry and stock exports.

No feature generation or trade simulation. Preserve every week, including empty
ones, when drawing calendar blocks. Missing labels never select a replacement.
"""

import argparse
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

HORIZON = 13
BLOCK = 26
DRAWS = 5000
SEED = 20261211
FIRST = "2018-02-14"
LAST = "2026-12-11"
METHODS = ("strength", "divergence", "rotation", "matched", "both")
FIELDS = {
    "industry": ("break4", "break8", "excess", "worst", "hit", "fixed4", "fixed8"),
    "stock": ("break4", "break8", "excess13", "worst13", "fixed4", "fixed8"),
}


def calendar(data):
    """Use actual exchange-week endpoints, including short holiday weeks."""
    weeks = {}
    for p in sorted((data / "kline_daily_enriched").glob("date=*/part.parquet")):
        day = p.parent.name[5:]
        if day > LAST:
            break
        weeks[date.fromisoformat(day).isocalendar()[:2]] = day
    days = [d for d in weeks.values() if d >= FIRST]
    if not days or days[0] != FIRST or days[-1] != LAST:
        raise ValueError("Missing study boundaries")
    return days


def validate(weeks, picks, days, code, cap):
    """Reject incomplete schedules, backfilled ranks and inconsistent budgets."""
    mature = days[:-HORIZON]
    if "mature" in weeks:
        if weeks.day.tolist() != days or weeks.mature.tolist() != [
            d in mature for d in days
        ]:
            raise ValueError("Maturity does not match the weekly price calendar")
        weeks = weeks.loc[weeks.mature]
    if weeks.day.tolist() != mature:
        raise ValueError("Incomplete mature calendar")
    if "endpoint" in weeks and weeks.endpoint.tolist() != days[HORIZON:]:
        raise ValueError("Incorrect thirteen-week endpoint")
    stock = "budget" in weeks
    if stock and not (weeks.budget == weeks.both.clip(upper=cap)).all():
        raise ValueError("Stock budget must be the capped intersection size")
    if not picks.day.isin(days).all():
        raise ValueError("Pick outside the calendar")
    methods = (*METHODS, "gap") if stock and picks.method.eq("gap").any() else METHODS
    f = picks.loc[picks.day.isin(mature) & picks.method.isin(methods)].copy()
    keys = ["day", "method"]
    if f[code].isna().any() or f.duplicated(keys + [code]).any():
        raise ValueError("Invalid or repeated recommendation")
    f = f.sort_values(keys + ["rank"])
    if (
        not (f["rank"] == f.groupby(keys).cumcount() + 1).all()
        or (f["rank"] > cap).any()
    ):
        raise ValueError("Missing or unexpected rank")
    for method in methods:
        sizes = (
            f.loc[f.method == method]
            .groupby("day")
            .size()
            .reindex(mature, fill_value=0)
        )
        expected = weeks.budget if stock else weeks[method]
        if not (sizes.to_numpy() == expected.to_numpy()).all():
            raise ValueError(f"Counts disagree for {method}")
        if (
            stock
            and method not in ("matched", "gap")
            and (weeks[method] < expected).any()
        ):
            raise ValueError("Not enough candidates for the expected budget")
    return f


def paired(picks, control, metric, days):
    """Match before removing missing labels. Zero picks means no weekly result."""

    def group(method):
        return picks.loc[picks.method == method].set_index(["day", "rank"])[metric]

    matched = pd.concat(
        [group("both"), group(control)], axis=1, keys=["both", "control"], join="inner"
    )
    observed = matched.replace([np.inf, -np.inf], np.nan).dropna()
    byweek = observed.groupby(level="day").mean().reindex(days)
    return byweek, len(matched), len(observed)


def block_interval(values, block=BLOCK, draws=DRAWS, seed=SEED):
    """Circular calendar blocks. Truncate the final draw to the original length."""
    n = len(values)
    if n < block or block < 1:
        raise ValueError("Need at least one full calendar block")
    x = np.asarray(values, dtype=float)
    good = np.isfinite(x)
    if not good.any():
        return np.nan, np.nan
    rng = np.random.default_rng(seed)
    width = np.minimum(block, n - np.arange(0, n, block))
    starts = rng.integers(n, size=(draws, len(width)))

    def total(a):
        prefix = np.r_[0, np.cumsum(np.tile(a, 2))]
        return (prefix[starts + width] - prefix[starts]).sum(axis=1)

    count = total(good)
    means = total(np.where(good, x, 0))
    return np.quantile(means[count > 0] / count[count > 0], [0.025, 0.975])


def leave_years(values, days):
    """Purge both signal dates and follow-up weeks overlapping the omitted year."""
    first = np.array([int(d[:4]) for d in days[:-HORIZON]])
    last = np.array([int(d[:4]) for d in days[HORIZON:]])
    if len(first) != len(values):
        raise ValueError("Length mismatch between calendar and outcomes")
    for y in np.unique(first):
        selected = values[((first > y) | (last < y)) & np.isfinite(values)]
        yield dict(
            omitted=y,
            weeks=len(selected),
            difference=selected.mean() if len(selected) else np.nan,
        )


def overlap(data, control, code, distance):
    """Overlap counts include names appearing at another position that week."""
    both = data.loc[data.method == "both"]
    reference = data.loc[data.method == control]
    matches = both.merge(reference, on=["day", "rank"], validate="1:1")
    a, b = code + "_x", code + "_y"
    shared = matches[["day", a]].merge(
        matches[["day", b]], left_on=["day", a], right_on=["day", b], validate="1:1"
    )
    gap = (matches[distance + "_x"] - matches[distance + "_y"]).abs()
    if control in ("matched", "gap"):
        div = "divergence" if code == "symbol" else "rs_divergence"
        if (
            (reference[div] & reference.rotation).any()
            or len(shared)
            or len(matches) != len(both)
            or len(matches) != len(reference)
            or not np.isfinite(gap).all()
        ):
            raise ValueError("Invalid matching against non-intersections")
    return dict(
        pairs=len(matches),
        same_rank=int((matches[a] == matches[b]).sum()),
        in_both=len(shared),
        distance=distance,
        median_distance=gap.median(),
        p90_distance=gap.quantile(0.90),
    )


def audit(scope, folder, days):
    stock = scope == "stock"
    weeks = pd.read_csv(folder / ("weekly.csv" if stock else "weeks.csv"))
    picks = pd.read_csv(folder / "picks.csv")
    if stock:
        additional = pd.read_csv(folder / "gap.csv")
        both = additional.loc[additional.method == "both"]
        keys = ["day", "rank", "symbol"]
        if set(map(tuple, both[keys].values)) != set(
            map(tuple, picks.loc[picks.method == "both", keys].values)
        ):
            raise ValueError("Supplemental selection differs from the frozen list")
        picks = pd.concat(
            [picks, pd.read_csv(folder / "matched.csv")], ignore_index=True
        )
        picks = picks.merge(both[keys + ["gap"]], how="left", on=keys, validate="m:1")
        picks = pd.concat(
            [picks, additional.loc[additional.method == "gap"]], ignore_index=True
        )
    code = "symbol" if stock else "l3_code"
    data = validate(weeks, picks, days, code, 10 if stock else 3)
    stats = []
    annual = []
    common = []
    for control in (*METHODS[:-1], *(["gap"] if stock else [])):
        common.append(
            dict(
                scope=scope,
                control=control,
                **overlap(data, control, code, "r13" if stock else "gap"),
            )
        )
        if control == "gap":
            common.append(
                dict(
                    scope=scope, control=control, **overlap(data, control, code, "gap")
                )
            )
        for metric in FIELDS[scope]:
            key = dict(scope=scope, control=control, metric=metric)
            pairs, total, usable = paired(data, control, metric, days[:-HORIZON])
            delta = (pairs.both - pairs.control).to_numpy()
            lo, hi = block_interval(delta)
            jack = list(leave_years(delta, days))
            annual.extend({**key, **row} for row in jack)
            gaps = pd.Series([r["difference"] for r in jack])
            stats.append(
                dict(
                    **key,
                    pairs=total,
                    usable=usable,
                    weeks=pairs.both.count(),
                    both=pairs.both.mean(),
                    baseline=pairs.control.mean(),
                    difference=pairs.both.sub(pairs.control).mean(),
                    p025=lo,
                    p975=hi,
                    leave_min=gaps.min(),
                    leave_max=gaps.max(),
                )
            )
    return stats, annual, common


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ["data", "industry", "stock", "out"]:
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    days = calendar(args.data)
    summary = []
    annual = []
    overlap_rows = []
    for scope in FIELDS:
        rows, cuts, common = audit(scope, getattr(args, scope), days)
        summary.extend(rows)
        annual.extend(cuts)
        overlap_rows.extend(common)
    args.out.mkdir(exist_ok=True, parents=True)
    frame = pd.DataFrame(summary)
    frame.to_csv(args.out / "paired.csv", index=False)
    pd.DataFrame(annual).to_csv(args.out / "omit_year.csv", index=False)
    pd.DataFrame(overlap_rows).to_csv(args.out / "overlap.csv", index=False)
    print(frame.loc[frame.control == "strength"].round(5).to_string(index=False))


if __name__ == "__main__":
    main()
