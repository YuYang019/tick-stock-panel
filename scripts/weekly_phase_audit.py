"""Check weekly re-entry events and match contemporaneous signals on return and volatility."""

import argparse
from datetime import date
import json
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from weekly_lead_audit import block_interval, leave_years

START = "2018-01-05"
END = "2026-12-11"
HORIZON = 13
CALIPER = 0.20
FEATURES = ["r13", "sigma"]
METRICS = ["ret13", "excess13", "worst13", "loss20", "win20"]


def assignment(cost):
    """Rectangular minimum-cost assignment via shortest augmenting paths (rows <= columns)."""
    n, m = cost.shape
    if n > m or not np.isfinite(cost).all():
        raise ValueError("Need finite costs and at least one column per row")
    # Column zero is a temporary unmatched root. Prices are the dual variables.
    row = np.zeros(m + 1, dtype=int)
    prev = np.zeros_like(row)
    u, v = np.zeros(n + 1), np.zeros(m + 1)
    for i in range(1, n + 1):
        row[0] = i
        col = 0
        slack = np.full(m + 1, np.inf)
        used = np.zeros(m + 1, dtype=bool)
        while row[col]:
            used[col] = True
            free = np.flatnonzero(~used)
            r = row[col]
            reduced = cost[r - 1, free - 1] - u[r] - v[free]
            better = reduced < slack[free]
            slack[free[better]] = reduced[better]
            prev[free[better]] = col
            col = free[slack[free].argmin()]
            step = slack[col]
            u[row[used]] += step
            v[used] -= step
            slack[free] -= step
        while col:
            row[col] = row[prev[col]]
            col = prev[col]
    result = np.empty(n, dtype=int)
    chosen = np.flatnonzero(row[1:])
    result[row[chosen + 1] - 1] = chosen
    return result


def match_week(x, exposed):
    """Match before reading any outcome. Maximize pair count, then minimize distance."""
    a, b = np.flatnonzero(exposed), np.flatnonzero(~exposed)
    if not len(a) or not len(b):
        return []
    if not np.isfinite(x).all():
        raise ValueError("Non-finite pre-signal features")
    scale = x.std(axis=0, ddof=1)
    scale[scale == 0] = 1
    delta = (x[a, None] - x[b]) / scale
    valid = (np.abs(delta) <= CALIPER).all(axis=2)
    if not valid.any():
        return []
    # Each valid distance is below one. One invalid pair costs more than all
    # valid distances combined, so invalid edges only pad a partial assignment.
    cost = np.where(valid, np.linalg.norm(delta, axis=2), min(valid.shape) + 1)
    if len(a) <= len(b):
        i, j = np.arange(len(a)), assignment(cost)
    else:
        i, j = assignment(cost.T), np.arange(len(b))
    use = valid[i, j]
    return list(zip(a[i[use]], b[j[use]], *delta[i[use], j[use]].T, strict=True))


def pair_events(events, flag):
    """Rows retain their unique original index for fetching labels after pairing."""
    rows = []
    columns = ["week", "symbol", flag, *FEATURES]
    frozen = events[columns].sort_values(["week", "symbol"])
    for w, part in frozen.groupby("week"):
        idx = part.index.to_numpy()
        pairs = match_week(part[FEATURES].to_numpy(), part[flag].to_numpy())
        rows.extend((w, idx[i], idx[j], dr, ds) for i, j, dr, ds in pairs)
    return pd.DataFrame(rows, columns=["week", "case", "control", "dr", "ds"])


def summarize(pairs, events, calendar, metric):
    """Average valid pairs within week, then average active weeks with equal weights."""
    v = pairs[["week"]].copy()
    for side in ["case", "control"]:
        v[side] = events.loc[pairs[side], metric].to_numpy(dtype=float)
    v = v.replace([np.inf, -np.inf], np.nan).dropna()
    weeks = v.groupby("week").mean().reindex(calendar)
    delta = weeks.case - weeks.control
    lo, hi = block_interval(delta.to_numpy())
    return dict(
        metric=metric,
        valid=len(v),
        weeks=delta.count(),
        exposed=weeks.case.mean(),
        baseline=weeks.control.mean(),
        difference=delta.mean(),
        p025=lo,
        p975=hi,
    )


