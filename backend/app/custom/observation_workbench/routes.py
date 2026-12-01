import json
import logging
import sqlite3
from datetime import date
from pathlib import Path
from threading import Event, Lock
from typing import Annotated, Literal, Self

import polars as pl
from anyio import create_task_group, to_thread
from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import Field, ValidationError, field_validator, model_validator
from starlette.responses import StreamingResponse

from app.data_providers.base import ProviderRequestError
from app.market_time import cn_today
from app.services import ai_provider
from app.services.fs_utils import atomic_write_text
from app.services.heavy_job_limiter import (
    HeavyJobLimitTimeoutError,
    memory_admission_block,
    shared_heavy_job_limiter,
)
from app.services.ndjson_heartbeat import with_heartbeat
from app.services.shared_work import WorkBusyError

from . import ai_draft, crowding, disclosures, funding, publications, research, service, sync_status

router = APIRouter(prefix="/api/observation-workbench", tags=["observation-workbench"])
_board_lock = Lock()
logger = logging.getLogger(__name__)


class Board(service.Spec):
    id: str = Field(pattern=service.ID_PATTERN)
    name: str = Field(min_length=1, max_length=60)
    view: service.View

    @field_validator("name")
    @classmethod
    def normalize_name(cls, name: str) -> str:
        if not name.strip():
            raise ValueError("看板名称不能为空")
        return name.strip()


class BoardLibrary(service.Spec):
    schema_version: Literal[3] = 3
    revision: int = Field(default=0, ge=0, strict=True)
    boards: list[Board] = Field(default_factory=list, max_length=24)

    @model_validator(mode="after")
    def check_unique_boards(self) -> Self:
        if len({board.id for board in self.boards}) != len(self.boards):
            raise ValueError("看板 ID 重复")
        return self


def _repository(request: Request):
    repo = getattr(request.app.state, "repo", None)
    if repo is None:
        raise HTTPException(503, "数据仓库尚未就绪")
    return repo


def _board_path(request: Request) -> Path:
    return _repository(request).store.data_dir / "user_data" / "observation_research_boards.json"


def _load_library(path: Path) -> BoardLibrary:
    try:
        data = json.loads(path.read_bytes())
    except FileNotFoundError:
        return BoardLibrary()
    return BoardLibrary.model_validate(data)


def _write_library(path: Path, library: BoardLibrary) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_text(path, library.model_dump_json(exclude_none=True) + "\n")


def restore_boards(path: Path, payload: bytes, *, allow_overwrite: bool) -> bool:
    try:
        library = BoardLibrary.model_validate_json(payload)
    except ValidationError as exc:
        raise ValueError("观测看板格式无效或版本不兼容") from exc
    with _board_lock:
        if path.exists():
            if not allow_overwrite:
                return False
            current = _load_library(path)
            library.revision = max(current.revision, library.revision) + 1
        _write_library(path, library)
    return True


@router.get("/catalog")
def catalog(request: Request):
    root = _repository(request).store.data_dir
    try:
        route = sync_status.resolve(root, sync_status.FUND)
        active = route.active or route.target
    except ValueError:
        active = None
    return {**service.catalog(_repository(request)), "fund_disclosure_sources": [active] if active else []}


class FundLookup(disclosures.ReportKey):
    as_of: date


def _published_report(root, key):
    try:
        route = sync_status.resolve(root, sync_status.FUND)
        active = route.active or route.target
        if not active or (key.provider and key.provider != active):
            raise ValueError('请刷新当前季报来源')
        return key.model_copy(update={'provider': active})
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


def _crowding(request, key):
    if not key.period <= key.as_of <= cn_today():
        raise HTTPException(422, '截止日须在报告期末和今天之间')
    try:
        root = _repository(request).store.data_dir
        return crowding.compare(root, _published_report(root, key))
    except (OSError, ValueError, KeyError) as exc:
        raise HTTPException(503, '本地季报快照无法读取') from exc


@router.get('/fund-crowding')
def fund_crowding(request: Request, key: Annotated[crowding.Selection, Query()]):
    return _crowding(request, key)


@router.post('/fund-crowding/interpret')
async def interpret_crowding(request: Request, key: crowding.Selection):
    return await crowding.interpret(await to_thread.run_sync(_crowding, request, key))


@router.get('/publications')
def observation_publications(request: Request):
    try:
        return publications.list_publications(_repository(request).store.data_dir)
    except (OSError, ValueError) as exc:
        raise HTTPException(409, '共享指标库不可读，原文件已保留') from exc


