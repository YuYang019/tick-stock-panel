"""Post hoc single exclusions. Reuse original orders, simulation and capacity checks."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from weekly_phase import EPS, group_stats
from weekly_phase_account import FIELDS, eligible, evaluate, prices, rank_lists
from weekly_rotation_lead import WINDOWS


def gradient(events):
    """Binning is descriptive, not used for trading or threshold selection."""
    records = []
    for label, keep in (("return_watch", "keep_watch"), ("retry", "keep_retry")):
        x = events[events[keep] & events.mature]
        year = x.day.str[:4].astype(int)
        for period, start, stop in WINDOWS:
            part = x[year.between(start, stop)]
            band = pd.cut(
                part.runup,
                [-np.inf, 0.5, 1, 1.5, 2, np.inf],
                labels=["<50", "50-100", "100-150", "150-200", "200+"],
                right=False,
            )
            for name, g in part.groupby(band, observed=True):
                records.append(group_stats(g, label, period, name))
    return pd.DataFrame(records)


def variants(frame, book=None):
    x = eligible(frame)
    vol = frame.loc[x.index, "sigma"]
    if not np.isfinite(vol).all():
        raise ValueError("Unknown signal volatility")
    rank = vol.groupby(x.day).rank(pct=True)
    # Each exclusion is applied by itself, before selecting the weekly top ten.
    return {
        "base": rank_lists(x, book)["base"],
        "skip_run": rank_lists(x[x.runup < 1 - EPS], book)["base"],
        "skip_q4": rank_lists(x[rank <= 0.75], book)["base"],
    }


def run(data, events, out):
    out.mkdir(parents=True, exist_ok=True)
    full = pd.read_parquet(events)
    gradient(full).to_csv(out / "runup.csv", index=False)
    x = full[FIELDS + ["sigma"]]
    p, index = prices(data, eligible(x).symbol.unique())
    evaluate(variants(x), x, p, index, out)
    evaluate(variants(x, p), x, p, index, out, posthoc=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("data", "events", "out"):
        parser.add_argument(field, type=Path)
    run(**vars(parser.parse_args()))
