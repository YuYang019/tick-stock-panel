"""One bounded, point-in-time cross section shared by discovery and stock review."""

from dataclasses import dataclass
from math import isfinite

import numpy as np
import polars as pl

from . import extension, history, journey, risk, supply_signals as sig, waves


@dataclass(frozen=True)
class Window:
    days: list
    symbols: list
    close: np.ndarray
    high: np.ndarray
    low: np.ndarray
    volume: np.ndarray
    amount: np.ndarray
    active: np.ndarray
    tags: np.ndarray
    industries: list
    changes: np.ndarray
    peers: np.ndarray
    amounts: np.ndarray
    ends: np.ndarray
    stages: dict


def read_window(view, weeks):
    pools = history._pools(view.root, weeks, view.cut, warmup=0)
    axis = history._axis(pools).select("symbol").sort("symbol").with_row_index("j")
    symbols = axis["symbol"].to_list()
    labels = sorted({v for pool in pools for v in pool["l2_name"] if v})
    codes = {v: i + 1 for i, v in enumerate(labels)}
    shape = (len(weeks), len(symbols))
    tags = np.zeros(shape, dtype=np.int32)
    active = np.zeros(shape, bool)
    for i, pool in enumerate(pools):
        p = pool.join(axis, on="symbol", validate="1:1")
        ids = p["j"].to_numpy()
        active[i, ids] = ~p["suspended"].fill_null(False).to_numpy()
        tags[i, ids] = [codes.get(k, 0) for k in p["l2_name"]]
    tags[~active] = 0
    days = [w[-1][0].isoformat() for w in weeks]
    dates = [d for w in weeks for d, _ in w]
    sessions = pl.DataFrame(dict(date=dates)).with_row_index("i")
    files = [f for w in weeks for _, f in w]
    df = (
        extension._quotes(files, ["high", "low", "amount"])
        .select(
            "symbol",
            "date",
            pl.col("close", "high", "low", "volume", "amount").cast(
                pl.Float64, strict=False
            ),
        )
        .collect()
        .join(axis, on="symbol")
        .join(sessions, on="date")
    )
    if df.n_unique(["i", "j"]) != df.height:
        raise ValueError("行情记录重复")
    pos = (df["i"].to_numpy(), df["j"].to_numpy())

    def matrix(col):
        v = np.full((len(dates), len(symbols)), np.nan)
        a = df[col].to_numpy()
        v[pos] = np.where(np.isfinite(a) & (a > 0), a, np.nan)
        return v

    dc, dh, dl, dv, da = map(matrix, ["close", "high", "low", "volume", "amount"])
    good = np.isfinite(dc + dh + dl + dv) & (dh >= dc - 1e-6) & (dl <= dc + 1e-6)
    dc[~good] = np.nan
    da[~good] = np.nan
    c, h, low, v, a = [np.full(shape, np.nan) for _ in range(5)]
    ends = np.cumsum([len(w) for w in weeks])
    changes = np.full_like(dc, np.nan)
    changes[1:] = dc[1:] / dc[:-1] - 1
    peer = np.full_like(dc, np.nan)
    first = 0
    for t, end in enumerate(ends):
        sl = slice(first, end)
        valid = good[sl].all(0)
        c[t] = np.where(valid, dc[end - 1], np.nan)
        h[t] = np.where(valid, dh[sl].max(0), np.nan)
        low[t] = np.where(valid, dl[sl].min(0), np.nan)
        v[t] = np.where(valid, dv[sl].mean(0), np.nan)
        a[t] = da[sl].mean(0)
        if t:
            for d in range(first, end):
                peer[d] = sig.other_medians(tags[t - 1], changes[d])
        first = end
    if not np.isfinite(c[-1, active[-1]]).any():
        raise ValueError("缺少完整周")
    return Window(
        days,
        symbols,
        c,
        h,
        low,
        v,
        a,
        active,
        tags,
        labels,
        changes,
        peer,
        da,
        ends,
        sig.stages(c, h, active),
    )


