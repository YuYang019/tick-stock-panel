"""Simple weekly ETF trend comparison with an explicit re-entry rule."""

import argparse
from pathlib import Path
import pandas as pd
import polars as pl

from monthly_trend import BASKETS, metrics, simulate

GROUPS = {**BASKETS, "ai": ["512930.SH", "515070.SH", "515980.SH", "159819.SZ"]}


def weekly_target(frame, exit_type):
    if exit_type == "buy":
        return pd.Series(True, index=frame.index)
    week = frame.index.to_period("W-FRI")
    grouped = frame.groupby(week).agg({"close": "last", "high": "max", "low": "min"})
    c = grouped.close
    line = c.rolling(10).mean()
    enter = (c > line) & (c > grouped.high.shift(1).rolling(4).max())
    below = c < line
    sell = {
        "w10": below,
        "w10x2": below & below.shift(1, fill_value=False),
        "wlow4": c < grouped.low.shift(1).rolling(4).min(),
    }[exit_type]
    position = False
    target = {}
    for key in grouped.index:
        target[key] = position
        if sell[key]:
            position = False
        elif enter[key]:
            position = True
    return pd.Series([target[k] for k in week], index=frame.index)


def run(data, out, extended=False):
    groups = BASKETS if extended else GROUPS
    symbols = sum(groups.values(), [])
    df = (
        pl.scan_parquet(data / "kline_etf_enriched/date=*/part.parquet")
        .filter(pl.col("symbol").is_in(symbols))
        .select("date", "symbol", "open", "high", "low", "close", "volume")
        .collect()
    )
    q = pd.DataFrame(df.to_dict(as_series=False))
    q["date"] = pd.to_datetime(q.date)
    p = (
        q.pivot(index="date", columns="symbol")
        .sort_index()
        .loc[("2016-12-13" if extended else "2020-09-23") : "2026-12-11"]
    )
    navs = {}
    stats = []
    events = []
    for group, codes in groups.items():
        for rule in ("buy", "w10", "w10x2", "wlow4"):
            sleeves = []
            for sym in codes:
                g = p.xs(sym, axis=1, level=1)
                target = weekly_target(g, rule)
                start = "2018-01-01" if extended else "2021-01-01"
                x = simulate(
                    g.close.loc[start:],
                    g.open.where(g.volume > 0).loc[start:],
                    target,
                    0.0007,
                )
                sleeves.append(x)
                for day, row in x[x.switches > 0].iterrows():
                    events.append(
                        [group, rule, sym, day.date(), int(row.exposure), g.open[day]]
                    )
            nav = sum(x.nav for x in sleeves) / len(codes)
            risk = sum(x.nav * x.exposure for x in sleeves) / len(codes) / nav
            navs[group + "_" + rule] = nav
            last = nav.loc["2026"]
            peak = (last / last.cummax() - 1).idxmin()
            stats.append(
                dict(
                    group=group,
                    rule=rule,
                    **metrics(nav, risk, sum(x.switches.sum() for x in sleeves)),
                    ytd=last.iloc[-1] / nav.loc["2025"].iloc[-1] - 1,
                    dd_ytd=(last / last.cummax() - 1).min(),
                    peak=last.loc[:peak].idxmax().date(),
                    trough=peak.date(),
                )
            )
    out.mkdir(exist_ok=True, parents=True)
    pd.DataFrame(navs).to_csv(out / "weekly_nav.csv")
    pd.DataFrame(
        events, columns=["group", "rule", "symbol", "day", "long", "open"]
    ).to_csv(out / "weekly_switch.csv", index=False)
    results = pd.DataFrame(stats)
    results.to_csv(out / "weekly.csv", index=False)
    print(results.round(4).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    run(args.data, args.out)
    run(args.data, args.out / "long", True)
