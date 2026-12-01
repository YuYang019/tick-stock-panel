"""拉取各预设看板的原始观测序列（只读调用本地 /preview 接口）。

用法：python fetch_series.py [base_url] [days]
输出：analysis/raw_<days>.json
"""
import json
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3018"
DAYS = int(sys.argv[2]) if len(sys.argv) > 2 else 500


def post(path: str, body: dict) -> dict:
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as resp:
        return json.load(resp)


def main() -> None:
    presets = json.loads((HERE / "presets.json").read_text())
    out = {}
    for name, view in presets.items():
        if not view["series"]:
            continue
        try:
            data = post("/api/observation-workbench/preview", {"days": DAYS, "series": view["series"]})
        except Exception as exc:  # noqa: BLE001 - 记录失败的预设，继续其他预设
            out[name] = {"error": str(exc)}
            print(name, "ERROR", exc)
            continue
        out[name] = {"view": view, "data": data}
        statuses = {s["id"]: s.get("status") for s in data["series"]}
        print(name, len(data["dates"]), data["dates"][0] if data["dates"] else None,
              data["dates"][-1] if data["dates"] else None, statuses)
    (HERE / f"raw_{DAYS}.json").write_text(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
