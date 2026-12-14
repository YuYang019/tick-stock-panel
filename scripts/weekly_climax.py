"""Weekly dividend-yield cohorts and point-in-time acceleration signals for A shares."""

from pathlib import Path
import argparse
import json
import numpy as np
import pandas as pd
import polars as pl

NAMES = {
    "300308.SZ": "中际旭创",
    "300502.SZ": "新易盛",
    "002384.SZ": "东山精密",
    "603256.SH": "宏和科技",
    "601398.SH": "工商银行",
    "600900.SH": "长江电力",
    "601088.SH": "中国神华",
}
FIRST = "2016-12-13"
LAST = "2026-12-11"


def prepare(data, archive, out):
    files = {
        p.parent.name[5:]: p
        for p in sorted((data / "kline_daily_enriched").glob("date=*/part.parquet"))
        if FIRST <= p.parent.name[5:] <= LAST
    }
    days = pd.to_datetime(list(files))
    byweek = (
        pd.Series(range(len(days)), index=days)
        .groupby(days.to_period("W-FRI"))
        .max()
        .to_numpy()
    )
    if days[-1] != pd.Timestamp(LAST):
        raise ValueError("Missing final session")
    ends = days[byweek].strftime("%Y%m%d").tolist()
    m = json.loads((archive / "current.json").read_text())["files"]

    def meta(source, fields):
        paths = [
            archive / "objects" / (r["sha256"] + ".parquet")
            for key, r in m.items()
            if key.startswith(source + "/")
        ]
        return (
            pl.scan_parquet(paths)
            .filter(pl.col("trade_date").is_in(ends))
            .select(
                pl.col("trade_date").str.to_date("%Y%m%d").alias("date"),
                pl.col("ts_code").alias("symbol"),
                *fields,
            )
            .collect()
        )

    status = meta("features", ["listed", "is_st", "l1_code"])
    yields = meta("daily_basic", ["dv_ttm", "total_mv"])
    if any(df["date"].n_unique() != len(ends) for df in [status, yields]):
        raise ValueError("Missing status or valuation week")
    paths = list(files.values())
    bars = (
        pl.scan_parquet([paths[i] for i in byweek])
        .filter((pl.col("volume") > 0) & (pl.col("close") > 0))
        .select("date", "symbol", "close")
        .collect()
    )
    opens = (
        pl.scan_parquet([paths[i + 1] for i in byweek[:-1]])
        .filter((pl.col("volume") > 0) & (pl.col("open") > 0))
        .select(
            pl.col("date").alias("next"),
            "symbol",
            "open",
            (pl.col("high") > pl.col("low")).alias("unlocked"),
        )
        .collect()
    )
    cal = pl.DataFrame(
        {
            "date": days[byweek].date.tolist(),
            "next": days[byweek[:-1] + 1].date.tolist() + [None],
        }
    )
    frame = (
        bars.join(status, on=["date", "symbol"], how="left", validate="1:1")
        .join(yields, on=["date", "symbol"], how="left", validate="1:1")
        .join(cal, on="date")
        .join(opens, on=["next", "symbol"], how="left", validate="1:1")
        .with_columns(ok=(pl.col("listed") & ~pl.col("is_st")).fill_null(False))
        .select(
            "date",
            "symbol",
            "close",
            "open",
            "unlocked",
            "dv_ttm",
            "total_mv",
            "l1_code",
            "ok",
        )
        .sort("date", "symbol")
    )
    frame.write_parquet(out / "weeks.parquet")
    print(len(days), len(ends), frame.shape)


