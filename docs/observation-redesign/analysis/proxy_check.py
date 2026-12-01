"""检验“普通股票走势”的几种口径与真实截面 20 日涨跌幅中位数的偏差（只读）。

真实值：每只沪深 A 股 t-20→t 复权收盘涨跌幅，取截面中位数（两端都有收盘的股票）。
候选：A 每日中位数连乘；B 每日中位数 20 日求和；C 中证 1000 20 日涨跌幅。
输出：analysis/proxy_check.json
"""
import glob
import json
from pathlib import Path

import numpy as np
import polars as pl

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
H = 20


def closes(day: str) -> pl.DataFrame:
    files = glob.glob(str(ROOT / f"data/kline_daily_enriched/date={day}/*.parquet"))
    return (pl.read_parquet(files, columns=["symbol", "close"])
            .filter(pl.col("symbol").str.contains(r"^\d{6}\.(SH|SZ)$") & (pl.col("close") > 0)))


def main() -> None:
    long = json.loads((HERE / "long.json").read_text())
    dates = long["dates"]
    med = np.array([np.nan if v is None else v for v in long["series"]["middle"]])
    csi = np.array([np.nan if v is None else v for v in long["series"]["000852.SH"]])
    hs = np.array([np.nan if v is None else v for v in long["series"]["000300.SH"]])
    ends = list(range(len(dates) - 250, len(dates), 5))
    cache: dict[str, pl.DataFrame] = {}
    rows = []
    for t in ends:
        a, b = dates[t - H], dates[t]
        for d in (a, b):
            if d not in cache:
                cache[d] = closes(d)
        j = cache[a].join(cache[b], on="symbol", suffix="_e")
        true = float((100 * (j["close_e"] / j["close"] - 1)).median())
        window = med[t - H + 1:t + 1] / 100
        rows.append({"end": b, "true_median": true, "stocks": j.height,
                     "chained": float(100 * (np.prod(1 + window) - 1)), "summed": float(100 * window.sum()),
                     "csi1000": float(100 * (csi[t] / csi[t - H] - 1)) if not np.isnan(csi[t] * csi[t - H]) else None,
                     "hs300": float(100 * (hs[t] / hs[t - H] - 1)) if not np.isnan(hs[t] * hs[t - H]) else None})
    stats = {}
    for key in ("chained", "summed", "csi1000"):
        pairs = [(r[key], r["true_median"]) for r in rows if r[key] is not None]
        err = np.array([p - q for p, q in pairs])
        stats[key] = {"n": len(pairs), "mean_err": float(err.mean()), "mae": float(np.abs(err).mean()),
                      "max_abs": float(np.abs(err).max()), "corr": float(np.corrcoef(*zip(*pairs))[0, 1])}
    (HERE / "proxy_check.json").write_text(json.dumps({"horizon": H, "stats": stats, "rows": rows}, ensure_ascii=False, indent=1))
    for k, v in stats.items():
        print(k, {a: round(b, 3) for a, b in v.items()})
    print(rows[-1])
    # 逐日真实序列：最近 250 日的截面 20 日涨跌幅中位数；最近 120 日相对窗口起点的截面中位数
    true20, since = [], []
    start = dates[-120]
    for t in range(len(dates) - 250, len(dates)):
        for d in (dates[t - H], dates[t], start):
            if d not in cache:
                cache[d] = closes(d)
        j = cache[dates[t - H]].join(cache[dates[t]], on="symbol", suffix="_e")
        true20.append(float((100 * (j["close_e"] / j["close"] - 1)).median()))
        if t >= len(dates) - 120:
            k = cache[start].join(cache[dates[t]], on="symbol", suffix="_e")
            since.append(float((100 * (k["close_e"] / k["close"] - 1)).median()))
    (HERE / "true_median.json").write_text(json.dumps({"dates250": dates[-250:], "median20": true20,
                                                       "dates120": dates[-120:], "since_start": since}))
    print("true 20d median last", round(true20[-1], 2), "since start last", round(since[-1], 2))


if __name__ == "__main__":
    main()
