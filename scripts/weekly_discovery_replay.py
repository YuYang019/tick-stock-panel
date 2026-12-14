"""Compare weekly industry discovery lists. This is a ranking study, not a portfolio."""

import argparse
import json
import re
from collections import deque
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from examples.weekly_desk.backend import extension as desk


METHODS = ("board", "rps", "first")
OFFSETS = np.arange(-17, 14)  # 13 weeks either way, plus four prior highs.


def prices(weeks, symbols):
    arrays = [np.empty((len(weeks), len(symbols))) for _ in range(4)]
    for pos in range(0, len(weeks), 20):
        batch = weeks[pos : pos + 20]
        for out, x in zip(arrays, desk.price_arrays(batch, symbols), strict=True):
            out[pos : pos + len(batch)] = x
    return arrays


def industry_table(pool, arrays):
    """Compute today's features strictly from the current eligible pool."""
    frame = desk.rows_frame(pool, arrays).with_columns(
        reclaim=pl.col("reclaim") & ~pl.col("repeated"),
    )
    median = frame["r13"].median()
    if median is None:
        raise ValueError("No valid market returns")
    groups = (
        frame.drop_nulls(["l3_code", "l3_name"])
        .group_by("l3_code")
        .agg(
            pl.col("l3_name").first(),
            pl.len().alias("size"),
            pl.col("trend", "reclaim").sum(),
            pl.col("r13").count().alias("valid"),
            pl.col("r13").median(),
        )
        .sort("l3_code")
    )
    diagnostics = dict(
        members=len(pool),
        missing_industry=len(frame) - groups["size"].sum(),
        missing_close=frame["close"].null_count(),
        valid_r13=int(frame["r13"].count()),
        trend=int(frame["trend"].sum()),
        reclaim=int(frame["reclaim"].sum()),
        market_r13=median,
        stage="up" if median > 0.05 else "down" if median < -0.05 else "range",
    )
    return groups, diagnostics


def lists(groups, prior):
    """Use every qualifying route in prior weeks, even outside the reading budget."""
    concentrated = []
    momentum = []
    for row in groups.iter_rows(named=True):
        code, size = row["l3_code"], row["size"]
        if size >= 3 and row["valid"] * 5 >= 4 * size:
            momentum.append((-row["r13"], code))
        for route in ("reclaim", "trend"):
            hits = row[route]
            if hits >= 3 and hits * 4 >= size:
                concentrated.append((-hits / size, -hits, code, route))
    seen = set().union(*prior)
    choices = {
        "board": {},
        "first": {},
        "rps": dict.fromkeys([c for _, c in sorted(momentum)[:3]], "rps"),
    }
    for _, _, code, route in sorted(concentrated):
        for method in ("board", "first"):
            if method == "first" and (code, route) in seen:
                continue
            if len(choices[method]) < 3:
                choices[method].setdefault(code, route)
    return choices, {(code, route) for _, _, code, route in concentrated}


def lead_weeks(curve):
    """Positive if discovery precedes the nearest four-week breakout. Ties go earlier."""
    windows = np.lib.stride_tricks.sliding_window_view(curve, 5, axis=1)
    hit = windows[:, :, -1] > windows[:, :, :-1].max(axis=2)
    offsets = OFFSETS[4:]
    nearest = np.where(hit, np.abs(offsets), np.inf).argmin(axis=1)
    return np.where(hit.any(axis=1), offsets[nearest], np.nan)


