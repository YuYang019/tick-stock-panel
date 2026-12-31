"""Same-week seats, breadth/decline controls and walk-forward validation.

The output is an event study of prices, not brokerage fills or portfolio returns.
"""

import argparse
import json
from math import ceil
from pathlib import Path

import numpy as np
import pandas as pd

MIGRATION = ("spread", "rise", "loose", "broad", "outside")
ALERTS = (
    "caution",
    "hot",
    "recent_hot",
    "shrinking",
    "broken_pair",
    "drying",
    "lag",
    "clump",
    "hot_thin",
    "market_thin",
)
OUTCOMES = [
    "winner",
    "ret13",
    "excess13",
    "mdd13",
    "risk20",
    "loss20",
    "rise20",
    "entered13",
    "entered_clean13",
    "wider4",
]
BACKGROUND = ["relative", "r13", "r26", "vol", "gap", "old_share"]
SEED = 541
REPS = 3000
LENGTH = 26


def chronology(df):
    yield "all", df
    for lo, hi in ((2018, 2022), (2023, 2025), (2026, 2026)):
        yield f"{lo}-{hi}", df[df.year.between(lo, hi)]
    for s in ("上行", "过渡", "下行"):
        yield s, df[df.mood == s]
    for year, d in df.groupby("year"):
        yield str(year), d


def ci(z, length=LENGTH):
    """Paired week difference. Keep inactive weeks in each moving block."""
    a = z.dropna().sort_index()
    if len(a) < 20:
        return np.nan, np.nan, np.nan
    grid = np.arange(a.index.min(), a.index.max() + 1)
    values = a.reindex(grid).to_numpy()
    rng = np.random.default_rng(SEED)
    n = len(grid)
    # Circular blocks preserve repeated adjacent signal weeks within the block.
    ix = (
        rng.integers(0, n, (REPS, ceil(n / length)))[:, :, None] + np.arange(length)
    ) % n
    picks = values[ix.reshape(REPS, -1)[:, :n]]
    valid = np.isfinite(picks).sum(1)
    means = np.nansum(picks, axis=1)[valid > 0] / valid[valid > 0]
    if not len(means):
        return np.nan, np.nan, np.nan
    low, high = np.percentile(means, [2.5, 97.5])
    p = (1 + np.sum(abs(means - a.mean()) >= abs(a.mean()))) / (1 + len(means))
    return low, high, p


def holm(table):
    """Family-wise adjustment for the published all-period signal contrasts."""
    table["p_holm"] = np.nan
    take = table[
        (table.part == "all") & (table.method == "simple") & table.p.notna()
    ].sort_values("p")
    table.loc[take.index, "p_holm"] = np.minimum(
        1, np.maximum.accumulate(take.p.to_numpy() * np.arange(len(take), 0, -1))
    )
    return table


def summarize(treated, control, paired, scope, method, rule, part, possible):
    target = "winner" if scope == "migration" else "risk20"
    row = {
        "scope": scope,
        "method": method,
        "rule": rule,
        "part": part,
        "possible_weeks": possible,
        "observed_weeks": treated.t.nunique(),
        "selected": len(treated),
        "selected_valid": int(treated[target].count()),
        "controls": len(control),
        "event_rate": treated[target].mean(),
        "control_event_rate": control[target].mean(),
        "event_median": treated.ret13.median() if treated.ret13.count() else np.nan,
        "event_q10": treated.ret13.quantile(0.1),
        "event_q90": treated.ret13.quantile(0.9),
    }
    for field in OUTCOMES:
        if paired:
            good = treated[field].notna().to_numpy() & control[field].notna().to_numpy()
            x = treated[good]
            y = control[good]
        else:
            x = treated
            y = control
        per_week = pd.concat(
            [x.groupby("t")[field].mean(), y.groupby("t")[field].mean()],
            axis=1,
            keys=["a", "b"],
        ).dropna()
        row[field] = per_week.a.mean()
        row["base_" + field] = per_week.b.mean()
        if field in {"entered13", "entered_clean13", "wider4"}:
            row[field + "_weeks"] = len(per_week)
            row[field + "_n"] = int(x[x.t.isin(per_week.index)][field].count())
            row[field + "_control_n"] = int(y[y.t.isin(per_week.index)][field].count())
        if field == target:
            z = per_week.a - per_week.b
            row.update(
                paired_weeks=len(z),
                difference=z.mean(),
                valid=int(x[x.t.isin(z.index)][field].count()),
                base_valid=int(y[y.t.isin(z.index)][field].count()),
                low=np.nan,
                high=np.nan,
                p=np.nan,
            )
            if paired:
                row["overlap"] = len(set(x.index) & set(y.index))
            if part in ("all", "no-communications"):
                row["low"], row["high"], row["p"] = ci(z)
    return row