def panels(out):
    frame = pl.read_parquet(out / "weeks.parquet")
    days = frame["date"].unique().sort()
    codes = frame["symbol"].unique().sort()
    x = (
        frame.join(pl.DataFrame({"date": days}).with_row_index("i"), on="date")
        .join(pl.DataFrame({"symbol": codes}).with_row_index("j"), on="symbol")
        .with_columns(pl.col("l1_code").str.slice(0, 6).cast(pl.Float64, strict=False))
    )
    i, j = x["i"].to_numpy(), x["j"].to_numpy()

    def matrix(col):
        a = np.full((len(days), len(codes)), np.nan)
        a[i, j] = x[col].cast(pl.Float64).to_numpy()
        return pd.DataFrame(
            a, index=pd.to_datetime(days.to_list()), columns=codes.to_list()
        )

    return {
        k: matrix(k)
        for k in ("close", "open", "unlocked", "dv_ttm", "total_mv", "l1_code", "ok")
    }


def style(dv):
    return np.select([np.isnan(dv), dv < 1, dv < 3], ["缺失", "低", "中"], default="高")


def path_stats(path):
    low = np.minimum.accumulate(path, axis=0)
    peak = np.maximum.accumulate(path, axis=0)
    rise = path / low - 1
    fall = path / peak - 1
    # Require the drop to start at or after a qualifying rally.
    post_peak = np.maximum.accumulate(np.where(rise >= 0.3, path, 0.0), axis=0)
    drop_after = ((post_peak > 0) & (path <= post_peak * 0.8)).any(axis=0)
    return dict(
        up=rise.max(axis=0),
        dd=fall.min(axis=0),
        both=drop_after,
        vol=np.std(path[1:] / path[:-1] - 1, axis=0, ddof=1) * np.sqrt(52),
    )


def cohorts(m, out):
    c = m["close"]
    rows = []
    for h in [52, 26]:
        for t in range(len(c) - 1 - h, 25, -h):
            start = (m["ok"].iloc[t] == 1) & c.iloc[t - 26].notna()
            a = c.iloc[t : t + h + 1].loc[:, start]
            good = a.notna().all()
            f = pd.DataFrame(
                dict(
                    weeks=h,
                    day=c.index[t].date().isoformat(),
                    end=c.index[t + h].date().isoformat(),
                    symbol=a.columns,
                    group=style(m["dv_ttm"].iloc[t, start.values].values),
                    industry=m["l1_code"].iloc[t, start.values].values,
                    cap=pd.qcut(
                        m["total_mv"].iloc[t, start.values], 5, labels=False
                    ).values,
                    full=good.values,
                )
            )
            f.loc[good.values, "valid_id"] = np.arange(good.sum())
            stats = pd.DataFrame(path_stats(a.loc[:, good].values))
            f = f.join(stats, on="valid_id").drop(columns="valid_id")
            rows.append(f)
    x = pd.concat(rows, ignore_index=True)
    x.to_csv(out / "paths.csv", index=False)
    y = x[x.full].copy()
    y["surge"] = y.up >= 0.3
    y["drop"] = y.dd <= -0.2
    y["both"] = y.both.astype(bool)
    agg = dict(
        n=("symbol", "size"),
        vol=("vol", "median"),
        up=("up", "median"),
        dd=("dd", "median"),
        surge=("surge", "mean"),
        drop=("drop", "mean"),
        both=("both", "mean"),
    )
    g = (
        y.groupby(["weeks", "group"])
        .agg(**agg)
        .join(x.groupby(["weeks", "group"]).size().rename("initial"))
    )
    g.to_csv(out / "styles.csv")
    print(g.round(4).to_string())
    y.groupby(["weeks", "day", "end", "group"]).agg(**agg).to_csv(out / "periods.csv")
    keys = ["weeks", "day", "industry", "cap"]
    matched = y.groupby(keys + ["group"]).agg(**agg).reset_index()
    pair = matched[matched.group == "低"].merge(
        matched[matched.group == "高"], on=keys, suffixes=("_low", "_high")
    )
    pair.to_csv(out / "matched.csv", index=False)
    for h, p in pair.groupby("weeks"):
        print(
            "matched",
            h,
            len(p),
            p[["both_low", "both_high", "vol_low", "vol_high"]]
            .mean()
            .round(4)
            .to_dict(),
        )