def outcomes(pool, groups, close, i, delisted):
    """Future data is used here only, after freezing all three lists."""
    j = pool["j"].to_numpy()
    # Normalise each member to its own signal-week price. Never change constituents.
    rel = close[i + OFFSETS[:, None], j] / close[i, j] - 1
    market = np.nanmedian(rel, axis=1)
    cols = [f"h{k}" for k in OFFSETS]
    data = pool.select("l3_code").with_columns(
        *[
            pl.Series(col, x, nan_to_null=True)
            for col, x in zip(cols, rel, strict=True)
        ],
        delisted=pl.Series(delisted[j]),
    )
    grouped = (
        data.drop_nulls("l3_code")
        .group_by("l3_code")
        .agg(
            pl.col(cols).median(),
            pl.col(cols).count().name.suffix("_n"),
            pl.col("delisted").sum(),
        )
        .sort("l3_code")
    )
    assert groups["l3_code"].equals(grouped["l3_code"])
    size = groups["size"].to_numpy()
    curve = grouped.select(cols).to_numpy().copy()
    coverage = grouped.select([col + "_n" for col in cols]).to_numpy()
    curve[(coverage * 5 < size[:, None] * 4) | (size[:, None] < 3)] = np.nan
    future = curve[:, -13:]
    excess = future - market[-13:]
    stand = (excess[:, 3] > 0) & ((excess[:, :4] > 0).sum(axis=1) >= 3)
    valid = np.isfinite(excess[:, -1])
    # Sorted code order breaks exact ties at the boundary.
    rank = np.argsort(np.argsort(-excess[:, -1], kind="stable"), kind="stable") + 1
    target = valid & (rank <= (valid.sum() + 4) // 5)
    label = pd.DataFrame(
        dict(
            return13=future[:, -1],
            excess13=excess[:, -1],
            worst13=excess.min(axis=1),
            stand4=np.where(np.isfinite(excess[:, :4]).all(axis=1), stand, np.nan),
            rank13=np.where(valid, rank, np.nan),
            hit=np.where(valid, target, np.nan),
            lead=lead_weeks(curve),
            delisted=grouped["delisted"].to_numpy(),
            coverage13=coverage[:, -1] / size,
        )
    )
    diag = dict(
        industries=len(size),
        small=int((size < 3).sum()),
        eligible=int(valid.sum()),
        targets=int(target.sum()),
        missing13=int((~np.isfinite(rel[-1])).sum()),
        delisted=int(delisted[j].sum()),
        market_fwd13=market[-1],
    )
    return label, diag


def replay(data, start, end):
    if start > end or end > desk.complete_friday():
        raise ValueError("Expected a range ending on a completed trading week")
    if end.weekday() != 4:
        raise ValueError("Supply the Friday of the last completed week")
    weeks = desk.calendar(data, end, count=10000)
    days = [w[-1][0] for w in weeks]
    keys = [d.strftime("%Y%m%d") for d in days]
    paths = desk.archive_paths(data, keys[-1])
    if not paths:
        raise ValueError("Historical P0 data required")
    desk.check_dates(data, paths, weeks, end)
    root = data / "research/p0"
    manifest = json.loads((root / "current.json").read_bytes())
    history = pl.concat([pl.read_parquet(p) for p in paths[1:]], how="vertical_relaxed")
    history = history.with_columns(
        l3_code=pl.when(pl.col("l3_name").is_not_null()).then(pl.col("l3_code"))
    )
    months = {}
    for key in keys:
        if key[:6] not in months:
            paths = desk.archive_paths(data, key)
            if not paths:
                raise ValueError(f"Missing P0 history for {key}")
            months[key[:6]] = paths[0]
    status = pl.scan_parquet(
        list(months.values()), schema={"ts_code": pl.String}, extra_columns="ignore"
    )
    symbols = (
        status.select(pl.col("ts_code").alias("symbol"))
        .unique()
        .sort("symbol")
        .collect()
    )
    digest = manifest["files"]["stock_basic/D"]["sha256"]
    if not re.fullmatch("[0-9a-f]{64}", digest):
        raise ValueError("Invalid stock_basic key")
    exits = pl.read_parquet(root / "objects" / (digest + ".parquet"))
    delist_days = (
        symbols.join(
            exits, left_on="symbol", right_on="ts_code", how="left", validate="1:1"
        )["delist_date"]
        .fill_null("99999999")
        .to_numpy()
    )
    tape = prices(weeks, symbols)
    symbols = symbols.with_row_index("j")
    monthly = None
    prior = deque(maxlen=4)
    recommended = {m: deque(maxlen=4) for m in METHODS}
    weekly, picks, winners = [], [], []
    # Forty-nine bars are needed for repeated, four more for the first concentration.
    for i in range(48, len(weeks)):
        month = keys[i][:6]
        if month != monthly:
            info = pl.read_parquet(months[month])
            monthly = month
        pool = (
            desk.dated_membership(info, history, keys[i])
            .join(symbols, on="symbol", validate="1:1")
            .sort("symbol")
        )
        j = pool["j"].to_numpy()
        groups, diag = industry_table(
            pool, [a[max(0, i - 49) : i + 1, j] for a in tape]
        )
        choices, active = lists(groups, prior)
        prior.append(active)
        first = {
            m: set(rows) - set().union(*recommended[m]) for m, rows in choices.items()
        }
        for m, rows in choices.items():
            recommended[m].append(set(rows))
        if i < 52 or days[i] < start:
            continue
        mature = i + 13 < len(weeks)
        day = days[i].isoformat()
        frame = pd.DataFrame(groups.to_dict(as_series=False))
        if mature:
            exits_in_window = (delist_days > keys[i]) & (delist_days <= keys[i + 13])
            labels, details = outcomes(pool, groups, tape[0], i, exits_in_window)
            diag.update(details)
            frame = pd.concat([frame, labels], axis=1)
            hits = frame.loc[
                frame.hit == 1, ["l3_code", "l3_name", "rank13", "excess13"]
            ].copy()
            hits["day"] = day
            for m in METHODS:
                hits[m] = hits.l3_code.isin(choices[m])
            winners.append(hits)
        weekly.append(
            dict(
                day=day, mature=mature, **diag, **{m: len(choices[m]) for m in METHODS}
            )
        )
        chosen = set().union(*choices.values())
        lookup = (
            frame[frame.l3_code.isin(chosen)]
            .set_index("l3_code")
            .to_dict(orient="index")
        )
        for method, rows in choices.items():
            for pos, (code, route) in enumerate(rows.items(), 1):
                picks.append(
                    dict(
                        day=day,
                        method=method,
                        position=pos,
                        l3_code=code,
                        route=route,
                        initial=code in first[method],
                        **lookup[code],
                    )
                )
    if not winners:
        raise ValueError("Insufficient history for a mature signal")
    return (
        pd.DataFrame(weekly),
        pd.DataFrame(picks),
        pd.concat(winners, ignore_index=True),
    )


def report(weekly, picks):
    """Use identical mature calendar weeks, including weeks with no recommendation."""
    base = weekly[weekly.mature].copy()
    base["year"] = base.day.str[:4]
    rows = []
    periods = [("all", "all", base)]
    for by in ("year", "stage"):
        periods.extend((by, key, g) for key, g in base.groupby(by))
    for kind, period, w in periods:
        for m in METHODS:
            p = picks[(picks.method == m) & picks.day.isin(w.day)]
            leads = p.loc[p.initial, "lead"].dropna()
            hits = int(p.hit.sum())
            opportunities = int(w.targets.sum())
            rows.append(
                dict(
                    group=kind,
                    period=period,
                    method=m,
                    weeks=len(w),
                    picks=len(p),
                    per_week=len(p) / len(w),
                    empty=(w[m] == 0).mean(),
                    usable=int(p.hit.count()),
                    missing=int(p.hit.isna().sum()),
                    hits=hits,
                    hit_rate=p.hit.mean(),
                    targets=opportunities,
                    coverage=hits / opportunities if opportunities else np.nan,
                    hits_per_slot=hits / (3 * len(w)),
                    stand_n=int(p.stand4.count()),
                    stand4=p.stand4.mean(),
                    mean_excess13=p.excess13.mean(),
                    median_excess13=p.excess13.median(),
                    negative13=(p.excess13.dropna() < 0).mean(),
                    worst_n=int(p.worst13.count()),
                    median_worst=p.worst13.median(),
                    p10_worst=p.worst13.quantile(0.1),
                    initial=int(p.initial.sum()),
                    timed=len(leads),
                    median_lead=leads.median(),
                    early=(leads > 0).mean(),
                    same=(leads == 0).mean(),
                    late=(leads < 0).mean(),
                )
            )
    return pd.DataFrame(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--start", type=date.fromisoformat, default=date(2017, 12, 29))
    parser.add_argument("--end", type=date.fromisoformat, default=date(2026, 12, 11))
    args = parser.parse_args()
    w, p, t = replay(args.data, args.start, args.end)
    summary = report(w, p)
    args.out.mkdir(exist_ok=True, parents=True)
    for name, frame in [
        ("weekly", w),
        ("picks", p),
        ("targets", t),
        ("summary", summary),
    ]:
        frame.to_csv(args.out / (name + ".csv"), index=False)
    print(summary[summary.group == "all"].round(5).to_string(index=False))


if __name__ == "__main__":
    main()