def industries(data, events):
    """Map only active SW memberships. Use the most recent start date on overlaps."""
    home = data / "research/p0"
    parts = json.loads((home / "current.json").read_bytes())["files"]
    tables = [
        pl.read_parquet(
            home
            / "objects"
            / (parts["index_member_all/" + flag]["sha256"] + ".parquet")
        ).select(
            pl.col("ts_code").alias("symbol"),
            "in_date",
            "out_date",
            "l1_name",
            "l3_code",
            "l3_name",
        )
        for flag in ["Y", "N"]
    ]
    keys = pl.from_pandas(events[["day", "symbol"]]).with_row_index("k")
    codes = (
        keys.join(pl.concat(tables, how="vertical_relaxed"), on="symbol")
        .with_columns(stamp=pl.col("day").str.replace_all("-", ""))
        .filter(
            pl.col("stamp").is_between(
                pl.col("in_date"), pl.col("out_date").fill_null("99999999")
            )
        )
        .sort("k", "in_date", "l3_code")
        .unique("k", keep="last")
    )
    return (
        keys.join(codes, on="k", how="left")
        .sort("k")
        .select("l1_name", "l3_name")
        .fill_null("未知")
        .to_pandas()
    )


def sensitivity(pairs, events, days, calendar):
    """Measure concentration and leave-one-year ranges in the equal-week loss comparison."""
    selected = pairs.copy()
    for side in ["case", "control"]:
        selected[side + "_loss"] = events.loc[selected[side], "loss20"].to_numpy(
            dtype=float
        )
    selected = selected.dropna()
    selected["diff"] = selected.case_loss - selected.control_loss
    weekly = selected.groupby("week")["diff"].mean().reindex(calendar)
    cuts = list(leave_years(weekly.to_numpy(), days[calendar[0] :]))
    weight = 1 / selected.groupby("week").week.transform("size") / weekly.count()
    factors = []
    for col in ["symbol", "l1_name", "l3_name"]:
        case = events.loc[selected.case, col].to_numpy()
        control = events.loc[selected.control, col].to_numpy()
        shares = weight.groupby(case).sum().sort_values(ascending=False)
        for position, (name, share) in enumerate(shares.iloc[:5].items(), 1):
            leave = selected.loc[(case != name) & (control != name)]
            factors.append(
                dict(
                    field=col,
                    rank=position,
                    name=name,
                    weight=share,
                    omit_difference=leave.groupby("week")["diff"].mean().mean(),
                )
            )
    return cuts, factors


def comparisons(events, days, output):
    calendar = np.flatnonzero(np.asarray(days[:-HORIZON]) >= START)
    years = np.array([int(days[i][:4]) for i in calendar])
    summary, support, saved, cuts, sectors = [], [], [], [], []
    for route, keep in [("retry", "keep_retry"), ("return_watch", "keep_watch")]:
        ready = events.loc[events[keep] & events.mature]
        for flag in ["risk", "lower", "run"]:
            source = ready.loc[ready.run] if flag == "lower" else ready
            key = dict(route=route, contrast=flag)
            pairs = pair_events(source, flag)
            annual, concentration = sensitivity(pairs, events, days, calendar)
            cuts.extend({**key, **r} for r in annual)
            sectors.extend({**key, **r} for r in concentration)
            for period, include in [
                ("all", years > 0),
                ("2018-20", years <= 2020),
                ("2021-23", (2021 <= years) & (years <= 2023)),
                ("2024-26", years >= 2024),
            ]:
                subset = pairs.loc[pairs.week.isin(calendar[include])]
                candidates = source.loc[source.week.isin(calendar[include])]
                support.append(
                    dict(
                        **key,
                        period=period,
                        events=len(candidates),
                        high=candidates[flag].sum(),
                        pairs=len(subset),
                        weeks=subset.week.nunique(),
                        mean_dr=subset.dr.mean(),
                        mean_ds=subset.ds.mean(),
                        mean_abs_dr=subset.dr.abs().mean(),
                        mean_abs_ds=subset.ds.abs().mean(),
                        max_abs_dr=subset.dr.abs().max(),
                        max_abs_ds=subset.ds.abs().max(),
                    )
                )
                for metric in METRICS:
                    detail = summarize(subset, events, calendar[include], metric)
                    summary.append(dict(**key, period=period, **detail))
            for side in ["case", "control"]:
                pairs[side] = events.loc[pairs[side], "symbol"].to_numpy()
            saved.append(pairs.assign(**key))
    pd.DataFrame(support).to_csv(output / "support.csv", index=False)
    pd.DataFrame(summary).to_csv(output / "paired.csv", index=False)
    pd.DataFrame(cuts).to_csv(output / "omit_year.csv", index=False)
    pd.DataFrame(sectors).to_csv(output / "concentration.csv", index=False)
    pl.from_pandas(pd.concat(saved, ignore_index=True)).write_parquet(
        output / "pairs.parquet"
    )