def indicators(c):
    r4 = c / c.shift(4) - 1
    r26 = c / c.shift(26) - 1
    base = (r26 >= 0.3) & (c > c.shift().rolling(26).max())
    fast = (1 + r4) ** 2 > c.shift(4) / c.shift(12)
    return r4, r26, base, fast


def cases(m, out):
    c = m["close"][list(NAMES)]
    w4, w26, base, fast = indicators(c)
    rows = []
    lines = []
    for symbol, name in NAMES.items():
        y = c[symbol].loc["2024-12-12":]
        top = y.idxmax()
        t = c.index.get_loc(top)
        w = y.loc[top:]
        marks = base[symbol] & fast[symbol] & (w4[symbol] >= 0.25)
        alerts = marks.loc[y.index[0] : top]
        hits = alerts[alerts].index
        r = c[symbol]
        ma = r.rolling(10).mean()
        lost = (r < ma).loc[top:]
        rows.append(
            dict(
                name=name,
                symbol=symbol,
                start_yield=m["dv_ttm"].at[y.index[0], symbol],
                top=str(top.date()),
                r4=w4.at[top, symbol],
                r26=w26.at[top, symbol],
                accel=bool(marks.loc[top]),
                first=str(hits[0].date()) if len(hits) else None,
                first_to_high=r.at[top] / r.at[hits[0]] - 1 if len(hits) else np.nan,
                last4=bool(marks.iloc[t - 3 : t + 1].any()),
                after4=r.iloc[t + 4] / r.iloc[t] - 1 if t + 4 < len(r) else np.nan,
                after13=r.iloc[t + 1 : t + 14].min() / r.iloc[t] - 1
                if t + 13 < len(r)
                else np.nan,
                dd=w.min() / w.iloc[0] - 1,
                lost=str(lost[lost].index[0].date()) if lost.any() else None,
                net=y.iloc[-1] / y.iloc[0] - 1,
            )
        )
        lines.append(
            pd.DataFrame(
                dict(
                    day=y.index,
                    symbol=symbol,
                    name=name,
                    close=y,
                    ma10=ma.loc[y.index],
                    alarm=marks.loc[y.index],
                    yield_ttm=m["dv_ttm"].loc[y.index, symbol],
                )
            )
        )
    pd.concat(lines).to_csv(out / "prices.csv", index=False)
    result = pd.DataFrame(rows)
    result.to_csv(out / "cases.csv", index=False)
    print(result.round(4).to_string(index=False))


def select_first(t, j, spacing=13):
    """Greedy spacing in market weeks, with no future-dependent exclusions."""
    accepted = np.zeros(len(t), bool)
    last = {}
    for ix, (day, code) in enumerate(zip(t, j, strict=True)):
        if day - last.get(code, -spacing) >= spacing:
            accepted[ix] = True
            last[code] = day
    return accepted


def trigger_exit(path, avg):
    """Index of first close below MA after signal, or common horizon."""
    below = path < avg
    below[:, 0] = False
    below[:, -1] = True
    return below.argmax(axis=1)


