"""噪声诊断、单侧平滑候选、截断测试与事件研究（只读，输入 long.json）。

输出：analysis/diagnostics.json、analysis/smoothed.json
"""
import json
import math
from pathlib import Path
from statistics import median

import numpy as np

HERE = Path(__file__).parent
METRICS = ["middle", "lower", "upper", "up", "width", "limit", "activity", "concentration", "net", "pressure"]
LABELS = {"middle": "个股涨跌幅中位数", "lower": "下尾 P10", "upper": "上尾 P90", "up": "上涨占比",
          "width": "站上 MA20 占比", "limit": "收盘跌停占比", "activity": "相对成交额", "concentration": "前 20 成交占比",
          "net": "20 日净腾落（归一）", "pressure": "市场压力分"}


def arr(values):
    return np.array([np.nan if v is None else float(v) for v in values])


# ---- 单侧（因果）变换：t 时刻只用 <= t 的数据 ----
def ma(x, n):
    out = np.full_like(x, np.nan)
    for t in range(n - 1, len(x)):
        w = x[t - n + 1:t + 1]
        if not np.isnan(w).any():
            out[t] = w.mean()
    return out


def ewma(x, span):
    a = 2 / (span + 1)
    out = np.full_like(x, np.nan)
    s = np.nan
    for t, v in enumerate(x):
        if np.isnan(v):
            out[t] = s
            continue
        s = v if np.isnan(s) else a * v + (1 - a) * s
        out[t] = s
    return out


def prior_rank(x, n):
    """与工作台 priorRank 等价：当日值在此前 n 日中的分位（0–100），不含当日比较对象之外的未来。"""
    out = np.full_like(x, np.nan)
    for t in range(n, len(x)):
        w = x[t - n:t + 1]
        if np.isnan(w).any():
            continue
        out[t] = 100 * (np.sum(w[:-1] < w[-1]) + 0.5 * np.sum(w[:-1] == w[-1])) / n
    return out


def centered_ma(x, n):
    """反例：居中均线，使用未来数据。"""
    h = n // 2
    out = np.full_like(x, np.nan)
    for t in range(h, len(x) - h):
        w = x[t - h:t + h + 1]
        if not np.isnan(w).any():
            out[t] = w.mean()
    return out


TRANSFORMS = {"raw": lambda x: x, "ma5": lambda x: ma(x, 5), "ma20": lambda x: ma(x, 20),
              "ewma10": lambda x: ewma(x, 10), "rank250": lambda x: prior_rank(x, 250),
              "centered_ma21": lambda x: centered_ma(x, 21)}


def truncation_ok(fn, x, cut):
    full = fn(x)[:cut]
    part = fn(x[:cut])
    both = ~(np.isnan(full) & np.isnan(part))
    return bool(np.allclose(full[both], part[both], equal_nan=True, atol=1e-9))


def autocorr(x, lag):
    a, b = x[:-lag], x[lag:]
    m = ~np.isnan(a) & ~np.isnan(b)
    return float(np.corrcoef(a[m], b[m])[0, 1]) if m.sum() > 30 else None


def noise_ratio(x):
    """日变化标准差 / 20 日均线的 20 日变化标准差：越大，单日噪声相对中期趋势越强。"""
    d1 = np.diff(x)
    trend = ma(x, 20)
    d20 = trend[20:] - trend[:-20]
    return float(np.nanstd(d1) / np.nanstd(d20)) if np.nanstd(d20) > 0 else None


def reversals_per_month(x):
    """日变化方向翻转次数 / 月（21 交易日）。"""
    d = np.sign(np.diff(x))
    d = d[~np.isnan(d) & (d != 0)]
    flips = np.sum(d[1:] != d[:-1])
    return float(flips / (len(d) / 21)) if len(d) else None


def forward_return(close, h):
    out = np.full_like(close, np.nan)
    out[:-h] = 100 * (close[h:] / close[:-h] - 1)
    return out


def state_study(signal, close, h):
    """非重叠触发（首次进入状态）后 h 日沪深 300 收益，对照全部普通起点。"""
    fwd = forward_return(close, h)
    events, last_end = [], -1
    for t in range(1, len(signal)):
        if signal[t] and not signal[t - 1] and t >= last_end and not np.isnan(fwd[t]):
            window = close[t:t + h + 1]
            events.append({"t": t, "ret": float(fwd[t]), "adverse": float(100 * (np.nanmin(window) / close[t] - 1))})
            last_end = t + h
    base = fwd[~np.isnan(fwd)]
    rets = [e["ret"] for e in events]
    return {"n": len(events), "median": median(rets) if rets else None,
            "hit": (sum(r > 0 for r in rets) / len(rets)) if rets else None,
            "worst_adverse": min((e["adverse"] for e in events), default=None),
            "base_median": float(np.median(base)), "base_hit": float(np.mean(base > 0)),
            "events": events}