def market(data):
    """Construct weekly closes and intraweek highs from actual daily partitions."""
    calendar = {}
    for path in sorted((data / "kline_daily_enriched").glob("date=*/part.parquet")):
        stamp = path.parent.name[5:]
        if stamp > END:
            break
        calendar.setdefault(date.fromisoformat(stamp).isocalendar()[:2], []).append(
            path
        )
    weeks = list(calendar.values())
    days = [w[-1].parent.name[5:] for w in weeks]
    if START not in days or days[-1] != END:
        raise ValueError("Study calendar does not match frozen dates")
    home = data / "research/p0"
    manifest = json.loads((home / "current.json").read_bytes())["files"]
    paths = [
        home / "objects" / (manifest["features/" + m]["sha256"] + ".parquet")
        for m in sorted({d[:7].replace("-", "") for d in days})
    ]
    axis = pl.DataFrame(
        {"trade_date": [d.replace("-", "") for d in days]}
    ).with_row_index("i")
    flags = (
        pl.scan_parquet(paths)
        .select("trade_date", "ts_code", "listed", "is_st")
        .collect()
        .join(axis, on="trade_date")
        .filter(pl.col("listed") & ~pl.col("is_st"))
        .select("i", pl.col("ts_code").alias("symbol"))
    )
    names = flags.select("symbol").unique().sort("symbol").with_row_index("j")
    flags = flags.join(names, on="symbol")
    eligible = np.zeros((len(days), len(names)), bool)
    eligible[flags["i"].to_numpy(), flags["j"].to_numpy()] = True
    if not eligible.any(axis=1).all() or eligible.sum() != len(flags):
        raise ValueError("Missing or duplicated historic members")
    close, high, volume = (np.full(eligible.shape, np.nan) for _ in range(3))
    for start in range(0, len(weeks), 20):
        paths = [p for w in weeks[start : start + 20] for p in w]
        rows = (
            pl.scan_parquet(paths)
            .filter((pl.col("volume") > 0) & (pl.col("close") > 0))
            .select("date", "symbol", "high", "close", "volume")
            .collect()
            .join(names, on="symbol")
            .with_columns(week=pl.col("date").dt.truncate("1w"))
        )
        weekly = (
            rows.with_columns(
                high=pl.col("high").max().over("week", "symbol"),
                volume=pl.col("volume").mean().over("week", "symbol"),
            )
            .with_columns(trade_date=pl.col("date").dt.strftime("%Y%m%d"))
            .join(axis, on="trade_date")
        )
        ij = weekly["i"].to_numpy(), weekly["j"].to_numpy()
        close[ij], high[ij] = weekly["close"].to_numpy(), weekly["high"].to_numpy()
        volume[ij] = weekly["volume"].to_numpy()
    return days, names["symbol"].to_list(), eligible, close, high, volume


def exposure(close, high):
    """One event per row. At each new or equal high, reset its strictly earlier base."""
    runup = np.full(len(close), np.nan)
    peak = high[:, 0].copy()
    base = close[:, 0].copy()
    for t in range(1, 26):
        reset = high[:, t] >= peak
        runup[reset] = high[reset, t] / base[reset] - 1
        peak = np.maximum(peak, high[:, t])
        base = np.minimum(base, close[:, t])
    runup[~(np.isfinite(close) & np.isfinite(high)).all(axis=1)] = np.nan
    recent = high[:, -5:-1].max(axis=1)
    lower = (recent > high[:, -1] * (1 + 1e-12)) & (
        high[:, -14:-5].max(axis=1) > recent * (1 + 1e-12)
    )
    return runup, lower


