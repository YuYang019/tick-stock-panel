"""Core Data v1: read projections, with no provider pulls or ledger writes."""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from collections import Counter
from contextlib import closing, contextmanager
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import uuid4

from app.services.fs_utils import atomic_write_text
from app.services.trade_review import VERSION as REBUILD_VERSION
from app.services.trade_review import behaviors, select_cycles
from app.services.trade_review_store import Ledger, LedgerNotFoundError
from app.services.trade_review_summary import (
    SUMMARY_OUTCOMES,
    cycle_totals,
    holding_days,
    performance,
    summarize,
)

GROUPS = ('close_year', 'close_quarter', 'account', 'market', 'symbol')
CYCLE_METRICS = dict(net_outcome=None, unit_capital_return=None, holding_calendar_days=None)
DATASETS = {
    'ledger.performance': ('/ledger/performance', 'read:ledger', True,
        'Realized CNY closed cycles, after fees. Ratios are decimals. Null means no sample or undefined. '
        'Win rate includes flats in the denominator. Payoff = mean win / absolute mean loss. '
        'Profit factor = total wins / absolute total losses. Expectancy = net cash per realized cycle. '
        'Daily cumulative P&L is not portfolio equity. Monthly and daily series use close record dates. '
        'compact=true omits daily, monthly and by_symbol. Each series has cycles and realized_pnl, '
        'keyed by date, month and symbol respectively. Daily also includes cumulative_pnl.'),
    'ledger.behaviors': ('/ledger/behaviors', 'read:ledger', True,
        'Rule matches against other eligible closed CNY cycles. cycle_ids link to ledger.cycles. '
        'History precedes the start date. Descriptive only. compact=true omits cycle_ids and by_account.'),
    'ledger.equity': ('/ledger/equity', 'read:equity', True,
        'Estimated end-of-day CNY equity per account, using full history and raw closes. Account and date filters only. '
        'Net flows exclude transfers from P&L. Deposits at open, withdrawals at close. NAV starts at 1 and resets '
        'after gaps. Period returns and drawdowns in coverage.accounts require a complete window.'),
    'ledger.strategy_matches': ('/ledger/strategy-matches', 'read:ledger', True,
        'Descriptive entry rules using the previous local session. Matched and control groups have cycle_ids, '
        'win_rate, realized_pnl, expectancy and mean_excess_5d. Unknown observations are excluded, not misses. '
        'Optional library_entry snapshots replay the current strategy, not historical signals. compact omits IDs.'),
    'ledger.features': ('/ledger/features', 'read:ledger', True,
        'Raw daily price ratios for verified mainland cycles. Only entry_context uses pre-entry bars '
        '(previous close vs MA20, 5-session momentum and volume vs preceding 5, benchmark vs MA20). '
        'Retrospective labels: holding.mfe/mae use boundary closes and intervening highs/lows; '
        'post_entry/post_exit use 1/3/5/10 local sessions after first entry/final exit. Each observation '
        'has date, asset_return, benchmark_return, excess_return (difference), reason and benchmark_reason. '
        'Null means unavailable. coverage.summary aggregates all filtered cycles before paging.'),
    'ledger.executions': ('/ledger/executions', 'read:executions', False,
        'Sensitive live-only fills. Broker price, quantity, cash fees and signed net cash. '
        'Currency applies to cash, not necessarily to price. Unverified currency is null.'),

    'ledger.summary': ('/ledger/summary', 'read:ledger', True,
                       'Only cost-verifiable closed CNY cycles contribute to cash totals and outcomes. '
                       'Win/loss means are arithmetic means within each sign; losses remain negative.'),
    'ledger.cycles': ('/ledger/cycles', 'read:ledger', True,
                      'Rebuilt from full pre-end history; selected by any fill in the broker-record window. '
                      'Unit capital return is net cash divided by total buy cash outflow, a decimal ratio.'),
    'ledger.fills': ('/ledger/fills', 'read:ledger', True, 'Buy/sell markers in the broker-record window; no execution economics, broker or batch identifiers.'),
    'market.align': ('/market/align', 'read:ledger', True, 'Exact daily close lookup for each cycle marker, with independent trade and settlement-proxy coverage.'),
    'quality.gaps': ('/quality/gaps', 'read:market', True, 'Last local daily integrity scan, not a guarantee of complete data.'),
    'instruments': ('/instruments', 'read:market', True, 'Local current instrument master; snapshot date bounds do not apply.'),
    'bars.daily': ('/bars/daily', 'read:market', False, 'Confirmed local raw daily OHLCV; symbol required; maximum 366 calendar days per request.'),
    'financial.history': ('/financial/history', 'read:market', False, 'Local financial report periods and recorded announcement dates, not point-in-time values or a restatement history.'),
    'industry.history': ('/industry/history', 'read:market', False, 'Dated local THS industry observations only, not effective historical membership.'),
}
FILL_FIELDS = ('fill_id:string cycle_id:string account_id:string symbol:string closed:boolean side:string '
               'trade_date:date|null settlement_date:date|null date_basis:string')
