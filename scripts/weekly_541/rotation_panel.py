"""Reconstruct week-end industry evidence, then score subsequent paths separately.

Run from the repository root via python scripts/weekly_541/rotation_panel.py with root and backend on PYTHONPATH.
Use only the local archive, never fetch data or write under a data root.
"""

import argparse
import json
from datetime import date, timedelta
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import polars as pl

from examples.weekly_desk.backend import extension, line_industry, line_signals
from examples.weekly_desk.backend import guide_rotation as rotation


def _block(root, weeks):
    day = weeks[-1][-1][0]
    view = SimpleNamespace(
        root=root, day=day.isoformat(), cut=day + timedelta(days=4 - day.weekday())
    )
    _, _, values, _ = line_signals._inputs(
        view, max(1, len(weeks) - line_signals.WINDOW + 1)
    )
    axis, pools = line_signals._pools(view, weeks, 0, values)
    useful = [p.select("j", "l2_name", "circ_mv", "suspended") for p in pools]
    return axis["symbol"].to_list(), useful


def load(root, weeks):
    """Bound the peak footprint of the daily parquet scan. Axes have no selection role."""
    blocks = []
    for t in range(0, len(weeks), 60):
        blocks.append(_block(root, weeks[t : t + 60]))
        print(f"completed {min(len(weeks), t + 60)} / {len(weeks)} weeks", flush=True)
    names = sorted({k for block in blocks for k in block[0]})
    labels = sorted(
        {n for block in blocks for p in block[1] for n in p["l2_name"].unique() if n}
    )
    codes = {k: j for j, k in enumerate(names)}
    groups = {n: g for g, n in enumerate(labels)}
    close = np.full((len(weeks), len(names)), np.nan)
    weights = np.full_like(close, np.nan)
    amount = np.full_like(close, np.nan)
    tags = np.full(close.shape, -2, dtype=np.int32)
    paused = np.zeros(close.shape, dtype=bool)
    t = 0
    # A symbol may trade while temporarily outside the eligible pool. Never
    # truncate its price history at the IO boundary between two batches.
    axis = pl.DataFrame({"symbol": names})
    for symbols, pools in blocks:
        c, _, _, _, q = extension.price_arrays(
            weeks[t : t + len(pools)], axis, include_amount=True
        )
        mapped = np.array([codes[k] for k in symbols])
        close[t : t + len(pools)] = c
        amount[t : t + len(pools)] = q
        for p in pools:
            j = mapped[p["j"].to_numpy()]
            tags[t, j] = [groups.get(n, -1) for n in p["l2_name"]]
            weights[t, j] = p["circ_mv"].to_numpy()
            paused[t, j] = p["suspended"].fill_null(False).to_numpy()
            t += 1
    assert t == len(weeks)
    count = len(labels)
    returns = np.full((len(weeks), count), np.nan)
    for t in range(1, len(weeks)):
        returns[t] = line_industry.week_return(
            tags[t - 1], weights[t - 1], close[t - 1], close[t], count
        )
    close[paused] = np.nan
    board = rotation.panel(tags, close, amount, weights, [len(w) for w in weeks], count)
    return names, labels, board, returns


def fronts(returns, index):
    """Offline matrix equivalent of the existing early and lasting L2 definitions."""
    g13, r13, top13, known13 = line_industry._ranks(returns, index, 13)
    g26, r26, top26, known26 = line_industry._ranks(returns, index, 26)
    line = np.full(returns.shape, "待核", dtype=object)
    for t in range(line_industry.PRIOR, len(returns)):
        stable = known26[t - 3 : t + 1].all(0)
        early = top13[t] & (r13[t] <= 10) & (r26[t] > 10)
        lasting = top26[t] & (top26[t - 3 : t + 1].sum(0) >= 3) & stable
        line[t, known13[t] & np.isfinite(r26[t]) & stable] = "未入主线"
        line[t, early] = "提前观察"
        line[t, lasting] = "持续领先"
    return line, g13, g26


def snapshots(board, labels, returns, index, days):
    """Seal observed fields and trial flags before evaluating any outcome."""
    line, r13, r26 = fronts(returns, index)
    records = []
    for t in range(rotation.WINDOW - 1, len(days)):
        current = rotation.inspect(board, t)
        state = "过渡"
        avg = index[t - 39 : t + 1].mean()
        previous = index[t - 43 : t - 3].mean()
        if not np.isfinite([index[t], avg, previous]).all():
            state = "缺失"
        elif index[t] > avg > previous:
            state = "上行"
        elif index[t] < avg < previous:
            state = "下行"
        market26 = index[t] / index[t - 26] - 1
        history = (1 + returns[t - 25 : t + 1]).cumprod(axis=0)
        gap = history[-1] / history.max(axis=0) - 1
        vol = returns[t - 12 : t + 1].std(0)
        for i, r in current["rows"].items():
            r = dict(r)
            r.pop("samples")
            active = (
                r["width"] > 0.5 and r["up"] * 2 > r["valid"] and r["relative"] > 1e-12
            )
            dear = r["heat"] is not None and r["heat"] >= 0.9
            earlier = r["old_heat"] is not None and r["old_heat"] >= 0.9
            strong = (
                r26[t, i] >= 0.25 and r26[t, i] > market26 and gap[i] >= -0.1 - 1e-12
            )
            records.append(
                dict(
                    **r,
                    t=t,
                    sector=i,
                    day=days[t],
                    name=labels[i],
                    year=int(days[t][:4]),
                    mood=state,
                    market26=market26,
                    vol=vol[i],
                    gap=gap[i],
                    r13=r13[t, i],
                    r26=r26[t, i],
                    line=line[t, i],
                    broad=active,
                    loose=(
                        active and r["delta"] > 1e-12 and r["amount_change"] > 1e-12
                    ),
                    rise=(r["delta"] > 1e-12),
                    spread=r["stage"] == "扩散" and not r["caution"],
                    strong=strong,
                    at_peak=gap[i] >= -1e-12 and strong,
                    hot=dear,
                    recent_hot=dear or earlier,
                    shrinking=r["width"] <= r["old_width"] - 0.15 + 1e-12,
                    broken_pair=r["broken"] >= 2,
                    lag=r["delta"] > 1e-12 and r["relative"] <= 0,
                    drying=r["delta"] > 1e-12 and r["width"] < r["old_width"],
                    clump=r["concentration"] >= 0.50,
                    market_thin=current["liquidity"] == "收缩",
                    market_width=current["market_width"],
                    market_change=current["market_change"],
                    hot_thin=dear and current["liquidity"] == "收缩",
                )
            )
    return pd.DataFrame(records), line


