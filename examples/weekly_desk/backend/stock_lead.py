"""Pre-breakout weekly stock filters shared by the desk and historical replay."""

import numpy as np
import polars as pl

from . import rotation

METHODS = ("strength", "divergence", "rotation", "both")


def divergent(close, index):
    """Vectorized ma120_rotation.divergence. Both windows end before this week."""
    if len(close) < 13 or len(index) < 13:
        raise ValueError("Need the previous twelve weekly observations")
    c, x = close[-13:-1], index[-13:-1]
    if not np.all(np.isfinite(x) & (x > 0)):
        raise ValueError("Invalid CSI All Share closes")
    a, b = c[:6].argmin(axis=0), 6 + c[6:].argmin(axis=0)
    j = np.arange(c.shape[1])
    low1, low2 = c[a, j], c[b, j]
    return (
        np.isfinite(c).all(axis=0)
        & (b - a >= 2)
        & (low2 <= low1)
        & (low2 / x[b] > low1 / x[a])
    )


def rotating(history):
    """Use the industry's rotation condition, without a separate breakout gate on it."""
    return (
        rotation.with_rotation(history[-1], history)
        .filter(pl.col("rotation"))["l3_code"]
        .sort()
        .to_list()
    )


def lists(strength, div, rot):
    # Inputs sorted by symbol. Each filter competes under the same ranking rule.
    rank = np.argsort(-strength, kind="stable")
    n = min(10, int((div & rot).sum()))
    flags = (np.ones_like(div), div, rot, div & rot)
    return {key: rank[flag[rank]][:n] for key, flag in zip(METHODS, flags, strict=True)}


def eligible(frame, history, close, index):
    """Only arrays ending at the selection week may enter this function."""
    if len(close) < 14:
        raise ValueError("Need fourteen weekly closes including the signal week")
    frame = frame.drop_nulls(["l3_code", "l3_name", "r13"]).sort("symbol")
    j = frame["j"].to_numpy()
    path = close[-14:, j]
    valid = (
        np.isfinite(path).all(axis=0)
        & (path > 0).all(axis=0)
        & (path[-1] <= path[-5:-1].max(axis=0) * (1 + rotation.EPS))
    )
    pool = frame.filter(pl.Series(valid)).select("symbol", "l3_code", "j", "r13")
    div = divergent(path[:, valid], index)
    rot = pool["l3_code"].is_in(rotating(history)).to_numpy()
    return pool.select(
        "symbol", pl.col("l3_code").alias("industry"), "j", "r13"
    ).with_columns(divergence=pl.Series(div), rotation=pl.Series(rot))


def ranked(fields):
    div = fields["divergence"].to_numpy()
    rot = fields["rotation"].to_numpy()
    order = lists(fields["r13"].to_numpy(), div, rot)
    stats = dict(
        strength=len(fields),
        divergence=int(div.sum()),
        rotation=int(rot.sum()),
        both=int((div & rot).sum()),
        budget=len(order["both"]),
    )
    rows = []
    for method in METHODS:
        for rank, row in enumerate(fields[order[method]].iter_rows(named=True), 1):
            rows.append(dict(method=method, rank=rank, **row))
    return stats, rows


def candidates(frame, history, close, index):
    """Return counts and rank-matched picks, using only the history through this week."""
    return ranked(eligible(frame, history, close, index))