FIELDS = {
    'ledger.performance': (
        'currency:string cycles:integer realized_cycles:integer realized_ratio:number|null '
        'open_cycles:integer unknown_cycles:integer unverified_currency_cycles:integer proxy_cycles:integer '
        'realized_pnl:number|null fees:number|null all_cycle_fees:number|null fee_to_gross_profit:number|null '
        'win_cycles:integer loss_cycles:integer flat_cycles:integer win_rate:number|null '
        'avg_net_win:number|null avg_net_loss:number|null expectancy:number|null payoff_ratio:number|null '
        'profit_factor:number|null largest_win_share:number|null max_consecutive_losses:integer|null '
        'median_holding_calendar_days:number|null holding_samples:integer close_days:integer avg_cycles_per_close_day:number|null '
        'daily:object[] monthly:object[] by_symbol:object[]'),
    'ledger.behaviors': (
        'id:string title:string detail:string count:integer total:integer control_count:integer pnl:number '
        'matched_mean_pnl:number|null control_mean_pnl:number|null recurrence_rate:number|null '
        'largest_share:number|null history_count:integer history_total:integer history_recurrence_rate:number|null '
        'cycle_ids:string[] by_account:object[]'),
    'ledger.equity': ('account_id:string date:date valuation_source:string|null cash:number|null market_value:number|null equity:number|null '
                      'net_flow:number pnl:number|null daily_return:number|null nav:number|null drawdown:number|null '
                      'holdings:integer exposure:number|null largest_weight:number|null reason:string|null'),
    'ledger.strategy_matches': ('strategy_id:string name:string rule:string source:string eligible:integer '
                                'excluded:object match_rate:number|null matched:object control:object'),
    'ledger.features': ('cycle_id:string symbol:string status:string closed:boolean start:date end:date '
                        'date_basis:string benchmark_symbol:string|null reason:string|null entry_context:object|null '
                        'holding:object|null post_entry:array post_exit:array'),
    'ledger.executions': FILL_FIELDS + ' currency:string|null price:number qty:number fees:number net:number ordering_verified:boolean',

    'ledger.summary': ('group:string currency:string date_basis:string|null cycles:integer realized_cycles:integer '
                       'realized_pnl:number|null fees:number|null net_win_cycles:integer|null net_loss_cycles:integer|null '
                       'net_flat_cycles:integer|null avg_net_win:number|null avg_net_loss:number|null '
                       'avg_win_unit_capital_return:number|null avg_loss_unit_capital_return:number|null'),
    'ledger.cycles': ('cycle_id:string account_id:string symbol:string market:string currency:string|null start:date '
                      'end:date closed:boolean status:string date_basis:string cost_flags:string[] fill_count:integer '
                      'net_outcome:string|null unit_capital_return:number|null holding_calendar_days:integer|null'),
    'ledger.fills': FILL_FIELDS,
    'market.align': 'cycle_id:string symbol:string asset_type:string|null benchmark_symbol:string|null points:object[]',
    'quality.gaps': 'asset_type:string date:date kind:string reason:string symbols:string[] symbol_count:integer repairable:boolean repair_suggestion:object',
    'instruments': 'symbol:string name:string asset_type:string',
    'bars.daily': 'symbol:string date:date open:number high:number low:number close:number volume:number|null amount:number|null',
    'financial.history': 'symbol:string table:string period_end:date disclosure_date:date|null disclosure_status:string values:object',
    'industry.history': 'symbol:string as_of:date industry:string',
}


