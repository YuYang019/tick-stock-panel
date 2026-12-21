"""Weekly research lenses. These fields never feed discovery, scoring or orders."""

from collections import defaultdict
from datetime import timedelta

import numpy as np
from fastapi import HTTPException

from . import extension, quality, review


def readings(close, highs, sectors, keys, ranked):
    """Compute on the full signal-week cross section, before any list filtering."""
    price = close[-27:]
    valid = (np.isfinite(price) & (price > 0)).all(0)
    travel = np.abs(np.diff(price, axis=0)).sum(0)
    er = np.full(len(keys), np.nan)
    np.divide(price[-1] - price[0], travel, out=er, where=valid & (travel > 0))
    up = np.flatnonzero(er > 0)
    er_percentile = (
        dict(zip(up, quality.percentile(er[up]), strict=True)) if len(up) else {}
    )
    path = {}
    for k in keys:
        row = ranked[k]
        if row.get("rank"):
            # Percentiles use average ranks, so twice the sum of ranks is integral.
            # Compare that integer to preserve exact ties before the symbol sort.
            path[k] = round(sum(row["percentiles"][:2]) * row["total"] / 50)
    order = sorted(path, key=lambda key: (-path[key], key))
    ranks = {key: n for n, key in enumerate(order, 1)}
    # Keep the raw hold count even when the direction gate excludes a stock.
    means = np.lib.stride_tricks.sliding_window_view(close[-36:], 10, axis=0).mean(-1)
    guard = (price[1:] > means[1:] * (1 + quality.EPS)) & (
        means[1:] > means[:-1] * (1 + quality.EPS)
    )
    holds = guard.sum(0)
    complete = np.isfinite(means).all(0) & (close[-36:] > 0).all(0)
    peers = defaultdict(list)
    for i, code in enumerate(sectors):
        if code and np.all(np.isfinite(price[-2:, i]) & (price[-2:, i] > 0)):
            peers[code].append(i)
    advancing = price[-1] > price[-2]
    counts = {code: int(advancing[idx].sum()) for code, idx in peers.items()}
    result = {}
    for i, (code, key) in enumerate(zip(sectors, keys, strict=True)):
        x = {}
        if valid[i]:
            x["flat"] = bool(travel[i] == 0)
            if np.isfinite(er[i]):
                x["er"] = float(er[i])
            if i in er_percentile:
                x.update(er_pct=float(er_percentile[i]), er_total=len(up))
            x["drawdown"] = float(
                (price[:, i] / np.maximum.accumulate(price[:, i]) - 1).min()
            )
        if complete[i]:
            x["hold"] = int(holds[i])
        if key in ranks:
            x.update(rank=ranks[key], total=len(ranks))
        if len(highs) >= 52:
            block = highs[-52:, i]
            if np.all(np.isfinite(block) & (block > 0)):
                x["high52"] = float(block.max())
        if code in peers and len(peers[code]) > 1 and i in peers[code]:
            x.update(peers=len(peers[code]) - 1, up=counts[code] - int(advancing[i]))
        result[key] = x
    return result


HORIZONS = (1, 2, 3, 4, 13, 26)


def forward(view):
    """Explicit internal review only. Keep the initial order and selection in the UI."""
    root = view.root
    cut = extension.complete_friday()
    calendar = extension.calendar(root, cut, count=10000)
    start = next(
        (i for i, w in enumerate(calendar) if w[-1][0].isoformat() == view.day), None
    )
    if start is None:
        raise HTTPException(409, "起始周已变化，请重新扫描")
    weeks = calendar[start : start + 27]
    dates = [w[-1][0] for w in weeks]
    paths = extension.archive_paths(root, dates[-1].strftime("%Y%m%d"))
    if not paths:
        raise HTTPException(422, "复核周缺少历史交易日资料")
    files = [p for week in weeks for _, p in week]
    stamp = extension._stamp(files)
    friday = dates[-1] + timedelta(days=4 - dates[-1].weekday())
    extension.check_dates(root, paths, weeks, friday)
    index, price = review.close_panel(weeks, view.stocks)
    if stamp != extension._stamp(files):
        raise HTTPException(409, "周线刚更新，请重新复核")
    horizons = [n for n in HORIZONS if n < len(dates)]
    with np.errstate(invalid="ignore", divide="ignore"):
        gains = price[1:] / price[0] - 1
    rows = {}
    for key, j in index.items():
        rows[key] = [
            dict(
                gain=float(gains[n - 1, j]) if np.isfinite(gains[n - 1, j]) else None,
                peak=float(gains[:n, j].max())
                if np.isfinite(gains[:n, j]).all()
                else None,
                trough=float(gains[:n, j].min())
                if np.isfinite(gains[:n, j]).all()
                else None,
            )
            for n in horizons
        ]
    return view.reply(
        through=dates[-1].isoformat(),
        periods=[dict(weeks=n, day=dates[n].isoformat()) for n in horizons],
        rows=rows,
    )
