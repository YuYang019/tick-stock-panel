import json
from types import SimpleNamespace

import polars as pl
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.custom.observation_workbench import routes
from app.services import ai_provider

ENDPOINT = "/api/observation-workbench/ai/draft"
WIDTH = "market:breadth_above_ma20_pct"
CHIP = "index:000685.SH"
CSI = "index:000300.SH"


@pytest.fixture
def setup(monkeypatch, tmp_path):
    app = FastAPI()
    app.state.repo = SimpleNamespace(store=SimpleNamespace(data_dir=tmp_path),
                                    get_instruments_asset=lambda _: pl.DataFrame({
                                        "symbol": ["000685.SH", "000300.SH", "000001.SH"],
                                        "name": ["科创芯片", "沪深 300", "上证指数"],
                                    }))
    app.include_router(routes.router)
    monkeypatch.setattr(ai_provider, "ai_configured", lambda: True)
    monkeypatch.setattr(ai_provider, "current_ai_model", lambda: "test-model")
    monkeypatch.setattr(ai_provider, "is_codex_cli_provider", lambda: False)
    state = SimpleNamespace(calls=[], answer=None)

    async def generate(messages, **kwargs):
        state.calls.append(messages)
        if isinstance(state.answer, Exception):
            raise state.answer
        return state.answer if isinstance(state.answer, str) else json.dumps(state.answer)

    monkeypatch.setattr(ai_provider, "generate_ai_text", generate)
    return TestClient(app), state


def draft(*curves, axis="raw"):
    return {"type": "draft", "draft": {"title": "测试图", "axis": axis, "curves": list(curves)}}


def request_draft(client, prompt="画站上 20 日线比例", **kwargs):
    response = client.post(ENDPOINT, json={"prompt": prompt, "max_curves": 6, **kwargs})
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("application/x-ndjson")
    first, last = map(json.loads, response.text.splitlines())
    assert first == {"type": "progress"}
    return last


def test_draft_and_follow_up_only_use_local_catalog_metadata(setup, tmp_path):
    client, state = setup
    state.answer = draft({"source": CHIP, "recipe": "relative", "benchmark": CSI})
    first = request_draft(client, "画科创芯片相对沪深300的20日强弱")
    assert first["draft"] == state.answer["draft"]
    assert first["sources"] == {CHIP: {"kind": "index", "field": "close", "symbol": "000685.SH"},
                                CSI: {"kind": "index", "field": "close", "symbol": "000300.SH"}}
    state.answer = draft(*first["draft"]["curves"], {"source": CHIP, "recipe": "mean", "period": 20})
    second = request_draft(client, "再加一条均线", previous=first["draft"])
    assert second["draft"]["curves"][0] == first["draft"]["curves"][0]
    for messages in state.calls:
        context = json.loads(messages[1]["content"])
        assert {item["id"] for item in context["catalog"] if item["id"].startswith("index:")} == {CHIP, CSI}
        assert all(set(item) == {"id", "name", "unit", "description"} for item in context["catalog"])
    assert json.loads(state.calls[1][1]["content"])["previous"] == first["draft"]
    assert not (tmp_path / "user_data").exists()


def test_clarification_resolves_only_explicit_stock_selection(setup):
    client, state = setup
    question = {"question": "请选择要观察的股票。", "needs_source": True}
    state.answer = {"type": "clarification", **question}
    assert request_draft(client, "画 600519.SH") == state.answer
    assert not any(item["id"].startswith("stock:") for item in json.loads(state.calls[-1][1]["content"])["catalog"])
    state.answer = draft({"source": "stock:600519.SH", "recipe": "raw"})
    chosen = {"kind": "stock", "field": "close", "symbol": "600519.SH"}
    result = request_draft(client, "画 600519.SH", selected=[chosen], clarification=question)
    assert result["sources"] == {"stock:600519.SH": chosen}
    context = json.loads(state.calls[-1][1]["content"])
    assert context["prompt"] == "画 600519.SH" and context["clarification"] == question


@pytest.mark.parametrize("answer", [
    "not json",
    draft({"source": WIDTH, "recipe": "mean", "period": 513}),
    draft({"source": WIDTH, "recipe": "raw", "period": 20}),
    draft({"source": "stock:600519.SH", "recipe": "raw"}),
    draft({"source": WIDTH, "recipe": "ratio", "benchmark": WIDTH}),
    draft({"source": WIDTH, "recipe": "relative"}),
    draft({"source": WIDTH, "recipe": "raw", "formula": "a"}),
    draft({"source": WIDTH, "recipe": "raw"}, axis="base100"),
    draft(*[{"source": WIDTH, "recipe": "raw"}] * 7),
])
def test_invalid_model_output_does_not_produce_a_draft(setup, answer):
    client, state = setup
    state.answer = answer
    result = request_draft(client)
    assert result["type"] == "error" and result["message"]
    assert len(state.calls) == 1


def test_timeout_and_provider_error_are_sanitized(setup):
    client, state = setup
    state.answer = TimeoutError("internal detail")
    assert request_draft(client) == {"type": "error", "message": "AI 生成超时，请重试。"}
    state.answer = RuntimeError("internal detail")
    assert request_draft(client) == {"type": "error", "message": "AI 生成失败，请检查 AI 设置或重试。"}


def test_missing_ai_configuration_does_not_call_provider(setup, monkeypatch):
    client, state = setup
    monkeypatch.setattr(ai_provider, "ai_configured", lambda: False)
    assert client.post(ENDPOINT, json={"prompt": "站上20日线比例", "max_curves": 1}).status_code == 503
    assert not state.calls
