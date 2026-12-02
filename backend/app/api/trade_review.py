"""Trade review HTTP contract. Blocking ledger work runs in FastAPI worker threads."""

import sqlite3
from datetime import date
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, StringConstraints

from app.services.trade_review import get_trade, overview
from app.services.trade_review_import import MAX_UPLOAD
from app.services.trade_review_market import market
from app.services.trade_review_store import (
    Ledger,
    LedgerNotFoundError,
    StalePreviewError,
    safe_filename,
)

router = APIRouter(prefix='/api/trade-review', tags=['trade-review'])


class AccountCreate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class AccountUpdate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = None


def ledger(request):
    return Ledger(request.app.state.repo.store.data_dir)


def call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except LedgerNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except StalePreviewError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except sqlite3.Error as exc:
        raise HTTPException(503, '复盘存储暂不可用，请稍后重试') from exc


@router.get('/accounts')
def accounts(request: Request):
    return {'accounts': call(ledger(request).accounts)}


@router.post('/accounts')
def create_account(request: Request, body: AccountCreate):
    return call(ledger(request).create_account, body.name)


@router.patch('/accounts/{account_id}')
def update_account(request: Request, account_id: str, body: AccountUpdate):
    if body.name is None:
        raise HTTPException(422, '没有要更新的账户信息')
    return call(ledger(request).update_account, account_id, name=body.name)


@router.get('/batches')
def batches(request: Request):
    return {'batches': call(ledger(request).batches)}


def _import(request, file, account_id, *, commit=False, confirm_lines='', preview_token=None):
    content = file.file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        raise HTTPException(413, '交割单不能超过 8 MiB')
    try:
        confirmed = frozenset(int(part) for part in confirm_lines.split(',')) if confirm_lines else frozenset()
    except ValueError as exc:
        raise HTTPException(422, '确认行号必须为逗号分隔的整数') from exc
    return call(ledger(request).ingest, account_id, safe_filename(file.filename or ''), content,
                commit=commit, confirmed_lines=confirmed, preview_token=preview_token)


@router.post('/import/preview')
def preview(request: Request, file: Annotated[UploadFile, File()], account_id: Annotated[str | None, Form()] = None):
    return _import(request, file, account_id)


@router.post('/import/commit')
def commit(request: Request, file: Annotated[UploadFile, File()], account_id: Annotated[str, Form()],
           confirm_lines: Annotated[str, Form(max_length=100_000)] = '',
           preview_token: Annotated[str | None, Form(max_length=64)] = None):
    return _import(request, file, account_id, commit=True, confirm_lines=confirm_lines, preview_token=preview_token)


@router.get('/overview')
def get_overview(request: Request, account_id: str | None = None, batch_id: str | None = None,
                 start: date | None = None, end: date | None = None,
                 batch_ids: Annotated[list[str] | None, Query()] = None):
    return call(overview, ledger(request), account_id=account_id, batch_id=batch_id,
                start=start, end=end, batch_ids=batch_ids)


@router.get('/trades/{trade_id}/market')
def get_market(request: Request, trade_id: str):
    return market(request.app.state.repo, call(get_trade, ledger(request), trade_id))
