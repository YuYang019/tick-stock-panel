"""Point-in-time weekly observation study. The runtime and order engine do not import it."""

import argparse
import csv
import hashlib
import sys
from datetime import date
from pathlib import Path

import numpy as np
import polars as pl

from .backend import extension, history, market, quality, swing

WINDOWS = (4, 8, 13)
GROUPS = ("quality", "down", "within1", "within3", "within5", "closest")


def select(rows, trend, previous, current):
    """Lock every cohort, including the one display slot, before reading outcomes."""
    base = [k for k, q in rows.items() if q.get("intact") and q["top"]]
    down = sorted(
        (
            k
            for k in base
            if k not in trend and 0 < current[k] < previous[k] and rows[k]["gap"] > 0
        ),
        key=lambda k: (rows[k]["gap"], rows[k]["rank"]),
    )
    near = [[k for k in down if rows[k]["gap"] <= pct / 100] for pct in (1, 3, 5)]
    return (base, down, *near, near[1][:1])


def observations(close, opens, t, indices, horizon):
    """Returns and risks from week t close. Also compare a next-week opening quote."""
    prices = close[t : t + horizon + 1, indices]
    ok = (np.isfinite(prices) & (prices > 0)).all(0)
    prices = prices[:, ok]
    ma = np.lib.stride_tricks.sliding_window_view(
        close[t - 8 : t + horizon + 1, indices][:, ok], 10, axis=0
    ).mean(-1)
    gain = prices[-1] / prices[0] - 1
    entry = opens[t + 1, indices][ok]
    # Keep the horizon fixed. A first break at week j can only change the
    # valuation at week j+1 open. No re-entry or yield on idle cash.
    below = prices[1:] < ma * (1 - 1e-12)
    first = below.argmax(axis=0) + 1
    exit_price = prices[-1].copy()
    early = below.any(0) & (first < horizon)
    exit_price[early] = opens[
        t + first[early] + 1, np.asarray(indices, dtype=int)[ok][early]
    ]
    # Separate comparison: one completed week to confirm support, then enter
    # at the following opening quote. The control waits the same week.
    confirm = (
        (prices[1] > prices[0])
        & (prices[1] > ma[0])
        & (ma[0] > close[t - 9 : t + 1, indices][:, ok].mean(0))
    )
    delayed = opens[t + 2, indices][ok]
    with np.errstate(divide="ignore", invalid="ignore"):
        wait = np.where(delayed > 0, prices[-1] / delayed - 1, np.nan)
        following = np.where(entry > 0, prices[-1] / entry - 1, np.nan)
        exit_return = np.where(
            (entry > 0) & (exit_price > 0), exit_price / entry - 1, np.nan
        )
    return ok, dict(
        gain=gain,
        from_open=following,
        wait=wait,
        confirm=confirm,
        drawdown=(prices / np.maximum.accumulate(prices, axis=0) - 1).min(0),
        lost=below.any(0),
        early_exit=exit_return,
        rally=(prices[1:].max(0) / prices[0] - 1 >= 0.30),
    )


