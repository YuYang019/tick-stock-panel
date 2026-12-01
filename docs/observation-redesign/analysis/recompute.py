"""用逐股原始日线独立复算市场宽度读数，并与页面接口原值对照（只读）。

口径按 backend/app/services/market_breadth.py：沪深 A 股（6 位代码 .SH/.SZ，含 ST），
成交量 > 0 且收益有限为有效样本；收益用前收盘计算，除权日用 ex_factor 调整前收盘。
输出：analysis/recompute.json
"""
import json
from pathlib import Path

import polars as pl

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
DAYS = ["2026-11-24", "2026-11-27", "2026-11-30", "2026-12-01"]


def load(day_list: list[str]) -> pl.DataFrame:
    frames = []
    for day in day_list:
        files = list((ROOT / f"data/kline_daily/date={day}").glob("*.parquet"))
        frames.append(pl.read_parquet(files).select("symbol", *[pl.col(c).cast(pl.Float64) for c in ("close", "volume", "amount")])
                      .with_columns(pl.lit(day).str.to_date().alias("date")))
    return pl.concat(frames)


def main() -> None:
    long = json.loads((HERE / "long.json").read_text())
    dates = long["dates"]
    need = sorted({dates[dates.index(d) - k] for d in DAYS for k in range(0, 22)})
    frame = load(need).filter(pl.col("symbol").str.contains(r"^\d{6}\.(SH|SZ)$")).sort("symbol", "date")
    adj = (pl.read_parquet(ROOT / "data/adj_factor/all.parquet").select("symbol", pl.col("trade_date").alias("date"), "ex_factor"))
    frame = frame.join(adj, on=["symbol", "date"], how="left").with_columns(
        pl.col("close").shift(1).over("symbol").alias("prev"), pl.col("date").shift(1).over("symbol").alias("prev_date"))
    rows, compare = [], {}
    for convention in ("mul", "div"):
        factor = pl.col("ex_factor").fill_null(1.0)
        adj_prev = pl.col("prev") / factor if convention == "mul" else pl.col("prev") * factor
        f = frame.with_columns((pl.col("close") / adj_prev - 1).alias("ret"))
        out = {}
        for day in DAYS:
            d = pl.lit(day).str.to_date()
            prev_day = pl.lit(dates[dates.index(day) - 1]).str.to_date()
            g = f.filter((pl.col("date") == d) & (pl.col("prev_date") == prev_day))
            valid = g.filter(pl.col("ret").is_finite() & (pl.col("volume") > 0))
            ret = valid["ret"] * 100
            traded = g.filter(pl.col("volume") > 0)
            amounts = (f.filter(pl.col("volume") > 0).group_by("date").agg(pl.col("amount").sum()).sort("date"))
            prior = amounts.filter(pl.col("date") < d).tail(20)["amount"].median()
            today_amount = traded["amount"].sum()
            out[day] = {"samples": valid.height, "up_pct": 100 * (ret > 0).sum() / valid.height,
                        "median": ret.median(), "p10": ret.quantile(0.1, "linear"), "p90": ret.quantile(0.9, "linear"),
                        "top20_pct": 100 * traded["amount"].top_k(20).sum() / today_amount,
                        "relative_amount": today_amount / prior}
        compare[convention] = out
    page = {day: {"up_pct": long["series"]["up"][dates.index(day)], "median": long["series"]["middle"][dates.index(day)],
                  "p10": long["series"]["lower"][dates.index(day)], "p90": long["series"]["upper"][dates.index(day)],
                  "top20_pct": long["series"]["concentration"][dates.index(day)],
                  "relative_amount": long["series"]["activity"][dates.index(day)]} for day in DAYS}
    best = min(compare, key=lambda c: sum(abs(compare[c][d]["median"] - page[d]["median"]) for d in DAYS))
    for day in DAYS:
        for key, value in page[day].items():
            mine = compare[best][day][key]
            rows.append({"date": day, "metric": key, "page": value, "independent": mine, "abs_diff": abs(mine - value)})
    result = {"convention": best, "samples": {d: compare[best][d]["samples"] for d in DAYS}, "rows": rows}
    (HERE / "recompute.json").write_text(json.dumps(result, ensure_ascii=False, indent=1))
    print("convention", best, result["samples"])
    for row in rows:
        print(f"{row['date']} {row['metric']:16s} page={row['page']:.4f} indep={row['independent']:.4f} diff={row['abs_diff']:.2e}")


if __name__ == "__main__":
    main()
