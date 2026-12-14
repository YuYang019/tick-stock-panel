"""Point-in-time tests of post-run selling risk in weekly retry signals."""

import argparse
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

from examples.weekly_desk.backend import extension as desk
from weekly_break_study import inputs
from weekly_rotation_lead import WINDOWS
from weekly_lead_audit import block_interval

EPS = 1e-12


def phase(close, high, volume):
    """Exactly 26 prior market weeks and one signal week. No future pivots."""
    if len(close) != 27 or high.shape != close.shape or volume.shape != close.shape:
        raise ValueError("Expected aligned 27-week panels")
    valid = np.isfinite(close).all(axis=0) & np.isfinite(high).all(axis=0)
    peak = 25 - high[-2::-1].argmax(axis=0)
    base = np.where(np.arange(26)[:, None] < peak, close[:-1], np.inf).min(axis=0)
    runup = np.where(valid & (peak > 0), high[:-1].max(axis=0) / base - 1, np.nan)
    run = runup >= 1 - EPS
    last_high = high[-5:-1].max(axis=0)
    lower = (high[-14:-5].max(axis=0) > last_high * (1 + EPS)) & (
        last_high > high[-1] * (1 + EPS)
    )
    top = np.argsort(close[:-1], axis=0, kind="stable")[-4:]
    topvol = np.take_along_axis(volume[:-1], top, axis=0).mean(axis=0)
    rest = (volume[:-1].sum(axis=0) - 4 * topvol) / 22
    vol_valid = np.isfinite(volume).all(axis=0)
    heavy = vol_valid & (topvol > rest) & (volume[-1] < topvol)
    weak_ma = close[-10:].mean(axis=0) < close[-14:-4].mean(axis=0) * (1 - EPS)
    weekly = close[-13:] / close[-14:-1] - 1
    return dict(
        runup=runup,
        run=run,
        lower=lower,
        risk=lower & run,
        heavy=heavy,
        vol_valid=vol_valid,
        weak_ma=weak_ma,
        strict=close[-1] > last_high * (1 + EPS),
        sigma=weekly.std(axis=0, ddof=1),
        gap=last_high / close[-1] - 1,
    )


def cooldown(events, eligible):
    last = {}
    keep = np.zeros(len(events), bool)
    for k, (w, sym) in enumerate(zip(events.week, events.symbol, strict=True)):
        if eligible[k] and w - last.get(sym, -100) > 13:
            keep[k] = True
            last[sym] = w
    return keep


def detect(days, symbols, eligible, arrays, route="retry"):
    frames = []
    names = np.asarray(symbols)
    for t, day in enumerate(days):
        if t < 48 or day.year < 2018:
            continue
        cols = np.flatnonzero(eligible[t])
        quotes = [np.ascontiguousarray(a[max(0, t - 49) : t + 1, cols]) for a in arrays]
        with np.errstate(invalid="ignore", divide="ignore"):
            raw = desk.indicators(*quotes)
        use = raw[route]
        if route == "reclaim":
            use = use & ~raw["repeated"]
        if (raw["return_watch"] & ~raw["retry"]).any():
            raise ValueError("Additional non-retry return signals")
        if not use.any():
            continue
        j = cols[use]
        facts = phase(*[a[-27:, use] for a in quotes[:3]])
        frames.append(
            pd.DataFrame(
                dict(
                    week=t,
                    day=str(day),
                    symbol=names[j],
                    j=j,
                    r13=raw["r13"][use],
                    return_watch=raw["return_watch"][use],
                    **facts,
                )
            )
        )
    df = pd.concat(frames, ignore_index=True)
    valid = df.runup.notna().to_numpy()
    df["keep_" + route] = cooldown(df, valid)
    if route == "retry":
        df["keep_watch"] = cooldown(df, valid & df.return_watch.to_numpy())
    return df


def outcomes(df, close, eligible, h):
    """Keep future labels separate. An incomplete path cannot certify the trough."""
    wk = df.week.to_numpy()
    end = wk + h < len(close)
    t = wk[end]
    j = df.j.to_numpy()[end]
    paths = close[t[:, None] + np.arange(h + 1), j[:, None]]
    returns = paths / paths[:, :1] - 1
    market = np.where(eligible[:-h], close[h:] / close[:-h] - 1, np.nan)
    med = np.nanmedian(market, axis=1)
    final = returns[:, -1]
    worst = returns.min(axis=1)
    out = {}

    def assign(label, values):
        x = np.full(len(df), np.nan)
        x[end] = values
        out[label] = x

    assign(f"ret{h}", final)
    if h == 13:
        assign("excess13", final - med[t])
        assign("worst13", worst)
        assign("loss20", np.where(np.isfinite(worst), worst <= -0.20 + EPS, np.nan))
        assign("win20", np.where(np.isfinite(final), final >= 0.20 - EPS, np.nan))
    return out


