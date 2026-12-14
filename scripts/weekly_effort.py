"""Separate price action at the observation close from next week's low-volume test."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

from weekly_dow_structure import quotes
from weekly_phase import EPS, compare, group_stats
from weekly_rotation_lead import WINDOWS


def current(high, low, close, volume):
    """Columns are securities. Last row is the signal week. No next-week input."""
    threshold = high[-5:-1].max(axis=0)
    state = np.select(
        [close > threshold * (1 + EPS), high[-1] > threshold * (1 + EPS)],
        ["cleared", "rejected"],
        "inside",
    )
    spread = high[-1] - low
    ratio = volume[-1] / volume[-11:-1].mean(axis=0)
    valid = (spread > EPS) & np.isfinite(ratio) & np.isfinite(close)
    lower_half = valid & (close <= low + spread / 2 + EPS)
    high_vol = valid & (ratio >= 1.5 - EPS)
    return dict(
        state=state,
        threshold=threshold,
        ratio=ratio,
        valid_effort=valid,
        lower_half=lower_half,
        high_vol=high_vol,
        effort=high_vol & lower_half,
    )


def retest(threshold, low, close, old_volume, new_volume):
    valid = (
        np.isfinite(low)
        & np.isfinite(close)
        & np.isfinite(old_volume)
        & np.isfinite(new_volume)
    )
    return np.select(
        [
            ~valid,
            close <= threshold * (1 + EPS),
            low > threshold * (1 + EPS),
            new_volume < old_volume,
        ],
        ["unknown", "failed", "untouched", "dry"],
        "other",
    )


def decorate(df, days, panels, lookup):
    x = df.reset_index(drop=True).copy()
    hi, lo, c, v = panels
    t = x.week.to_numpy()
    j = x.symbol.map(lookup).to_numpy()
    if not (x.day == days[t]).all():
        raise ValueError("Missing weekly bar")
    window = t[:, None] + np.arange(-10, 1), j[:, None]
    x = x.assign(**current(hi[window].T, lo[t, j], c[t, j], v[window].T))
    if not (x.strict == (x.state == "cleared")).all():
        raise ValueError("High-price reference mismatch")
    x["close"] = c[t, j]
    x["high"] = hi[t, j]
    x["low"] = lo[t, j]
    return x


def follow(x, days, panels, lookup):
    # Never condition the original labels on next week's retest. Move the clock.
    _, lo, c, v = panels
    sub = x[x.strict & (x.week + 14 < len(days))].copy()
    t = sub.week.to_numpy() + 1
    j = sub.symbol.map(lookup).to_numpy()
    state = retest(sub.threshold.to_numpy(), lo[t, j], c[t, j], v[t - 1, j], v[t, j])
    path = c[t[:, None] + np.arange(14), j[:, None]] / c[t, j, None] - 1
    worst = path.min(axis=1)
    final = path[:, -1]
    return sub.assign(
        retest=state,
        day=days[t],
        week=t,
        ret4=path[:, 4],
        ret13=final,
        excess13=np.nan,
        worst13=worst,
        win20=np.where(np.isfinite(final), final >= 0.2 - EPS, np.nan),
        loss20=np.where(np.isfinite(worst), worst <= -0.2 + EPS, np.nan),
    )


def run(data, events, out):
    out.mkdir(exist_ok=True, parents=True)
    f = pd.read_parquet(events)
    f = f[f.keep_watch | f.keep_retry]
    names = sorted(f.symbol.unique())
    days, prices = quotes(data, names, include_volume=True)
    lookup = {s: i for i, s in enumerate(names)}
    x = decorate(f, days, prices, lookup)
    x.loc[(x.symbol == "000811.SZ") & (x.day == "2026-09-18")].to_csv(
        out / "case.csv", index=False
    )
    stats, tests = [], []
    for route, keep in [("retry", "keep_retry"), ("return_watch", "keep_watch")]:
        direct = x[x[keep] & x.mature]
        later = follow(direct, days, prices, lookup)
        for period, start, stop in WINDOWS:
            weeks = [w for w, d in enumerate(days[:-13]) if start <= int(d[:4]) <= stop]
            a = direct[direct.week.isin(weeks)]
            b = later[later.week.isin(weeks)]
            valid = a[a.valid_effort]
            groups = {name: g for name, g in a.groupby("state")}
            groups.update({"next_" + name: g for name, g in b.groupby("retest")})
            groups.update(
                {
                    "effort": valid[valid.effort],
                    "high_vol_strong": valid[valid.high_vol & ~valid.lower_half],
                    "lower_normal": valid[~valid.high_vol & valid.lower_half],
                }
            )
            for key, g in groups.items():
                stats.append(group_stats(g, route, period, key))
            for label, g, mask in [
                ("rejected_vs_inside", a[~a.strict], a.state == "rejected"),
                ("cleared_vs_inside", a[a.state != "rejected"], a.strict),
                ("effort_vs_high_vol_strong", valid[valid.high_vol], valid.lower_half),
                ("effort_vs_lower_normal", valid[valid.lower_half], valid.high_vol),
                ("dry_vs_other", b[b.retest.isin(["dry", "other"])], b.retest == "dry"),
                ("failed_vs_held", b[b.retest != "unknown"], b.retest == "failed"),
            ]:
                for row in compare(g, mask.reindex(g.index), weeks):
                    tests.append(
                        dict(route=route, period=period, contrast=label, **row)
                    )
    pd.DataFrame(stats).to_csv(out / "groups.csv", index=False)
    pd.DataFrame(tests).to_csv(out / "diff.csv", index=False)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("data", "events", "out"):
        p.add_argument(key, type=Path)
    run(**vars(p.parse_args()))
