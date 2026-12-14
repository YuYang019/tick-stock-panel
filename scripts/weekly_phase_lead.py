"""Overlay risk on the frozen early-discovery picks at inclusion, before follow-up."""

import argparse
from copy import copy
from pathlib import Path

import numpy as np
import pandas as pd

from weekly_dow_structure import quotes, structure
from weekly_lead_reconcile import Prices, replay
from weekly_phase import EPS, compare, group_stats, phase


def snapshot(t, j, panels):
    hi, lo, close, vol = panels
    w = t[:, None] + np.arange(-28, 1), j[:, None]
    if (t < 28).any() or (j < 0).any():
        raise ValueError("Missing history or stock")
    marks = phase(*(v[w][:, -27:].T for v in (close, hi, vol)))
    marks["structure"] = structure(hi[w], lo[w])[0]
    marks["close"] = close[t, j]
    marks["c4"] = close[w][:, -5:-1].max(axis=1)
    marks["h4"] = hi[w][:, -5:-1].max(axis=1)
    return marks


def exclusions(picks):
    flagged = picks[picks.runup >= 1 - EPS]
    return set(zip(flagged.day, flagged.symbol, strict=True))


def accounts(data, picks, out):
    # Sealed original top tens only. Do not fill a gap from outside the archived list.
    p = Prices(data, picks[["day", "rank", "symbol"]].sort_values(["day", "rank"]))
    skipped = exclusions(picks)
    rows = []
    for cap in (0.01, 0.001):
        for name, flags in (("base", set()), ("skip_run", skipped)):
            v, f, n = replay(p, capacity=cap, exclude=flags)
            fills = f[f.side < 0]
            matches = set(zip(fills.signal, fills.symbol, strict=True))
            if flags.intersection(matches):
                raise ValueError("Bought excluded stock")
            rows.append(
                dict(
                    rule=name,
                    capacity=cap,
                    total=v[-1] - 1,
                    dd=(v / np.maximum.accumulate(v) - 1).min(),
                    buys=len(fills),
                    exposed=len(skipped.intersection(matches)),
                    open_count=n,
                    over_day=(f.fraction > 1).sum(),
                )
            )
            f[["signal", "symbol", "day", "side", "amount", "flow", "fraction"]].to_csv(
                out / f"{name}_{cap}.csv", index=False
            )
    pd.DataFrame(rows).to_csv(out / "accounts.csv", index=False)
    rows = []
    for first, last in [
        ("2018", "2020"),
        ("2021", "2023"),
        ("2024", "2026"),
        ("2018", "2025"),
    ]:
        book = copy(p)
        book.days = [d for d in p.days if d[:4] <= last]
        book.pools = {
            i: ids for i, ids in p.pools.items() if first <= p.days[i][:4] <= last
        }
        for cap in (0.01, 0.001):
            for name, flags in (("base", set()), ("skip_run", skipped)):
                v, f, n = replay(book, capacity=cap, exclude=flags)
                filled = f[f.side < 0]
                matches = set(zip(filled.signal, filled.symbol, strict=True))
                assert not flags.intersection(matches)
                rows.append(
                    dict(
                        start=first,
                        end=last,
                        rule=name,
                        capacity=cap,
                        total=v[-1] - 1,
                        dd=(v / np.maximum.accumulate(v) - 1).min(),
                        buys=len(filled),
                        exposed=len(skipped.intersection(matches)),
                        open_count=n,
                    )
                )
    pd.DataFrame(rows).to_csv(out / "periods.csv", index=False)


def run(data, src, out):
    out.mkdir(exist_ok=True, parents=True)
    raw = pd.read_csv(src / "picks.csv")
    x = raw[raw.method == "both"].reset_index(drop=True)
    if x.duplicated(["day", "symbol"]).any():
        raise ValueError("Duplicate pick")
    syms = sorted(x.symbol.unique())
    days, panels = quotes(data, syms, include_volume=True)
    weeks = pd.read_csv(src / "weekly.csv")
    axis = pd.Index(days).get_indexer(weeks[weeks.mature].day)
    t = pd.Index(days).get_indexer(x.day)
    j = pd.Index(syms).get_indexer(x.symbol)
    if (
        not np.array_equal(axis, np.arange(axis[0], len(days) - 13))
        or not np.isin(t, axis).all()
    ):
        raise ValueError("Invalid maturity window")
    x = x.assign(week=t, **snapshot(t, j, panels))
    accounts(data, x[["day", "rank", "symbol", "runup"]], out)
    close = panels[2]
    path = close[t[:, None] + np.arange(14), j[:, None]] / close[t, j, None] - 1
    np.testing.assert_allclose(path.min(axis=1), x.worst13, atol=1e-10, equal_nan=True)
    np.testing.assert_allclose(path[:, 13], x.return13, atol=1e-10, equal_nan=True)
    x["ret4"] = path[:, 4]
    x["ret13"] = x.return13
    x["loss20"] = np.where(x.worst13.notna(), x.worst13 <= -0.2 + EPS, np.nan)
    x["win20"] = np.where(x.ret13.notna(), x.ret13 >= 0.2 - EPS, np.nan)
    x.to_csv(out / "picks.csv", index=False)
    a = x[x.runup.notna()]
    records = [
        group_stats(x, "both", "all", "all"),
        group_stats(x[x.runup.isna()], "both", "all", "unknown"),
    ]
    paired = []
    for key, subset, mask in [("run", a, a.run), ("risk", a, a.risk)]:
        for label, g in [(key, subset[mask]), ("other_" + key, subset[~mask])]:
            records.append(group_stats(g, "both", "all", label))
        for row in compare(subset, mask, axis):
            paired.append(dict(feature=key, **row))
    pd.DataFrame(records).to_csv(out / "summary.csv", index=False)
    pd.DataFrame(paired).to_csv(out / "diff.csv", index=False)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("data", "src", "out"):
        p.add_argument(key, type=Path)
    run(**vars(p.parse_args()))
