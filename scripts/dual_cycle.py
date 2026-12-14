"""Check whether deep drawdowns followed by a rising long trend lead to broad recoveries."""

import argparse
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
from dual_trend import read_panels


def reclaim(close, volume, eligible):
    ma = close.rolling(24).mean()
    below = (close < ma).shift(1, fill_value=False).rolling(12).sum()
    vol = volume / volume.shift(1).rolling(10).mean()
    hit = eligible & (below == 12) & (close > ma) & (vol >= 1.5)
    return hit, vol, ma


def cycle(close, high, eligible, volume):
    # Minima refer to point-in-time drawdowns; future peaks never enter earlier troughs.
    drawdown = close / close.rolling(52, min_periods=40).max() - 1
    depth = drawdown.shift(1).rolling(26, min_periods=10).min()
    ma = close.rolling(30).mean()
    prior = high.shift(1).rolling(13).max()
    base = eligible & (close > ma) & (ma >= ma.shift(4)) & (close > prior)
    score = 100 * (close / close.shift(13) - 1)
    signals = []
    long_depth = (
        (close / close.rolling(104, min_periods=52).max() - 1)
        .shift(1)
        .rolling(26, min_periods=10)
        .min()
    )
    cross, vol, ma24 = reclaim(close, volume, eligible)
    for name, raw, dep in [
        ("cycle", base & (depth <= -0.35), depth),
        ("cycle25", base & (depth <= -0.25), depth),
        ("cycle45", base & (depth <= -0.45), depth),
        ("long_cycle", base & (long_depth <= -0.5), long_depth),
        ("reclaim", cross, depth),
    ]:
        hit = raw & score.notna()
        new = hit & ~hit.shift(1, fill_value=False).rolling(
            13, min_periods=1
        ).max().astype(bool)
        i, j = np.nonzero(
            new.to_numpy() & (close.index >= pd.Timestamp("2017-12-29"))[:, None]
        )
        signals.append(
            pd.DataFrame(
                dict(
                    day=close.index[i].strftime("%Y-%m-%d"),
                    symbol=close.columns[j],
                    score=score.to_numpy()[i, j],
                    case=name,
                    depth=dep.to_numpy()[i, j],
                    vol_ratio=vol.to_numpy()[i, j],
                    ma24=ma24.to_numpy()[i, j],
                    close=close.to_numpy()[i, j],
                    ma30=ma.to_numpy()[i, j],
                    prior13=prior.to_numpy()[i, j],
                )
            )
        )
    return pd.concat(signals, ignore_index=True).sort_values(
        ["case", "day", "score", "symbol"], ascending=[True, True, False, True]
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("data", "archive", "folder"):
        p.add_argument(name, type=Path)
    args = p.parse_args()
    result = cycle(
        *read_panels(args.data, args.archive, date(2026, 12, 11), with_volume=True)
    )
    args.folder.mkdir(exist_ok=True, parents=True)
    result.to_csv(args.folder / "cycle.csv", index=False)
    print(result.groupby("case").size())
    print(result[result.symbol.isin(["002466.SZ", "002460.SZ"])].to_string(index=False))