@router.post('/publications')
def publish_observation(request: Request, body: publications.Published):
    try:
        return publications.publish(_repository(request).store.data_dir, body)
    except (OSError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/fund-disclosures")
def fund_disclosure(request: Request, key: Annotated[FundLookup, Query()]):
    if key.as_of > cn_today():
        raise HTTPException(422, "截止日不能晚于今天")
    try:
        root = _repository(request).store.data_dir
        return disclosures.compare(root, _published_report(root, key), key.as_of)
    except (OSError, ValueError, KeyError) as exc:
        raise HTTPException(503, "本地季报快照无法读取") from exc


@router.post("/fund-disclosures/sync")
def sync_disclosure(request: Request, key: disclosures.ReportKey):
    return _sync(request, sync_status.FUND, key.provider, report=key)


@router.post("/check")
def check(body: service.CheckRequest):
    return service.check(body)


class SyncSource(service.Spec):
    provider: str | None = Field(default=None, min_length=1, max_length=80)


class Subscription(SyncSource):
    enabled: bool


class SubscriptionSelection(service.Spec):
    selections: dict[service.Identifier, Annotated[str, Field(min_length=1, max_length=80)]] = Field(min_length=1, max_length=12)


class SyncPack(SyncSource):
    days: Literal[60, 120, 250, 400, 1250] = 400


class SubscriptionChanges(service.Spec):
    changes: dict[service.Identifier, bool] = Field(min_length=1, max_length=32)


def _settings_action(action, *args):
    try:
        return action(*args)
    except BlockingIOError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (sqlite3.Error, OSError, pl.exceptions.PolarsError) as exc:
        raise HTTPException(503, '本地配置或快照暂不可用') from exc


@router.patch('/subscriptions')
def subscription_changes(request: Request, body: SubscriptionChanges):
    _settings_action(sync_status.subscriptions, _repository(request).store.data_dir, body.changes)
    return {'saved': list(body.changes)}


@router.post("/data-packs/{key}/sync")
def sync_pack(request: Request, key: str, body: SyncPack):
    if key not in funding.PACKS:
        raise HTTPException(404, "未知数据包")
    if body.days == 1250 and key not in {"valuation", "margin"}:
        raise HTTPException(422, "长历史补数目前支持沪深 300 估值和沪深融资")
    return _sync(request, key, body.provider, days=body.days)


@router.get('/sync-status')
def status(request: Request):
    scheduler = getattr(request.app.state, 'scheduler', None)
    job = scheduler.get_job(f'extension:{sync_status.JOB}') if scheduler and scheduler.running else None
    try:
        return {**sync_status.overview(_repository(request).store.data_dir),
                'next_tick': job.next_run_time if job else None, 'memory_block': memory_admission_block()}
    except (sqlite3.Error, OSError, pl.exceptions.PolarsError) as exc:
        raise HTTPException(503, '本地同步状态暂不可读') from exc


@router.put('/subscriptions/{key}')
def subscribe(request: Request, key: str, body: Subscription):
    try:
        sync_status.subscribe(_repository(request).store.data_dir, key, body.provider, body.enabled)
        return {'enabled': body.enabled}
    except BlockingIOError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (sqlite3.Error, OSError, pl.exceptions.PolarsError) as exc:
        raise HTTPException(503, '订阅或快照暂不可读写') from exc


@router.put('/subscriptions')
def subscribe_selection(request: Request, body: SubscriptionSelection):
    try:
        sync_status.subscribe_many(_repository(request).store.data_dir, body.selections)
        return {'enabled': list(body.selections)}
    except BlockingIOError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (sqlite3.Error, OSError, pl.exceptions.PolarsError) as exc:
        raise HTTPException(503, '订阅或快照暂不可读写') from exc


@router.post('/sync-status/{key}/check')
def check_dataset(request: Request, key: str, body: SyncSource):
    if key not in funding.PACKS and key != sync_status.FUND:
        raise HTTPException(404, '未知观测数据集')
    return _sync(request, key, body.provider)


def _sync(request, key, provider, **options):
    root = _repository(request).store.data_dir
    try:
        with shared_heavy_job_limiter.slot(timeout=0):
            return sync_status.run(root, key, provider, **options)
    except HeavyJobLimitTimeoutError as exc:
        raise HTTPException(409, memory_admission_block() or '后台任务繁忙，请稍后检查') from exc
    except WorkBusyError as exc:
        raise HTTPException(409, '后台任务繁忙，请稍后检查') from exc
    except BlockingIOError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ProviderRequestError as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (OSError, sqlite3.Error, pl.exceptions.PolarsError) as exc:
        raise HTTPException(503, "数据格式或读写异常，原快照未更新") from exc


@router.post("/ai/compose")
async def compose_observation(request: Request, body: ai_draft.ComposeRequest):
    if not await to_thread.run_sync(ai_provider.ai_configured):
        raise HTTPException(503, "请先在 AI 设置中配置可用的模型。")
    try:
        return await ai_draft.compose(_repository(request), body)
    except ai_draft.DraftError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (TimeoutError, OSError, RuntimeError, ValueError) as exc:
        logger.warning("观测表单生成失败: %s", type(exc).__name__)
        raise HTTPException(503, "AI 暂时无法匹配观测，可继续手动选择。") from exc


@router.post("/ai/draft")
async def generate_draft(request: Request, body: ai_draft.DraftRequest):
    if not await to_thread.run_sync(ai_provider.ai_configured) or not (
        ai_provider.current_ai_model() or ai_provider.is_codex_cli_provider()
    ):
        raise HTTPException(503, "请先在 AI 设置中配置可用的模型。")
    repo = _repository(request)

    async def events():
        yield json.dumps({"type": "progress"})
        try:
            payload = await ai_draft.generate(repo, body)
        except ai_draft.DraftError as exc:
            payload = {"type": "error", "message": str(exc)}
        except TimeoutError:
            payload = {"type": "error", "message": "AI 生成超时，请重试。"}
        except (OSError, RuntimeError, ValueError) as exc:
            logger.warning("观测工作台 AI 生成失败: %s", type(exc).__name__)
            payload = {"type": "error", "message": "AI 生成失败，请检查 AI 设置或重试。"}
        yield json.dumps(payload, ensure_ascii=False)

    async def stream():
        async for line in with_heartbeat(events()):
            yield line + "\n"

    return StreamingResponse(stream(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/preview")
async def preview(request: Request, body: service.Preview):
    repo = _repository(request)
    return await _run_observation(request, lambda cancelled: to_thread.run_sync(lambda: service.preview(repo, body, cancelled=cancelled)))


async def _run_observation(request, compute):
    cancelled = Event()
    outcome = Response(status_code=499)

    async def watch_disconnect() -> None:
        while (await request.receive())["type"] != "http.disconnect":
            pass
        cancelled.set()
        tasks.cancel_scope.cancel()

    async with create_task_group() as tasks:
        tasks.start_soon(watch_disconnect)
        try:
            outcome = await compute(cancelled.is_set)
        except service.PreviewCancelledError:
            outcome = Response(status_code=499)
        except ValueError as exc:
            outcome = exc
        finally:
            cancelled.set()
            tasks.cancel_scope.cancel()
    if isinstance(outcome, ValueError):
        raise HTTPException(422, str(outcome)) from outcome
    return outcome


@router.get("/boards")
def boards(request: Request) -> dict:
    return _read_library(_board_path(request)).model_dump(mode="json", exclude_none=True)


@router.post("/events")
async def events(request: Request, body: research.EventRequest):
    repo = _repository(request)
    return await _run_observation(request, lambda cancelled: to_thread.run_sync(lambda: research.study(repo, body, cancelled=cancelled)))


@router.post("/ai/interpret")
async def interpret(request: Request, body: research.InterpretRequest):
    repo = _repository(request)
    return await _run_observation(request, lambda cancelled: research.interpret(repo, body, cancelled=cancelled))


@router.get("/ai/model")
def model():
    return {"model": ai_provider.current_ai_model() or ("Codex CLI" if ai_provider.is_codex_cli_provider() else "")}


def _read_library(path: Path) -> BoardLibrary:
    try:
        return _load_library(path)
    except (OSError, ValueError) as exc:
        raise HTTPException(409, "看板配置不可读或版本不兼容，已保留原文件") from exc


@router.put("/boards", response_model_exclude_none=True)
def save_boards(request: Request, body: BoardLibrary) -> BoardLibrary:
    path = _board_path(request)
    with _board_lock:
        current = _read_library(path)
        if current.revision != body.revision:
            raise HTTPException(409, "看板已在别处更新，刷新列表后重试")
        saved = body.model_copy(update={"revision": current.revision + 1})
        try:
            _write_library(path, saved)
        except OSError as exc:
            raise HTTPException(503, "看板无法保存，原文件未更新") from exc
    return saved