class CoreError(Exception):
    def __init__(self, status: int, code: str, detail: str):
        super().__init__(detail)
        self.status, self.code, self.detail = status, code, detail


def _encode(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True, allow_nan=False)


def _digest(value) -> str:
    return hashlib.sha256(_encode(value).encode()).hexdigest()


def schema(dataset: str) -> dict:
    if dataset not in DATASETS:
        raise CoreError(404, 'unknown_dataset', 'Unknown Core Data dataset')
    route, scope, frozen, description = DATASETS[dataset]
    return dict(dataset=dataset, version=1, path='/api/core/v1' + route, scope=scope,
                snapshot_supported=frozen, description=description,
                fields=[dict(zip(('name', 'type'), field.split(':'), strict=True)) for field in FIELDS[dataset].split()])


def catalog() -> dict:
    return dict(version=1, datasets=[schema(name) for name in DATASETS],
                snapshots={'path': '/api/core/v1/snapshots', 'scope': 'read:ledger', 'method': 'POST',
                           'list_method': 'GET', 'detail_path': '/api/core/v1/snapshots/{snapshot_id}',
                           'account_id': 'Ledger account ID or a redacted account reference returned by Core Data.',
                           'time_basis': 'Inclusive broker-record dates; settlement date is a labeled proxy.',
                           'consistency': 'Immutable captured projections, not a cross-store transaction or historical replay.',
                           'datasets': [name for name, item in DATASETS.items() if item[2]]})


def page(rows, coverage, snapshot_id, cursor, limit, query) -> dict:
    # Bind the offset to query and materialized results, so a mutable live dataset cannot shift pages silently.
    key = _digest([query, snapshot_id, rows, coverage])[:32]
    offset = 0
    if cursor is not None:
        match = re.fullmatch(r'([0-9a-f]{32})\.([1-9][0-9]{0,11})', cursor)
        if match is None:
            raise CoreError(400, 'invalid_cursor', 'Invalid pagination cursor')
        if match[1] != key:
            raise CoreError(409, 'stale_cursor', 'Query or data changed; restart pagination')
        offset = int(match[2])
        if offset >= len(rows):
            raise CoreError(400, 'invalid_cursor', 'Cursor offset is outside this result')
    stop = offset + limit
    return dict(rows=rows[offset:stop], next_cursor=f'{key}.{stop}' if stop < len(rows) else None,
                snapshot_id=snapshot_id, coverage={**coverage, 'rows': len(rows)})


class _ReadOnlyLedger(Ledger):
    @contextmanager
    def connection(self, write=False):
        # Ledger.snapshot normally uses its writable initialization path (DDL and WAL setup).
        if write:
            raise ValueError('Core Data cannot write the ledger')
        with closing(sqlite3.connect(self.path.resolve().as_uri() + '?mode=ro', uri=True, timeout=10)) as db:
            db.row_factory = sqlite3.Row
            db.execute('BEGIN')
            yield db


def _range(start, end):
    if start is not None and end is not None and start > end:
        raise CoreError(422, 'invalid_range', 'start must not be after end')


def _history_symbol(symbol, start, end, snapshot_id):
    if snapshot_id is not None:
        if not re.fullmatch(r'[0-9a-f]{32}', snapshot_id):
            raise CoreError(400, 'invalid_snapshot_id', 'Invalid snapshot identifier')
        raise CoreError(422, 'snapshot_dataset_unsupported', 'Historical market datasets are live local projections only')
    _range(start, end)
    symbol = symbol.strip().upper()
    if not re.fullmatch(r'[A-Z0-9][A-Z0-9.-]{0,30}', symbol):
        raise CoreError(422, 'invalid_symbol', 'A valid symbol is required')
    return symbol


def _account_ref(account_id: str) -> str:
    return 'acct_' + _digest(['account', account_id])[:24]


def cycle_ref(t):
    return 'cycle_' + _digest(['cycle', t['account_id'], t['id']])[:24]


