"""Confirmed weekly highs and lows on the fixed phase-study event dates."""

import argparse
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from examples.weekly_desk.backend import extension as desk
from weekly_lead_audit import block_interval
from weekly_phase_audit import END, START, match_week
from weekly_rotation_lead import WINDOWS

ROUTES = ("keep_watch", "keep_retry")
STATES = ("up", "mixed", "down", "unknown")
METRICS = ("ret4", "ret13", "excess13", "worst13", "loss20", "win20")
EPS = 1e-12


def quotes(data, symbols, *, include_volume=False):
    """Build the same exchange-week clock as the source events, adding intraday lows."""
    weeks = desk.calendar(data, date.fromisoformat(END), count=10000)
    dates = [w[-1][0] for w in weeks]
    if dates[-1].isoformat() != END:
        raise ValueError("Missing last session")
    desk.check_dates(
        data,
        desk.archive_paths(data, END.replace("-", "")),
        weeks,
        date.fromisoformat(END),
    )
    dates_axis = pl.DataFrame({"date": dates}).with_row_index("i")
    symbol_axis = pl.DataFrame({"symbol": symbols}).with_row_index("j")
    fields = ["high", "low", "close"] + (["volume"] if include_volume else [])
    if symbol_axis["symbol"].n_unique() != len(symbols):
        raise ValueError("Duplicate symbol columns")
    panels = [np.full((len(dates), len(symbols)), np.nan) for _ in fields]
    for start in range(0, len(weeks), 20):
        paths = [p for w in weeks[start : start + 20] for _, p in w]
        rows = (
            pl.scan_parquet(paths)
            .filter((pl.col("volume") > 0) & (pl.col("close") > 0))
            .select("date", "symbol", "high", "low", "close", "volume")
            .group_by(pl.col("date").dt.truncate("1w").alias("week"), "symbol")
            .agg(
                pl.col("date").max(),
                pl.col("high").max(),
                pl.col("low").min(),
                pl.col("close").sort_by("date").last(),
                pl.col("volume").mean(),
            )
            .collect()
            .join(dates_axis, on="date")
            .join(symbol_axis, on="symbol")
        )
        for panel, field in zip(panels, fields, strict=True):
            panel[rows["i"].to_numpy(), rows["j"].to_numpy()] = rows[field].to_numpy()
    return np.array([str(d) for d in dates]), panels


def extrema(x, peak):
    """Last two strict pivots among t-26..t-2. x spans t-28..t, one event per row."""
    windows = np.lib.stride_tricks.sliding_window_view(x, 5, axis=1)
    left, right = windows[:, :, :2], windows[:, :, 3:]
    if peak:
        hits = windows[:, :, 2] > np.maximum(left.max(axis=2), right.max(axis=2)) * (
            1 + EPS
        )
    else:
        hits = windows[:, :, 2] < np.minimum(left.min(axis=2), right.min(axis=2)) * (
            1 - EPS
        )
    hits &= np.isfinite(windows).all(axis=2)
    positions = np.where(hits, np.arange(2, 27), -1)
    last = positions.max(axis=1)
    prior = np.where(positions < last[:, None], positions, -1).max(axis=1)
    return prior, last


def structure(high, low):
    if high.shape != low.shape or high.ndim != 2 or high.shape[1] != 29:
        raise ValueError("Expected 29 weekly bars ending on the observation")
    h1, h2 = extrema(high, True)
    l1, l2 = extrema(low, False)
    j = np.arange(len(high))
    peaks = high[j, h2] / high[j, h1] - 1
    troughs = low[j, l2] / low[j, l1] - 1
    state = np.select(
        [
            (h1 < 0) | (l1 < 0),
            (peaks > EPS) & (troughs > EPS),
            (peaks < -EPS) & (troughs < -EPS),
        ],
        ["unknown", "up", "down"],
        default="mixed",
    )
    return state, dict(high1=h1, high2=h2, low1=l1, low2=l2)


def load(data, events):
    df = pl.read_parquet(events).filter(pl.col("keep_watch") | pl.col("keep_retry"))
    df = pd.DataFrame(df.to_dict(as_series=False))
    symbols = sorted(df.symbol.unique())
    days, (high, low, close) = quotes(data, symbols)
    t = df.week.to_numpy()
    j = pd.Index(symbols).get_indexer(df.symbol)
    if (
        (t < 28).any()
        or (t >= len(days)).any()
        or not (days[t] == df.day).all()
        or not ((t + 13 < len(days)) == df.mature).all()
        or df.duplicated(["symbol", "week"]).any()
    ):
        raise ValueError("Event calendar mismatch")
    window = (t[:, None] + np.arange(-28, 1), j[:, None])
    hi, lo, cl = high[window], low[window], close[window]
    np.testing.assert_allclose(
        cl[:, -1] / cl[:, -14] - 1, df.r13, rtol=1e-9, atol=1e-12
    )
    df["hl"], positions = structure(hi, lo)
    df["close"], alt = structure(cl, cl)
    case = df.index[(df.symbol == "000811.SZ") & (df.day == "2026-09-18")]
    cases = []
    for k in case:
        for method, pos in (("hl", positions), ("close", alt)):
            for name, indices in pos.items():
                u = indices[k]
                matrix = (
                    cl if method == "close" else hi if name.startswith("high") else lo
                )
                cases.append(
                    dict(
                        day=df.day[k],
                        symbol=df.symbol[k],
                        method=method,
                        state=df[method][k],
                        pivot=name,
                        occurred=days[t[k] - 28 + u] if u >= 0 else None,
                        confirmed=days[t[k] - 26 + u] if u >= 0 else None,
                        price=matrix[k, u] if u >= 0 else None,
                        signal_close=cl[k, -1],
                        runup=df.runup[k],
                        lower=df.lower[k],
                        mature=df.mature[k],
                        ret4=df.ret4[k],
                    )
                )
    return df, days, pd.DataFrame(cases)