def panels(root, cut):
    last = extension.calendar(root, cut)[-1][-1][0].strftime("%Y%m%d")
    paths = extension.archive_paths(root, last)
    if not paths:
        raise ValueError("P0 history required")
    weeks, objects, stamp = swing.inputs(root, cut, paths)
    pools = history._pools(root, weeks, cut, 0)
    axis = history._axis(pools).sort("symbol").select("symbol")
    index = {s: j for j, s in enumerate(axis["symbol"])}
    close = np.full((len(weeks), len(index)), np.nan)
    opened = np.full_like(close, np.nan)
    for pos in range(0, len(weeks), 52):
        block = weeks[pos : pos + 52]
        c, *_, o = extension.price_arrays(block, axis, include_open=True)
        close[pos : pos + 52] = c
        opened[pos : pos + 52] = o
    trends = {
        day: set(swing.week_lists(items, 0, {}, {})[0])
        for day, items in swing._history(weeks, objects, paths[1:], stamp)
    }
    records = []
    by_day = []
    for t in range(swing.WARMUP, len(weeks) - max(WINDOWS)):
        day = weeks[t][-1][0]
        if day.year < 2018:
            continue
        keys = pools[t]["symbol"].to_list()
        ids = [index[k] for k in keys]
        rows = quality.score(close[t - 35 : t + 1, ids], keys)
        cohort = select(
            rows,
            trends[day.strftime("%Y%m%d")],
            {k: close[t - 1, index[k]] for k in keys},
            {k: close[t, index[k]] for k in keys},
        )
        state = market.market_state(root, weeks[t - 23 : t + 1])["state"]
        by_day.append((day.isoformat(), state, *map(len, cohort)))
        for h in WINDOWS:
            ok, data = observations(close, opened, t, [index[k] for k in cohort[0]], h)
            df = pl.DataFrame(
                dict(
                    day=day.isoformat(),
                    state=state,
                    horizon=h,
                    **data,
                    **{
                        key: np.isin(cohort[0], selected)[ok]
                        for key, selected in zip(GROUPS, cohort, strict=True)
                    },
                )
            )
            if df.height:
                records.append(df)
    if stamp != swing.inputs(root, cut, paths)[2]:
        raise ValueError("Inputs changed during research")
    return pl.concat(records), pl.DataFrame(
        by_day, schema=["day", "state", *GROUPS], orient="row"
    )


def summarize(frame, weeks):
    for period, time in (
        ("2018-22", pl.col("day") < "2023"),
        ("2023+", pl.col("day") >= "2023"),
        ("full", pl.lit(True)),
    ):
        for state in ["all", *sorted(weeks["state"].unique().to_list())]:
            mask = time if state == "all" else time & (pl.col("state") == state)
            days = weeks.filter(mask)
            sub = frame.filter(mask)
            if not days.height:
                continue
            for h in WINDOWS:
                base = sub.filter(pl.col("horizon") == h)
                weekly = base.group_by("day").agg(pl.col("gain").mean().alias("base"))
                for group in GROUPS:
                    valid = base.filter(pl.col(group))
                    if not valid.height:
                        continue
                    paired = (
                        valid.group_by("day")
                        .agg(pl.col("gain").mean())
                        .join(weekly, on="day")
                    )
                    op = valid["from_open"].drop_nans()
                    paired_exit = valid.filter(
                        pl.col("early_exit").is_finite()
                        & pl.col("from_open").is_finite()
                    )
                    waiting = valid.filter(pl.col("wait").is_finite())
                    confirmed = waiting.filter(pl.col("confirm"))
                    yield dict(
                        period=period,
                        state=state,
                        horizon=h,
                        cohort=group,
                        weeks=days.height,
                        signal_weeks=(days[group] > 0).sum(),
                        signals=days[group].sum(),
                        known=valid.height,
                        mean=valid["gain"].mean(),
                        median=valid["gain"].median(),
                        positive=(valid["gain"] > 0).mean(),
                        drawdown=valid["drawdown"].mean(),
                        lost_ma10=valid["lost"].mean(),
                        rallies=valid["rally"].sum(),
                        rally_rate=valid["rally"].mean(),
                        next_open_n=len(op),
                        next_open=op.mean(),
                        exit_n=paired_exit.height,
                        hold_open=paired_exit["from_open"].mean(),
                        exit_open=paired_exit["early_exit"].mean(),
                        wait_n=waiting.height,
                        wait_mean=waiting["wait"].mean(),
                        confirmed_n=confirmed.height,
                        confirmed_mean=confirmed["wait"].mean(),
                        paired_weeks=paired.height,
                        weekly_diff=(paired["gain"] - paired["base"]).mean(),
                    )


def run(root, cut):
    cut = extension.complete_friday(cut)
    data, days = panels(root, cut)
    manifest = root / "research/p0/current.json"
    print(
        "as_of",
        cut,
        "first",
        days["day"].min(),
        "last",
        days["day"].max(),
        "p0",
        hashlib.sha256(manifest.read_bytes()).hexdigest(),
        file=sys.stderr,
    )
    rows = list(summarize(data, days))
    writer = csv.DictWriter(sys.stdout, list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--as-of", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    run(args.data, args.as_of)
