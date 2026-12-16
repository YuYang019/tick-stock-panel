"""Open-vocabulary exploration. Keep mentions, related products and evidence separate."""

import json


def explore(read, theme, clues, as_of, limit):
    terms = {}
    for raw in [theme, *clues]:
        key = raw.strip()
        if not 1 <= len(key) <= 64:
            return "请输入 1 至 64 字的公开概念、产品、工艺或代码"
        terms.setdefault(key.casefold(), key)
    if len(clues) > 8 or not 1 <= limit <= 30:
        return "一次最多补充 8 个检索词，每词取 1 至 30 条"
    rows, coverage, snapshot = {}, [], None
    for term in terms.values():
        raw = read("research-universe", {"q": term, "as_of": as_of, "limit": limit})
        try:
            reply = json.loads(raw)
            meta = reply["meta"]
            stamp = {k: meta[k] for k in ("as_of", "day", "source_id", "p0_sha256")}
            stamp["concept_day"] = meta["coverage"]["concept_day"]
            if snapshot is not None and stamp != snapshot:
                return "行业或行情截面发生变化，请重新查询同一观察周"
            snapshot = stamp
            as_of = stamp["as_of"]
            hits = reply["items"]
            coverage.append(
                dict(
                    term=term,
                    total=reply["total"],
                    returned=len(hits),
                    more=reply["total"] > len(hits),
                )
            )
            for item in hits:
                row = rows.setdefault(
                    item["symbol"],
                    {
                        "symbol": item["symbol"],
                        "name": item["name"],
                        "industry": item.get("industry"),
                        "rps": item.get("rps"),
                        "matches": [],
                        "evidence": "仅标签或代码命中，主营待核实",
                    },
                )
                row["matches"].append({"term": term, "fields": item["matched"]})
        except (ValueError, KeyError, TypeError):
            return "查询未完成，不能据此判定没有候选。" + raw[:160]
    return json.dumps(
        {
            "theme": theme.strip(),
            "snapshot": snapshot,
            "coverage": coverage,
            "candidates": list(rows.values()),
            "next": "查原始披露、收入和交付。没有直接命中时按终端、部件、材料、工艺和公开披露代码继续查，保留未知。结果不参与交易评分。",
        },
        ensure_ascii=False,
    )
