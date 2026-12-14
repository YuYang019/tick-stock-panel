"""Walk forward on completed weeks, evaluate recommendations only after they are frozen."""

import argparse
from collections import deque
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from examples.weekly_desk.backend import extension as desk
from examples.weekly_desk.backend import history, rotation
from weekly_discovery_replay import lists


METHODS = ("both", "divergence", "rotation", "strength", "board", "first", "matched")
WINDOWS = [
    ("all", 2018, 2026),
    ("2018-20", 2018, 2020),
    ("2021-23", 2021, 2023),
    ("2024-26", 2024, 2026),
]


def source(data, end):
    """Store prices in a dense grid, never use this union to rank a week."""
    if end.weekday() != 4 or end > desk.complete_friday():
        raise ValueError("End must be the Friday of a completed week")
    weeks = desk.calendar(data, end, count=10000)
    months = {w[-1][0].strftime("%Y%m"): w[-1][0].strftime("%Y%m%d") for w in weeks}
    paths = [desk.archive_paths(data, d) for d in months.values()]
    if not all(paths):
        raise ValueError("Missing P0 archive")
    desk.check_dates(data, paths[-1], weeks, end)
    symbols = (
        pl.scan_parquet(
            [p[0] for p in paths], schema={"ts_code": pl.String}, extra_columns="ignore"
        )
        .select(pl.col("ts_code").alias("symbol"))
        .unique()
        .sort("symbol")
        .collect()
    )
    prices = [np.empty((len(weeks), len(symbols))) for _ in range(5)]
    for pos in range(0, len(weeks), 20):
        batch = weeks[pos : pos + 20]
        for out, x in zip(
            prices, desk.price_arrays(batch, symbols, include_amount=True), strict=True
        ):
            out[pos : pos + len(batch)] = x
    return weeks, symbols.with_row_index("j"), prices


def snapshots(data, weeks, symbols, prices):
    # Avoid holding all ten years of full weekly frames in memory.
    for start in range(history.WARMUP, len(weeks), 32):
        batch = weeks[start - history.WARMUP : start + 32]
        day = batch[-1][-1][0]
        pools = history._pools(data, batch, day + timedelta(days=4 - day.weekday()))
        for i, pool in enumerate(pools, start):
            indexed = pool.join(symbols, on="symbol", validate="1:1")
            j = indexed["j"].to_numpy()
            arrays = [
                np.ascontiguousarray(x[max(0, i - 49) : i + 1, j]) for x in prices[:4]
            ]
            daily = indexed.with_columns(
                day=pl.lit(weeks[i][-1][0].isoformat()),
                amount=pl.Series(prices[-1][i, j], nan_to_null=True),
            )
            yield i, desk.rows_frame(daily, arrays)


def concentration(frame):
    return (
        frame.drop_nulls(["l3_code", "l3_name"])
        .group_by("l3_code")
        .agg(
            pl.len().alias("size"),
            pl.col("trend").sum(),
            (pl.col("reclaim") & ~pl.col("repeated")).sum().alias("reclaim"),
            pl.col("r13").count().alias("valid"),
            pl.col("r13").median(),
        )
    )


def select(rows, groups, prior):
    # Restrict before ranking, never replace a failed recommendation after the fact.
    controls, _ = lists(
        groups.join(rows.select("l3_code"), on="l3_code", how="semi"), prior
    )
    div = pl.col("rs_divergence")
    rot = pl.col("rotation")
    both = rows.filter(div & rot).head(3)
    # Supplemental control. Match in the original reading order without replacement.
    pool = dict(rows.filter(~(div & rot)).select("l3_code", "gap").iter_rows())
    matched = []
    for gap in both["gap"]:
        if not pool:
            break
        code = min(pool, key=lambda c: (abs(pool[c] - gap), c))
        matched.append(code)
        del pool[code]
    return dict(
        both=both["l3_code"].to_list(),
        matched=matched,
        divergence=rows.filter(div)["l3_code"].head(3).to_list(),
        rotation=rows.filter(rot)["l3_code"].head(3).to_list(),
        strength=list(controls["rps"]),
        board=list(controls["board"]),
        first=list(controls["first"]),
    )


