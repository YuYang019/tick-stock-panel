"""Replay the frozen weekly intersection lists against two price barriers."""

import argparse
from datetime import date
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
import pandas as pd

from examples.weekly_desk.backend import extension as desk
from examples.weekly_desk.backend.rotation import EPS
from weekly_break_study import inputs
from weekly_rotation_lead import WINDOWS


def read_picks(directory):
    """The outcome fields of the original study are never loaded."""
    picks = pd.read_csv(
        directory / "picks.csv", usecols=["day", "method", "symbol", "rank"]
    )
    x = picks[picks.method == "both"].sort_values(["day", "rank"])
    schedule = pd.read_csv(
        directory / "weekly.csv", usecols=["day", "mature", "budget"]
    )
    budget = schedule.loc[schedule.mature].set_index("day").budget
    groups = x.groupby("day")
    if (
        x.empty
        or x.duplicated(["day", "symbol"]).any()
        or not budget.index.is_unique
        or not x.day.isin(budget.index).all()
        or not budget.between(0, 10).all()
        or not x["rank"].eq(groups.cumcount() + 1).all()
        or not groups.size().reindex(budget.index, fill_value=0).eq(budget).all()
    ):
        raise ValueError("Original weekly reading budget changed")
    return x[["day", "rank", "symbol"]]


def first_hit(close, levels, rolling):
    """Offsets 0:4 predate selection, 4 is selection, 5:9 are the four tests."""
    for delay in range(1, 5):
        k = 4 + delay
        start = delay if rolling else 0
        old = levels[start : start + 4]
        if (
            k >= len(close)
            or len(old) != 4
            or not np.all(np.isfinite(old) & (old > 0))
            or not np.isfinite(close[k])
            or close[k] <= 0
        ):
            return None, np.nan
        barrier = old.max()
        if close[k] > barrier * (1 + EPS):
            return delay, barrier
    return 0, np.nan


def false_break(prices, barrier):
    """Require a complete four-week path and hold the hit-week barrier constant."""
    if len(prices) != 4 or not np.isfinite(prices).all():
        return np.nan, np.nan
    below = prices <= barrier * (1 + EPS)
    return float(below.any()), float(below[-1])


def forward(close, start, benchmark):
    """Only grade returns after the starting close. Path gaps censor downside."""
    ret = worst = drop = np.nan
    if start is not None and start + 13 < len(close) and np.isfinite(close[start]):
        path = close[start + 1 : start + 14] / close[start] - 1
        ret = path[-1]
        if np.isfinite(path).all():
            worst = min(path.min(), 0)
            drop = float(worst <= -0.1 + EPS)
    return dict(ret=ret, excess=ret - benchmark, worst=worst, drop=drop)


def compare(close, high, rolling, market):
    """Freeze both hits first. The day-4 group is used only with day-4 outcomes."""
    hits = [first_hit(close, series, rolling) for series in (close, high)]
    a, b = [r[0] for r in hits]
    if b and (not a or a > b):
        raise ValueError("An intraday high cannot lie below its closing barrier")
    group = (
        "unknown"
        if None in (a, b)
        else "strict"
        if b
        else "close_only"
        if a
        else "none"
    )
    decision = {
        f"decision_{k}": v
        for k, v in forward(close, 8, market[8] if len(market) > 8 else np.nan).items()
    }
    rows = []
    for basis, (delay, threshold) in zip(("close", "high"), hits, strict=True):
        t = 4 + delay if delay else None
        record = dict(
            basis=basis,
            delay=delay,
            barrier=threshold,
            entry=close[t] if t else np.nan,
            mature=len(close) >= 22,
            group=group,
            **decision,
        )
        record.update(forward(close, t, market[t] if t else np.nan))
        # This classification is fixed on the FIRST close signal. Never sort
        # early entries by whether they will clear a second barrier later.
        record["at_first"] = None
        if basis == "close" and t:
            start = delay if rolling else 0
            gate = high[start : start + 4].max()
            if np.isfinite(gate):
                record["at_first"] = (
                    "cleared" if close[t] > gate * (1 + EPS) else "under"
                )
        record["false4"], record["below4"] = (
            false_break(close[t + 1 : t + 5], threshold) if t else (np.nan, np.nan)
        )
        record["premium"] = record["wait"] = record["equal_end_delta"] = np.nan
        if basis == "high" and b:
            record["wait"] = b - a
            record["premium"] = close[t] / close[4 + a] - 1
            end = 4 + a + 13
            if end < len(close):
                record["equal_end_delta"] = (
                    close[end] / close[t] - close[end] / close[4 + a]
                )
        rows.append(record)
    return rows