def _ledger(root, start=None, end=None, account_id=None, **filters):
    _range(start, end)
    ledger = _ReadOnlyLedger(root)
    try:
        ledger.path.stat()
        if account_id and account_id.startswith('acct_'):
            accounts, raw, _ = ledger.snapshot()
            selected = next((aid for aid in accounts if _account_ref(aid) == account_id), None)
            if selected is None:
                raise LedgerNotFoundError('Account reference not found')
            raw = [row for row in raw if row['account_id'] == selected]
        else:
            accounts, raw, _ = ledger.snapshot(account_id)
    except (FileNotFoundError, LedgerNotFoundError):
        if account_id is not None:
            raise CoreError(404, 'account_not_found', 'Ledger account does not exist') from None
        accounts, raw = {}, []
    except (OSError, sqlite3.Error, ValueError):
        raise CoreError(503, 'ledger_unavailable', 'Local ledger could not be read') from None

    first = start.isoformat() if start else None
    last = end.isoformat() if end else None
    trades, previous, _, _ = select_cycles(raw, first, last, **filters)
    coverage = dict(rebuild_version=REBUILD_VERSION, start=first, end=last, filters=filters,
                    cycle_status_counts=dict(Counter(t['status'] for t in trades)))
    return LedgerView(trades, previous, coverage, raw, accounts)


class LedgerView:
    """Project one selection. No broker IDs, private names or batch metadata leave this boundary."""

    def __init__(self, trades, previous, coverage, raw=None, accounts=None):
        self.trades = trades
        self.previous = previous
        self.coverage = coverage
        self.ids = {t['id']: cycle_ref(t) for t in trades}
        self.raw = raw
        self.accounts = accounts

    def equity(self, repo, start, end):
        from app.services.trade_review_equity import equity

        return equity(repo, self.raw, self.accounts, {a: _account_ref(a) for a in self.accounts}, start, end)

    def matches(self, projection, replay=None):
        from app.services.trade_review_strategies import strategy_matches

        rows, coverage = projection
        return strategy_matches(self.trades, rows, replay), {
            **self.coverage, 'basis': 'previous_local_session', 'price_basis': 'raw',
            'last_session': coverage['last_session'], 'cycles': len(rows),
        }

    def totals(self):
        for trade in self.trades:
            row = cycle_totals(trade)
            row[0]['account_id'] = _account_ref(trade['account_id'])
            yield row

    def markers(self):
        return [(self.ids[t['id']], t['symbol'], sorted({(f['review_date'], f['review_basis']) for f in t['fills']}))
                for t in self.trades]

    def cycles(self):
        rows = []
        for t, (cycle, _, _, _, _, unit_return) in zip(self.trades, self.totals(), strict=True):
            rows.append(dict(cycle, cycle_id=self.ids[t['id']], status=t['status'], start=t['start'], end=t['end'],
                             date_basis=t['review_basis'], cost_flags=t['cost_flags'], fill_count=len(t['fills']),
                             unit_capital_return=float(unit_return) if unit_return is not None else None,
                             holding_calendar_days=holding_days(t)))
        return rows

    def fills(self, *, economics=False):
        rows = []
        start = self.coverage['start']
        for t in self.trades:
            for f in t['fills']:
                if start and f['review_date'] < start:
                    continue
                row = dict(fill_id='fill_' + _digest(['fill', t['account_id'], f['id']])[:24],
                           cycle_id=self.ids[t['id']], account_id=_account_ref(t['account_id']),
                           symbol=t['symbol'], closed=t['position_status'] == 'flat', side=f['side'],
                           trade_date=f['trade_date'], settlement_date=f['settlement_date'], date_basis=f['review_basis'])
                if economics:
                    row.update(currency=t['cash_currency'] or f['cash_currency'], price=f['price'], qty=f['qty'], fees=f['fees'],
                               net=float(f['_net']), ordering_verified=f['ordering_verified'])
                rows.append(row)
        return rows

    def findings(self):
        rows = behaviors(self.trades, self.previous)
        for row in rows:
            row['cycle_ids'] = [self.ids[i] for i in row.pop('trade_ids')]
            for account in row['by_account']:
                account['account_id'] = _account_ref(account['account_id'])
        return rows

    def features(self, repo, end):
        from app.services.trade_review_features import features

        rows, coverage = features(repo, self.trades, end, cycle_ids=self.ids)
        return rows, {**self.coverage, **coverage}

    def project(self, name):
        if name == 'ledger.performance':
            return performance(self.trades)
        if name == 'ledger.behaviors':
            return self.findings()
        if name == 'ledger.cycles':
            return self.cycles()
        if name in ('ledger.fills', 'ledger.executions'):
            return self.fills(economics=name == 'ledger.executions')
        raise CoreError(404, 'unknown_dataset', 'Unknown ledger dataset')


