"""Fixed weekly exits on the same candidate tapes; no broker or account APIs.

The primary test reuses the frozen 2018 protocol. The separate 2017 extension
adds earlier candidates after warm-up. See docs/research/weekly-hold-validation.md.
"""

import argparse
import hashlib
import json
import platform
from dataclasses import replace
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

from dual_cycle import reclaim
from dual_trend import read_panels
from examples.weekly_desk.backend.risk import below_twice
from weekly_climax import panels
from weekly_leaders import screener
from weekly_risk_audit import reconcile, review
from weekly_risk_replay import load, simulate


EXITS = {
    "first": (10, "first"),
    "twice": (10, "twice"),
    "slow30": (30, "first"),
    "first24": (24, "first"),
    "twice24": (24, "twice"),
}
SCENARIOS = {
    "main": {},
    "2018": dict(start="2018", end="2020"),
    "2021": dict(start="2021", end="2023"),
    "2024": dict(start="2024", end="2026"),
    "fee2": dict(fee=2),
    "five": dict(slots=5),
    "twenty": dict(slots=20),
    "strength": dict(rank="score"),
    "market": dict(market=True),
    "extended": dict(start="2017"),
}


def exit_tape(tape, close, period):
    """Do not use daily forward-filled account marks to create exit signals."""
    mean = close.rolling(period).mean().to_numpy()
    prices = close.to_numpy()
    updated = replace(tape, below=prices < mean, twice=below_twice(prices, mean))
    if period == 10:
        np.testing.assert_array_equal(tape.below, updated.below)
        np.testing.assert_array_equal(tape.twice, updated.twice)
    return updated, mean


def extended_tape(tape, data, archive, close):
    """Earlier signals only. Check both routes at the common boundary before splicing."""
    boundary = date(2017, 12, 29)
    c, high, ok, volume = read_panels(data, archive, boundary, with_volume=True)
    n = len(c)
    if not c.index.equals(close.index[:n]) or c.index[-1].date() != boundary:
        raise ValueError("Inconsistent weekly calendar for 2017 extension")
    leader = screener(c, high, ok)[1]
    hit = reclaim(c, volume, ok)[0] & c.shift(13).notna()
    fresh = hit & ~hit.shift(1, fill_value=False).rolling(
        13, min_periods=1
    ).max().astype(bool)
    eligible = (close.iloc[:n] > close.rolling(10).mean().iloc[:n]) & (
        close.iloc[:n] > close.rolling(30).mean().iloc[:n]
    )
    pools = tape.pools.copy()
    for route, mask in [("B", leader), ("reclaim", fresh)]:
        signal = mask.reindex(columns=close.columns, fill_value=False) & eligible
        old = tape.pools[route, "cap"]
        if min(old) < n - 1:
            raise ValueError("Expected frozen feed to begin at 2017-12-29 or later")
        rows = old.copy()
        for i, row in enumerate(signal.to_numpy()):
            order = sorted(
                np.flatnonzero(row).tolist(),
                key=lambda j: (
                    -np.nan_to_num(tape.cap[i, j], nan=-np.inf),
                    tape.symbols[j],
                ),
            )
            if i == n - 1:
                if order != old.get(i, []):
                    raise ValueError("2017 boundary pool mismatch")
            elif order:
                rows[i] = order
        pools[route, "cap"] = rows
    return replace(tape, pools=pools)


def recoveries(close, mean, fills):
    """Post hoc path labels, never used in selection, trade eligibility or sizing."""
    exits = fills.loc[fills.action == "exit"]
    w = close.index.get_indexer(pd.to_datetime(exits.signal))
    j = close.columns.get_indexer(exits.symbol)
    if (w < 0).any() or (j < 0).any():
        raise ValueError("Exit not found on weekly panel")
    px = close.to_numpy()
    if not (px[w, j] < mean[w, j]).all():
        raise ValueError("Sold without a break")
    keep = w + 4 < len(px)
    path = w[keep, None] + np.arange(5)
    idx = j[keep, None]
    values, avgs = px[path, idx], mean[path, idx]
    valid = np.isfinite(values).all(axis=1) & np.isfinite(avgs).all(axis=1)
    values = values[valid]
    above = values > avgs[valid]
    return dict(
        exits=len(exits),
        truncated=(~keep).sum(),
        missing=(~valid).sum(),
        full=valid.sum(),
        next_recovered=above[:, 1].sum(),
        any_recovered=above[:, 1:].any(axis=1).sum(),
        still_above=above[:, -1].sum(),
        above_and_higher=(above[:, -1] & (values[:, -1] > values[:, 0])).sum(),
    )


def tenure(rounds):
    """Calendar weeks from actual buy open to actual exit open, excluding open trades."""
    spans = (pd.to_datetime(rounds.sold) - pd.to_datetime(rounds.bought)).dt.days / 7
    if not (spans > 0).all():
        raise ValueError("Nonpositive holding period")
    return (
        rounds.assign(weeks=spans)
        .groupby("policy")
        .agg(
            closed=("weeks", "size"),
            weeks=("weeks", "median"),
            weeks_p75=("weeks", lambda x: x.quantile(0.75)),
            short4=("weeks", lambda x: (x <= 4).mean()),
            long13=("weeks", lambda x: (x >= 13).mean()),
            long26=("weeks", lambda x: (x >= 26).mean()),
            win=("ret", lambda x: (x > 0).mean()),
            median_return=("ret", "median"),
        )
    )


