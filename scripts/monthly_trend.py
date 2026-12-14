"""Independent long/cash ETF sleeves. Signal at month-end, fill at next available open."""

from pathlib import Path
import argparse
import numpy as np
import pandas as pd
import polars as pl

BASKETS = {
    "broad": ["510300.SH", "510500.SH", "159915.SZ"],
    "sector": ["159928.SZ", "512010.SH", "512880.SH", "512660.SH"],
}


def decisions(close, window):
    monthly = close.groupby(close.index.to_period("M")).last()
    if window == 0:
        return pd.Series(True, index=close.index)
    avg = monthly.rolling(window, min_periods=window).mean()
    # The first trading day of each month sees only the previous month's decision.
    decision = (monthly > avg).shift(1, fill_value=False)
    return pd.Series(
        decision.reindex(close.index.to_period("M")).to_numpy(), index=close.index
    )


def simulate(close, op, target, cost):
    cash = 1.0
    qty = 0.0
    rows = []
    last = close.ffill()
    for day in close.loc["2018-01-01":].index:
        switched = 0
        if target[day] != (qty > 0) and np.isfinite(op[day]) and op[day] > 0:
            if target[day]:
                qty = cash / op[day] / (1 + cost)
                cash = 0.0
            else:
                cash = qty * op[day] * (1 - cost)
                qty = 0.0
            switched = 1
        rows.append((day, cash + qty * last[day], int(qty > 0), switched))
    return pd.DataFrame(rows, columns=["day", "nav", "exposure", "switches"]).set_index(
        "day"
    )


def metrics(nav, exposure, trades):
    years = (nav.index[-1] - nav.index[0]).days / 365.25
    high = nav.cummax().clip(lower=1.0)
    return dict(
        total=nav.iloc[-1] - 1,
        cagr=nav.iloc[-1] ** (1 / years) - 1,
        dd=(nav / high - 1).min(),
        avg_exposure=exposure.mean(),
        trades=int(trades),
        early=nav.loc["2023"].iloc[-1] - 1,
        late=nav.iloc[-1] / nav.loc["2023"].iloc[-1] - 1,
    )


def run(root, out):
    syms = sum(BASKETS.values(), [])
    df = (
        pl.scan_parquet(root / "kline_etf_enriched/date=*/part.parquet")
        .filter(pl.col("symbol").is_in(syms))
        .select("date", "symbol", "open", "close", "volume")
        .collect()
    )
    quotes = pd.DataFrame(df.to_dict(as_series=False))
    quotes["date"] = pd.to_datetime(quotes.date)
    panel = (
        quotes.pivot(index="date", columns="symbol")
        .sort_index()
        .loc["2016-12-13":"2026-12-11"]
    )
    if not set(syms) <= set(panel.close.columns) or len(panel) != 2428:
        raise ValueError("ETF 或市场日期不齐")
    out.mkdir(exist_ok=True, parents=True)
    result = []
    curves = {}
    individual = []
    for basket, symbols in BASKETS.items():
        for name, w, cost in [
            ("buy", 0, 0.0007),
            ("ma8", 8, 0.0007),
            ("ma10", 10, 0.0007),
            ("ma12", 12, 0.0007),
            ("ma10_x3", 10, 0.0021),
        ]:
            assets = []
            risk = []
            switches = 0
            for sym in symbols:
                close = panel.close[sym]
                op = panel.open[sym].where(panel.volume[sym] > 0)
                x = simulate(close, op, decisions(close, w), cost)
                assets.append(x.nav)
                risk.append(x.exposure * x.nav)
                switches += x.switches.sum()
                individual.append(
                    dict(
                        basket=basket,
                        rule=name,
                        symbol=sym,
                        **metrics(x.nav, x.exposure, x.switches.sum()),
                    )
                )
            nav = sum(assets) / len(assets)
            exposure = sum(risk) / sum(assets)
            result.append(
                dict(basket=basket, rule=name, **metrics(nav, exposure, switches))
            )
            curves[basket + "_" + name] = nav
            if name == "buy":
                result.append(
                    dict(
                        basket=basket,
                        rule="half",
                        **metrics(0.5 + 0.5 * nav, nav / (1 + nav), switches),
                    )
                )
                curves[basket + "_half"] = 0.5 + 0.5 * nav
    summary = pd.DataFrame(result)
    summary.to_csv(out / "monthly.csv", index=False)
    pd.DataFrame(curves).to_csv(out / "monthly_curves.csv")
    pd.DataFrame(individual).to_csv(out / "monthly_assets.csv", index=False)
    print(summary.round(4).to_string(index=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    run(args.data, args.out)
