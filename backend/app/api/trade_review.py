"""Trade review HTTP contract. Blocking ledger work runs in FastAPI worker threads."""

import sqlite3
from datetime import date
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field, StringConstraints

from app.api.ledger_filters import AccountFilters, LedgerFilters
from app.services.core_data import CoreData, CoreError, LedgerView, _account_ref, cycle_ref
from app.services.trade_review import get_trade, overview, review_selection
from app.services.trade_review_features import features
from app.services.trade_review_import import MAX_UPLOAD
from app.services.trade_review_market import market
from app.services.trade_review_store import (
    Ledger,
    LedgerNotFoundError,
    StalePreviewError,
    safe_filename,
)
from app.services.trade_review_strategies import library_replay

router = APIRouter(prefix='/api/trade-review', tags=['trade-review'])


class AccountCreate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class AccountUpdate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = None


class OpeningCash(BaseModel):
    amount: Annotated[Decimal, Field(ge=0, le=10**15, decimal_places=2)] | None


class EquityMark(BaseModel):
    date: date
    equity: Annotated[Decimal, Field(ge=0, le=10**15, decimal_places=2)] | None


class EquityMarks(BaseModel):
    rows: list[EquityMark] = Field(min_length=1, max_length=10000)


class StrategySnapshot(LedgerFilters):
    strategy_id: str = Field(min_length=1, max_length=128, pattern=r'^[A-Za-z0-9_.-]+$')


def ledger(request):
    return Ledger(request.app.state.repo.store.data_dir)


def call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except CoreError as exc:
        raise HTTPException(exc.status, exc.detail) from exc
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
    return {'accounts': [dict(a, account_ref=_account_ref(a['id'])) for a in call(ledger(request).accounts)]}


@router.post('/accounts')
def create_account(request: Request, body: AccountCreate):
    return call(ledger(request).create_account, body.name)


@router.patch('/accounts/{account_id}')
def update_account(request: Request, account_id: str, body: AccountUpdate):
    if body.name is None:
        raise HTTPException(422, '没有要更新的账户信息')
    return call(ledger(request).update_account, account_id, name=body.name)


@router.put('/accounts/{account_id}/opening-cash')
def set_opening_cash(request: Request, account_id: str, body: OpeningCash):
    call(ledger(request).set_opening_cash, account_id, body.amount)
    return {'ok': True}


@router.put('/accounts/{account_id}/equity-marks')
def set_equity_marks(request: Request, account_id: str, body: EquityMarks):
    call(ledger(request).set_equity_marks, account_id, body.rows)
    return {'ok': True}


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


class OverviewQuery(LedgerFilters):
    batch_id: str | None = None
    batch_ids: list[str] | None = None


@router.get('/overview')
def get_overview(request: Request, query: Annotated[OverviewQuery, Query()]):
    result = call(overview, ledger(request), **query.model_dump(exclude_none=True))
    for trade in result['trades']:
        trade['cycle_id'] = cycle_ref(trade)
    return result


@router.get('/equity')
def get_equity(request: Request, query: Annotated[AccountFilters, Query()]):
    core = CoreData(request.app.state.repo)
    rows, coverage = call(core.dataset, 'ledger.equity', None, **query.model_dump(exclude_none=True))
    return dict(rows=rows, coverage=coverage)


@router.get('/strategy-matches')
def get_strategy_matches(request: Request, query: Annotated[OverviewQuery, Query()]):
    selected, previous, *_ = call(review_selection, ledger(request), **query.model_dump(exclude_none=True))
    view = LedgerView(selected, previous, {})
    rows, coverage = view.matches(view.features(request.app.state.repo, query.end))
    return dict(rows=rows, coverage=coverage)


@router.post('/strategy-snapshot', status_code=201)
def strategy_snapshot(request: Request, body: StrategySnapshot):
    repo = request.app.state.repo
    replay = call(library_replay, repo, getattr(request.app.state, 'strategy_engine', None), body.strategy_id)
    filters = body.model_dump(exclude={'strategy_id'}, exclude_none=True)
    return call(CoreData(repo).create_snapshot, replay=replay, **filters)


@router.get('/features')
def get_features(request: Request, query: Annotated[OverviewQuery, Query()]):
    selected, *_ = call(review_selection, ledger(request), **query.model_dump(exclude_none=True))
    rows, coverage = call(features, request.app.state.repo, selected, query.end)
    return dict(rows=rows, coverage=coverage)


@router.get('/trades/{trade_id}/market')
def get_market(request: Request, trade_id: str, end: date | None = None):
    return market(request.app.state.repo, call(get_trade, ledger(request), trade_id, end), end)