def entry_spacing(close, fills):
    """Descriptive only. Compare both averages on identical executed entries."""
    buys = fills.loc[fills.action.isin(["enter", "again"])]
    w = close.index.get_indexer(pd.to_datetime(buys.signal))
    j = close.columns.get_indexer(buys.symbol)
    if (w < 0).any() or (j < 0).any():
        raise ValueError("Buy not found on weekly panel")
    prices = close.to_numpy()[w, j]
    short, slow = (close.rolling(n).mean().to_numpy()[w, j] for n in (10, 30))
    if not ((prices > short) & (prices > slow)).all():
        raise ValueError("Entry must clear both averages")
    return dict(
        entries=len(buys),
        closer30=(slow > short).sum(),
        cushion10=np.median(1 - short / prices),
        cushion30=np.median(1 - slow / prices),
    )


def evidence(tape, extended, archive, src):
    base = Path(__file__).resolve().parent
    files = [src / name for name in ("weeks.parquet", "B.csv", "cycle.csv")]
    files.extend(
        [archive / "current.json", base.parent / "examples/weekly_desk/backend/risk.py"]
    )
    files.extend(
        base / f"{name}.py"
        for name in (
            "weekly_climax",
            "dual_cycle",
            "dual_trend",
            "weekly_leaders",
            "weekly_risk_replay",
            "weekly_risk_audit",
            "weekly_hold_validation",
        )
    )
    digest = hashlib.sha256()
    digest.update(json.dumps([tape.days, tape.symbols], separators=(",", ":")).encode())
    for key in (
        "px",
        "op",
        "raw",
        "raw_close",
        "buyable",
        "sellable",
        "index",
        "gate",
        "hot",
        "below",
        "twice",
        "retry",
        "cap",
    ):
        digest.update(np.ascontiguousarray(getattr(tape, key)).data)
    # Reuse the exact tape hash of weekly_risk_replay and record the extension separately.
    extra = {k: sorted(extended.pools[k, "cap"].items()) for k in ("B", "reclaim")}
    hashes = {}
    for p in files:
        with p.open("rb") as f:
            hashes[p.name] = hashlib.file_digest(f, "sha256").hexdigest()
    return {
        **hashes,
        "tape_sha256": digest.hexdigest(),
        "cap_pools_2017_sha256": hashlib.sha256(
            json.dumps(extra, default=int).encode()
        ).hexdigest(),
        "versions": dict(
            python=platform.python_version(),
            pandas=pd.__version__,
            numpy=np.__version__,
            polars=pl.__version__,
        ),
        "days": len(tape.days),
        "weeks": len(tape.ends),
        "symbols": len(tape.symbols),
    }


def run(data, archive, src, out):
    out.mkdir(parents=True, exist_ok=True)
    tape = load(data, archive, src)
    close = panels(src)["close"]
    assert list(close.columns) == tape.symbols
    assert list(close.index.strftime("%Y-%m-%d")) == [tape.days[i] for i in tape.ends]
    extended = extended_tape(tape, data, archive, close)
    records, paths, spacing = [], [], []
    for rule, (period, mode) in EXITS.items():
        dates, mean = exit_tape(tape, close, period)
        for route in ("B", "reclaim"):
            if period == 24 and route != "reclaim":
                continue
            for scenario, kwargs in SCENARIOS.items():
                active = (
                    replace(dates, pools=extended.pools)
                    if scenario == "extended"
                    else dates
                )
                r, curve, trades = simulate(
                    active, route, mode, "fresh", reserve=True, **kwargs
                )
                r["rule"] = rule
                records.append(dict(scenario=scenario, **r))
                if scenario == "main":
                    key = f"{route}_{rule}_fresh"
                    curve.to_csv(out / f"{key}_curve.csv", index=False)
                    trades.to_csv(out / f"{key}_trades.csv", index=False)
                    if rule == "first":
                        spacing.append(
                            dict(route=route, **entry_spacing(close, trades))
                        )
                    if mode == "first":
                        paths.append(
                            dict(
                                route=route,
                                rule=rule,
                                **recoveries(close, mean, trades),
                            )
                        )
                    print(key, round(r["total"], 4), round(r["dd"], 4), flush=True)
    stats = pd.DataFrame(records)
    stats.to_csv(out / "accounts.csv", index=False)
    checks = review(stats.loc[stats.scenario != "extended"])
    checks.to_csv(out / "review.csv", index=False)
    trips = reconcile(out, stats)
    tenure(trips).to_csv(out / "tenure.csv")
    pd.DataFrame(paths).to_csv(out / "recoveries.csv", index=False)
    pd.DataFrame(spacing).to_csv(out / "spacing.csv", index=False)
    manifest = evidence(tape, extended, archive, src)
    (out / "inputs.json").write_text(json.dumps(manifest, indent=2))
    print(
        f"{checks.accepted.sum()} / {len(checks)} passed. Tape {manifest['tape_sha256']}"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("data", "archive", "src", "out"):
        parser.add_argument(name, type=Path)
    run(**vars(parser.parse_args()))
