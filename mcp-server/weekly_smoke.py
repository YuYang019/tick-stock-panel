"""Exercise the installed weekly desk over MCP stdio with real quotes, never a real account."""

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def check(client, options):
    await client.initialize()
    names = {tool.name for tool in (await client.list_tools()).tools}
    stamp = None

    async def call(name, **params):
        nonlocal stamp
        if name not in names:
            raise RuntimeError(f"{name} 未注册，请核对 MCP 版本与 TSP_SCOPES")
        output = await client.call_tool(
            name, dict(as_of=options.as_of, **params), read_timeout_seconds=200
        )
        text = output.content[0].text
        if output.is_error or not text.startswith("{"):
            raise RuntimeError(f"{name} 失败，{text[:150]}")
        data = json.loads(text)
        meta = data["meta"]
        version = tuple(
            meta[k] for k in ("day", "source_id", "p0_sha256", "version", "schema")
        )
        if meta["schema"] != "weekly-desk.v1" or (
            stamp is not None and stamp != version
        ):
            raise RuntimeError(f"{name} 版本或日期变化，请整批重查")
        stamp = version
        print(name, "OK", meta["day"], meta["version"], data.get("total", ""))
        return data

    symbol = options.symbol
    profile = await call(
        "get_stock_weekly_profile", symbol=symbol, weeks=4, include_history=False,
        **({"include_evidence": True} if options.evidence else {}),
    )
    if profile["stock"]["symbol"] != symbol:
        raise RuntimeError("个股代码不一致")
    await call("get_weekly_candidates", q=symbol, size=2)
    await call("get_early_alerts", size=2)
    await call("get_sector_rotation", size=2)
    await call("get_signal_history", q=symbol, size=2)
    risk = await call("get_weekly_risk", symbol=symbol, weeks=4,
                      **({"include_evidence": True} if options.evidence else {}))
    if options.evidence:
        context = profile["evidence_v2"]
        if (context != risk.get("evidence_v2") or context["day"] != stamp[0]
                or context["daily"]["as_of"] != stamp[0]
                or any(x["confirmed_on"] > stamp[0] for x in context["events"])):
            raise RuntimeError("个股和风险证据未对齐")
        print("EVIDENCE", context["version"], context["daily"]["stage"], context["scores"]["general"]["total"])
    concepts = profile["stock"].get("concepts")
    concept = options.concept or (concepts[0] if concepts else None)
    if not concept:
        raise RuntimeError("该股无概念，需补齐当期归档或指定 --concept")
    await call("get_concept_members", concept=concept, size=2)
    if options.mainline:
        if {"get_research_delta", "save_research_result"} & names:
            raise RuntimeError("公开验收不应加载研究读写工具")
        directory = await call("get_mainline_context", q=options.mainline, limit=10)
        if not directory["items"]:
            raise RuntimeError("未找到当周可研究的方向，请另选关键词")
        key = directory["items"][0]["scope_id"]
        moves = await call("get_mainline_changes", scope_id=key)
        if moves["through"] != directory["through"] or moves["total"] != 1:
            raise RuntimeError("方向变化日期或数量不匹配")
        sample, assignments = None, set()
        for lane in ("overview", "industry", "valuation", "challenge", "update"):
            report = await call("get_mainline_context", scope_id=key, lane=lane)
            task = report["research_task"]
            if (task["scope_id"] != key or task["through"] != directory["through"]
                    or task["lane"] != lane or task["response_template"]["task_id"] != task["task_id"]
                    or "approved_previous" in report or "approved_previous" in task):
                raise RuntimeError("分工、截止日期或模板不一致")
            fixed = (task["evidence_id"], task["symbols"])
            if sample and sample != fixed:
                raise RuntimeError("分工未使用同一份公开证据")
            sample = fixed
            assignments.add(task["task_id"])
        if len(assignments) != 5:
            raise RuntimeError("分工任务没有独立标识")
        print("MAINLINE PASS", directory["through"], len(sample[1]), "家，五种分工")
    if options.demo_advice:
        example = await call(
            "get_trade_advice",
            account_day=profile["meta"]["day"],
            source_id=profile["meta"]["source_id"],
            verified=True,
            cash=420000,
            peak=420000,
            assets=420000,
            positions=[],
            watch=[symbol],
        )
        item = example["items"][0]
        if item["symbol"] != symbol or example["execution"] != "next_open_review_only":
            raise RuntimeError("试算响应不匹配")
        print("虚拟空仓", symbol, item["action"], item["target"], "股")
    print("WEEKLY SMOKE PASS")


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", action="store_true", help="核对 5.6 的结构证据、评分和确认时点")
    parser.add_argument("--as-of", help="YYYY-MM-DD")
    parser.add_argument("--mainline", help="5.40 起，按关键词核对主线、变化及五种公开研究任务")
    parser.add_argument("--symbol", default="001309.SZ")
    parser.add_argument("--concept", help="东财概念全名，默认选用该股首个概念")
    parser.add_argument(
        "--demo-advice", action="store_true", help="额外试算虚拟空仓，需 read:advice"
    )
    options = parser.parse_args()
    if not os.environ.get("TSP_TOKEN"):
        parser.error("需要 TSP_TOKEN")
    server = StdioServerParameters(
        command=sys.executable,
        args=["-m", "tsp_mcp_server.server"],
        cwd=Path(__file__).resolve().parent / "src",
        env={
            "TSP_TOKEN": os.environ["TSP_TOKEN"],
            "TSP_BASE": os.getenv("TSP_BASE", "http://127.0.0.1:3018"),
            "TSP_SCOPES": "read:weekly,read:advice"
            if options.demo_advice
            else "read:weekly",
        },
    )
    async with stdio_client(server) as streams, ClientSession(*streams) as client:
        await check(client, options)


if __name__ == "__main__":
    asyncio.run(main())
