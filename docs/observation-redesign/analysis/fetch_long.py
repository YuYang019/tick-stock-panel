"""拉取 2022-01-04 起的长历史观测序列，用于噪声诊断与事件研究（只读）。

输出：analysis/long.json  {dates, series: {id: values}}
指数收盘直接读本地原始日线 data/kline_index_daily（预览接口只覆盖 enriched 的 243 天）。
"""
import json
import urllib.request
from pathlib import Path

import polars as pl

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
BASE = "http://127.0.0.1:3018"
START, END = "2022-01-04", "2026-12-01"


def market(field: str) -> dict:
    return {"kind": "market", "field": field}


def line(id_: str, inputs: dict, formula: str = "a", unit: str = "%") -> dict:
    return {"id": id_, "name": id_, "style": "line", "formula": formula, "unit": unit, "inputs": inputs}


def rank(name: str, days: int) -> str:
    return f"100 * (ts_rank({name}, {days + 1}) - 1) / {days}"


FIELDS = {
    "width": "breadth_above_ma20_pct", "up": "breadth_up_pct", "middle": "breadth_median_return_pct",
    "lower": "breadth_return_p10", "upper": "breadth_return_p90", "limit": "breadth_limit_down_pct",
    "activity": "breadth_relative_amount", "concentration": "breadth_top20_amount_pct",
    "amount": "breadth_amount", "net": "breadth_net_advances_norm20_pct",
}
UNITS = {"activity": "倍", "amount": "元"}
SERIES = [line(k, {"a": market(v)}, unit=UNITS.get(k, "%")) for k, v in FIELDS.items()]
ref = lambda f: {"kind": "series", "field": f}  # noqa: E731
SERIES += [
    line("width-stress", {"a": ref("width")}, f"100 - ({rank('a', 120)})", "分位"),
    line("tail-stress", {"a": ref("lower")}, f"100 - ({rank('a', 120)})", "分位"),
    line("limit-stress", {"a": ref("limit")}, rank("a", 120), "分位"),
    line("pressure", {"w": ref("width-stress"), "p": ref("tail-stress"), "d": ref("limit-stress")},
         "(50 * w + 25 * p + 25 * d) / 100", "分"),
]


def preview(series: list[dict]) -> dict:
    body = {"days": 500, "start": START, "end": END, "series": series}
    req = urllib.request.Request(BASE + "/api/observation-workbench/preview", data=json.dumps(body).encode(),
                                 method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as resp:
        return json.load(resp)


def main() -> None:
    # 接口单次最多 12 条：原值一批；压力分及其依赖另一批
    batches = [SERIES[:10], [SERIES[0], SERIES[3], SERIES[5], *SERIES[10:]]]
    out = {"dates": None, "series": {}, "status": {}}
    for batch in batches:
        data = preview(batch)
        if out["dates"] is None:
            out["dates"] = data["dates"]
        assert data["dates"] == out["dates"], "两批交易日轴不一致"
        out["series"].update({s["id"]: s["values"] for s in data["series"]})
        out["status"].update({s["id"]: s.get("status") for s in data["series"]})
    idx = (pl.scan_parquet(str(ROOT / "data/kline_index_daily/**/*.parquet"), hive_partitioning=True,
                           extra_columns="ignore")
           .filter(pl.col("symbol").is_in(["000300.SH", "000852.SH"]))
           .select("symbol", "date", "close").collect())
    for symbol in ["000300.SH", "000852.SH"]:
        m = {str(d): c for d, c in idx.filter(pl.col("symbol") == symbol).select("date", "close").iter_rows()}
        out["series"][symbol] = [m.get(d) for d in out["dates"]]
    (HERE / "long.json").write_text(json.dumps(out))
    print(len(out["dates"]), out["dates"][0], out["dates"][-1], out["status"])
    print({k: sum(v is not None for v in vals) for k, vals in out["series"].items()})


if __name__ == "__main__":
    main()