def reactions(m, t):
    end = m.ends[t]
    if end < 40:
        raise ValueError("观察需要四十个有效交易日")
    span = slice(end - 40, end)
    x = sig.response(m.changes[span], m.peers[span], m.amounts[span])
    return x


def reaction(x, j):
    return dict(
        dual=bool(x["dual"][j]) if x["peer_ok"][j] else None,
        impact=bool(x["impact"][j]) if x["impact_ok"][j] else None,
        thin=bool(x["thin"][j]) if x["impact_ok"][j] else None,
        **{k: int(x[k][j]) for k in ("up", "down", "won_up", "won_down")},
    )


def _number(x):
    return float(x) if isfinite(x) else None


def price_context(m):
    c = m.close
    ten = risk.aligned_mean(c, 10)
    thirty = risk.aligned_mean(c, 30)
    blank = np.full_like(c[:1], np.nan)
    tight, cross, dip = waves.setup_flags(
        *(np.concatenate((a, blank)) for a in (c, m.volume, m.high, ten, thirty))
    )
    stage = np.full(len(c[0]), "watch", dtype="<U12")
    stage[risk.acceleration(c)[-1]] = "fast"
    stage[tight[-1]] = "base"
    stage[dip[-2]] = "dip"
    stage[tight[-2] & cross[-2]] = "restart"
    complete = m.active & np.isfinite(c + m.amount)

    def known(x):
        return np.where(complete, x, np.nan)

    flags = sig.disputes(known(c), known(m.high), known(m.low), complete)
    return stage, flags


def range_at(m, z, j):
    t = len(m.days) - 1
    origin = t if z["origin"][t, j] else int(z["ref"][t, j])
    if origin < 0:
        return None
    state = next(
        (s for s in ("cancel", "broken", "relief") if z[s][t, j]),
        "expired" if t - origin == 4 else "open",
    )
    return dict(
        day=m.days[origin],
        high=float(m.high[origin, j]),
        low=float(m.low[origin, j]),
        age=t - origin,
        status=state,
        repeat=bool(z["repeat"][t, j]),
        failed=bool(z["price"][t, j]),
        timeline=[
            dict(
                day=m.days[k],
                close=_number(m.close[k, j]),
                failed=bool(z["price"][k, j]),
            )
            for k in range(origin, t + 1)
        ],
    )


def _retention(m, j):
    origins = np.flatnonzero(m.stages["fresh"][-13:, j])
    result = None
    if len(origins):
        i = len(m.days) - 13 + int(origins[-1])
        prices = m.close[i:, j]
        start = prices[0]
        high = prices.max()
        if np.isfinite(high) and high > start:
            result = dict(
                day=m.days[i],
                gain=float(prices[-1] / start - 1),
                retained=float((prices[-1] - start) / (high - start)),
            )
    return result


def _repairs(changes):
    if len(changes) != 20 or not np.isfinite(changes).all():
        return None
    return journey.traits(np.cumprod(np.r_[1.0, 1.0 + changes]))


def review(m, j, stage, flags, current, old):
    c = m.close[:, j]
    latest = _number(c[-1])
    if latest is None:
        return None
    peak = c[-13:].max()
    ret = m.stages["r13"][-1, j]
    prior = m.stages["high"][-1, j]
    p = _number(prior)
    return dict(
        gain=_number(ret),
        near=_number(latest / prior - 1) if p else None,
        barrier=p,
        phase=str(stage[j]) if np.isfinite(c[-30:]).all() else None,
        first=bool(m.stages["fresh"][-1, j]),
        pre=bool(m.stages["pre"][-1, j]),
        response=reaction(current, j),
        previous=reaction(old, j) if old is not None else None,
        retention=_retention(m, j),
        repair=_repairs(m.changes[-20:, j]),
        prior_repair=_repairs(m.changes[-40:-20, j]),
        dispute=range_at(m, flags, j),
        drawdown=_number(latest / peak - 1) if peak > 0 else None,
    )
