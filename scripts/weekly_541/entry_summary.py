"""Frozen strategy comparisons. Returns remain in decimals except in the written report."""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from entry_book import FIXED, PLANS, CASH
from entry_lab import schedules, END


SEED = 541202612
DRAWS = 2000


def offsets(n, block):
    """Circular draws with blank trading weeks left in the sampling frame."""
    rng = np.random.default_rng(SEED + block)
    start = rng.integers(n, size=(DRAWS, (n + block - 1) // block, 1))
    return ((start + np.arange(block)) % n).reshape(DRAWS, -1)[:, :n]


def limits(series, indexes):
    data = series.to_numpy(dtype=float)
    sample = data[indexes]
    denom = np.isfinite(sample).sum(1)
    estimates = np.nansum(sample, axis=1)[denom > 0] / denom[denom > 0]
    mean = np.nanmean(data)
    p = (1 + np.sum(np.abs(estimates - mean) >= abs(mean))) / (1 + len(estimates))
    return dict(
        delta=mean,
        p=p,
        low=np.quantile(estimates, 0.025),
        high=np.quantile(estimates, 0.975),
        weeks=int(series.count()),
    )


def holm(trials):
    frame = pd.DataFrame(trials)
    for _, block in frame.groupby("block"):
        order = block["p"].sort_values()
        corrected = (order * np.arange(len(order), 0, -1)).cummax().clip(upper=1)
        frame.loc[corrected.index, "holm"] = corrected
    return frame


def cover(frame):
    answered = frame[frame.net.notna()]
    complete = frame[frame.complete]
    winners = complete[complete.high50.notna()]
    held = answered[answered.bought.notna()]
    traded = answered.net
    return dict(
        n=len(frame),
        settled=len(answered),
        filled=len(held),
        average=traded.mean(),
        median=traded.median(),
        q05=traded.quantile(0.05),
        drawdown=answered.dd.mean(),
        positive=(traded > 0).mean(),
        weeks=answered.day.nunique(),
        week_mean=answered.groupby("day").net.mean().mean(),
        actual_mean=held.net.mean(),
        actual_median=held.net.median(),
        actual_win=(held.net > 0).mean(),
        actual_dd=held.dd.mean(),
        missing_paths=len(frame) - len(complete),
        winners=len(winners),
        retained=int(winners.held_at_50.sum()),
        retained_pct=winners.held_at_50.mean(),
        additions=int(frame.add_day.notna().sum()),
        zero=int((traded == 0).sum()),
    )


def events(pairs, market):
    totals = []
    groups = [("full", pairs)]
    for tag, left, right in schedules(END):
        if tag == "full":
            continue
        complete = pairs[(pairs.day >= str(left)) & (pairs.through <= str(right))]
        groups.append((tag, complete))
    for regime in ("up", "side", "down"):
        groups.append((regime, pairs[pairs.regime == regime]))
    for tag, df in groups:
        simple = df[df.plan == "first"]
        eligible = simple[simple.group != "over"]
        for name, target in (
            ("all", eligible),
            ("ordinary", simple[simple.group == "ordinary"]),
            ("over", simple[simple.group == "over"]),
        ):
            totals.append(dict(period=tag, plan=name, **cover(target)))
        for name in FIXED:
            target = df[(df.plan == name) & (df.group == "first")]
            totals.append(dict(period=tag, plan=name, **cover(target)))
    tests = []
    wide = pairs[pairs.group == "first"].pivot(
        index=["day", "symbol"], columns="plan", values="net"
    )
    comparison = (
        pairs[pairs.plan == "first"].groupby(["day", "group"]).net.mean().unstack()
    )
    estimates = []
    for name in FIXED[1:]:
        series = (wide[name] - wide["first"]).groupby("day").mean()
        estimates.append((name, "first", series))
    estimates.append(
        ("staged", "half", (wide["staged"] - wide["half"]).groupby("day").mean())
    )
    estimates.extend(
        (name, "first", comparison[name] - comparison["first"])
        for name in ("over", "ordinary")
    )
    samples = market[market.day <= pairs.day.max()].day
    for block in (13, 26, 52):
        indexes = offsets(len(samples), block)
        for label, baseline, diff in estimates:
            tests.append(
                dict(
                    plan=label,
                    base=baseline,
                    block=block,
                    **limits(diff.reindex(samples), indexes),
                )
            )
    return pd.DataFrame(totals), holm(tests)


def accounts(runs, weekly):
    selected = weekly[(weekly.period == "full") & (weekly.stress == "normal")]
    trials = []
    for size, table in selected.groupby("seats"):
        wide = table.pivot(index="day", columns="plan", values="nav")
        if wide.isnull().any().any() or set(wide.columns) != set(PLANS):
            raise ValueError("账户周序列不齐")
        rates = np.log(wide).diff().iloc[1:]
        for block in (13, 26, 52):
            indexes = offsets(len(rates), block)
            for name in list(PLANS)[1:]:
                diff = 52 * (rates[name] - rates["A"])
                trials.append(
                    dict(
                        plan=name,
                        seats=size,
                        base="A",
                        block=block,
                        **limits(diff, indexes),
                    )
                )
    report = []
    for size, frame in runs.groupby("seats"):
        periods = frame[frame.stress == "normal"].pivot(
            index="period", columns="plan", values="total"
        )
        annual = periods.loc[list(map(str, range(2021, 2027)))]
        trained = periods.loc[["2018", "2019", "2020"]]
        eras = periods.loc[["2018-2020", "2021-2023", "2024-2026"]]
        stress = frame[frame.period == "full"].set_index(["plan", "stress"])
        for name in PLANS:
            ref = stress.loc[name, "normal"]
            report.append(
                dict(
                    plan=name,
                    seats=size,
                    cagr=ref.cagr,
                    total=ref.total,
                    dd=ref.dd,
                    exposure=ref.exposure,
                    closed=ref.closed,
                    opened=ref.open,
                    adds=ref.adds,
                    halves=ref.halves,
                    paused=ref.paused,
                    omit=stress.loc[name, "omit"].cagr,
                    fees=stress.loc[name, "fees"].cagr,
                    thin=stress.loc[name, "thin"].cagr,
                    reverse=stress.loc[name, "reverse"].cagr,
                    training_wins=int((trained[name] > trained["A"]).sum()),
                    yearly_wins=int((annual[name] > annual["A"]).sum()),
                    era_wins=int((eras[name] > eras["A"]).sum()),
                )
            )
    return pd.DataFrame(report), holm(trials)


def qualify(pairs):
    first = pairs[(pairs.group == "first") & (pairs.plan == "first")]
    steps = []
    for method in ("base", "pullback", "staged"):
        x = pairs[(pairs.group == "first") & (pairs.plan == method)]
        steps.append(
            dict(
                plan=method,
                anchors=len(first),
                shape=int(x[method].notna().sum()),
                permitted=int(x[method + "_allowed"].sum()),
                executed=int(
                    x.add_day.notna().sum()
                    if method == "staged"
                    else x.bought.notna().sum()
                ),
            )
        )
    return pd.DataFrame(steps)


def test(df):
    assert len(df) == len(PLANS) * 2 * (5 + 3 + 9)
    assert df[["period", "stress", "plan", "seats"]].drop_duplicates().shape[0] == len(
        df
    )
    assert (
        (df.open <= df.seats) & (df.closed >= 0) & (df.fees >= 0) & (df.dd <= 0)
    ).all()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    out = p.parse_args().folder
    scope = json.loads((out / "scope.json").read_bytes())

    def table(name, suffix=""):
        return pd.read_csv(out / (name + ".csv" + suffix), encoding="utf-8-sig")

    pairs = table("pairs", ".gz")
    market = table("market")
    portfolio = table("accounts")
    curves = table("weekly", ".gz")
    test(portfolio)
    assert len(market) == scope["weeks"]
    assert len(pairs) == scope["fixed_rows"]
    assert len(portfolio) == scope["portfolio_paths"]
    assert pairs["complete"].dtype == bool
    assert pairs.day.max() <= scope["mature_through"]
    assert (pairs.through >= pairs.horizon).all()
    assert (pairs.net.dropna() >= -1 - 1e-10).all()
    assert (pairs.invested[~pairs.bought.isna()] <= CASH + 0.01).all()
    assert (
        pairs.groupby(["day", "symbol", "group"], observed=True)
        .size()
        .isin([1, len(FIXED)])
    ).all()
    for field, reference in (
        ("bought", "signal"),
        ("add_day", "bought"),
        ("exit", "bought"),
    ):
        ix = pairs[field].notna()
        assert (pairs.loc[ix, field] > pairs.loc[ix, reference]).all()
    incidence, event_tests = events(pairs, market)
    books, account_tests = accounts(portfolio, curves)
    triggered = qualify(pairs)
    # Only aggregates enter source control. Per-symbol observations stay in the user's output.
    compact = portfolio.drop(columns=["top", "skipped_symbol"]).sort_values(
        ["plan", "seats", "period", "stress"]
    )
    for name, df in (
        ("entry_trials", compact),
        ("fixed", incidence),
        ("event_tests", event_tests),
        ("summary", books),
        ("account_tests", account_tests),
        ("triggers", triggered),
    ):
        df.to_csv(
            out / (name + ".csv"),
            index=False,
            encoding="utf-8-sig",
            float_format="%.10g",
        )
    print(
        "Audited", len(pairs), "fixed outcomes and", len(portfolio), "portfolio trials"
    )


if __name__ == "__main__":
    main()
