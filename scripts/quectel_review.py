"""As-of review of Quectel with current public market and quarterly snapshots."""

import json
import argparse
from pathlib import Path
import pandas as pd
import polars as pl
from weekly_climax import panels, LAST, select_first
import numpy as np

SYMBOL = "603236.SH"


def pullbacks(m, out):
    c = m["close"]
    ma10 = c.rolling(10).mean()
    ma20 = c.rolling(20).mean()

    def rps(h):
        scores = (c / c.shift(h) - 1).where(m["ok"].eq(1))
        return 100 * (
            1
            - (scores.rank(axis=1, ascending=False, method="min") - 1).div(
                scores.count(axis=1) - 1, axis=0
            )
        )

    baseline = (
        (rps(13) >= 95)
        & (ma10 > ma20)
        & (ma20 > ma20.shift(4))
        & (c >= ma10)
        & (c <= ma10 * 1.05)
    )
    short = rps(4)
    print("current qualifies", baseline[SYMBOL].iloc[-1], short[SYMBOL].iloc[-1])
    t, j = np.nonzero((baseline & short.notna()).values)
    valid = select_first(t, j) & (t + 13 < len(c))
    t, j = t[valid], j[valid]
    path = c.values[t[:, None] + np.arange(14), j[:, None]] / c.values[t, j, None] - 1
    df = pd.DataFrame(
        dict(
            day=c.index[t].strftime("%Y-%m-%d"),
            symbol=c.columns[j],
            weak=short.values[t, j] < 50,
            full=np.isfinite(path).all(axis=1),
            end=path[:, -1],
            drop=path.min(axis=1) <= -0.2,
            rally=path.max(axis=1) >= 0.2,
        )
    )
    df.to_csv(out / "pullbacks.csv", index=False)
    d = df[df.full]
    result = (
        d.groupby("weak")
        .agg(
            n=("day", "size"),
            median=("end", "median"),
            mean=("end", "mean"),
            loss=("drop", "mean"),
            gain=("rally", "mean"),
        )
        .join(df.groupby("weak").size().rename("initial"))
    )
    print(result.round(4))
    result.to_csv(out / "pullback_summary.csv")


def review(archive, out):
    files = json.loads((archive / "current.json").read_text())["files"]
    cutoff = LAST.replace("-", "")

    def table(k):
        return pl.read_parquet(archive / "objects" / (files[k]["sha256"] + ".parquet"))

    m = panels(out)
    c = m["close"]
    pullbacks(m, out)
    ok = m["ok"].iloc[-1].eq(1)
    member = pl.concat([table(k) for k in files if k.startswith("index_member_all/")])
    sel = (
        member.filter(
            (pl.col("in_date") <= cutoff)
            & (pl.col("out_date").fill_null("99999999") >= cutoff)
        )
        .sort("in_date")
        .unique("ts_code", keep="last")
    )
    l3 = sel.filter(pl.col("ts_code") == SYMBOL)["l3_code"][0]
    groups = {
        "全市场": ok,
        "通信": ok & (m["l1_code"].iloc[-1] == 801770),
        "通信终端及配件": ok
        & c.columns.isin(sel.filter(pl.col("l3_code") == l3)["ts_code"].to_list()),
    }
    concepts = table("dc_index/" + cutoff)
    stocks = table("dc_member/" + cutoff)
    for name in [
        "AI眼镜",
        "智能穿戴",
        "边缘计算",
        "物理AI",
        "AI手机",
        "物联网",
        "光模块",
        "CPO概念",
    ]:
        codes = concepts.filter(pl.col("name") == name)["ts_code"].to_list()
        if codes:
            groups[name] = ok & c.columns.isin(
                stocks.filter(pl.col("ts_code").is_in(codes))["con_code"].to_list()
            )
    above = c.rolling(10).mean().iloc[-1]
    lines = []
    for n in (4, 13, 26, 52):
        ret = c.iloc[-1] / c.iloc[-1 - n] - 1
        for k, members in groups.items():
            vals = ret[members].dropna()
            nvalid = len(vals)
            r = vals.rank(ascending=False, method="min").get(SYMBOL, float("nan"))
            lines.append(
                dict(
                    weeks=n,
                    group=k,
                    count=nvalid,
                    own=ret[SYMBOL],
                    rank=r,
                    rps=100 * (1 - (r - 1) / (nvalid - 1)),
                    median=vals.median(),
                    positive=(vals > 0).mean(),
                    above10=(c.iloc[-1][vals.index] > above[vals.index]).mean(),
                )
            )
    result = pd.DataFrame(lines)
    print(result[result.weeks.isin([4, 13])].round(4).to_string(index=False))
    result.to_csv(out / "peers.csv", index=False)
    z = c[SYMBOL]
    ret = (c / c.shift(13) - 1).where(m["ok"].eq(1))
    rps = 100 * (
        1
        - (ret.rank(axis=1, ascending=False, method="min")[SYMBOL] - 1)
        / (ret.count(axis=1) - 1)
    )
    w = pd.DataFrame(
        dict(
            close=z,
            ma5=z.rolling(5).mean(),
            ma10=z.rolling(10).mean(),
            ma20=z.rolling(20).mean(),
            ma30=z.rolling(30).mean(),
            rps13=rps,
        )
    )
    w = w.loc["2024-12-12":]
    w.to_csv(out / "quectel.csv", index_label="day")
    print(w.tail(9).round(2))
    reports = []
    for y in ["2024", "2025", "2026"]:
        for q in ["0331", "0630", "0930"]:
            record = dict(period=y + q)
            for source, fields in {
                "income_vip": ["total_revenue", "n_income_attr_p", "oper_cost"],
                "cashflow_vip": ["n_cashflow_act"],
                "balancesheet_vip": ["accounts_receiv", "inventories"],
                "fina_indicator_vip": ["profit_dedt", "grossprofit_margin"],
            }.items():
                d = table(source + "/" + y + q).filter(
                    (pl.col("ts_code") == SYMBOL) & (pl.col("ann_date") <= cutoff)
                )
                if "report_type" in d.columns:
                    d = d.filter(pl.col("report_type") == "1")
                item = d.sort("ann_date").row(-1, named=True)
                record.update({k: item[k] for k in fields})
                if source == "income_vip":
                    record["ann"] = item["ann_date"]
            reports.append(record)
    fin = pd.DataFrame(reports)
    print(fin[fin.period.str.endswith("0930")].to_string(index=False))
    fin.to_csv(out / "financial.csv", index=False)


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument("archive", type=Path)
    a.add_argument("out", type=Path)
    args = a.parse_args()
    review(args.archive, args.out)
