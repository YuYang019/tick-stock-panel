"""Transfer one exploratory volatility exclusion into the frozen weekly exit accounts."""

import argparse
import hashlib
import json
from dataclasses import replace
from pathlib import Path

import pandas as pd
from weekly_climax import panels
from weekly_hold_validation import SCENARIOS
from weekly_risk_audit import review, reconcile
from weekly_risk_replay import load, simulate


def risk_mask(close, pools):
    """Rank on same-route candidates, before slot/cash checks. Preserve thin lists."""
    vol = close.pct_change(fill_method=None).rolling(13).std().to_numpy()
    changes = {}
    report = []
    for (route, rank), tape in pools.items():
        rows = {}
        for w, ids in tape.items():
            values = pd.Series(vol[w, ids], index=ids)
            if not values.index.is_unique:
                raise ValueError("Duplicate symbol in weekly pool")
            exclude = (values.rank(pct=True) > 0.75) & (values.count() >= 4)
            rows[w] = values.index[~exclude].tolist()
            report.append(
                dict(
                    route=route,
                    rank=rank,
                    day=close.index[w],
                    pool=len(ids),
                    known=values.count(),
                    removed=exclude.sum(),
                )
            )
        changes[route, rank] = rows
    return changes, pd.DataFrame(report)


def run(data, archive, src, out):
    out.mkdir(exist_ok=True, parents=True)
    full = load(data, archive, src)
    close = panels(src)["close"]
    assert list(close.columns) == full.symbols
    assert list(close.index.strftime("%Y-%m-%d")) == [full.days[i] for i in full.ends]
    selected, cover = risk_mask(close, full.pools)
    cover.to_csv(out / "coverage.csv", index=False)
    records = []
    for arm, active in [("twice", full), ("skip_q4", replace(full, pools=selected))]:
        for route in ("B", "reclaim"):
            for scenario, params in SCENARIOS.items():
                if scenario == "extended":
                    continue
                stats, curve, trades = simulate(
                    active, route, "twice", "fresh", reserve=True, **params
                )
                stats["rule"] = arm
                records.append(dict(scenario=scenario, **stats))
                if scenario == "main":
                    key = f"{route}_{arm}_fresh"
                    trades.to_csv(out / f"{key}_trades.csv", index=False)
                    curve.to_csv(out / f"{key}_curve.csv", index=False)
    accounts = pd.DataFrame(records)
    accounts.to_csv(out / "accounts.csv", index=False)
    decisions = review(accounts)
    decisions.to_csv(out / "review.csv", index=False)
    reconcile(out, accounts)
    paths = [
        archive / "current.json",
        src / "weeks.parquet",
        src / "B.csv",
        src / "cycle.csv",
        Path(__file__),
    ]
    stamps = {}
    for path in paths:
        with path.open("rb") as f:
            stamps[path.name] = hashlib.file_digest(f, "sha256").hexdigest()
    (out / "inputs.json").write_text(json.dumps(stamps, indent=2))
    print(decisions.to_string(index=False))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("data", "archive", "src", "out"):
        p.add_argument(key, type=Path)
    run(**vars(p.parse_args()))
