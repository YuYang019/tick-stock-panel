"""Secondary checks: the price-leader subset and the first pullback after launch."""

import argparse
from collections import defaultdict
from datetime import timedelta
import json
from pathlib import Path

import numpy as np
import pandas as pd

from examples.weekly_desk.backend import (
    extension,
    guide_paths,
    history,
    line_signals,
    review,
    risk,
    swing,
    validation_data,
)
from entry_lab import audit, END, digest
from entry_summary import cover, offsets, limits, holm


def observe(close, start, symbol):
    """Freeze the highest weekly close seen at the first 10% drawdown; never reset it."""
    high = close[start, symbol]
    for t in range(start + 1, start + 14):
        value = close[t, symbol]
        if not np.isfinite(value):
            return "gap", None, None
        high = max(high, value)
        if value <= 0.9 * high:
            return "observed", t, high
    return "none", None, None


def read(root, pairs):
    weeks = extension.calendar(root, END, count=10000)
    days = [str(w[-1][0]) for w in weeks]
    t_at = {d: i for i, d in enumerate(days)}
    ids, c = review.close_panel(weeks, validation_data._securities(root))
    ten = risk.aligned_mean(c, 10)
    start = defaultdict(set)
    follow = defaultdict(list)
    launches = []
    for row in pairs[pairs.plan == "first"].itertuples():
        i = t_at[row.day]
        j = ids[row.symbol]
        start[i].add(row.symbol)
        if row.group == "first":
            status, t, high = observe(c, i, j)
            item = dict(symbol=row.symbol, day=row.day, status=status)
            launches.append(item)
            if status == "observed":
                follow[t].append((row.symbol, j, high, item))
    leaders = []
    strength = np.zeros_like(c, bool)
    for off in range(13, len(weeks), 24):
        chunk = weeks[off : off + 24]
        last = chunk[-1][-1][0]
        pools = history._pools(
            root, chunk, last + timedelta(days=4 - last.weekday()), warmup=0
        )
        for t, pool in enumerate(pools, off):
            keys = pool["symbol"].to_list()
            ix = [ids[k] for k in keys]
            with np.errstate(divide="ignore", invalid="ignore"):
                values = dict(
                    close=c[t, ix],
                    r4=c[t, ix] / c[t - 4, ix] - 1,
                    r13=c[t, ix] / c[t - 13, ix] - 1,
                    m10=ten[t, ix],
                )
            strength[t, ix] = swing._strong(values["r13"])
            if start[t]:
                found = list(
                    line_signals._leadership(
                        pool,
                        c[t - 1 : t + 1, ix],
                        values,
                        strength[t - 12 : t + 1, ix].sum(0),
                    )
                )
                for k, (leader, spread) in zip(keys, found, strict=True):
                    if k in start[t]:
                        leaders.append(
                            dict(symbol=k, day=days[t], leader=leader, spread=spread)
                        )
            if not follow[t]:
                continue
            stocks = {
                k: dict(l3_name=name, r4=float(v))
                for k, name, v in zip(
                    keys, pool["l3_name"].to_list(), values["r4"], strict=True
                )
            }
            for k, j, high, entry in follow[t]:
                next4 = c[t + 1 : t + 5, j]
                if k not in stocks:
                    entry.update(status="not_listed_or_st")
                    continue
                if (
                    not np.isfinite(ten[t, j])
                    or len(next4) < 4
                    or not np.isfinite(next4).all()
                ):
                    entry.update(status="missing_followup")
                    continue
                group = guide_paths._peers(stocks, k)
                relative = group["excess4"]
                entry.update(
                    fell=days[t],
                    end=days[t + 4],
                    draw=c[t, j] / high - 1,
                    ten="held" if c[t, j] >= ten[t, j] * (1 - 1e-12) else "lost",
                    peer="unknown"
                    if relative is None
                    else "ahead"
                    if relative > 0
                    else "other",
                    excess=relative,
                    n=group["n"],
                    gain4=next4[-1] / c[t, j] - 1,
                    recovered=int(next4.max() >= high),
                    lower=int(next4.min() <= 0.9 * c[t, j]),
                )
    labels = pd.DataFrame(leaders)
    assert len(labels) == len(pairs[pairs.plan == "first"])
    return labels, pd.DataFrame(launches), waiting(pairs, labels, ids, c, t_at)