METRICS = ["ret4", "ret13", "excess13", "worst13", "loss20", "win20"]


def group_stats(sample, route, period, group):
    return dict(
        route=route,
        period=period,
        group=group,
        n=len(sample),
        dates=sample.day.nunique(),
        stocks=sample.symbol.nunique(),
        known=sample.ret13.count(),
        paths=sample.worst13.count(),
        winners=int(sample.win20.sum()),
        downs=int(sample.loss20.sum()),
        median=sample.ret13.median(),
        **sample[METRICS].mean().to_dict(),
    )


def compare(data, flag, weeks):
    """Pair within each week before resampling blocks; retain empty weeks."""
    rows = []
    yes = data.loc[flag].groupby("week")[METRICS].mean()
    no = data.loc[~flag].groupby("week")[METRICS].mean()
    gap = (yes - no).reindex(weeks)
    for metric in METRICS:
        valid = gap[metric].dropna().index
        if not len(valid):
            continue
        lo, hi = block_interval(gap[metric].to_numpy())
        rows.append(
            dict(
                metric=metric,
                weeks=len(valid),
                left=yes.loc[valid, metric].mean(),
                right=no.loc[valid, metric].mean(),
                delta=gap[metric].mean(),
                lo=lo,
                hi=hi,
            )
        )
    return rows


def summarize(samples, days, out):
    stats, contrasts = [], []
    for route, (full, keep) in samples.items():
        full = full.loc[full.runup.notna()].copy()
        # Use the entire same-day route, never later prices or later eligibility.
        full["vol_rank"] = full.groupby("week").sigma.rank(pct=True)
        data = full.loc[full[keep] & full.mature]
        for label, start, stop in WINDOWS:
            weeks = [i for i, d in enumerate(days[:-13]) if start <= d.year <= stop]
            if len(weeks) < 26:
                continue
            s = data[data.week.isin(weeks)]
            groups = {
                "all": s,
                "run": s[s.run],
                "no_run": s[~s.run],
                "risk": s[s.risk],
                "other": s[~s.risk],
                "run_other": s[s.run & ~s.lower],
                "lower_only": s[~s.run & s.lower],
                "neither": s[~s.run & ~s.lower],
                "strict": s[s.strict],
                "close_only": s[~s.strict],
                "all_four": s[s.risk & s.weak_ma & s.heavy],
            }
            for q in range(4):
                groups[f"vol{q + 1}"] = s[
                    (s.vol_rank > q / 4) & (s.vol_rank <= (q + 1) / 4)
                ]
            for name, sub in groups.items():
                if len(sub):
                    stats.append(group_stats(sub, route, label, name))
            liquid = s[s.vol_valid]
            for name, sub, mask in [
                ("risk", s, s.risk),
                ("run", s, s.run),
                ("lower", s, s.lower),
                ("lower_given_run", s[s.run], s.lower),
                ("weak_ma", s, s.weak_ma),
                ("heavy", liquid, liquid.heavy),
                ("heavy_given_risk", liquid[liquid.risk], liquid.heavy),
                ("strict", s, s.strict),
                ("vol4", s, s.vol_rank > 0.75),
            ]:
                for r in compare(sub, mask.reindex(sub.index), weeks):
                    contrasts.append(dict(route=route, period=label, feature=name, **r))
    pd.DataFrame(stats).to_csv(out / "summary.csv", index=False)
    pd.DataFrame(contrasts).to_csv(out / "contrasts.csv", index=False)


def run(data, out, end):
    out.mkdir(exist_ok=True, parents=True)
    days, syms, eligible, arrays = inputs(data, end)
    samples = {}
    for route in ["retry", "trend", "reclaim"]:
        df = detect(days, syms, eligible, arrays, route)
        df["mature"] = df.week + 13 < len(days)
        for h in (4, 13):
            df = df.assign(**outcomes(df, arrays[0], eligible, h))
        df = df.drop(columns="j")
        print(route, len(df), df.day.min(), df.day.max(), df.runup.isna().sum())
        samples[route] = (df, "keep_" + route)
        if route == "retry":
            df.to_parquet(out / "events.parquet", compression="zstd", index=False)
            samples["return_watch"] = (df[df.return_watch], "keep_watch")
            df[(df.symbol == "000811.SZ") & (df.day >= "2026")].to_csv(
                out / "ice.csv", index=False
            )
    summarize(samples, days, out)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--end", type=date.fromisoformat, default=date(2026, 12, 11))
    run(**vars(p.parse_args()))