class CoreData:
    def __init__(self, repo):
        self.repo = repo
        self.root: Path = repo.store.data_dir
        self.snapshot_dir = self.root / 'user_data' / 'core_snapshots_v1'

    def create_snapshot(self, start=None, end=None, account_id=None, *, replay=None, **filters):
        from app.services.core_market import align, instruments, quality

        view = _ledger(self.root, start, end, account_id, **filters)
        cov = view.coverage
        totals = list(view.totals())
        gaps = quality(self.root, start, end)
        feature_data = view.features(self.repo, end)
        payload = dict(version=1, scope={'start': cov['start'], 'end': cov['end'], 'account_filtered': account_id is not None, **filters},
                       created_at=datetime.now(UTC).isoformat(), datasets={
                           **{name: [view.project(name), cov] for name in (
                               'ledger.cycles', 'ledger.fills', 'ledger.performance', 'ledger.behaviors')},
                           'ledger.features': feature_data,
                           'ledger.strategy_matches': view.matches(feature_data, replay),
                           **({} if filters else {'ledger.equity': view.equity(self.repo, start, end)}),
                           'ledger.summary': [{group: summarize(totals, group) for group in GROUPS}, cov],
                           'market.align': align(self.repo, view.markers()), 'instruments': instruments(self.repo),
                           'quality.gaps': gaps,
                       })
        sid = uuid4().hex
        try:
            self.snapshot_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
            atomic_write_text(self.snapshot_dir / (sid + '.json'), _encode(payload), mode=0o600)
        except OSError:
            raise CoreError(503, 'snapshot_write_failed', 'Could not save local snapshot') from None
        return self._snapshot_metadata(sid, payload)

    @staticmethod
    def _snapshot_metadata(sid, payload, *, include_revisions=True):
        datasets = payload['datasets']
        metadata = {'snapshot_id': sid, 'created_at': payload.get('created_at'), 'scope': payload.get('scope'),
                    'datasets': sorted(datasets)}
        if include_revisions:
            metadata['dataset_revisions'] = {name: _digest(data) for name, data in datasets.items()}
        return metadata

    def snapshot_detail(self, sid):
        return self._snapshot_metadata(sid, self._snapshot(sid))

    def list_snapshots(self):
        rows = []
        for path in self.snapshot_dir.glob('*.json'):
            sid = path.stem
            if not re.fullmatch(r'[0-9a-f]{32}', sid) or path.is_symlink():
                continue
            try:
                row = self._snapshot_metadata(sid, self._snapshot(sid), include_revisions=False)
            except CoreError as exc:
                if exc.status != 404:
                    rows.append(dict(snapshot_id=sid, created_at=None, status='unavailable'))
            else:
                rows.append(dict(row, status='available'))
        return sorted(rows, key=lambda row: (row['created_at'] or '', row['snapshot_id']), reverse=True)

    def _snapshot(self, sid):
        if not re.fullmatch(r'[0-9a-f]{32}', sid):
            raise CoreError(400, 'invalid_snapshot_id', 'Invalid snapshot identifier')
        try:
            path = self.snapshot_dir / (sid + '.json')
            if path.is_symlink():
                raise ValueError
            payload = json.loads(path.read_text(encoding='utf-8'))
            if payload.get('version') != 1 or not isinstance(payload.get('datasets'), dict):
                raise ValueError
            if payload.get('created_at') is not None and not isinstance(payload['created_at'], str):
                raise ValueError
            return payload
        except FileNotFoundError:
            raise CoreError(404, 'snapshot_not_found', 'Snapshot does not exist') from None
        except (OSError, ValueError, AttributeError):
            raise CoreError(503, 'snapshot_unavailable', 'Local snapshot could not be read') from None

    def dataset(self, name, snapshot_id, **filters):
        if snapshot_id is not None:
            if filters or not DATASETS[name][2]:
                raise CoreError(422, 'snapshot_query_unsupported', 'Use the frozen selection without live filters')
            datasets = self._snapshot(snapshot_id)['datasets']
            if name not in datasets:
                raise CoreError(422, 'snapshot_dataset_unsupported', 'Dataset absent in this snapshot')
            rows, coverage = datasets[name]
            if name == 'ledger.cycles':
                rows = [{**CYCLE_METRICS, **row} for row in rows]
            return rows, coverage
        if name == 'instruments':
            from app.services.core_market import instruments

            return instruments(self.repo)
        view = _ledger(self.root, **filters)
        if name == 'ledger.equity':
            if view.coverage['filters']:
                raise CoreError(422, 'equity_requires_account_scope', 'Only account and date filters apply to equity')
            return view.equity(self.repo, filters.get('start'), filters.get('end'))
        if name == 'ledger.strategy_matches':
            return view.matches(view.features(self.repo, filters.get('end')))
        if name == 'ledger.features':
            return view.features(self.repo, filters.get('end'))
        if name == 'market.align':
            from app.services.core_market import align

            return align(self.repo, view.markers())
        return view.project(name), view.coverage

    def summary(self, group_by, snapshot_id, **filters):
        if snapshot_id is not None:
            groups, coverage = self.dataset('ledger.summary', snapshot_id, **filters)
            # Old snapshots did not capture the underlying outcome distribution.
            unknown = dict.fromkeys(SUMMARY_OUTCOMES)
            rows = [{**unknown, **row} for row in groups[group_by]]
        else:
            view = _ledger(self.root, **filters)
            coverage = view.coverage
            rows = summarize(view.totals(), group_by)
        return dict(rows=rows, snapshot_id=snapshot_id, group_by=group_by, coverage=coverage)

    def gaps(self, dataset, snapshot_id):
        from app.services.core_market import quality

        if dataset not in ('bars.daily', 'daily', 'quality.gaps'):
            raise CoreError(422, 'quality_dataset_unsupported', 'Daily bars are the only supported quality dataset')
        if snapshot_id is not None:
            return self._snapshot(snapshot_id)['datasets']['quality.gaps']
        return quality(self.root)

    def financial_history(self, symbol, table, start, end, disclosed_before, snapshot_id):
        from app.services.core_market import financial_history

        symbol = _history_symbol(symbol, start, end, snapshot_id)
        return financial_history(self.root, table, symbol, start, end, disclosed_before)

    def industry_history(self, symbol, start, end, snapshot_id):
        from app.services.core_market import industry_history

        symbol = _history_symbol(symbol, start, end, snapshot_id)
        return industry_history(self.root, symbol, start, end)

    def bars(self, symbol, start, end, asset_type, snapshot_id):
        from app.market_time import cn_now
        from app.services.core_market import daily_bars

        if snapshot_id is not None:
            if not re.fullmatch(r'[0-9a-f]{32}', snapshot_id):
                raise CoreError(400, 'invalid_snapshot_id', 'Invalid snapshot identifier')
            raise CoreError(422, 'snapshot_dataset_unsupported', 'Standalone daily bars were not captured in snapshots')
        symbol = symbol.strip().upper() if symbol else ''
        if not re.fullmatch(r'[A-Z0-9][A-Z0-9.-]{0,30}', symbol):
            raise CoreError(422, 'invalid_symbol', 'A valid symbol is required')
        end = end or cn_now().date()
        start = start or date.fromordinal(max(1, end.toordinal() - 89))
        _range(start, end)
        if end - start > timedelta(days=365):
            raise CoreError(422, 'range_too_large', 'Daily bar queries cover at most 366 calendar days')
        return daily_bars(self.repo, symbol, asset_type or self.repo.resolve_asset_type(symbol), start, end)
