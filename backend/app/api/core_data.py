"""Local Core Data v1 HTTP contract."""
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field

from app.services import core_data as data

PREFIX = '/api/core/v1'


class CoreRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                response = await handler(request)
            except RequestValidationError:
                response = JSONResponse({'code': 'invalid_request', 'detail': 'Invalid request parameters'}, 422)
            except data.CoreError as exc:
                response = JSONResponse({'code': exc.code, 'detail': exc.detail}, exc.status)
            response.headers['Cache-Control'] = 'no-store'
            return response

        return handle


router = APIRouter(prefix=PREFIX, tags=['core-data'], route_class=CoreRoute)
Asset = Literal['stock', 'etf', 'index']
Group = Literal['close_year', 'close_quarter', 'account', 'market', 'symbol']
Limit = Annotated[int, Query(ge=1, le=500)]
Cursor = Annotated[str | None, Query(max_length=128)]
Symbol = Annotated[str | None, Query(min_length=1, max_length=32)]


class SnapshotIn(BaseModel):
    model_config = ConfigDict(extra='forbid')
    start: date | None = None
    end: date | None = None
    account_id: str | None = Field(default=None, min_length=1, max_length=64)


def service(request: Request) -> data.CoreData:
    repo = getattr(request.app.state, 'repo', None)
    if repo is None:
        raise data.CoreError(503, 'repository_unavailable', 'Local repository is not ready')
    return data.CoreData(repo)


@router.get('/catalog')
def catalog():
    return data.catalog()


@router.get('/schema/{dataset}')
def schema(dataset: str):
    return data.schema(dataset)


@router.post('/snapshots', status_code=201)
def create_snapshot(request: Request, body: SnapshotIn):
    return service(request).create_snapshot(body.start, body.end, body.account_id)


@router.get('/snapshots')
def list_snapshots(request: Request, cursor: Cursor = None, limit: Limit = 100):
    rows = service(request).list_snapshots()
    return data.page(rows, {}, None, cursor, limit, ['snapshots'])


@router.get('/snapshots/{snapshot_id}')
def snapshot_detail(request: Request, snapshot_id: str):
    return service(request).snapshot_detail(snapshot_id)


@router.get('/ledger/summary')
def summary(request: Request, group_by: Group = 'close_year', snapshot_id: str | None = None):
    return service(request).summary(group_by, snapshot_id)


@router.get('/ledger/cycles')
def cycles(request: Request, closed: bool | None = None, snapshot_id: str | None = None,
           cursor: Cursor = None, limit: Limit = 100):
    svc = service(request)
    rows, coverage = svc.dataset('ledger.cycles', snapshot_id)
    if closed is not None:
        rows = [row for row in rows if row['closed'] == closed]
    return data.page(rows, coverage, snapshot_id, cursor, limit, ['ledger.cycles', closed])


@router.get('/ledger/fills')
def fills(request: Request, closed: bool | None = None, snapshot_id: str | None = None,
          cursor: Cursor = None, limit: Limit = 100):
    svc = service(request)
    rows, coverage = svc.dataset('ledger.fills', snapshot_id)
    if closed is not None:
        rows = [row for row in rows if row['closed'] == closed]
    return data.page(rows, coverage, snapshot_id, cursor, limit, ['ledger.fills', closed])


@router.get('/market/align')
def align(request: Request, snapshot_id: str | None = None, cursor: Cursor = None, limit: Limit = 100):
    rows, coverage = service(request).dataset('market.align', snapshot_id)
    return data.page(rows, coverage, snapshot_id, cursor, limit, ['market.align'])


@router.get('/quality/gaps')
def gaps(request: Request, dataset: str = 'bars.daily', snapshot_id: str | None = None,
         cursor: Cursor = None, limit: Limit = 100):
    rows, coverage = service(request).gaps(dataset, snapshot_id)
    return data.page(rows, coverage, snapshot_id, cursor, limit, ['quality.gaps', dataset])


@router.get('/instruments')
def instruments(request: Request, symbol: Symbol = None, asset_type: Asset | None = None,
                snapshot_id: str | None = None, cursor: Cursor = None, limit: Limit = 100):
    rows, coverage = service(request).dataset('instruments', snapshot_id)
    symbol = symbol.strip().upper() if symbol is not None else None
    rows = [row for row in rows if (symbol is None or row['symbol'] == symbol)
            and (asset_type is None or row['asset_type'] == asset_type)]
    return data.page(rows, coverage, snapshot_id, cursor, limit, ['instruments', symbol, asset_type])


@router.get('/bars/daily')
def bars(request: Request, symbol: Symbol = None, start: date | None = None, end: date | None = None,
         asset_type: Asset | None = None, snapshot_id: str | None = None, cursor: Cursor = None, limit: Limit = 100):
    rows, coverage = service(request).bars(symbol, start, end, asset_type, snapshot_id)
    return data.page(rows, coverage, snapshot_id, cursor, limit,
                     ['bars.daily', symbol, str(start), str(end), asset_type])


HistorySymbol = Annotated[str, Query(min_length=1, max_length=32)]
FinancialTable = Literal['metrics', 'income', 'balance_sheet', 'cash_flow', 'shares']


@router.get('/financial/history')
def financial_history(request: Request, symbol: HistorySymbol, table: FinancialTable = 'metrics',
                      start: date | None = None, end: date | None = None,
                      disclosed_before: date | None = None, snapshot_id: str | None = None,
                      cursor: Cursor = None, limit: Limit = 100):
    """Filter stored reports by inclusive period bounds and optionally an exclusive recorded disclosure cutoff."""
    rows, coverage = service(request).financial_history(symbol, table, start, end, disclosed_before, snapshot_id)
    return data.page(rows, coverage, None, cursor, limit, ['financial.history'])


@router.get('/industry/history')
def industry_history(request: Request, symbol: HistorySymbol, start: date | None = None,
                     end: date | None = None, snapshot_id: str | None = None,
                     cursor: Cursor = None, limit: Limit = 100):
    """Filter exact archived classification observations by inclusive archive date bounds."""
    rows, coverage = service(request).industry_history(symbol, start, end, snapshot_id)
    return data.page(rows, coverage, None, cursor, limit, ['industry.history'])
