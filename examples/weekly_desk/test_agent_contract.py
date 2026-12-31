"""Validate the public read surface and the optional MCP bridge without a running server.

Run via pytest in the backend environment for Tier A. Run this file as a script
with the separate mcp-server dependencies to exercise core and weekly MCP tools.
"""

import asyncio
import json
from pathlib import Path

DAILY = "/api/kline/daily"
OVERVIEW = "/api/overview/market"
REGIME = "/api/regime/latest"
EXT_ROWS = "/api/ext-data/{config_id}/rows"
WEEKLY = "/api/extensions/research.weekly-desk/v1/"
WEEKLY_TOOLS = {
    "get_mainline_context": ("mainline-context", dict(q="算力")),
    "get_mainline_changes": ("mainline-changes", dict(offset=0, limit=3)),
    "get_research_universe": ("research-universe", dict(q="PCB")),
    "get_research_context": ("research-context", dict(symbol="300476.SZ")),
    "get_weekly_candidates": (
        "candidates",
        dict(q="德明利", concept="存储芯片", evidence="reentry"),
    ),
    "get_early_alerts": ("alerts", dict(alert_weeks=3)),
    "get_sector_rotation": ("sectors", dict(industry="电子")),
    "get_stock_weekly_profile": ("profile", dict(symbol="001309.SZ", weeks=4)),
    "get_signal_history": ("history", dict(bucket="focus")),
    "get_concept_members": ("concepts", dict(concept="存储芯片")),
    "get_weekly_risk": ("risk", dict(symbol="001309.SZ", peak_drop=0.15)),
}


def test_weekly_desk_public_contract(monkeypatch, tmp_path):
    import httpx
    from fastapi import FastAPI

    from app.bootstrap import routers
    from app.config import settings
    from app.services.api_gateway import required_scope
    from examples.weekly_desk.backend import extension

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    # Mount the real extension alongside the host routes without loading local installs.
    monkeypatch.setattr(routers, "configure_backend_extensions", lambda app: (None, []))
    app = FastAPI()
    routers.register_routers(app)
    extension.setup(app)

    async def contract():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.get("/api/openapi.json?tier=a")
            response.raise_for_status()
            return response.json()["paths"]

    public = asyncio.run(contract())
    for endpoint in ("discover", "changes", "risk", "swing", "review", "plans"):
        path = f"/api/extensions/{extension.EXTENSION_ID}/{endpoint}"
        assert "get" in app.openapi()["paths"][path]
        assert not required_scope("GET", path)
        assert path not in public

    for endpoint in (
        "cohort-review",
        "recent-picks",
        "market-cycle",
        "mainline-tracking",
        "guide",
    ):
        path = f"/api/extensions/{extension.EXTENSION_ID}/{endpoint}"
        assert path not in public and path not in app.openapi()["paths"]
        assert not required_scope("GET", path)

    private = {
        "research-history",
        "research-changes",
        "research-watchlist",
        "research-delta",
    }
    names = [value[0] for value in WEEKLY_TOOLS.values()] + [
        "advice",
        "research-result",
        *private,
    ]
    assert {path for path in public if path.startswith(WEEKLY)} == {
        WEEKLY + n for n in names
    }
    for name in names:
        path = WEEKLY + name
        method, scope = (
            ("POST", "read:advice") if name == "advice" else ("GET", "read:weekly")
        )
        if name in private:
            scope = "read:research"
        if name == "research-result":
            method, scope = "POST", "write:research"
        assert required_scope(method, path) == scope
        assert required_scope("GET" if method == "POST" else "POST", path) is None
        assert required_scope(method, path + "/details") is None
        assert "as_of" in {
            p["name"] for p in public[path][method.lower()]["parameters"]
        }
    assert not required_scope("POST", WEEKLY.removesuffix("v1/") + "advice")
    assert "requestBody" in public[WEEKLY + "advice"]["post"]
    reads = {
        DAILY: ("read:market", {"symbol", "days", "start_date", "end_date"}),
        OVERVIEW: ("read:market", {"as_of"}),
        REGIME: ("read:analysis", set()),
        "/api/regime/history": ("read:analysis", {"start", "end"}),
        EXT_ROWS: ("read:ext", {"config_id", "date", "filter", "limit"}),
        "/api/core/v1/financial/history": (
            "read:market",
            {"symbol", "table", "disclosed_before"},
        ),
        "/api/core/v1/industry/history": ("read:market", {"symbol", "start", "end"}),
    }
    for path, (scope, parameters) in reads.items():
        assert required_scope("GET", path) == scope
        assert parameters <= {
            p["name"] for p in public[path]["get"].get("parameters", [])
        }


