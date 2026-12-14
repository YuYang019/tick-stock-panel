"""First weekly support loss. Measure outcomes starting only after the next close."""

import argparse
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from examples.weekly_desk.backend import extension as desk
from examples.weekly_desk.backend.risk import aligned_mean
from weekly_discovery_replay import prices


def inputs(data, end):
    weeks = desk.calendar(data, end, count=10000)
    days = [w[-1][0] for w in weeks]
    keys = [d.strftime("%Y%m%d") for d in days]
    parts = {k[:6]: k for k in keys}
    paths = [desk.archive_paths(data, day) for day in parts.values()]
    if not all(paths):
        raise ValueError("Missing P0 archive")
    desk.check_dates(data, paths[-1], weeks, end)
    status = (
        pl.scan_parquet([p[0] for p in paths], extra_columns="ignore")
        .filter(pl.col("trade_date").is_in(keys))
        .select(
            "trade_date",
            pl.col("ts_code").alias("symbol"),
            # Match dated_membership: unknown listing status is not eligible.
            eligible=(pl.col("listed") & ~pl.col("is_st")).fill_null(False),
        )
        .collect()
    )
    symbols = status.select("symbol").unique().sort("symbol")
    indexed = status.join(symbols.with_row_index("j"), on="symbol").join(
        pl.DataFrame({"trade_date": keys}).with_row_index("i"), on="trade_date"
    )
    if indexed.n_unique(["i", "j"]) != len(indexed) or indexed["eligible"].null_count():
        raise ValueError("Ambiguous eligibility")
    eligible = np.zeros((len(weeks), len(symbols)), bool)
    eligible[indexed["i"].to_numpy(), indexed["j"].to_numpy()] = indexed[
        "eligible"
    ].to_numpy()
    if not eligible.any(axis=1).all():
        raise ValueError("Missing historical pool")
    return days, symbols["symbol"].to_list(), eligible, prices(weeks, symbols)


def signals(days, eligible, arrays):
    # Each RPS denominator is the actual eligible cross section, not today's pool.
    trend = np.zeros_like(eligible)
    reclaim = np.zeros_like(eligible)
    for i in range(48, len(days)):
        if days[i] < date(2017, 12, 29):
            continue
        cols = eligible[i]
        with np.errstate(invalid="ignore", divide="ignore"):
            rows = desk.indicators(
                *[np.ascontiguousarray(a[max(0, i - 49) : i + 1, cols]) for a in arrays]
            )
        trend[i, cols] = rows["trend"]
        reclaim[i, cols] = rows["reclaim"] & ~rows["repeated"]
    return {"trend": trend, "reclaim": reclaim}


def episodes(close, line, signal):
    """One active observation per symbol; no new observation while outcomes overlap."""
    start = np.full(close.shape[1], -1)
    blocked = np.full_like(start, -1)
    awaiting = np.zeros_like(start, dtype=bool)
    events = []
    lost = accepted = 0
    for t, (price, level, hit) in enumerate(zip(close, line, signal, strict=True)):
        known = np.isfinite(price) & np.isfinite(level)
        # A round-off difference in a rolling sum must not turn a tie into a breach.
        below = price < level * (1 - 1e-12)
        missing = (start >= 0) & ~known
        lost += int(missing.sum())
        start[missing] = -1
        decision = awaiting & known
        for j in np.flatnonzero(decision):
            events.append((j, start[j], t, ~below[j]))
        start[decision] = -1
        blocked[decision] = t + 13
        awaiting = (start >= 0) & below
        admit = hit & known & ~below & (start < 0) & (t > blocked)
        start[admit] = t
        accepted += int(admit.sum())
    audit = dict(
        signals=int(signal.sum()),
        accepted=accepted,
        lost=lost,
        awaiting=int(awaiting.sum()),
        unbroken=int(((start >= 0) & ~awaiting).sum()),
        decisions=len(events),
    )
    return pd.DataFrame(events, columns=["j", "start", "t", "recovered"]), audit


