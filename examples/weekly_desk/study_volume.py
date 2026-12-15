"""Descriptive weekly event study. No simulated fills or portfolio returns."""

import argparse
from datetime import date

import numpy as np
import polars as pl

from .backend import extension, quality, swing


def events(close, volume, high, low, opened, eligible):
    """Index t knows through t. Only outcome fields access t+1 .. t+8."""
    period = slice(27, -8)

    def prior(x, n):
        return np.lib.stride_tricks.sliding_window_view(x, n, axis=0)[27 - n : -9]

    ref = prior(high, 26).max(-1)
    previous = close[26:-9]
    mean = prior(close, 10).mean(-1)
    ratio = volume[period] / prior(volume, 10).mean(-1)
    masks = quality.candle_masks(
        opened[period], high[period], low[period], close[period], ratio, ref
    )
    sample = (
        eligible[period]
        & (previous >= 1.3 * close[:-35])
        & (previous > mean)
        & np.isfinite(ref)
        & masks["valid"]
        & masks["vol_ok"]
    )
    # Materialize forward windows only after locking the signal set.
    i, j = np.nonzero(sample)
    t = i + 27

    def future(x):
        return np.lib.stride_tricks.sliding_window_view(x[28:], 8, axis=0)[i, j]

    now = close[t, j]
    peak = masks["high_test"][i, j]
    heavy = masks["heavy"][i, j]
    upper = masks["long_upper"][i, j]
    lower = masks["long_lower"][i, j]
    retreat = peak & (now < ref[i, j])
    risk = future(close).min(-1) / now - 1
    next_peak = future(high).max(-1)
    return dict(
        week=t,
        heavy=heavy,
        upper=upper,
        lower=lower,
        peak=peak,
        rejection=retreat & upper,
        other_retreat=retreat & ~upper,
        breakout=peak & (now > ref[i, j]),
        risk=risk,
        gain=close[t + 8, j] / now - 1,
        known_high=np.isfinite(next_peak),
        not_exceeded=next_peak <= high[t, j],
    )


def report(data):
    valid = np.isfinite(data["risk"])
    heavy = data["heavy"]
    groups = dict(
        all=np.ones_like(valid),
        upper=data["upper"],
        lower=data["lower"],
        rejection=data["rejection"],
        other_retreat=data["other_retreat"],
        breakout=data["breakout"],
    )
    for key, mask in groups.items():
        for label, selected in (
            ("all", mask),
            ("heavy", mask & heavy),
            ("normal", mask & ~heavy),
        ):
            known = selected & valid
            if known.any():
                losses = data["risk"][known] <= -0.15
                print(
                    key,
                    label,
                    int(known.sum()),
                    int((selected & ~valid).sum()),
                    int(losses.sum()),
                    round(100 * losses.mean(), 2),
                    round(100 * np.median(data["gain"][known]), 2),
                )
    tests = data["peak"] & valid & data["known_high"]
    tops = tests & data["not_exceeded"] & (data["risk"] <= -0.15)
    for name, group in (("peak", tests), ("top", tops), ("other", tests & ~tops)):
        if group.any():
            print(
                name,
                int(group.sum()),
                "heavy",
                int(heavy[group].sum()),
                round(100 * heavy[group].mean(), 2),
            )


def run(root, cut):
    cut = extension.complete_friday(cut)
    weeks = extension.calendar(root, cut, 10000)
    dates = [w[-1][0].strftime("%Y%m%d") for w in weeks]
    paths = extension.archive_paths(root, dates[-1])
    if not paths:
        raise ValueError("P0 archive required")
    extension.check_dates(root, paths, weeks, cut)
    files = [p for k, _, p in swing._objects(root, weeks) if k == "features"]
    status = swing._read(files, dates, ["listed", "is_st"])
    if set(status["trade_date"]) != set(dates):
        raise ValueError("Incomplete P0 history")
    axis = status.select("ts_code").unique().sort("ts_code").with_row_index("j")
    keys = status.join(
        pl.DataFrame({"trade_date": dates}).with_row_index("i"), on="trade_date"
    ).join(axis, on="ts_code")
    shape = (len(weeks), len(axis))
    ok = np.zeros(shape, bool)
    ok[keys["i"], keys["j"]] = (
        (keys["listed"] & ~keys["is_st"]).fill_null(False).to_numpy()
    )
    matrices = [np.full(shape, np.nan) for _ in range(5)]
    for i in range(0, len(weeks), 52):
        c, _, v, _, lo, h, o = extension.price_arrays(
            weeks[i : i + 52],
            axis.rename({"ts_code": "symbol"}),
            include_low=True,
            include_open=True,
        )
        for matrix, x in zip(matrices, (c, v, h, lo, o), strict=True):
            matrix[i : i + 52] = x
    with np.errstate(invalid="ignore", divide="ignore"):
        data = events(*matrices, ok)
    year = np.array([int(d[:4]) for d in dates])[data["week"]]
    print("as_of", dates[-1], "last_event", dates[-9])
    print("group volume n missing declines risk_pct median_return_pct")
    for label, selector in [
        ("2018-22", (year >= 2018) & (year < 2023)),
        ("2023+", year >= 2023),
    ]:
        print(label)
        report({k: v[selector] for k, v in data.items()})


if __name__ == "__main__":
    from pathlib import Path

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--as-of", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    run(args.data, args.as_of)