def verify(events, days, names, eligible, close, high, volume):
    """Reconstruct events from the full stock universe, independent of host indicators."""
    ma10 = np.full_like(close, np.nan)
    ma30 = ma10.copy()
    for n, values in [(10, ma10), (30, ma30)]:
        for i in range(n - 1, len(days)):
            values[i] = close[i - n + 1 : i + 1].mean(axis=0)
    below = close < ma10
    twice = below[1:] & below[:-1]
    retry = np.zeros_like(eligible)
    watch = retry.copy()
    t = events.week.to_numpy(dtype=int)
    j = pd.Index(names).get_indexer(events.symbol)
    if (
        np.any((t < 0) | (t >= len(days)))
        or np.any(j < 0)
        or events.duplicated(["week", "symbol"]).any()
    ):
        raise ValueError("Repeated or unknown event")
    for i in range(days.index(START), len(days)):
        retry[i] = (
            eligible[i]
            & (close[i] > ma10[i])
            & (ma30[i] > ma30[i - 4])
            & (close[i] > close[i - 4 : i].max(axis=0))
            & below[i - 13 : i].any(axis=0)
        )
        watch[i] = retry[i] & (close[i] > ma30[i]) & twice[i - 14 : i - 1].any(axis=0)
    if retry.sum() != len(t) or not retry[t, j].all():
        raise ValueError(
            f"Retry universe mismatch, expected {retry.sum()}, missing {retry.sum() - retry[t, j].sum()}, extra {(~retry[t, j]).sum()}"
        )

    def check(field, expected):
        actual = events[field].to_numpy()
        if actual.dtype.kind == "f":
            np.testing.assert_allclose(
                actual, expected, rtol=1e-11, atol=1e-12, err_msg=field
            )
        else:
            np.testing.assert_array_equal(actual, expected, err_msg=field)

    check("day", np.asarray(days)[t])
    check("return_watch", watch[t, j])
    check("weak_ma", ma10[t, j] < ma10[t - 4, j] * (1 - 1e-12))
    idx = (t[:, None] + np.arange(-26, 1), j[:, None])
    c, h, v = close[idx], high[idx], volume[idx]
    check("r13", c[:, -1] / c[:, -14] - 1)
    check("sigma", np.std(np.diff(c[:, -14:], axis=1) / c[:, -14:-1], axis=1, ddof=1))
    runup, lower = exposure(c, h)
    check("runup", runup)
    check("run", runup >= 1 - 1e-12)
    check("lower", lower)
    check("risk", (runup >= 1 - 1e-12) & lower)
    top = np.argsort(c[:, :-1], axis=1, kind="stable")
    ranked = np.take_along_axis(v[:, :-1], top, axis=1)
    hot = ranked[:, -4:].mean(axis=1)
    check("vol_valid", np.isfinite(v).all(axis=1))
    check("heavy", (hot > ranked[:, :-4].mean(axis=1)) & (v[:, -1] < hot))
    check("strict", c[:, -1] > h[:, -5:-1].max(axis=1) * (1 + 1e-12))
    check("gap", h[:, -5:-1].max(axis=1) / c[:, -1] - 1)
    for field, flag in [("keep_retry", retry), ("keep_watch", watch)]:
        allowed = flag.copy()
        allowed[t[~np.isfinite(runup)], j[~np.isfinite(runup)]] = False
        for i in range(len(days)):
            allowed[i + 1 : i + HORIZON + 1, allowed[i]] = False
        check(field, allowed[t, j])
    mature = t + HORIZON < len(days)
    check("mature", mature)
    short = np.full(len(t), np.nan)
    ok = t + 4 < len(days)
    short[ok] = close[t[ok] + 4, j[ok]] / close[t[ok], j[ok]] - 1
    check("ret4", short)
    whole = np.full((len(t), HORIZON + 1), np.nan)
    for step in range(HORIZON + 1):
        whole[mature, step] = (
            close[t[mature] + step, j[mature]] / close[t[mature], j[mature]] - 1
        )
    final, worst = whole[:, -1], whole.min(axis=1)
    check("ret13", final)
    check("worst13", worst)
    check("loss20", np.where(np.isfinite(worst), worst <= -0.2 + 1e-12, np.nan))
    check("win20", np.where(np.isfinite(final), final >= 0.2 - 1e-12, np.nan))
    med = np.full(len(days), np.nan)
    for i in np.unique(t[mature]):
        members = eligible[i]
        med[i] = np.nanmedian(close[i + HORIZON, members] / close[i, members] - 1)
    check("excess13", final - med[t])
    print(
        len(days),
        "weeks,",
        len(events),
        "signals,",
        int(mature.sum()),
        "mature, checks passed",
    )


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ["data", "events", "out"]:
        p.add_argument(arg, type=Path)
    args = p.parse_args()
    events = pd.read_parquet(args.events).reset_index(drop=True)
    days, *raw = market(args.data)
    verify(events, days, *raw)
    del raw
    named = events.join(industries(args.data, events))
    args.out.mkdir(exist_ok=True, parents=True)
    comparisons(named, days, args.out)


if __name__ == "__main__":
    main()