def grade(events, close, eligible, days, symbols):
    """Append labels after every decision has been frozen. Censored is not a loss."""
    df = events.copy()
    t, j = df.t.to_numpy(), df.j.to_numpy()
    df["symbol"] = np.asarray(symbols)[j]
    df["entry"] = np.asarray(days)[df.start.to_numpy()]
    df["breach"] = np.asarray(days)[t - 1]
    df["decision"] = np.asarray(days)[t]
    df["wait_return"] = close[t, j] / close[t - 1, j] - 1
    for h in (4, 13):
        mature = t + h < len(days)
        df[f"mature{h}"] = mature
        at, idx = t[mature], j[mature]
        path = (
            close[at[:, None] + np.arange(1, h + 1), idx[:, None]]
            / close[at, idx, None]
            - 1
        )
        market = np.where(eligible[:-h], close[h:] / close[:-h] - 1, np.nan)
        benchmark = np.nanmedian(market, axis=1)
        worst = np.minimum(0.0, path.min(axis=1))
        df.loc[mature, f"ret{h}"] = path[:, -1]
        df.loc[mature, f"excess{h}"] = path[:, -1] - benchmark[at]
        df.loc[mature, f"worst{h}"] = worst
        df.loc[mature, f"drop{h}"] = np.where(
            np.isfinite(worst), worst + 1 <= 0.9, np.nan
        )
    return df


def block_range(gaps):
    """Resample whole 13-week blocks, retaining gaps in the exchange calendar."""
    if len(gaps) < 13:
        return np.nan, np.nan
    values = gaps.reindex(range(gaps.index.min(), gaps.index.max() + 1)).to_numpy()
    n = len(values)
    rng = np.random.default_rng(23)
    starts = rng.integers(0, n, size=(2000, (n + 12) // 13))
    idx = (starts[:, :, None] + np.arange(13)).reshape(len(starts), -1)[:, :n]
    samples = values[idx % n]
    valid = np.isfinite(samples).any(axis=1)
    return np.quantile(np.nanmean(samples[valid], axis=1), [0.025, 0.975])


def paired(df, h):
    """Mean of within-week median-return differences. A busy week is one week."""
    weekly = (
        df.groupby(["t", "recovered"])
        .agg(ret=(f"ret{h}", "median"), drop=(f"drop{h}", "mean"))
        .unstack()
    )
    out = {}
    for field in ("ret", "drop"):
        both = weekly[field].reindex(columns=[False, True]).dropna()
        gaps = both[True] - both[False]
        out["weeks" if field == "ret" else "drop_weeks"] = len(gaps)
        out[field + "_gap"] = gaps.mean()
        out[field + "_positive"] = (gaps > 0).mean()
        out[field + "_lo"], out[field + "_hi"] = block_range(gaps)
    return out


def summaries(events):
    year = pd.to_datetime(events.decision).dt.year
    overall, matched = [], []
    for period, start, end in [
        ("all", 2018, 2026),
        ("2018-20", 2018, 2020),
        ("2021-23", 2021, 2023),
        ("2024-26", 2024, 2026),
    ]:
        for route, group in events[year.between(start, end)].groupby("route"):
            for h in (4, 13):
                keys = dict(route=route, period=period, h=h)
                matched.append(dict(**keys, **paired(group, h)))
                for recovered, part in group.groupby("recovered"):
                    r, w = part[f"ret{h}"], part[f"worst{h}"]
                    overall.append(
                        dict(
                            **keys,
                            recovered=recovered,
                            n=len(part),
                            symbols=part.symbol.nunique(),
                            weeks=part.t.nunique(),
                            mature=part[f"mature{h}"].sum(),
                            valid=r.count(),
                            paths=w.count(),
                            wait_median=part.wait_return.median(),
                            median=r.median(),
                            excess=part[f"excess{h}"].median(),
                            p10=r.quantile(0.10),
                            worst_median=w.median(),
                            drop=part[f"drop{h}"].mean(),
                        )
                    )
    return pd.DataFrame(overall), pd.DataFrame(matched)


def run(data, out):
    days, symbols, eligible, arrays = inputs(data, date(2026, 12, 11))
    close = arrays[0]
    candidates = signals(days, eligible, arrays)
    events, counts = [], []
    for route, n in (("trend", 10), ("reclaim", 24)):
        line = aligned_mean(close, n)
        sample, audit = episodes(close, line, candidates[route])
        t, j = sample.t.to_numpy(), sample.j.to_numpy()
        sample["breach_close"], sample["breach_line"] = close[t - 1, j], line[t - 1, j]
        sample["decision_close"], sample["decision_line"] = close[t, j], line[t, j]
        counts.append(dict(route=route, **audit))
        events.append(grade(sample, close, eligible, days, symbols).assign(route=route))
    all_events = pd.concat(events, ignore_index=True)
    overall, matched = summaries(all_events)
    out.mkdir(parents=True, exist_ok=True)
    pl.from_pandas(all_events).write_parquet(out / "events.parquet")
    pd.DataFrame(counts).to_csv(out / "counts.csv", index=False)
    overall.to_csv(out / "summary.csv", index=False)
    matched.to_csv(out / "paired.csv", index=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    run(args.data, args.out)