def study(m, out):
    c = m["close"]
    r4, r26, base, fast = indicators(c)
    eligible = base & m["ok"].eq(1)
    i, j = np.nonzero(eligible.values)
    first = select_first(i, j)
    mature = i + 13 < len(c)
    print("all, matured, selected", len(i), mature.sum(), (mature & first).sum())
    t = i[mature]
    j = j[mature]
    days = c.index[t]
    f = t[:, None] + np.arange(14)
    close = c.values[f, j[:, None]]
    opens = m["open"].values[f, j[:, None]]
    unlocked = m["unlocked"].values[f, j[:, None]]
    hit = fast.values[t, j] & (r4.values[t, j] >= 0.25)
    recent = (eligible & fast & (r4 >= 0.25)).rolling(4).max().values[t, j] > 0
    rel = close / close[:, 0, None] - 1
    complete = np.isfinite(rel).all(axis=1)
    top = (rel[:, 1:].max(axis=1) <= 0) & (rel[:, 1:].min(axis=1) <= -0.2)
    plummet = rel[:, 1:5].min(axis=1) <= -0.2
    near = rel.argmax(axis=1) <= 2
    back = close / np.maximum.accumulate(close, axis=1) - 1
    frame = pd.DataFrame(
        dict(
            day=days.strftime("%Y-%m-%d"),
            symbol=c.columns[j],
            group=style(m["dv_ttm"].values[t, j]),
            first=first[mature],
            complete=complete,
            fast=fast.values[t, j],
            r4=r4.values[t, j],
            r26=r26.values[t, j],
            accel=hit,
            recent=recent,
            top=top,
            plummet=plummet,
            early_top=near & (back.min(axis=1) <= -0.2),
            loss=rel[:, 1:].min(axis=1) <= -0.2,
            more=rel[:, 1:].max(axis=1) >= 0.2,
            hold=rel[:, -1],
        )
    )
    idx = np.arange(len(t))
    for n in (5, 10, 13):
        a = c.rolling(n).mean().values[f, j[:, None]]
        when = trigger_exit(close, a) if n != 13 else np.full(len(idx), 13)
        ok = (unlocked[idx, when] == 1) & (unlocked[:, 0] == 1)
        frame["exit" + str(n)] = np.where(
            ok, opens[idx, when] / opens[:, 0] - 1, np.nan
        )
    frame.to_csv(out / "events.csv", index=False)
    peaks = frame[frame.complete & frame.top]
    print(
        "peaks",
        len(peaks),
        peaks.accel.mean(),
        peaks.recent.mean(),
        peaks.r4.ge(0.25).mean(),
        peaks.plummet.mean(),
    )
    print(
        peaks.groupby("group").agg(
            n=("top", "size"),
            alert=("recent", "mean"),
            r4=("r4", "median"),
            fall=("plummet", "mean"),
        )
    )
    peaks.groupby("group").agg(
        n=("top", "size"),
        alert=("recent", "mean"),
        r4=("r4", "median"),
        fall=("plummet", "mean"),
    ).to_csv(out / "tops.csv")
    subset = frame[frame.complete & frame["first"]].copy()
    rows = []
    for cutoff in [0.15, 0.25, 0.35]:
        for label, df in [
            ("全样本", subset),
            ("2017-2023", subset[subset.day < "2024"]),
            ("2024-2026", subset[subset.day >= "2024"]),
        ]:
            for yes, d in df.groupby(df.fast & (df.r4 >= cutoff)):
                rows.append(
                    dict(
                        period=label,
                        threshold=cutoff,
                        accel=yes,
                        n=len(d),
                        **d[["top", "early_top", "loss", "more", "hold"]]
                        .mean()
                        .to_dict(),
                        median=d.hold.median(),
                    )
                )
    tab = pd.DataFrame(rows)
    print(tab[tab.threshold == 0.25].round(4).to_string(index=False))
    tab.to_csv(out / "summary.csv", index=False)
    exits = []
    selected = subset[subset.accel].dropna(subset=["exit5", "exit10", "exit13"])
    for k in ["exit5", "exit10", "exit13"]:
        x = selected[k]
        exits.append(
            dict(
                rule=k,
                n=len(x),
                avg=x.mean(),
                median=x.median(),
                p10=x.quantile(0.1),
                p90=x.quantile(0.9),
                loss=(x <= -0.2).mean(),
                gain=(x >= 0.2).mean(),
            )
        )
    compare = pd.DataFrame(exits)
    print(compare.round(4).to_string(index=False))
    compare.to_csv(out / "exits.csv", index=False)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("data", "archive", "out"):
        p.add_argument(name, type=Path)
    args = p.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    prepare(args.data, args.archive, args.out)
    m = panels(args.out)
    cases(m, args.out)
    cohorts(m, args.out)
    study(m, args.out)
