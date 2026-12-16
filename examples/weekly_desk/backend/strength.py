"""Public weekly evidence. This module does not select trades, set scores or read accounts."""

import numpy as np

from . import risk


def _lag(a, n):
    out = np.full_like(a, np.nan, dtype=float)
    out[n:] = a[:-n]
    return out


def _number(x):
    return round(float(x), 6) if np.isfinite(x) else None


def position(o, h, low, c, ratio, ten):
    """Candle bodies use the week's first valid open, not the prior close."""
    with np.errstate(invalid="ignore", divide="ignore"):
        gap = np.where((ten > 0) & (c > 0), c / ten - 1, np.nan)
        gain = c / _lag(c, 4) - 1
        body = np.where((c > 0) & (o > 0), c / o - 1, np.nan)
        wick = (h - np.maximum(o, c)) / (h - low)
    pair = (body >= 0.07 - 1e-10) & (_lag(body, 1) >= 0.07 - 1e-10)
    rush = np.isfinite(gain) & (gain >= 0.30 - 1e-10)
    upper = (ratio >= 1.5) & np.isfinite(ratio) & (wick >= 0.4) & (h > low) & (low > 0)
    bands = np.searchsorted([0, 0.20, 0.30, 0.50], gap + 1e-12, side="right")
    labels = ["十周线下", "守住十周线", "偏离较大", "追高风险高", "远离支撑"]
    rows = []
    for j, value in enumerate(gap[-1]):
        rows.append(
            dict(
                gap=_number(value),
                zone=labels[bands[-1, j]] if np.isfinite(value) else None,
                body=_number(body[-1, j]),
                gain4=_number(gain[-1, j]),
                pair=bool(pair[-1, j]),
                rush=bool(rush[-1, j]),
                upper=bool(upper[-1, j]),
            )
        )
    return rows, dict(pair=pair, rush=rush, upper_volume=upper)


def leadership(rs, valid):
    """Use only prior and current cross sections, with no backward-filled ranks."""
    enough = np.isfinite(rs) & valid
    strong = (rs >= 80) & enough
    n13 = np.rint(risk.aligned_mean(strong.astype(float), 13) * 13)
    complete = risk.aligned_mean(enough.astype(float), 13) == 1
    leaders = (rs >= 90) & (n13 >= 8) & complete
    lifting = (rs >= 90) & (rs - _lag(rs, 4) >= 20) & valid & (_lag(enough, 4) == 1)
    rows = []
    for j in range(rs.shape[1]):
        window = enough[-26:, j]
        rows.append(
            dict(
                sustained=bool(leaders[-1, j]),
                rising=bool(lifting[-1, j]),
                strong13=int(n13[-1, j]) if complete[-1, j] else None,
                strong26=int(strong[-26:, j].sum())
                if len(window) == 26 and window.all()
                else None,
            )
        )
    return rows, dict(sustained=leaders, lifting=lifting)


def companions(c, ten, rs, valid, sectors, keys, stocks):
    """Previous 13 industry-adjusted moves. Current week only tests participation."""
    if len(c) < 15:
        return {}
    with np.errstate(divide="ignore", invalid="ignore"):
        moves = c[-14:] / c[-15:-1] - 1
    residual = np.full_like(moves, np.nan)
    for t in range(-14, 0):
        eligible = valid[t] & valid[t - 1] & np.isfinite(moves[t]) & (sectors[t] >= 0)
        for g in np.unique(sectors[t, eligible]):
            ids = np.flatnonzero(eligible & (sectors[t] == g))
            if len(ids) >= 10:
                residual[t, ids] = moves[t, ids] - np.median(moves[t, ids])
    x = residual[:-1]
    pool = np.flatnonzero(
        valid[-1]
        & (rs[-1] >= 80)
        & (c[-1] > ten[-1])
        & np.isfinite(residual).all(0)
        & (x.std(0) > 1e-10)
    )
    if len(pool) < 2:
        return {}
    normalized = (x[:, pool] - x[:, pool].mean(0)) / x[:, pool].std(0)
    # Avoid building a market-sized covariance matrix on every dashboard refresh.
    result = {}
    rising = (moves[-1, pool] > 0) & (residual[-1, pool] > 0)
    for left in range(0, len(pool), 128):
        corr = normalized[:, left : left + 128].T @ normalized / 13
        for j, values in zip(pool[left : left + 128], corr, strict=True):
            keep = np.flatnonzero(
                (values >= 0.60) & rising & (sectors[-1, pool] != sectors[-1, j])
            )
            if not len(keep):
                continue
            top = keep[np.argsort(-values[keep], kind="stable")[:3]]
            result[keys[j]] = dict(
                count=len(keep),
                peers=[
                    dict(
                        symbol=keys[pool[i]],
                        name=stocks.get(keys[pool[i]], {}).get("name"),
                        industry=stocks.get(keys[pool[i]], {}).get("l1_name"),
                        correlation=round(min(float(values[i]), 1.0), 3),
                        gain=_number(moves[-1, pool[i]]),
                    )
                    for i in top
                ],
            )
    return result