def replay(data, directory, end):
    if end.weekday() != 4 or end > desk.complete_friday():
        raise ValueError("Choose the Friday of a completed week")
    x = read_picks(directory)
    days, symbols, eligible, (close, high, _, _) = inputs(data, end)
    times = {d.isoformat(): i for i, d in enumerate(days)}
    names = {s: i for i, s in enumerate(symbols)}
    benchmark = np.full(len(days), np.nan)
    benchmark[:-13] = np.nanmedian(
        np.where(eligible[:-13], close[13:] / close[:-13] - 1, np.nan), axis=1
    )
    result = []
    next_free = {}
    for day, rank, symbol in x.itertuples(index=False):
        if day > days[-1].isoformat():
            continue
        i, j = times[day], names[symbol]
        # Separate sensitivity sample: suppress repeats for 17 weeks before
        # looking at either barrier or any subsequent outcomes.
        spaced = i >= next_free.get(symbol, 0)
        if spaced:
            next_free[symbol] = i + 18
        w = slice(i - 4, i + 18)
        c, h = close[w, j], high[w, j]
        if (
            not eligible[i, j]
            or not np.isfinite(c[:5]).all()
            or c[4] > c[:4].max() * (1 + EPS)
        ):
            raise ValueError(f"Original sample mismatch {day} {symbol}")
        for mode in ("fixed", "rolling"):
            for fields in compare(c, h, mode == "rolling", benchmark[w]):
                delay = fields["delay"]
                hit = days[i + delay].isoformat() if delay else None
                result.append(
                    dict(
                        day=day,
                        rank=rank,
                        symbol=symbol,
                        mode=mode,
                        hit=hit,
                        decision=days[i + 4].isoformat() if i + 4 < len(days) else None,
                        spaced=spaced,
                        original_close=c[:4].max(),
                        original_high=h[:4].max(),
                        **fields,
                    )
                )
    if not result:
        raise ValueError("No observations at this cutoff")
    return pd.DataFrame(result), days


def stats(x, prefix=""):
    ret = x[prefix + "ret"].dropna()
    result = dict(
        n=len(x),
        valid=len(ret),
        ret=ret.mean(),
        median=ret.median(),
        p10=ret.quantile(0.1),
        excess=x[prefix + "excess"].mean(),
        paths=x[prefix + "worst"].count(),
        worst=x[prefix + "worst"].mean(),
        drop=x[prefix + "drop"].mean(),
    )
    if not prefix:
        result.update(
            median_cushion=(x.entry / x.barrier - 1).median(),
            false_valid=x.false4.count(),
            false4=x.false4.mean(),
            below4=x.below4.mean(),
            stable4=int((x.false4 == 0).sum()),
        )
    return result