def match_positions(df, eligible, treated):
    """Match a signal to a member of the same week's risk set. No future labels used."""
    groups = eligible.dropna(subset=BACKGROUND)
    wanted = groups.index.isin(treated.index)
    matrix = groups.groupby("t")[BACKGROUND].rank(pct=True).to_numpy()
    idx = groups.index.to_numpy()
    ix = []
    iy = []
    distances = []
    for sub in groups.groupby("t", sort=False).indices.values():
        a, b = sub[wanted[sub]], sub[~wanted[sub]]
        if not len(a) or not len(b):
            continue
        dist = np.abs(matrix[a, None, :] - matrix[b][None, :, :]).mean(-1)
        ix.extend(idx[a])
        iy.extend(idx[b[dist.argmin(1)]])
        distances.extend(dist.min(1))
    return df.loc[ix], df.loc[iy], np.mean(distances) if distances else np.nan


def _dated(x, keys):
    return x.sort_values(
        ["t", *keys, "name"], ascending=[True, *([False] * len(keys)), True]
    )


def picks(market, rule):
    pool = market[market.line == "未入主线"] if rule == "outside" else market
    trigger = "spread" if rule == "outside" else rule
    # A zero-signal date is recorded explicitly in the coverage columns.
    a = _dated(pool[pool[trigger]], ["delta"]).groupby("t").head(3)
    b = _dated(pool, ["relative"]).groupby("t").head(3)
    b = b[b.groupby("t").cumcount() < b.t.map(a.groupby("t").size())]
    assert np.array_equal(a.t.to_numpy(), b.t.to_numpy())
    return pool, a, b


def alert_pool(df, high=False):
    subset = df[df.heat.notna() & df.old_heat.notna()]
    return subset[subset.strong] if high else subset


def old_front(pool):
    # Missing original leaders cannot count as evidence that the rest held.
    return pool[(pool.leaders >= 2) & (pool.leaders == pool.leaders_total)]


def thin(pair, other, paired, gap=13):
    """Keep the earliest signal per group until its horizon is over."""
    rows = []
    last = {}
    for pos, (idx, g) in enumerate(zip(pair.t, pair.sector, strict=True)):
        if idx - last.get(g, -10000) >= gap:
            last[g] = idx
            rows.append(pos)
    return pair.iloc[rows], other.iloc[rows] if paired else other


def study(data):
    entries = []
    possible = data.t.nunique()
    for omit in [False, True]:
        d = data[data.name != "通信设备"] if omit else data
        tasks = []
        for rule in MIGRATION:
            pool, a, b = picks(d, rule)
            tasks.append(("migration", rule, pool, a, b, True))
        for high in [False, True]:
            cohort = alert_pool(d, high)
            for rule in ALERTS:
                pool = old_front(cohort) if rule == "broken_pair" else cohort
                a = pool[pool[rule]]
                b = pool[~pool[rule]]
                tasks.append(("near_peak" if high else "risk", rule, pool, a, b, False))
        for scope, rule, pool, a, b, paired in tasks:
            important = rule in (
                "spread",
                "outside",
                "caution",
                "hot",
                "broken_pair",
                "clump",
            )
            if omit and not important:
                continue
            parts = [("no-communications", d)] if omit else list(chronology(d))
            for period, area in parts:
                if not important and period != "all":
                    continue
                ids = area.index
                x = a[a.index.isin(ids)]
                y = b[b.index.isin(ids)]
                entries.append(
                    summarize(
                        x, y, paired, scope, "simple", rule, period, area.t.nunique()
                    )
                )
            if not important:
                continue
            if not omit:
                x, y = thin(a, b, paired)
                entries.append(
                    summarize(x, y, paired, scope, "nonoverlap", rule, "all", possible)
                )
            # Match to sectors outside the corresponding signal. Use the whole
            # eligible cohort of positives to avoid choosing weak controls after ranking.
            all_positive = pool[pool["spread" if rule == "outside" else rule]]
            matchset = pool[
                (~pool.index.isin(all_positive.index)) | pool.index.isin(a.index)
            ]
            x, y, distance = match_positions(d, matchset, a)
            row = summarize(
                x,
                y,
                True,
                scope,
                "matched",
                rule,
                "no-communications" if omit else "all",
                possible,
            )
            row["mean_rank_distance"] = distance
            entries.append(row)
    return holm(pd.DataFrame(entries))