def outcomes(df, line, returns, index):
    """The next 13 weekly closes, never this week's intraday high or a next-week signal."""
    t = df.t.to_numpy()
    s = df.sector.to_numpy()
    days = t[:, None] + np.arange(1, 14)
    complete = days[:, -1] < len(index)
    idx = np.minimum(days, len(index) - 1)
    path = (1 + returns[idx, s[:, None]]).cumprod(1)
    valid = complete & np.isfinite(path).all(1)
    bench = index[idx[:, -1]] / index[t]
    price = np.column_stack((np.ones(len(df)), path))
    declines = price / np.maximum.accumulate(price, axis=1) - 1
    local_high = path > 1 + 1e-12
    new_peak = local_high.any(axis=1)
    first = np.where(new_peak, local_high.argmax(axis=1) + 1, 14)
    fell = path <= 0.8 + 1e-12
    decline = np.where(fell.any(axis=1), fell.argmax(axis=1) + 1, 14) < first

    def metric(a, mask=valid):
        return np.where(mask, np.asarray(a, dtype=float), np.nan)

    marked = line[idx, s[:, None]]
    observed = marked != "待核"
    enters = (observed & (marked != "未入主线")).any(axis=1)
    df = df.assign(
        full=complete,
        winner=metric(path[:, -1] > np.maximum(1, bench), valid & np.isfinite(bench)),
        ret13=metric(path[:, -1] - 1),
        excess13=metric(path[:, -1] - bench),
        mdd13=metric(declines.min(1)),
        risk20=metric(declines.min(1) <= -0.20 + 1e-12),
        loss20=metric(fell.any(axis=1)),
        rise20=metric(path.max(1) >= 1.2 - 1e-12),
        top=metric(
            df.at_peak.to_numpy() & decline,
            valid & df[["gap", "r26", "market26"]].notna().all(axis=1).to_numpy(),
        ),
        entered13=metric(enters, complete & (enters | observed.all(1))),
        entered_clean13=metric(enters, complete & observed.all(1)),
    )
    ahead = (
        df.set_index(["t", "sector"])["width"]
        .reindex(pd.MultiIndex.from_arrays((t + 4, s)))
        .to_numpy()
    )
    df["wider4"] = metric(ahead > df.width.to_numpy(), np.isfinite(ahead))
    return df


def build(root, as_of):
    cut = as_of - timedelta(days=(as_of.weekday() - 4) % 7)
    weeks = extension.calendar(root, cut, count=100000)
    days = [w[-1][0].isoformat() for w in weeks]
    v = SimpleNamespace(root=root, cut=cut, day=days[-1])
    before = line_signals.revisions(v, len(weeks))
    stamp = sha256((root / "research/p0/current.json").read_bytes()).hexdigest()
    names, labels, board, returns = load(root, weeks)
    index = line_industry.benchmark(root, weeks)
    df, line = snapshots(board, labels, returns, index, days)
    if (
        before != line_signals.revisions(v, len(weeks))
        or stamp != sha256((root / "research/p0/current.json").read_bytes()).hexdigest()
    ):
        raise RuntimeError("行情或归档已经变化，整批重读")
    return outcomes(df, line, returns, index), {
        "version": rotation.VERSION,
        "p0_sha256": stamp,
        "sessions": sum(map(len, weeks)),
        "weeks": len(weeks),
        "start": weeks[0][0][0].isoformat(),
        "last": days[-1],
        "first_signal": days[rotation.WINDOW - 1],
        "last_label": days[-14],
        "symbols": len(names),
        "sectors": len(labels),
        "weekly_rows": len(df),
        "index_gaps": int(np.isnan(index).sum()),
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--as-of", type=date.fromisoformat, default=date(2026, 12, 25))
    args = p.parse_args()
    if args.output.resolve().is_relative_to(args.data.resolve()):
        p.error("输出目录应位于行情根目录之外")
    df, meta = build(args.data, args.as_of)
    args.output.mkdir(exist_ok=True, parents=True)
    df.to_csv(args.output / "panel.csv.gz", index=False)
    (args.output / "coverage.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(meta, flush=True)


if __name__ == "__main__":
    main()