def bucket_study(score, close, h, edges=(0, 20, 40, 60, 80, 100.01)):
    """按分位桶统计 h 日后收益（逐日、重叠样本，仅作描述）。"""
    fwd = forward_return(close, h)
    rows = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (score >= lo) & (score < hi) & ~np.isnan(fwd)
        r = fwd[m]
        rows.append({"bucket": f"{lo:g}–{min(hi, 100):g}", "days": int(m.sum()),
                     "median": float(np.median(r)) if len(r) else None, "hit": float(np.mean(r > 0)) if len(r) else None})
    return rows


def clean(o):
    if isinstance(o, float) and (math.isnan(o) or math.isinf(o)):
        return None
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, list):
        return [clean(v) for v in o]
    if isinstance(o, (np.floating,)):
        return clean(float(o))
    return o


def main() -> None:
    long = json.loads((HERE / "long.json").read_text())
    dates, S = long["dates"], {k: arr(v) for k, v in long["series"].items()}
    close = S["000300.SH"]
    cut = len(dates) - 60
    diag = {"window": [dates[0], dates[-1]], "n_days": len(dates), "metrics": {}, "truncation": {}, "states": {}, "buckets": {}}
    for k in METRICS:
        x = S[k]
        diag["metrics"][k] = {"label": LABELS[k], "valid": int((~np.isnan(x)).sum()),
                              "ac1": autocorr(x, 1), "ac5": autocorr(x, 5), "ac20": autocorr(x, 20),
                              "noise_ratio": noise_ratio(x), "reversals_month": reversals_per_month(x),
                              "reversals_month_ma5": reversals_per_month(ma(x, 5)),
                              "reversals_month_ma20": reversals_per_month(ma(x, 20)),
                              "reversals_month_ewma10": reversals_per_month(ewma(x, 10))}
        diag["truncation"][k] = {name: truncation_ok(fn, x, cut) for name, fn in TRANSFORMS.items()}
    # 历史分位（不含未来）与状态
    width_rank = prior_rank(S["width"], 250)
    width5_rank = prior_rank(ma(S["width"], 5), 250)
    activity5_rank = prior_rank(ma(S["activity"], 5), 250)
    states = {
        "宽度极弱：站上MA20占比 250 日分位 ≤ 10": width_rank <= 10,
        "宽度极强：站上MA20占比 250 日分位 ≥ 90": width_rank >= 90,
        "压力高：市场压力分 ≥ 80": S["pressure"] >= 80,
        "成交过热：相对成交额 MA5 的 250 日分位 ≥ 90": activity5_rank >= 90,
        "预设·全市场恐慌：MA20 占比 ≤ 15 且净腾落 ≤ −10": (S["width"] <= 15) & (S["net"] <= -10),
    }
    for name, sig in states.items():
        sig = np.where(np.isnan(sig.astype(float)), False, sig)
        diag["states"][name] = {f"h{h}": {k: v for k, v in state_study(sig, close, h).items() if k != "events"} | {
            "dates": [dates[e["t"]] for e in state_study(sig, close, h)["events"]]} for h in (5, 20)}
    for name, score in {"站上MA20占比 250 日分位": width_rank, "站上MA20占比 MA5 的 250 日分位": width5_rank,
                        "市场压力分": S["pressure"], "相对成交额 MA5 的 250 日分位": activity5_rank}.items():
        diag["buckets"][name] = {f"h{h}": bucket_study(score, close, h) for h in (5, 20)}
    (HERE / "diagnostics.json").write_text(json.dumps(clean(diag), ensure_ascii=False, indent=1))
    smoothed = {"dates": dates, "series": {}}
    for k in METRICS:
        x = S[k]
        smoothed["series"][k] = {"raw": x, "ma5": ma(x, 5), "ma20": ma(x, 20), "ewma10": ewma(x, 10),
                                 "rank250": prior_rank(x, 250), "rank250_ma5": prior_rank(ma(x, 5), 250), "centered21": centered_ma(x, 21)}
    smoothed["series"]["000300.SH"] = {"raw": close}
    (HERE / "smoothed.json").write_text(json.dumps(clean({"dates": dates, "series": {k: {n: v.tolist() for n, v in d.items()} for k, d in smoothed["series"].items()}})))
    # 摘要
    for k, m in diag["metrics"].items():
        print(f"{m['label']:14s} ac1={m['ac1']:.2f} ac5={m['ac5']:.2f} ac20={m['ac20']:.2f} noise={m['noise_ratio']:.2f} "
              f"rev/m raw={m['reversals_month']:.1f} ma5={m['reversals_month_ma5']:.1f} ewma10={m['reversals_month_ewma10']:.1f} ma20={m['reversals_month_ma20']:.1f} trunc={diag['truncation'][k]}")
    for name, s in diag["states"].items():
        print(name, {h: (v["n"], v["median"] and round(v["median"], 2), v["hit"] and round(v["hit"], 2), v["worst_adverse"] and round(v["worst_adverse"], 2), round(v["base_median"], 2)) for h, v in s.items()})
    for name, b in diag["buckets"].items():
        print(name, [(r["bucket"], r["days"], r["median"] and round(r["median"], 2)) for r in b["h20"]])


if __name__ == "__main__":
    main()