def secondary(df):
    """Descriptive sensitivity of migration to risk, overlap and block length."""
    rows = []
    for rule in MIGRATION:
        pool, a, b = picks(df, rule)
        paired_x = [("simple", a, b)]
        if rule in ("spread", "outside"):
            untriggered = pool[~pool.spread]
            x, y, _ = match_positions(df, pd.concat([a, untriggered]), a)
            paired_x += [("matched", x, y), ("nonoverlap", *thin(a, b, True))]
        for method, x, y in paired_x:
            # Use different outcomes but do not change which seats were initially chosen.
            for field in (
                "winner",
                "entered13",
                "entered_clean13",
                "wider4",
                "ret13",
                "risk20",
                "mdd13",
                "rise20",
            ):
                if field.startswith("entered") and rule != "outside":
                    continue
                diff = x[field].to_numpy() - y[field].to_numpy()
                daily = (
                    pd.Series(diff, index=x.t.to_numpy())
                    .groupby(level=0)
                    .mean()
                    .dropna()
                )
                row = {
                    "rule": rule,
                    "method": method,
                    "metric": field,
                    "observations": int(np.isfinite(diff).sum()),
                    "weeks": len(daily),
                    "difference": daily.mean(),
                }
                for weeks in (13, 26, 52):
                    lo, hi, p = ci(daily, weeks)
                    row[f"low{weeks}"] = lo
                    row[f"high{weeks}"] = hi
                    if weeks == 26:
                        row["p"] = p
                rows.append(row)
    book = pd.DataFrame(rows)
    valid = book[book.p.notna()].sort_values("p")
    book.loc[valid.index, "p_holm"] = np.minimum(
        1, np.maximum.accumulate(valid.p.to_numpy() * np.arange(len(valid), 0, -1))
    )
    return book


def _brier(training, test, target, features):
    """One fixed L2-regularized linear probability model. Only fit prior mature labels."""
    fit = training[features].to_numpy(dtype=float)
    spread = fit.std(0)
    spread[spread < 1e-9] = 1
    x = (fit - fit.mean(0)) / spread
    x = np.column_stack((np.ones(len(training)), x))
    z = (test[features].to_numpy(dtype=float) - fit.mean(0)) / spread
    z = np.column_stack((np.ones(len(test)), z))
    weights = 1 / training.groupby("t").t.transform("count").to_numpy()
    ridge = np.eye(x.shape[1])
    ridge[0, 0] = 0
    beta = np.linalg.solve(
        x.T @ (weights[:, None] * x) + ridge,
        (x.T * weights) @ training[target].to_numpy(),
    )
    return (np.clip(z @ beta, 0, 1) - test[target].to_numpy()) ** 2


def walk(df):
    rows = []
    predictors = [*BACKGROUND, "market26", "market_width", "market_change"]
    for scope, target, d, rules in [
        ("migration", "winner", df, ("spread", "rise", "loose", "broad")),
        ("outside", "winner", df[df.line == "未入主线"], ("spread",)),
        (
            "risk",
            "risk20",
            alert_pool(df),
            tuple(k for k in ALERTS if k != "broken_pair"),
        ),
        ("risk", "risk20", old_front(alert_pool(df)), ("broken_pair",)),
        ("near_peak", "risk20", alert_pool(df, True), ("caution",)),
    ]:
        data = d.dropna(subset=[*predictors, target])
        paired = {r: [] for r in rules}
        for year in range(2020, 2027):
            start = df[df.year == year].t.min()
            train = data[data.t + 13 < start]
            test = data[data.year == year]
            if train.empty or test.empty:
                continue
            assert train.t.max() + 13 < test.t.min()
            a = _brier(train, test, target, predictors)
            for rule in rules:
                b = _brier(train, test, target, [*predictors, rule])
                frame = (
                    pd.DataFrame({"t": test.t.to_numpy(), "base": a, "extra": b})
                    .groupby("t")[["base", "extra"]]
                    .mean()
                )
                paired[rule].append(frame)
                rows.append(
                    {
                        "scope": scope,
                        "rule": rule,
                        "year": str(year),
                        "train_n": len(train),
                        "last_training_signal": train.day.max(),
                        "test_n": len(test),
                        "test_weeks": len(frame),
                        "first": test.day.min(),
                        "last": test.day.max(),
                        "positives": int(test[rule].sum()),
                        "base": frame.base.mean(),
                        "extra": frame.extra.mean(),
                        "benefit": (frame.base - frame.extra).mean(),
                    }
                )
        for rule, slices in paired.items():
            if not slices:
                continue
            frame = pd.concat(slices)
            diff = frame.base - frame.extra
            low, high, p = ci(diff)
            rows.append(
                {
                    "scope": scope,
                    "rule": rule,
                    "year": "all",
                    "test_weeks": len(frame),
                    "base": frame.base.mean(),
                    "extra": frame.extra.mean(),
                    "benefit": diff.mean(),
                    "low": low,
                    "high": high,
                    "p": p,
                }
            )
    out = pd.DataFrame(rows)
    subset = out[out.p.notna()].sort_values("p")
    out.loc[subset.index, "p_holm"] = np.minimum(
        1, np.maximum.accumulate(subset.p.to_numpy() * np.arange(len(subset), 0, -1))
    )
    return out