def first_break(path, peak=None):
    """Columns -3 to +8. A missing bar before the first break censors the event."""
    windows = np.lib.stride_tricks.sliding_window_view(path, 5, axis=1)
    valid = np.isfinite(windows).all(axis=2)
    crossed = rotation.crossed(path)
    result = {}
    for h in (4, 8):
        done = crossed[:, :h].any(axis=1)
        result[f"break{h}"] = np.where(done | valid[:, :h].all(axis=1), done, np.nan)
        if peak is not None:
            # Keeping the original high distinguishes true recovery from a rolling high expiring.
            future = path[:, 4 : 4 + h]
            known = np.logical_and.accumulate(np.isfinite(future), axis=1)
            hit = ((future > peak[:, None] * (1 + rotation.EPS)) & known).any(axis=1)
            result[f"fixed{h}"] = np.where(hit | known[:, -1], hit, np.nan)
    result["lead"] = np.where(done, crossed.argmax(axis=1) + 1, np.nan)
    return result


def outcomes(frame, rows, close, i):
    # All industries compete for the top quintile, even those already breaking out.
    j = frame["j"].to_numpy()
    rel = close[i + 1 : i + 14, j] / close[i, j]
    med = np.nanmedian(rel, axis=1)
    cols = [f"f{k}" for k in range(1, 14)]
    g = (
        frame.select("l3_code", "l3_name")
        .with_columns(
            *[
                pl.Series(key, v, nan_to_null=True)
                for key, v in zip(cols, rel, strict=True)
            ]
        )
        .drop_nulls(["l3_code", "l3_name"])
        .group_by("l3_code")
        .agg(
            pl.len().alias("n"),
            pl.col(cols).median(),
            pl.col(cols).count().name.suffix("_n"),
        )
        .sort("l3_code")
    )
    price = g.select(cols).to_numpy().copy()
    n = g["n"].to_numpy()
    valid = g.select([key + "_n" for key in cols]).to_numpy() * 5 >= 4 * n[:, None]
    price[~valid | (n[:, None] < 3)] = np.nan
    excess = price - med
    end = excess[:, -1]
    ranked = np.argsort(np.argsort(-end, kind="stable"), kind="stable") + 1
    eligible = np.isfinite(end)
    target = (int(eligible.sum()) + 4) // 5
    label = g.select("l3_code").with_columns(
        *[pl.Series(key, v) for key, v in zip(cols[:8], price.T[:8], strict=True)],
        hit=pl.Series(np.where(eligible, ranked <= target, np.nan)),
        excess=pl.Series(end),
        worst=pl.Series(excess.min(axis=1)),
    )
    label = rows.join(label, on="l3_code", how="left", validate="1:1")
    path = np.column_stack(
        [
            label.select("p9", "p10", "p11").to_numpy(),
            np.ones(len(label)),
            label.select(cols[:8]).to_numpy(),
        ]
    )
    assert (
        label.select("p8", "p9", "p10", "p11").to_numpy().max(axis=1)
        * (1 + rotation.EPS)
        >= 1
    ).all()
    result = label.select(
        "l3_code",
        "l3_name",
        "size",
        "gap",
        "hit",
        "excess",
        "worst",
        "r13",
        "excess4",
        "rs_divergence",
        "rotation",
    ).with_columns(
        **{
            k: pl.Series(v)
            for k, v in first_break(path, 1 + label["gap"].to_numpy()).items()
        }
    )
    return result, dict(
        all_targets=target,
        unbroken_targets=int(np.nansum(result["hit"].to_numpy())),
        missing13=int((~np.isfinite(rel[-1])).sum()),
    )


