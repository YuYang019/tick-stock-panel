"""Reconcile the two execution models and evaluate the frozen weekly review criteria."""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd


def review(stats):
    windows = ["2018", "2021", "2024"]
    decisions = []
    for (reserve, route), g in stats.groupby(["reserve", "route"]):
        ref = g[(g.rule == "twice") & (g["mode"] == "fresh")].set_index("scenario")
        for (rule, mode), series in g.groupby(["rule", "mode"]):
            s = series.set_index("scenario")
            if len(s) != 9 or not s.index.is_unique or set(s.index) != set(ref.index):
                raise ValueError("Incomplete or duplicate scenarios")
            main = s.loc["main"]
            ahead = (s.loc[windows, "total"] > s.loc[windows, "index"]).sum()
            total = s.total - ref.total
            dd = s.dd - ref.dd
            decisions.append(
                dict(
                    reserve=reserve,
                    route=route,
                    rule=rule,
                    mode=mode,
                    total=main.total,
                    drawdown=main.dd,
                    beats_index=ahead,
                    fee2=s.loc["fee2", "total"],
                    gain=total["main"],
                    risk_change=dd["main"],
                    fee2_risk_change=dd["fee2"],
                    gain_periods=(total[windows] > 0).sum(),
                    risk_periods=(dd[windows] > 0).sum(),
                    accepted=bool(
                        main.total > max(0, main["index"])
                        and main.dd >= -0.30
                        and ahead >= 2
                        and s.loc["fee2", "total"] > 0
                    ),
                )
            )
    return pd.DataFrame(decisions)


def reconcile(folder, stats):
    out = []
    for r in stats.query("scenario=='main'").itertuples():
        key = ("" if r.reserve else "same_open_") + f"{r.route}_{r.rule}_{r.mode}"
        f = pd.read_csv(folder / (key + "_trades.csv"))
        c = pd.read_csv(folder / (key + "_curve.csv"))
        assert np.isclose(c.nav.iloc[-1], r.total + 1)
        assert np.isclose(np.min(c.nav / np.maximum(1, c.nav.cummax()) - 1), r.dd)
        assert c.positions.max() <= r.slots and (f.day > f.signal).all()
        cash = 1e6
        for _, g in f.groupby("day"):
            if r.reserve:
                assert cash + g.flow.clip(upper=0).sum() > -1e-6
            cash += g.flow.sum()
            assert cash >= -1e-6
        assert np.isclose(cash, r.cash)
        pos = {}
        for trade in f.itertuples():
            j = trade.symbol
            if trade.action in ("enter", "again", "retry"):
                assert j not in pos
                shares = trade.amount / trade.raw_open
                assert np.isclose(shares / 100, np.round(shares / 100))
                assert shares >= (199.99 if j.startswith("688") else 99.99)
                pos[j] = dict(
                    policy=key,
                    symbol=j,
                    bought=trade.day,
                    reason=trade.action,
                    buy=trade.amount,
                    pnl=trade.flow,
                )
            else:
                z = pos[j]
                assert z["bought"] < trade.day
                z["pnl"] += trade.flow
                if trade.action == "trim":
                    assert "trim" not in z
                    z.update(trim=trade.adjusted_open, trim_day=trade.day)
                else:
                    z.update(
                        sold=trade.day,
                        exit=trade.adjusted_open,
                        ret=z["pnl"] / z["buy"],
                    )
                    out.append(pos.pop(j))
        assert len(pos) == r.open_count
    return pd.DataFrame(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    folder = parser.parse_args().folder
    stats = pd.read_csv(folder / "accounts.csv")
    assert len(stats) == 252
    results = review(stats)
    assert len(results) == 28
    results.to_csv(folder / "review.csv", index=False)
    reconcile(folder, stats).to_csv(folder / "round_trips.csv", index=False)
    print(f"{results.accepted.sum()} / {len(results)} account rules met all criteria.")