def waiting(pairs, labels, ids, close, t_at):
    """Compare two fixed waiting questions, without treating a touch as a fill."""
    baseline = pairs[pairs.plan == "first"].merge(
        labels, on=["day", "symbol"], validate="1:1"
    )

    def first(mask):
        return next(iter(np.flatnonzero(mask)), 14)

    items = []
    for row in baseline[baseline.complete].itertuples():
        i = t_at[row.day]
        span = close[i : i + 14, ids[row.symbol]]
        assert len(span) == 14 and np.isfinite(span).all()
        rally = first(span >= 1.5 * span[0])
        assert pd.notna(row.high50) == (rally < 14)
        trail = first(span <= np.maximum.accumulate(span) * 0.9)
        fixed = first(span <= span[0] * 0.9)
        assert trail <= fixed
        items.append(
            dict(
                group=row.group,
                leader=row.leader,
                reached=rally < 14,
                from_high=trail < 14,
                below=fixed < 14,
                expensive=trail < 14 and span[trail] > span[0],
                before_high=trail < rally,
                before_low=fixed < rally,
                first_return=span[trail] / span[0] - 1 if trail < 14 else None,
            )
        )
    all_rows = pd.DataFrame(items)
    result = []
    for tag, frame in (
        ("all", all_rows[all_rows.group != "over"]),
        ("first", all_rows[all_rows.group == "first"]),
        ("leaders", all_rows[(all_rows.group == "first") & all_rows.leader.eq(True)]),
        ("over", all_rows[all_rows.group == "over"]),
    ):
        later = frame[frame.reached]
        result.append(
            dict(
                group=tag,
                n=len(frame),
                from_high=frame.from_high.sum(),
                below=frame.below.sum(),
                expensive=frame.expensive.sum(),
                median=frame.first_return.median(),
                winners=len(later),
                high_first=later.before_high.sum(),
                low_first=later.before_low.sum(),
            )
        )
    return pd.DataFrame(result)


def compute(pairs, labels, cohort, cal):
    joined = pairs.merge(labels, on=["symbol", "day"], how="left", validate="m:1")
    groups = []
    for state, rows in joined.groupby("leader", dropna=False):
        for (group, plan), frame in rows.groupby(["group", "plan"]):
            groups.append(dict(leader=state, group=group, plan=plan, **cover(frame)))
    draw = cohort[cohort.status == "observed"].copy()
    draw["span"] = draw.fell.str[:4].astype(int)
    periods = [("all", draw)]
    for lo, hi in ((2018, 2020), (2021, 2023), (2024, 2026)):
        periods.append(
            (
                f"{lo}-{hi}",
                draw[(draw.span >= lo) & (draw.end.str[:4].astype(int) <= hi)],
            )
        )
    totals = []
    for era, frame in periods:
        for (ten, peer), items in frame.groupby(["ten", "peer"]):
            totals.append(
                dict(
                    period=era,
                    ten=ten,
                    peer=peer,
                    n=len(items),
                    weeks=items.fell.nunique(),
                    median=items.gain4.median(),
                    average=items.gain4.mean(),
                    recovered=items.recovered.mean(),
                    lower=items.lower.mean(),
                )
            )
    samples = []
    for level in ("held", "lost"):
        frame = draw[(draw.ten == level) & (draw.peer != "unknown")]
        wide = (
            frame.groupby(["fell", "peer"])[["recovered", "lower", "gain4"]]
            .mean()
            .unstack()
        )
        for metric in ("recovered", "lower", "gain4"):
            delta = (wide[metric].ahead - wide[metric].other).reindex(cal.day)
            if delta.count() >= 20:
                samples.append(
                    dict(
                        level=level,
                        metric=metric,
                        block=26,
                        **limits(delta, offsets(len(delta), 26)),
                    )
                )
            else:
                samples.append(
                    dict(
                        level=level,
                        metric=metric,
                        block=26,
                        weeks=delta.count(),
                        delta=delta.mean(),
                        p=np.nan,
                    )
                )
    return pd.DataFrame(groups), pd.DataFrame(totals), holm(samples)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    out = args.out.resolve()
    if out.is_relative_to(root):
        parser.error("Keep research outside the data directory.")
    original = audit(root, END)
    scope = json.loads((out / "scope.json").read_bytes())
    assert digest(root / "research/p0/current.json") == scope["p0"]
    pairs = pd.read_csv(out / "pairs.csv.gz")
    market = pd.read_csv(out / "market.csv")
    leaders, cohort, waits = read(root, pairs)
    labelled, hold, tests = compute(pairs, leaders, cohort, market)
    assert original == audit(root, END)
    for name, data in (
        ("leaders.csv.gz", leaders),
        ("waiting.csv", waits),
        ("drawdown.csv.gz", cohort),
        ("leader_groups.csv", labelled),
        ("hold.csv", hold),
        ("hold_tests.csv", tests),
    ):
        data.to_csv(out / name, index=False, encoding="utf-8-sig", float_format="%.10g")
    print(len(leaders), "labels checked", cohort.status.value_counts().to_dict())


if __name__ == "__main__":
    main()