def replay(data, end):
    weeks, symbols, prices = source(data, end)
    recent = deque(maxlen=rotation.WINDOW)
    old = deque(maxlen=4)
    picks = []
    calendar = []
    for i, frame in snapshots(data, weeks, symbols, prices):
        recent.append(frame)
        groups = concentration(frame)
        _, active = lists(groups, [])
        day = weeks[i][-1][0]
        if len(recent) < rotation.WINDOW or day.year < 2018:
            old.append(active)
            continue
        rows = rotation.features(recent)
        selected = select(rows, groups, old)
        old.append(active)
        if i + 13 >= len(weeks):
            continue
        labels, diagnostics = outcomes(frame, rows, prices[0], i)
        calendar.append(
            dict(
                day=day.isoformat(),
                members=len(frame),
                eligible=len(rows),
                missing_l3=frame["l3_code"].null_count(),
                **diagnostics,
                **{m: len(v) for m, v in selected.items()},
            )
        )
        lookup = {row["l3_code"]: row for row in labels.iter_rows(named=True)}
        for m, codes in selected.items():
            for rank, code in enumerate(codes, 1):
                picks.append(
                    dict(day=day.isoformat(), method=m, rank=rank, **lookup[code])
                )
    if not picks:
        raise ValueError("No mature observations")
    return pd.DataFrame(calendar), pd.DataFrame(picks)


def summary(p, w):
    targets = w.unbroken_targets.sum()
    out = dict(
        weeks=len(w),
        active=p.day.nunique(),
        picks=len(p),
        per_week=len(p) / len(w),
        empty=1 - p.day.nunique() / len(w),
        hit_n=int(p.hit.sum()),
        valid=int(p.hit.count()),
        top20=p.hit.mean(),
        targets=int(targets),
        coverage=p.hit.sum() / targets if targets else np.nan,
        mean_excess=p.excess.mean(),
        median_excess=p.excess.median(),
        worst_valid=int(p.worst.count()),
        mean_worst=p.worst.mean(),
        p10_worst=p.worst.quantile(0.1),
        median_lead=p.lead.median(),
    )
    for h in (4, 8):
        x = p[f"break{h}"]
        out.update(
            {
                f"fixed{h}": p[f"fixed{h}"].mean(),
                f"fixed{h}_n": int(p[f"fixed{h}"].count()),
                f"ok{h}": int(x.sum()),
                f"fail{h}": int((x == 0).sum()),
                f"missing{h}": int(x.isna().sum()),
                f"rate{h}": x.mean(),
            }
        )
    return out


def pair(a, b):
    """Only count observations with comparable outcomes for that metric."""
    keys = ["day", "rank"]
    pairs = a.merge(b, on=keys, validate="1:1", suffixes=("_a", "_b"))
    record = dict(
        slots=len(pairs),
        weeks=pairs.day.nunique(),
        same=int((pairs.l3_code_a == pairs.l3_code_b).sum()),
    )
    for k in ("break4", "break8", "fixed4", "fixed8", "hit", "excess", "worst"):
        x, y = pairs[k + "_a"], pairs[k + "_b"]
        ok = x.notna() & y.notna()
        record.update(
            {
                k + "_n": int(ok.sum()),
                k + "_a": x[ok].mean(),
                k + "_b": y[ok].mean(),
                k + "_diff": (x - y).mean(),
            }
        )
    return record


def tables(weeks, picks):
    totals = []
    comparisons = []
    year = weeks.day.str[:4].astype(int)
    for period, lo, hi in WINDOWS:
        w = weeks[year.between(lo, hi)]
        if w.empty:
            continue
        p = picks[picks.day.isin(w.day)]
        groups = {m: p[p.method == m] for m in METHODS}
        for m, g in groups.items():
            totals.append(dict(period=period, method=m, **summary(g, w)))
            for ref in ("strength", "both"):
                if m == ref or (ref == "both" and m == "strength"):
                    continue
                comparisons.append(
                    dict(period=period, method=m, reference=ref, **pair(g, groups[ref]))
                )
    return pd.DataFrame(totals), pd.DataFrame(comparisons)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--end", type=date.fromisoformat, default=date(2026, 12, 11))
    args = parser.parse_args()
    w, p = replay(args.data, args.end)
    totals, comparisons = tables(w, p)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, df in [
        ("weeks", w),
        ("picks", p),
        ("summary", totals),
        ("pairs", comparisons),
    ]:
        df.to_csv(args.out / (name + ".csv"), index=False)
    print(totals[totals.period == "all"].round(5).to_string(index=False))


if __name__ == "__main__":
    main()