async def verify_mcp():
    """Exercise MCP's tool dispatcher, substituting only the outbound HTTP transport."""
    import os
    import sys
    from functools import partial
    from unittest.mock import patch

    import httpx

    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "mcp-server/src"))
    env = {
        "TSP_BASE": "http://127.0.0.1:3018",
        "TSP_TOKEN": "tspmcp_local-fixture",
        "TSP_SCOPES": "read:market,read:analysis,read:ext",
    }

    def echo(request):
        if request.method == "POST":
            assert request.url.path in {WEEKLY + "advice", WEEKLY + "research-result"}
            assert request.headers["Authorization"] == "Bearer tspmcp_local-fixture"
            return httpx.Response(
                200,
                json=dict(
                    body=json.loads(request.content), params=dict(request.url.params)
                ),
            )
        assert request.method == "GET"
        assert request.headers["Authorization"] == "Bearer tspmcp_local-fixture"
        return httpx.Response(
            200, json={"path": request.url.path, "params": dict(request.url.params)}
        )

    factory = partial(
        httpx.Client, transport=httpx.MockTransport(echo), trust_env=False
    )
    with patch.dict(os.environ, env), patch.object(httpx, "Client", factory):
        from tsp_mcp_server import server

    tools = {
        t.name: set(t.input_schema["properties"]) for t in await server.mcp.list_tools()
    }
    assert not ({"write_ext_rows", "run_backtest"} & tools.keys())
    assert not any("weekly" in name for name in tools)
    assert "get_financial_history" in tools
    result = await server.mcp.call_tool(
        "get_financial_history", dict(symbol="301377.SZ", disclosed_before="2026-04-10")
    )
    assert not result.is_error
    payload = json.loads(result.content[0].text)
    assert payload["path"] == "/api/core/v1/financial/history"
    assert payload["params"]["disclosed_before"] == "2026-04-10"
    print("get_financial_history GET OK")
    calls = {
        "get_kline": ({"symbol": "603236.SH", "days": 60}, DAILY),
        "get_market_overview": ({}, OVERVIEW),
        "get_regime_state": ({}, REGIME),
        "query_ext_table": (
            {"table": "demo", "filter": "symbol:603236.SH", "limit": 2},
            EXT_ROWS.format(config_id="demo"),
        ),
    }
    for name, (args, path) in calls.items():
        assert tools[name] == args.keys()
        result = await server.mcp.call_tool(name, args)
        assert not result.is_error
        assert json.loads(result.content[0].text) == {
            "path": path,
            "params": {k: str(v) for k, v in args.items() if k != "table"},
        }
        print(name, "GET", path, "OK")
    server._client.close()

    import importlib

    day = "2025-12-26"
    for scope in ("read:weekly", "read:advice", "read:research", "write:research"):
        with (
            patch.dict(os.environ, dict(env, TSP_SCOPES=scope)),
            patch.object(httpx, "Client", factory),
        ):
            importlib.reload(server)
        listed = {t.name: t for t in await server.mcp.list_tools()}
        if scope == "write:research":
            assert set(listed) == {"save_research_result"}
            args = dict(as_of=day, result={"conclusion": "fixture"}, watch=[])
            res = await server.mcp.call_tool("save_research_result", args)
            assert not res.is_error and json.loads(res.content[0].text)["body"] == {
                "watch": [],
                "result": args["result"],
            }
            print("save_research_result OK")
        elif scope == "read:research":
            assert set(listed) == {
                "get_research_history",
                "get_research_changes",
                "get_research_delta",
                "get_research_watchlist",
            }
            for name in listed:
                res = await server.mcp.call_tool(name, dict(as_of=day))
                assert not res.is_error and json.loads(res.content[0].text)[
                    "path"
                ] == WEEKLY + name[4:].replace("_", "-")
                print(name, "OK")
        elif scope == "read:advice":
            assert set(listed) == {"get_trade_advice"}
            account = dict(
                account_day=day,
                assets=100000.0,
                peak=100000.0,
                cash=90000.0,
                verified=True,
                positions=[dict(symbol="001309.SZ", qty=100)],
                watch=[],
                locked=False,
                source_id=None,
            )
            result = await server.mcp.call_tool(
                "get_trade_advice", dict(account, as_of=day)
            )
            assert not result.is_error and json.loads(result.content[0].text) == dict(
                body=account, params=dict(as_of=day)
            )
            print("get_trade_advice POST", WEEKLY + "advice", "OK")
        else:
            assert listed.keys() == WEEKLY_TOOLS.keys() | {
                "explore_research_theme",
                "get_catalyst_reaction",
                "get_market_mainlines",
            }
            lines = await server.mcp.call_tool(
                "get_market_mainlines", dict(as_of=day, industry="机器人", size=3)
            )
            assert not lines.is_error
            mainline = json.loads(lines.content[0].text)
            assert mainline["path"] == WEEKLY + "sectors"
            assert mainline["params"] == {
                "as_of": day,
                "industry": "机器人",
                "size": "3",
                "page": "1",
                "mainlines": "true",
            }
            burst = await server.mcp.call_tool(
                "get_weekly_candidates", dict(as_of=day, route="burst")
            )
            assert not burst.is_error
            assert json.loads(burst.content[0].text)["params"]["route"] == "burst"
            print("get_market_mainlines and burst OK")
            event = await server.mcp.call_tool(
                "get_catalyst_reaction",
                dict(
                    symbol="301377.SZ", event_at="2025-12-24T16:00:00+08:00", as_of=day
                ),
            )
            assert (
                not event.is_error
                and json.loads(event.content[0].text)["params"]["event_at"]
                == "2025-12-24T16:00:00+08:00"
            )
            print("get_catalyst_reaction OK")
            for name, (endpoint, params) in WEEKLY_TOOLS.items():
                args = dict(params, as_of=day)
                if endpoint in {"profile", "risk"}:
                    args["include_evidence"] = True
                if endpoint == "profile":
                    args["include_lifecycle"] = True
                    args["include_research"] = True
                    args["mode"] = "compare"
                    args["compare"] = "600519.SH"
                result = await server.mcp.call_tool(name, args)
                assert not result.is_error
                data = json.loads(result.content[0].text)
                assert data["path"] == WEEKLY + endpoint
                assert (
                    data["params"].keys()
                    <= listed[name].input_schema["properties"].keys()
                )
                assert all(
                    data["params"][k]
                    == (str(v).lower() if isinstance(v, bool) else str(v))
                    for k, v in args.items()
                )
                print(name, "GET", data["path"], "OK")
        server._client.close()


if __name__ == "__main__":
    asyncio.run(verify_mcp())
