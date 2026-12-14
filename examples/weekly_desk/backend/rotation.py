"""Early industry observations from completed weekly cross sections only."""

import numpy as np
import polars as pl

WINDOW = 13
EPS = 1e-12


def crossed(path):
    """Rows use fixed-member median prices from t−3 onward. Censor after a missing week."""
    windows = np.lib.stride_tricks.sliding_window_view(path, 5, axis=1)
    known = np.logical_and.accumulate(np.isfinite(windows).all(axis=2), axis=1)
    return known & (windows[:, :, -1] > windows[:, :, :-1].max(axis=2) * (1 + EPS))


def _snapshot(frame):
    """Shares and momentum use the constituents valid in this particular week."""
    amount = frame["amount"].sum()
    valid_amount = amount > 0 and 5 * frame["amount"].count() >= 4 * len(frame)
    n = pl.len()

    def median(field):
        x = pl.col(field)
        return pl.when(x.count() * 5 >= n * 4).then(x.median()).alias(field)

    return (
        frame.drop_nulls(["l3_code", "l3_name"])
        .group_by("l3_code")
        .agg(
            pl.col("l3_name").first(),
            n.alias("size"),
            median("r4"),
            median("r13"),
            pl.when(valid_amount & (pl.col("amount").count() * 5 >= n * 4))
            .then(pl.col("amount").sum() / (amount or 1))
            .alias("share"),
        )
        .filter(pl.col("size") >= 3)
        .with_columns(
            excess4=pl.col("r4") - frame["r4"].median(),
            excess13=pl.col("r13") - frame["r13"].median(),
        )
    )


def with_rotation(rows, history):
    """Apply the same rotation test to industry and stock observation pools."""
    if len(history) != 8:
        raise ValueError("Need eight consecutive weekly industry snapshots")
    parts = [f"vol{i}" for i in range(8)]
    for k, old in enumerate(history):
        extra = [pl.col("excess13").alias("prior_excess13")] if k == 3 else []
        rows = rows.join(
            old.select("l3_code", pl.col("share").alias(parts[k]), *extra),
            on="l3_code",
            how="left",
            validate="1:1",
        )
    rows = rows.with_columns(
        share4=pl.mean_horizontal(parts[4:], ignore_nulls=False),
        prior_share4=pl.mean_horizontal(parts[:4], ignore_nulls=False),
    ).with_columns(
        rotation=(
            (pl.col("prior_excess13") <= EPS)
            & (pl.col("excess4") > EPS)
            & (pl.col("share4") > pl.col("prior_share4") + EPS)
        ).fill_null(False)
    )
    return rows.drop(*parts)


def _lows(price, market, dates):
    """Compare prices and relative strength on exactly the same two low dates."""
    valid = np.isfinite(price).all(axis=1) & np.isfinite(market).all()
    a = price[:, :6].argmin(axis=1)
    b = price[:, 6:].argmin(axis=1) + 6
    ix = np.arange(len(price))
    ratio = price[ix, b] / price[ix, a]
    rs = ratio * market[a] / market[b]
    missing = pl.Series(~valid)
    return dict(
        rs_divergence=pl.Series(
            valid & (b - a >= 2) & (ratio <= 1 + EPS) & (rs > 1 + EPS)
        ),
        price_change=pl.Series(ratio - 1).set(missing, None),
        rs_change=pl.Series(rs - 1).set(missing, None),
        low1_day=pl.Series(dates[a]).set(missing, None),
        low2_day=pl.Series(dates[b]).set(missing, None),
    )


def features(frames):
    """Return the entire unbroken universe, including controls without a signal."""
    if len(frames) < WINDOW:
        raise ValueError("Need thirteen completed weekly observations")
    frames = list(frames)[-WINDOW:]
    if any(f.is_empty() or f["day"].n_unique() != 1 for f in frames):
        raise ValueError("Expected one date per weekly observation")
    days = [f["day"][0] for f in frames]
    if days != sorted(set(days)):
        raise ValueError("Expected chronological weekly observations")
    now = frames[-1]
    # Pin every historical price to today's constituents and today's unit price.
    panel = now.select(
        "symbol",
        pl.when(pl.col("l3_name").is_not_null())
        .then(pl.col("l3_code"))
        .alias("l3_code"),
        "close",
    )
    columns = [f"p{i}" for i in range(12)]
    for key, frame in zip(columns, frames[:-1], strict=True):
        panel = panel.join(
            frame.select("symbol", pl.col("close").alias(key)),
            on="symbol",
            how="left",
            validate="1:1",
        )
    panel = panel.with_columns(pl.col(columns) / pl.col("close"))
    market = np.array(
        [
            panel[x].median() if panel[x].count() * 5 >= 4 * len(panel) else np.nan
            for x in columns
        ],
        dtype=float,
    )
    curve = (
        panel.drop_nulls("l3_code")
        .group_by("l3_code")
        .agg(
            pl.when(pl.col(x).count() * 5 >= 4 * pl.len())
            .then(pl.col(x).median())
            .alias(x)
            for x in columns
        )
    )
    history = [_snapshot(frame) for frame in frames[-8:]]
    rows = (
        history[-1]
        .join(curve, on="l3_code", validate="1:1")
        .filter(
            pl.col("r4").is_not_null(),
            pl.all_horizontal(pl.col(columns[-4:]).is_not_null()),
            pl.max_horizontal(columns[-4:]) * (1 + EPS) >= 1,
        )
    )
    rows = with_rotation(rows, history)
    lows = _lows(rows.select(columns).to_numpy(), market, np.asarray(days[:-1]))
    rows = rows.with_columns(
        **lows, gap=(pl.max_horizontal(columns[-4:]) - 1).clip(lower_bound=0)
    )
    return rows.drop(*columns[:8]).sort(
        ["excess4", "l3_code"], descending=[True, False]
    )


def report(frames):
    """List evidence for unbroken industries with divergence, rotation or both."""
    rows = features(frames)
    items = rows.select(
        pl.col("l3_code").alias("code"),
        pl.col("l3_name").alias("name"),
        pl.col("size").alias("n"),
        "gap",
        "rs_divergence",
        "rotation",
        "r4",
        "excess4",
        "r13",
        "prior_excess13",
        "share4",
        "prior_share4",
        "low1_day",
        "low2_day",
        "price_change",
        "rs_change",
        pl.when(pl.col("rotation") & pl.col("rs_divergence"))
        .then(pl.lit("both"))
        .when(pl.col("rotation"))
        .then(pl.lit("rotation"))
        .when(pl.col("rs_divergence"))
        .then(pl.lit("divergence"))
        .otherwise(pl.lit("none"))
        .alias("route"),
    )
    strength = (
        items.drop_nulls("r13")
        .sort(["r13", "code"], descending=[True, False])
        .head(3)
        .with_columns(route=pl.lit("strength"))
    )
    items = items.filter(pl.col("route") != "none")
    return dict(
        day=frames[-1]["day"][0],
        eligible=len(rows),
        items=items.to_dicts(),
        strength=strength.to_dicts(),
        counts={
            k: int((items["route"] == k).sum())
            for k in ("both", "rotation", "divergence")
        },
    )
