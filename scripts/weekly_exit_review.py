"""Compare fixed weekly exit policies from identical reclaim entries, 52 weeks each."""

from pathlib import Path
import argparse
import numpy as np
import pandas as pd
from weekly_climax import panels, indicators, select_first

POLICIES = ["w10", "w20", "w30", "recent", "guard", "split", "retry", "hold"]


def simulate(opens, close, avg, alarm, breakout, policy):
    n, h = opens.shape
    cash = np.zeros(n)
    units = 1 / (opens[:, 0] * 1.0007)
    peak = np.ones(n)
    dd = np.zeros(n)
    trades = np.ones(n)
    changes = np.zeros((n, h))
    changes[:, 0] = 1
    half = np.zeros(n, bool)
    for k in range(1, h):
        quote = opens[:, k]
        value = cash + units * quote
        peak = np.maximum(peak, value)
        dd = np.minimum(dd, value / peak - 1)

        def below(period):
            return close[:, k] < avg[period][:, k]

        danger = alarm[:, max(0, k - 3) : k + 1].any(axis=1) & below(5)
        if policy in ("w10", "retry"):
            leave = below(10)
        elif policy == "w20":
            leave = below(20)
        elif policy in ("w30", "split"):
            leave = below(30)
        elif policy == "hold":
            leave = np.zeros(n, bool)
        elif policy == "recent":
            leave = danger
        elif policy == "guard":
            leave = below(30) | danger
        else:
            raise ValueError(policy)
        if k == h - 1:
            leave = np.ones(n, bool)
        part = (policy == "split") & ~half & below(10) & ~leave
        half |= part
        sale = np.where(leave, units, np.where(part, units * 0.5, 0))
        changes[:, k] = np.where(sale > 0, np.where(part, -0.5, -1), 0)
        cash += sale * quote * 0.9988
        units -= sale
        if policy == "retry" and k < h - 1:
            buy = (units == 0) & ~leave & breakout[:, k]
            units[buy] = cash[buy] / (quote[buy] * 1.0007)
            cash[buy] = 0.0
            trades += buy
            changes[buy, k] = 1
        dd = np.minimum(dd, (cash + units * quote) / peak - 1)
    return cash - 1, dd, trades, changes


def run(out, source):
    m = panels(out)
    c = m["close"]
    raw = pd.read_csv(source).query('case=="reclaim"').sort_values("day")
    i = c.index.get_indexer(pd.to_datetime(raw.day))
    j = c.columns.get_indexer(raw.symbol)
    assert min(i) >= 0 and min(j) >= 0
    choose = select_first(i, j, 13) & (i + 53 < len(c))
    i, j = i[choose], j[choose]
    f = i[:, None] + np.arange(53)

    def sample(x):
        return x.values[f, j[:, None]]

    avg = {k: sample(c.rolling(k).mean()) for k in (5, 10, 20, 30)}
    r4, r26, base, fast = indicators(c)
    alarm = sample(base & fast & (r4 >= 0.25))
    re = sample(
        (c > c.shift().rolling(4).max())
        & (c > c.rolling(10).mean())
        & (c.rolling(30).mean() > c.rolling(30).mean().shift(4))
    )
    price = sample(m["open"])
    close = sample(c)
    good = (
        np.isfinite(price + close + avg[30]).all(axis=1)
        & (sample(m["unlocked"]) == 1).all(axis=1)
        & (close[:, 0] > avg[10][:, 0])
        & (close[:, 0] > avg[30][:, 0])
    )
    print("eligible", len(i), "complete", good.sum())
    examples = (c.index[i] == pd.Timestamp("2025-06-27")) & c.columns[j].isin(
        ["002460.SZ", "002466.SZ"]
    )
    print("examples", good[examples])
    results = []
    for policy in POLICIES:
        ret, dd, count, changes = simulate(price, close, avg, alarm, re, policy)
        for idx in np.where(examples)[0]:
            print(
                c.columns[j[idx]],
                policy,
                round(ret[idx], 4),
                round(dd[idx], 4),
                [
                    (str(c.index[i[idx] + u].date()), changes[idx, u].item())
                    for u in np.nonzero(changes[idx])[0]
                ],
            )
        results.append(
            pd.DataFrame(
                dict(
                    day=c.index[i[good]],
                    symbol=c.columns[j[good]],
                    rule=policy,
                    ret=ret[good],
                    dd=dd[good],
                    entries=count[good],
                    held_to_end=changes[good, -1] < 0,
                )
            )
        )
    x = pd.concat(results)
    x.to_csv(out / "exit_events.csv", index=False)
    stats = x.groupby("rule").agg(
        n=("ret", "size"),
        avg=("ret", "mean"),
        median=("ret", "median"),
        win=("ret", lambda a: (a > 0).mean()),
        draw=("dd", "median"),
        p10=("dd", lambda a: a.quantile(0.1)),
        entries=("entries", "mean"),
        end=("held_to_end", "mean"),
    )
    print(stats.round(4))
    stats.to_csv(out / "exit_rules.csv")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("out", type=Path)
    p.add_argument("source", type=Path)
    args = p.parse_args()
    run(args.out, args.source)
