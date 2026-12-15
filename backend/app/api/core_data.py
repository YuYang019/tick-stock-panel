"""Local Core Data v1 HTTP contract."""
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field

from app.api.ledger_filters import AccountFilters, LedgerFilters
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


class LedgerQuery(LedgerFilters):
    snapshot_id: str | None = None

    def filters(self):
        return self.model_dump(include=set(LedgerFilters.model_fields), exclude_none=True)


class SummaryQuery(LedgerQuery):
    group_by: Group = 'close_year'


class AnalysisQuery(LedgerQuery):
    compact: bool = Field(default=False, description='Omit time series, rankings and rule evidence lists.')


class StrategyQuery(AnalysisQuery):
    strategy_id: str | None = Field(default=None, min_length=1, max_length=100)


class PageParams(BaseModel):
    limit: int = Field(default=100, ge=1, le=500)
    cursor: str | None = Field(default=None, max_length=128)


class EquityQuery(AccountFilters, PageParams):
    snapshot_id: str | None = None


class LedgerPage(LedgerQuery, PageParams):
    cycle_id: str | None = Field(default=None, pattern=r'^cycle_[0-9a-f]{24}$')
    closed: bool | None = None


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
def create_snapshot(request: Request, body: LedgerFilters):
    return service(request).create_snapshot(**body.model_dump(exclude_none=True))


@router.get('/snapshots')
def list_snapshots(request: Request, cursor: Cursor = None, limit: Limit = 100):
    rows = service(request).list_snapshots()
    return data.page(rows, {}, None, cursor, limit, ['snapshots'])


@router.get('/snapshots/{snapshot_id}')
def snapshot_detail(request: Request, snapshot_id: str):
    return service(request).snapshot_detail(snapshot_id)


@router.get('/ledger/summary')
def summary(request: Request, query: Annotated[SummaryQuery, Query()]):
    return service(request).summary(query.group_by, query.snapshot_id, **query.filters())


@router.get('/ledger/performance')
def performance(request: Request, query: Annotated[AnalysisQuery, Query()]):
    """Closed, verifiable CNY cycles only. Ratios are decimals. Frozen snapshots exclude live filters."""
    metrics, coverage = service(request).dataset('ledger.performance', query.snapshot_id, **query.filters())
    if query.compact:
        metrics = {key: value for key, value in metrics.items() if key not in ('daily', 'monthly', 'by_symbol')}
    return dict(performance=metrics, coverage=coverage, snapshot_id=query.snapshot_id)


@router.get('/ledger/behaviors')
def behaviors(request: Request, query: Annotated[AnalysisQuery, Query()]):
    rows, coverage = service(request).dataset('ledger.behaviors', query.snapshot_id, **query.filters())
    if query.compact:
        rows = [{k: v for k, v in r.items() if k not in ('cycle_ids', 'by_account')} for r in rows]
    return dict(rows=rows, coverage=coverage, snapshot_id=query.snapshot_id)


@router.get('/ledger/equity')
def equity(request: Request, query: Annotated[EquityQuery, Query()]):
    """Per-account estimates. Only account and date filters or a full-account snapshot are valid."""
    filters = query.model_dump(include=set(AccountFilters.model_fields), exclude_none=True)
    rows, coverage = service(request).dataset('ledger.equity', query.snapshot_id, **filters)
    key = ['ledger.equity', query.model_dump(mode='json', include=set(filters))]
    return data.page(rows, coverage, query.snapshot_id, query.cursor, query.limit, key)


@router.get('/ledger/strategy-matches')
def strategy_matches(request: Request, query: Annotated[StrategyQuery, Query()]):
    """Compare entry-rule groups. Reads frozen strategy replays without running user code."""
    rows, coverage = service(request).dataset('ledger.strategy_matches', query.snapshot_id, **query.filters())
    if query.strategy_id:
        rows = [r for r in rows if r['strategy_id'] == query.strategy_id]
        if not rows:
            raise data.CoreError(404, 'strategy_not_found', 'Strategy absent in this projection')
    if query.compact:
        for row in rows:
            for group in ('matched', 'control'):
                row[group].pop('cycle_ids', None)
    return dict(rows=rows, coverage=coverage, snapshot_id=query.snapshot_id)


def ledger_page(request, name, query):
    filters = query.filters()
    rows, coverage = service(request).dataset(name, query.snapshot_id, **filters)
    if query.cycle_id is not None:
        rows = [row for row in rows if row['cycle_id'] == query.cycle_id]
    if query.closed is not None:
        rows = [row for row in rows if row['closed'] == query.closed]
    if name == 'ledger.features' and (query.cycle_id is not None or query.closed is not None):
        from app.services.trade_review_features import feature_summary

        coverage = dict(coverage, summary=feature_summary(rows))
    key = [name, query.closed, query.cycle_id, query.model_dump(mode='json', include=set(filters))]
    return data.page(rows, coverage, query.snapshot_id, query.cursor, query.limit, key)


@router.get('/ledger/features')
def features(request: Request, query: Annotated[LedgerPage, Query()]):
    "Pre-entry context, holding excursions and post-event returns in local trading sessions."
    return ledger_page(request, 'ledger.features', query)


@router.get('/ledger/cycles')
def cycles(request: Request, query: Annotated[LedgerPage, Query()]):
    return ledger_page(request, 'ledger.cycles', query)


@router.get('/ledger/fills')
def fills(request: Request, query: Annotated[LedgerPage, Query()]):
    return ledger_page(request, 'ledger.fills', query)


@router.get('/ledger/executions')
def executions(request: Request, query: Annotated[LedgerPage, Query()]):
    """Live only. Separate read:executions grant required for sensitive buyer/seller economics."""
    return ledger_page(request, 'ledger.executions', query)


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