def contrasts(left, right, time, dates, prefix=""):
    """Compare on the exact same evaluation weeks, equally weighted by week."""
    metrics = ["ret", "excess", "worst", "drop"]
    if not prefix:
        metrics += ["false4", "below4"]
    fields = [prefix + k for k in metrics]
    delta = (
        left.groupby(time)[fields].mean() - right.groupby(time)[fields].mean()
    ).reindex(dates)
    n = len(delta)
    if n < 17:
        return
    starts = np.random.default_rng(2401).integers(0, n, size=(3000, (n + 16) // 17))
    indexes = ((starts[:, :, None] + np.arange(17)) % n).reshape(len(starts), -1)[:, :n]
    for field, metric in zip(fields, metrics, strict=True):
        series = delta[field].to_numpy()
        samples = series[indexes]
        valid = np.isfinite(samples).any(axis=1)
        if valid.any():
            low, high = np.quantile(np.nanmean(samples[valid], axis=1), [0.025, 0.975])
            yield dict(
                metric=metric,
                weeks=int(np.isfinite(series).sum()),
                diff=np.nanmean(series),
                low=low,
                high=high,
            )


def summaries(events, days, out):
    """Keep the same 17-week maturity cutoff for every rule."""
    rows_out, costs, paired = [], [], []
    for period, lo, hi in [*WINDOWS, ("spaced", 2018, 2026)]:
        z = events[events.mature & events.day.str[:4].astype(int).between(lo, hi)]
        if period == "spaced":
            z = z[z.spaced]
        if z.empty:
            continue
        for mode, rows in z.groupby("mode"):
            base = dict(period=period, mode=mode)
            clear = rows[(rows.basis == "high") & (rows.delay > 0)]
            later = clear[clear.wait > 0]
            costs.append(
                dict(
                    **base,
                    strict=len(clear),
                    same=int((clear.wait == 0).sum()),
                    later=len(later),
                    wait=later.wait.mean(),
                    median_premium=later.premium.median(),
                    mean_premium=later.premium.mean(),
                    at_higher_price=(later.premium > 0).mean(),
                    valid_end=later.equal_end_delta.count(),
                    median_equal_end_delta=later.equal_end_delta.median(),
                )
            )
            for label, by, values, clock, prefix in [
                ("entry", "basis", ("high", "close"), "hit", ""),
                ("first", "at_first", ("cleared", "under"), "hit", ""),
                (
                    "decision",
                    "group",
                    ("strict", "close_only", "none"),
                    "decision",
                    "decision_",
                ),
            ]:
                selected = (
                    rows[rows.delay > 0]
                    if label != "decision"
                    else rows[rows.basis == "high"]
                )
                groups = [selected[selected[by] == k] for k in values]
                for name, g in zip(values, groups, strict=True):
                    info = {}
                    if label == "entry":
                        original = rows[rows.basis == name]
                        info = dict(
                            total=len(original),
                            known=original.delay.count(),
                            hit_rate=len(g) / original.delay.count()
                            if original.delay.count()
                            else np.nan,
                        )
                    rows_out.append(
                        dict(
                            **base, clock=label, group=name, **info, **stats(g, prefix)
                        )
                    )
                if period == "all":
                    dates = [
                        d.isoformat()
                        for d in days
                        if z.day.min() <= d.isoformat() <= z.decision.max()
                    ]
                    for r in contrasts(groups[0], groups[1], clock, dates, prefix):
                        paired.append(
                            dict(
                                **base,
                                clock=label,
                                first=values[0],
                                control=values[1],
                                **r,
                            )
                        )
    for name, table in [("summary", rows_out), ("waiting", costs), ("paired", paired)]:
        pd.DataFrame(table).to_csv(out / (name + ".csv"), index=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--end", type=date.fromisoformat, default=date(2026, 12, 11))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    events, days = replay(args.data, args.directory, args.end)
    events.to_csv(
        args.output / "events.csv.gz",
        index=False,
        compression={"method": "gzip", "mtime": 0},
    )
    summaries(events, days, args.output)
    files = [
        args.directory / "picks.csv",
        args.directory / "weekly.csv",
        args.data / "research/p0/current.json",
    ]
    params = dict(
        start=str(days[0]),
        end=str(days[-1]),
        weeks=len(days),
        sha256={p.name: sha256(p.read_bytes()).hexdigest() for p in files},
    )
    (args.output / "inputs.json").write_text(json.dumps(params, indent=2) + "\n")
    print(len(events), len(days), days[-18])


if __name__ == "__main__":
    main()
