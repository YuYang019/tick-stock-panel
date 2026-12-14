"""Evaluate four pre-breakout stock lists with a common weekly reading budget."""

import argparse
from collections import deque
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from examples.weekly_desk.backend import rotation
from examples.weekly_desk.backend.stock_lead import METHODS, eligible, ranked
from weekly_rotation_lead import WINDOWS, first_break, snapshots, source

METRICS = ("break4", "break8", "fixed4", "fixed8", "return13", "excess13", "worst13")


def benchmark(data, weeks):
    paths = [
        data / "kline_index_enriched" / w[-1][1].parent.name / "part.parquet"
        for w in weeks
    ]
    idx = (
        pl.scan_parquet(paths)
        .filter(pl.col("symbol").is_in(["000985.CSI", "000985.SH"]))
        .select("date", "symbol", "close")
        .collect()
        .sort("date", "symbol")
        .unique("date", keep="first")
        .sort("date")
    )
    if idx["date"].to_list() != [w[-1][0] for w in weeks] or not np.all(
        idx["close"].to_numpy() > 0
    ):
        raise ValueError("Missing CSI All Share weekly closes")
    return idx["close"].to_numpy()


def match(fields, rows, gap=None):
    """Match the intersection in rank order to distinct non-intersections."""
    pool = fields.filter(~(pl.col("rotation") & pl.col("divergence"))).sort("symbol")
    strength = pool["r13"].to_numpy().copy()
    result = []
    for target in rows:
        if target["method"] != "both":
            continue
        if not np.isfinite(strength).any():
            raise ValueError("Insufficient non-intersections")
        distance = abs(strength - target["r13"])
        if gap is not None:
            distance += abs(gap[pool["j"].to_numpy()] - gap[target["j"]])
        pos = int(np.argmin(distance))
        strength[pos] = np.inf
        result.append(
            dict(
                method="matched" if gap is None else "gap",
                rank=target["rank"],
                **pool.row(pos, named=True),
            )
        )
    return result


def outcomes(close, i, chosen, market):
    """Never change the list when a future quote is missing."""
    path = close[i - 3 : i + 9, chosen].T
    future = close[i + 1 : i + 14, chosen].T
    peak = close[i - 4 : i, chosen].max(axis=0)
    result = first_break(path, peak)
    returns = future / close[i, chosen, None] - 1
    med = np.nanmedian(close[i + 13, market] / close[i, market] - 1)
    result.update(
        return13=returns[:, -1],
        excess13=returns[:, -1] - med,
        worst13=np.minimum(returns.min(axis=1), 0),
    )
    return result


def replay(data, end):
    weeks, symbols, prices = source(data, end)
    idx = benchmark(data, weeks)
    recent = deque(maxlen=8)
    weekly, picks, latest = [], [], []
    for i, frame in snapshots(data, weeks, symbols, prices):
        day = weeks[i][-1][0]
        recent.append(rotation._snapshot(frame))
        if i < 60 or day.year < 2018:
            continue
        fields = eligible(frame, recent, prices[0][: i + 1], idx[: i + 1])
        stats, rows = ranked(fields)
        if i == len(weeks) - 1:
            latest = [
                dict(day=day.isoformat(), **r) for r in rows if r["method"] == "both"
            ]
        mature = i + 13 < len(weeks)
        weekly.append(
            dict(
                day=day.isoformat(),
                mature=mature,
                endpoint=weeks[i + 13][-1][0].isoformat() if mature else None,
                members=len(frame),
                **stats,
            )
        )
        if rows and mature:
            gap = prices[0][i - 4 : i].max(axis=0) / prices[0][i] - 1
            rows.extend(match(fields, rows))
            rows.extend(match(fields, rows, gap))
            labels = outcomes(
                prices[0], i, np.array([r["j"] for r in rows]), frame["j"].to_numpy()
            )
            for k, row in enumerate(rows):
                row["gap"] = gap[row.pop("j")]
                picks.append(
                    dict(
                        day=day.isoformat(),
                        **row,
                        **{name: v[k] for name, v in labels.items()},
                    )
                )
    all_picks = pd.DataFrame(picks)
    audit = all_picks[all_picks.method.isin(["both", "gap", "matched"])]
    all_picks = all_picks.drop(columns="gap")
    return (
        pd.DataFrame(weekly),
        all_picks[all_picks.method.isin(METHODS)][
            [
                "day",
                "method",
                "rank",
                "symbol",
                "industry",
                "r13",
                "divergence",
                "rotation",
                "break4",
                "break8",
                "lead",
                "fixed4",
                "fixed8",
                "return13",
                "excess13",
                "worst13",
            ]
        ],
        all_picks[all_picks.method == "matched"],
        pd.DataFrame(latest),
        audit,
    )


