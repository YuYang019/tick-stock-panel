"""Single-name illustrations isolated from actual portfolio fills."""

import argparse
from datetime import date
from pathlib import Path
import numpy as np
import pandas as pd
import polars as pl
from dual_reversal import week_ends

NAMES = {"002466.SZ": "天齐锂业", "002460.SZ": "赣锋锂业", "688498.SH": "源杰科技"}


def illustrative_trades(bars, signals):
    """Replay one slot per name and rule. Only use on complete, liquid daily histories."""
    fills = []
    for (symbol, rule), s in signals.groupby(["symbol", "case"]):
        b = bars[bars.symbol == symbol].set_index("day").sort_index()
        days = b.index
        weekly = b[b.week_end]
        sells = weekly.index[weekly.close < weekly.ma10]
        flat = ""
        for day in sorted(s.day):
            if day <= flat or day in sells or day >= days[-1]:
                continue
            entry = days[days.get_loc(day) + 1]
            future = sells[(sells > day) & (sells < days[-1])]
            if not len(future):
                fills.append(
                    dict(
                        symbol=symbol,
                        case=rule,
                        signal=day,
                        buy=entry,
                        sell_signal=None,
                        sell=None,
                        net=np.nan,
                    )
                )
                break
            exit_signal = future[0]
            flat = days[days.get_loc(exit_signal) + 1]
            p0 = b.at[entry, "open"]
            p1 = b.at[flat, "open"]
            for d in (entry, flat):
                if not (b.at[d, "volume"] > 0 and b.at[d, "high"] > b.at[d, "low"]):
                    raise ValueError(f"Review execution on {d}, {symbol}")
            path = np.r_[p0, b.loc[entry:exit_signal, "close"], p1]
            fills.append(
                dict(
                    symbol=symbol,
                    case=rule,
                    signal=day,
                    buy=entry,
                    sell_signal=exit_signal,
                    sell=flat,
                    buy_price=p0,
                    sell_price=p1,
                    net=p1 * (1 - 0.0012) / (p0 * (1 + 0.0007)) - 1,
                    worst_vs_entry=path.min() / p0 - 1,
                    peak_dd=(path / np.maximum.accumulate(path) - 1).min(),
                )
            )
    return pd.DataFrame(fills)


def run(data, folder):
    files = sorted((data / "kline_daily_enriched").glob("date=202[4-6]*/part.parquet"))
    dates = [date.fromisoformat(f.parent.name[5:]) for f in files]
    files = [f for d, f in zip(dates, files, strict=True) if d <= date(2026, 12, 11)]
    dates = dates[: len(files)]
    days = [str(d) for d in dates]
    ends = [str(d) for d in week_ends(dates)]
    src = (
        pl.scan_parquet(files)
        .filter(pl.col("symbol").is_in(list(NAMES)))
        .select(
            pl.col("date").cast(pl.String).alias("day"),
            "symbol",
            "open",
            "high",
            "low",
            "close",
            "raw_close",
            "volume",
        )
        .collect()
    )
    series = []
    for symbol in NAMES:
        b = (
            pd.DataFrame(
                src.filter(pl.col("symbol") == symbol).to_dict(as_series=False)
            )
            .set_index("day")
            .sort_index()
        )
        b = b.reindex(days)
        b["symbol"] = symbol
        b["week_end"] = b.index.isin(ends)
        b["ma120"] = b.close.rolling(120).mean()
        w = b.loc[ends]
        for n in (10, 24, 30):
            b.loc[ends, f"ma{n}"] = w.close.rolling(n).mean()
        b.loc[ends, "week_return"] = w.close.pct_change(fill_method=None)
        series.append(b.reset_index())
    bars = pd.concat(series, ignore_index=True).query("day >= '2024-12-12'")
    signals = pd.read_csv(folder / "ranks.csv")
    signals = signals[(signals.day >= "2024-12-12") & signals.symbol.isin(NAMES)]
    trades = illustrative_trades(bars, signals)
    bars.to_csv(folder / "cases.csv", index=False)
    signals.to_csv(folder / "case_signals.csv", index=False)
    trades.to_csv(folder / "illustrations.csv", index=False)
    print(trades.to_string(index=False))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("folder", type=Path)
    args = p.parse_args()
    run(args.data, args.folder)