def matched_indices(events, column):
    """Within week, prior run and existing lower-high flag, match on return and volatility."""
    chosen = []
    known = events.loc[
        events[column] != "unknown",
        ["week", "run", "lower", "r13", "sigma", "symbol", column],
    ]
    for (week, run, _), g in known.sort_values("symbol").groupby(
        ["week", "run", "lower"]
    ):
        ix = g.index.to_numpy()
        pairs = match_week(
            g[["r13", "sigma"]].to_numpy(), g[column].to_numpy() == "down"
        )
        chosen.extend((week, run, ix[a], ix[b]) for a, b, _, _ in pairs)
    return pd.DataFrame(chosen, columns=["week", "run", "case", "control"])


def weekly_pairs(events, column, matched=None):
    metrics = list(METRICS)
    if matched is None:
        known = events[events[column] != "unknown"]
        mask = known[column] == "down"
        case = known[mask].groupby("week")[metrics].mean()
        control = known[~mask].groupby("week")[metrics].mean()
        return case, control
    a = events.loc[matched.case, metrics].reset_index(drop=True)
    b = events.loc[matched.control, metrics].reset_index(drop=True)
    valid = a.notna() & b.notna()
    weeks = matched.week.to_numpy()
    return a.where(valid).groupby(weeks).mean(), b.where(valid).groupby(weeks).mean()


def study(events, days):
    """Averages, same-week contrasts and 26-week circular block intervals."""
    full = np.flatnonzero((days >= START) & (np.arange(len(days)) + 13 < len(days)))
    years = np.array([int(d[:4]) for d in days[full]])
    outcomes = []
    diffs = []
    for route in ROUTES:
        base = events[events[route] & events.mature]
        for column in ("hl", "close"):
            pairs = matched_indices(base, column)
            for label, flag in [("all", None), ("run", True), ("ordinary", False)]:
                raw = base if flag is None else base[base.run == flag]
                pairset = pairs if flag is None else pairs[pairs.run == flag]
                comparisons = {
                    "matched": weekly_pairs(raw, column, pairset),
                    "same_week": weekly_pairs(raw, column),
                }
                for period, lo, hi in WINDOWS:
                    cal = full[(years >= lo) & (years <= hi)]
                    key = dict(route=route, price=column, stage=label, period=period)
                    f = raw[raw.week.isin(cal)]
                    pairs_this_period = pairset[pairset.week.isin(cal)]
                    for state in STATES:
                        group = f[f[column] == state]
                        info = dict(
                            **key,
                            state=state,
                            n=len(group),
                            universe=len(f),
                            n_weeks=group.week.nunique(),
                            winners=int(group.win20.sum()),
                            losses=int(group.loss20.sum()),
                        )
                        week = group.groupby("week")[list(METRICS)].mean()
                        for name in METRICS:
                            info[name] = group[name].mean()
                            info[name + "_n"] = int(group[name].count())
                            info[name + "_week"] = week[name].mean()
                        outcomes.append(info)
                    for how, (case, control) in comparisons.items():
                        for metric in METRICS:
                            a = case[metric].reindex(cal)
                            b = control[metric].reindex(cal)
                            delta = a - b
                            ok = delta.notna()
                            low, high = block_interval(delta.to_numpy())
                            diffs.append(
                                dict(
                                    **key,
                                    comparison=how,
                                    metric=metric,
                                    pairs=len(pairs_this_period)
                                    if how == "matched"
                                    else None,
                                    valid_pairs=int(
                                        (
                                            raw.loc[pairs_this_period.case, metric]
                                            .notna()
                                            .to_numpy()
                                            & raw.loc[pairs_this_period.control, metric]
                                            .notna()
                                            .to_numpy()
                                        ).sum()
                                    )
                                    if how == "matched"
                                    else None,
                                    weeks=int(ok.sum()),
                                    down=a[ok].mean(),
                                    others=b[ok].mean(),
                                    difference=delta.mean(),
                                    p025=low,
                                    p975=high,
                                )
                            )
    return pd.DataFrame(outcomes), pd.DataFrame(diffs)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("events", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    events, days, example = load(args.data, args.events)
    args.out.mkdir(exist_ok=True, parents=True)
    example.to_csv(args.out / "ice.csv", index=False)
    print(example.to_string(index=False), flush=True)
    print(
        "mature overlap",
        int((events.mature & events.keep_retry & events.keep_watch).sum()),
    )
    summary, contrasts = study(events, days)
    summary.to_csv(args.out / "summary.csv", index=False)
    contrasts.to_csv(args.out / "contrasts.csv", index=False)
    print(
        contrasts.query('price=="hl" and period=="all" and metric=="loss20"')
        .round(5)
        .to_string(index=False)
    )


if __name__ == "__main__":
    main()