def common(picks, metric, methods=METHODS):
    """Keep a slot only if all compared outcomes are observed. Give each week equal weight."""
    table = picks.pivot(index=["day", "rank"], columns="method", values=metric)
    valid = table.loc[:, list(methods)].dropna()
    return valid.groupby(level="day").mean(), len(valid)


def blocks(n):
    # Resample calendar weeks including the zero-budget weeks.
    starts = np.random.default_rng(2301).integers(0, n, (4000, (n + 12) // 13))
    indexes = (starts[:, :, None] + np.arange(13)) % n
    return indexes.reshape(len(starts), -1)[:, :n]


def report(weekly, picks, out, methods=METHODS, prefix=""):
    rows, paired, distribution = [], [], []
    pairs = (
        [("both", methods[1])]
        if prefix
        else [
            ("both", "strength"),
            ("both", "rotation"),
            ("both", "divergence"),
            ("rotation", "strength"),
            ("divergence", "strength"),
        ]
    )
    year = weekly.day.str[:4].astype(int)
    for period, lo, hi in WINDOWS:
        w = weekly[weekly.mature & year.between(lo, hi)]
        p = picks[picks.day.isin(w.day)]
        if p.empty:
            continue
        resamples = blocks(len(w))
        for method, group in p.groupby("method"):
            r = group.return13.dropna()
            worst = group.worst13.dropna()
            distribution.append(
                dict(
                    period=period,
                    method=method,
                    slots=len(group),
                    valid=len(r),
                    mean=r.mean(),
                    median=r.median(),
                    p10=r.quantile(0.1),
                    p05=r.quantile(0.05),
                    profit=(r > 0).mean(),
                    loss20=(r <= -0.2).mean(),
                    downside_valid=len(worst),
                    p10_worst=worst.quantile(0.1),
                    touch20=(worst <= -0.2).mean(),
                )
            )
        for metric in (*METRICS, "r13", *(["gap"] if prefix else [])):
            daily, count = common(p, metric, methods)
            x = daily.reindex(w.day)
            for m in methods:
                group = p[p.method == m]
                rows.append(
                    dict(
                        period=period,
                        metric=metric,
                        method=m,
                        calendar=len(w),
                        active=p.day.nunique(),
                        valid_weeks=len(daily),
                        slots=len(group),
                        missing=group[metric].isna().sum(),
                        paired_slots=count,
                        mean=x[m].mean(),
                    )
                )
            for m, ref in pairs:
                delta = (x[m] - x[ref]).to_numpy()
                sample = delta[resamples]
                size = np.isfinite(sample).sum(axis=1)
                valid = size > 0
                values = np.nansum(sample[valid], axis=1) / size[valid]
                ci = (
                    np.quantile(values, [0.025, 0.975])
                    if len(values)
                    else [np.nan, np.nan]
                )
                paired.append(
                    dict(
                        period=period,
                        metric=metric,
                        method=m,
                        reference=ref,
                        diff=x[m].mean() - x[ref].mean(),
                        low=ci[0],
                        high=ci[1],
                    )
                )
    for label, records in [
        ("summary", rows),
        ("paired", paired),
        ("distribution", distribution),
    ]:
        pd.DataFrame(records).to_csv(out / f"{prefix}{label}.csv", index=False)


def matched_report(weekly, audit, out):
    for ref, prefix in [("matched", "match_"), ("gap", "gap_")]:
        methods = ("both", ref)
        report(
            weekly,
            audit[audit.method.isin(methods)],
            out,
            methods=methods,
            prefix=prefix,
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--end", type=date.fromisoformat, default=date(2026, 12, 11))
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    weekly, picks, matched, latest, audit = replay(args.data, args.end)
    audit.to_csv(args.output / "gap.csv", index=False)
    latest.to_csv(args.output / "latest.csv", index=False)
    matched.to_csv(args.output / "matched.csv", index=False)
    weekly.to_csv(args.output / "weekly.csv", index=False)
    picks.to_csv(args.output / "picks.csv", index=False)
    report(weekly, picks, args.output)
    matched_report(weekly, audit, args.output)
    print(len(weekly), len(picks))


if __name__ == "__main__":
    main()