def early(df, final):
    """Attempts before a strict peak. A coincident or later warning is never an early hit."""
    entries = []
    for g, d in df.groupby("sector"):
        d = d.sort_values("t")
        peak = []
        for t in d.loc[d.top == 1, "t"]:
            if not peak or t - peak[-1] >= 13:
                peak.append(t)
        observed = d[d.heat.notna() & d.old_heat.notna()]
        dates = set(observed.t)
        labeled = set(d.loc[d.top.notna(), "t"])
        on = set(observed.loc[observed.caution, "t"])
        openings = []
        for t in sorted(on):
            if not openings or t - openings[-1] > 8:
                openings.append(t)
        correct = [t for t in peak if all(t - i in dates for i in range(1, 9))]
        usable = [
            t
            for t in openings
            if t + 21 <= final and all(t + i in labeled for i in range(1, 9))
        ]
        early_hits = [t for t in correct if any(t - i in on for i in range(1, 9))]
        entries.append(
            {
                "sector": g,
                "name": d.name.iloc[0],
                "peaks": len(peak),
                "comparable": len(correct),
                "before": len(early_hits),
                "at": sum(t in on for t in correct if t not in early_hits),
                "late": sum(
                    t not in on
                    and all(t + i in dates for i in range(1, 5))
                    and any(t + i in on for i in range(1, 5))
                    for t in correct
                    if t not in early_hits
                ),
                "raw": len(on),
                "alerts": len(openings),
                "valid": len(usable),
                "hits": sum(any(t + i in peak for i in range(1, 9)) for t in usable),
            }
        )
    return pd.DataFrame(entries)


def ledger(folder):
    """A small, portable index to the complete tables. Keep failed contrasts as rows."""
    s = pd.read_csv(folder / "study.csv")
    w = pd.read_csv(folder / "walk.csv")
    e = pd.read_csv(folder / "secondary.csv")
    a = pd.read_csv(folder / "early.csv")
    key = [
        "scope",
        "rule",
        "method",
        "part",
        "metric",
        "weeks",
        "n",
        "observed",
        "base",
        "effect",
        "low",
        "high",
        "p_holm",
    ]
    winner = s.scope == "migration"
    one = s.assign(
        metric=np.where(winner, "winner", "risk20"),
        weeks=s.paired_weeks,
        n=s.valid,
        observed=np.where(winner, s.winner, s.risk20),
        base=np.where(winner, s.base_winner, s.base_risk20),
        effect=s.difference,
    )
    two = w.assign(
        method="forward",
        part=w.year,
        metric="brier_reduction",
        weeks=w.test_weeks,
        n=w.test_n,
        observed=w.extra,
        effect=w.benefit,
    )
    three = e.assign(
        scope="sensitivity",
        part="all",
        n=e.observations,
        effect=e.difference,
        low=e.low26,
        high=e.high26,
    ).reindex(columns=key)
    rates = [
        ("peaks_detected", a.before.sum(), a.comparable.sum()),
        ("alerts_verified", a.hits.sum(), a.valid.sum()),
    ]
    four = pd.DataFrame(
        [
            {
                "scope": "early",
                "rule": "caution",
                "method": "count",
                "part": "all",
                "metric": name,
                "n": total,
                "observed": count / total if total else np.nan,
            }
            for name, count, total in rates
        ]
    ).reindex(columns=key)
    return pd.concat([one[key], two[key], three, four], ignore_index=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    args = p.parse_args()
    read = args.folder
    data = pd.read_csv(read / "panel.csv.gz", low_memory=False)
    info = json.loads((read / "coverage.json").read_text(encoding="utf-8"))
    mature = data[data.full]
    for name, table in (
        ("study", study(mature)),
        ("walk", walk(mature)),
        ("secondary", secondary(mature)),
        ("early", early(data, info["weeks"] - 1)),
    ):
        table.to_csv(read / (name + ".csv"), index=False, float_format="%.9g")
        print(name, len(table))
    ledger(read).to_csv(read / "rotation_trials.csv", index=False, float_format="%.8g")


if __name__ == "__main__":
    main()
