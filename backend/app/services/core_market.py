"""Local public market projections and the existing daily sync integrity report."""
from collections import Counter, defaultdict
from datetime import date, datetime
from decimal import Decimal
from math import isfinite

import duckdb
import polars as pl

from app.market_time import CN_TZ
from app.services import daily_health, integrity_check
from app.services.core_data import CoreError, _digest
from app.services.data_integrity import CLOSE_CUTOFF
from app.tickflow.repository import daily_dirname

ASSETS = ('stock', 'etf', 'index')
MARKETS = {'SH', 'SZ', 'BJ'}
BAR_FIELDS = ('symbol', 'date', 'open', 'high', 'low', 'close', 'volume', 'amount')


def instruments(repo):
    rows = []
    for asset in ASSETS:
        try:
            frame = repo.get_instruments_asset(asset)
        except (OSError, duckdb.Error, pl.exceptions.PolarsError):
            raise CoreError(503, 'instruments_unavailable', 'Local instrument master could not be read') from None
        if 'symbol' not in frame.columns:
            continue
        fields = ['symbol', 'name'] if 'name' in frame.columns else ['symbol']
        names = {}
        for row in frame.select(fields).to_dicts():
            symbol, name = row['symbol'], row.get('name') or ''
            if isinstance(symbol, str) and symbol:
                names[symbol] = max(names.get(symbol, ''), str(name))
        rows.extend(dict(symbol=symbol, name=name, asset_type=asset) for symbol, name in sorted(names.items()))
    return rows, dict(source='local_instrument_master', status='available' if rows else 'no_local_rows')


def _stored_date(raw):
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    if not isinstance(raw, str):
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError:
        return None


def financial_history(root, table, symbol, start, end, disclosed_before):
    from app.services.financial_sync import FINANCIAL_TABLES

    if table not in FINANCIAL_TABLES:
        raise CoreError(422, 'invalid_financial_table', 'Unsupported local financial table')
    source = f'financials/{table}/part.parquet'
    coverage = dict(source=source, table=table, symbol=symbol, start=str(start) if start else None,
                    end=str(end) if end else None, disclosed_before=str(disclosed_before) if disclosed_before else None,
                    upstream_provider=None, provenance_status='not_attributed_in_local_store',
                    period_basis='period_end', disclosure_field='announce_date',
                    point_in_time_supported=False, revision_history_supported=False,
                    revision_policy='current_local_values_may_include_revisions_or_merged_sources',
                    values_basis='local_numeric_columns_without_unit_conversion')
    path = root / source
    try:
        path.stat()
        frame = pl.scan_parquet(path)
        columns = frame.collect_schema()
        if not {'symbol', 'period_end'} <= set(columns):
            raise CoreError(503, 'financial_schema_unavailable', 'Local financial table has no report-period schema')
        measures = [name for name, dtype in columns.items()
                    if dtype.is_numeric() and name not in {'symbol', 'period_end', 'announce_date'}]
        disclosure = pl.col('announce_date') if 'announce_date' in columns else pl.lit(None).alias('announce_date')
        stored = (frame.filter(pl.col('symbol') == symbol).select('period_end', disclosure, *measures)
                  .collect().to_dicts())
    except FileNotFoundError:
        return [], dict(coverage, status='no_local_table', disclosure_counts={}, invalid_period_rows=0,
                        excluded_by_disclosure_cutoff=0, revision=None)
    except (OSError, pl.exceptions.PolarsError):
        raise CoreError(503, 'financial_source_unavailable', 'Local financial table could not be read') from None

    observations, counts = [], Counter()
    invalid_periods = 0
    for row in stored:
        period = _stored_date(row['period_end'])
        if period is None:
            invalid_periods += 1
            continue
        if (start and period < start) or (end and period > end):
            continue
        raw = row['announce_date']
        disclosed = _stored_date(raw)
        if disclosed is not None and disclosed >= period:
            status = 'recorded'
        else:
            disclosed = None
            status = 'missing' if raw is None or (isinstance(raw, str) and not raw.strip()) else 'invalid'
        counts[status] += 1
        values = {}
        for name in measures:
            value = row[name]
            if isinstance(value, Decimal):
                value = float(value)
            values[name] = None if isinstance(value, float) and not isfinite(value) else value
        observations.append(dict(symbol=symbol, table=table, period_end=period.isoformat(),
                                 disclosure_date=disclosed.isoformat() if disclosed else None, disclosure_status=status,
                                 values=values))
    observations.sort(key=lambda r: (r['period_end'], r['disclosure_date'] or '', _digest(r)))
    cutoff = disclosed_before.isoformat() if disclosed_before else None
    rows = [row for row in observations if cutoff is None or (row['disclosure_date'] or cutoff) < cutoff]
    return rows, dict(coverage, status='available' if rows else 'no_matching_reports',
                      disclosure_counts=dict(counts), invalid_period_rows=invalid_periods,
                      excluded_by_disclosure_cutoff=len(observations) - len(rows), revision=_digest(observations))


def industry_history(root, symbol, start, end):
    from app.factors.relative_strength import (
        INDUSTRY_CONFIG_ID,
        INDUSTRY_LEVEL,
        load_industry_archive,
    )

    archive = load_industry_archive(root)
    coverage = dict(source=f'ext_data/{INDUSTRY_CONFIG_ID}/history', symbol=symbol,
                    start=str(start) if start else None, end=str(end) if end else None,
                    classification='ths', industry_level=INDUSTRY_LEVEL, date_basis='local_archive_date',
                    effective_membership_supported=False, revision_history_supported=False,
                    revision_policy='same_archive_date_can_be_overwritten', completeness='not_verified',
                    upstream_provider=None, provenance_status='not_attributed_in_local_archive')
    if archive is None:
        return [], dict(coverage, status='no_usable_archive', first_archive_date=None, last_archive_date=None,
                        revision=None)
    first = archive['as_of'].min()
    last = archive['as_of'].max()
    selected = archive.filter((pl.col('symbol') == symbol) & pl.col('industry').is_not_null())
    if start is not None:
        selected = selected.filter(pl.col('as_of') >= start)
    if end is not None:
        selected = selected.filter(pl.col('as_of') <= end)
    rows = selected.with_columns(pl.col('as_of').cast(pl.String)).to_dicts()
    return rows, dict(coverage, status='available' if rows else 'no_matching_observations',
                      first_archive_date=first.isoformat(), last_archive_date=last.isoformat(), revision=_digest(rows))


def _confirmed(day, quote_ts):
    if quote_ts is None:
        # Historical daily partitions frequently do not carry an intraday timestamp.
        return True
    try:
        stamp = datetime.fromtimestamp(quote_ts / 1000, tz=CN_TZ)
    except (ValueError, OverflowError, OSError, TypeError):
        return False
    return stamp.date() == day and stamp.time() >= CLOSE_CUTOFF


def _read_daily(repo, asset, symbols, start, end, keys=None):
    root = repo.store.data_dir
    table = daily_dirname(asset)
    fields = ', '.join(BAR_FIELDS)
    try:
        # Raw bars are independent of enriched recomputations and unrelated dates/symbols.
        blocked = {(entry['day'], entry['symbol']) for entry in daily_health.snapshot(root)['entries']
                   if entry['asset_type'] == asset and entry['needs_raw']}
        sql = f'SELECT {fields}, quote_ts FROM {table} WHERE symbol IN (SELECT unnest(?)) AND date BETWEEN ? AND ?'
        if keys is not None:
            # Keep range predicates for Parquet pruning; retain only exact marker keys in the result.
            sql += ' AND (symbol, date) IN (SELECT unnest(?), unnest(?))'
        params = [symbols, start, end, *([list(col) for col in zip(*keys, strict=True)] if keys is not None else [])]
        try:
            values = repo.execute_all(sql, params)
        except duckdb.BinderException as exc:
            if 'quote_ts' not in str(exc):
                raise
            values = repo.execute_all(sql.replace(', quote_ts FROM', ', NULL FROM'), params)
    except (duckdb.CatalogException, duckdb.IOException) as exc:
        if 'does not exist' not in str(exc) and 'No files found' not in str(exc):
            return {}, {}, 'source_read_failed'
        return {}, {}, 'no_local_partition'
    except daily_health.DailyIntegrityError:
        return {}, {}, 'integrity_blocked'
    except (OSError, duckdb.Error):
        return {}, {}, 'source_read_failed'

    rows, reasons = {}, {}
    if keys is not None:
        for symbol, day in keys:
            if (day.isoformat(), symbol) in blocked or (day.isoformat(), None) in blocked:
                reasons[symbol, day] = 'integrity_blocked'
    else:
        for day, symbol in blocked:
            if start.isoformat() <= day <= end.isoformat():
                for target in symbols if symbol is None else [symbol] if symbol in symbols else []:
                    reasons[target, date.fromisoformat(day)] = 'integrity_blocked'
    counts = Counter((r[0], r[1]) for r in values)
    for symbol, day, op, high, low, close, volume, amount, timestamp in values:
        key = (symbol, day)
        if key in reasons:
            continue
        if counts[key] > 1:
            reasons[key] = 'duplicate_bar'
        elif not _confirmed(day, timestamp):
            reasons[key] = 'close_unconfirmed'
        elif not all(v is not None and isfinite(v) and v > 0 for v in (op, high, low, close)) or not (
            low <= min(op, close) <= max(op, close) <= high
        ):
            reasons[key] = 'invalid_bar'
        else:
            volume = volume if volume is not None and isfinite(volume) and volume >= 0 else None
            amount = amount if amount is not None and isfinite(amount) and amount >= 0 else None
            rows[key] = dict(zip(BAR_FIELDS, (symbol, day.isoformat(), op, high, low, close, volume, amount), strict=True))
    return rows, reasons, None


def daily_bars(repo, symbol, asset, start, end):
    rows, reasons, issue = _read_daily(repo, asset, [symbol], start, end)
    if issue in ('integrity_blocked', 'source_read_failed'):
        raise CoreError(409 if issue == 'integrity_blocked' else 503, issue,
                        'Local daily bars could not be served; check data integrity and synchronization')
    coverage = dict(source=daily_dirname(asset), price_basis='raw', asset_type=asset, symbol=symbol,
                    start=start.isoformat(), end=end.isoformat(),
                    status=issue or ('available' if rows else 'no_matching_bars'),
                    excluded=dict(Counter(reasons.values())),
                    health_revision=daily_health.revision(repo.store.data_dir, asset))
    return [rows[key] for key in sorted(rows)], coverage


def _benchmark(symbol):
    code, market = symbol.rsplit('.', 1)
    if market == 'SH':
        return '000680.SH' if code.startswith('68') else '000001.SH'
    if market == 'SZ':
        return '399006.SZ' if code.startswith('30') else '399001.SZ'
    return None


def read_daily_keys(repo, keys):
    """Read exact (symbol, session) pairs once per asset class."""
    sources = {}
    for asset, wanted in sorted(keys.items()):
        dates = [day for _, day in wanted]
        sources[asset] = _read_daily(repo, asset, sorted({s for s, _ in wanted}), min(dates), max(dates), sorted(wanted))
    return sources


def align(repo, markers):
    keys = defaultdict(set)
    symbols = {symbol for _, symbol, _ in markers if symbol.rsplit('.', 1)[-1] in MARKETS}
    assets = {symbol: repo.resolve_asset_type(symbol) for symbol in sorted(symbols)}
    benchmarks = {symbol: _benchmark(symbol) for symbol in symbols}
    for _, symbol, points in markers:
        if symbol not in assets:
            continue
        for day, _ in points:
            day = date.fromisoformat(day)
            keys[assets[symbol]].add((symbol, day))
            if benchmarks[symbol]:
                keys['index'].add((benchmarks[symbol], day))
    sources = read_daily_keys(repo, keys)

    def lookup(asset, symbol, day, unavailable):
        if not symbol or not asset:
            return None, unavailable
        rows, reasons, issue = sources[asset]
        key = (symbol, day)
        if key in rows:
            return rows[key]['close'], None
        return None, issue or reasons.get(key, 'no_exact_daily_bar')

    coverage = {basis: dict(requested=0, matched=0, benchmark_requested=0, benchmark_matched=0,
                            reasons=Counter(), benchmark_reasons=Counter())
                for basis in ('trade_date', 'settlement_proxy')}
    by_source = {daily_dirname(asset): {
        basis: dict(requested=0, matched=0, reasons=Counter()) for basis in coverage
    } for asset in sources}
    result = []
    for cycle, symbol, marks in markers:
        asset, bench = assets.get(symbol), benchmarks.get(symbol)
        points = []
        for day, basis in marks:
            session = date.fromisoformat(day)
            close, reason = lookup(asset, symbol, session, 'market_unsupported')
            bench_close, bench_reason = lookup('index', bench, session, 'benchmark_not_configured')
            stats = coverage[basis]
            stats['requested'] += 1
            stats['matched'] += close is not None
            stats['benchmark_requested'] += bench is not None
            stats['benchmark_matched'] += bench_close is not None
            if reason:
                stats['reasons'][reason] += 1
            if bench_reason:
                stats['benchmark_reasons'][bench_reason] += 1
            for source, value, why in ((asset, close, reason), ('index' if bench else None, bench_close, bench_reason)):
                if source is not None:
                    summary = by_source[daily_dirname(source)][basis]
                    summary['requested'] += 1
                    summary['matched'] += value is not None
                    if why:
                        summary['reasons'][why] += 1
            points.append(dict(date=day, date_basis=basis, close=close, reason=reason,
                               benchmark_close=bench_close, benchmark_reason=bench_reason))
        result.append(dict(cycle_id=cycle, symbol=symbol, asset_type=asset, benchmark_symbol=bench, points=points))
    return result, dict(coverage, sources={asset: daily_dirname(asset) for asset in sources}, by_source=by_source,
                        price_basis='raw',
                        date_matching='exact_no_substitution', count_unit='cycle_date_basis')


def quality(root, start=None, end=None):
    report = integrity_check.latest_report(root)
    base = dict(source='daily_integrity_report', requested_start=start.isoformat() if start else None,
                requested_end=end.isoformat() if end else None)
    scan = dict(method='POST', path='/api/data/integrity/scan', requires='panel_session')
    if report is None:
        return [], dict(base, status='not_checked', scan_suggestion=scan)
    revisions = {asset: daily_health.revision(root, asset) for asset in report['asset_types']}
    prior = report.get('data_revisions', {})
    changed = sorted(asset for asset in revisions if revisions[asset] != prior.get(asset))
    rows = []
    for issue in report['issues']:
        if (start and issue['date'] < start.isoformat()) or (end and issue['date'] > end.isoformat()):
            continue
        suggestion = scan
        repairable = issue['repairable'] and not changed
        if repairable:
            suggestion = dict(method='POST', path='/api/data/integrity/repair', requires='panel_session',
                              body={'report_id': report['id']})
        rows.append({**{k: issue[k] for k in ('asset_type', 'date', 'kind', 'symbols', 'symbol_count')},
                     'reason': integrity_check.KIND_LABELS.get(issue['kind'], '未知问题'),
                     'repairable': repairable, 'repair_suggestion': suggestion})
    return sorted(rows, key=lambda r: (r['date'], r['asset_type'], r['kind'], r['symbols'])), dict(
        base, status='scan_revision_changed' if changed else 'last_scan', report_status=report['status'],
        report_id=report['id'], report_version=report['version'], checked_at=report['checked_at'],
        checked_start=report['start_date'], checked_end=report['end_date'], checked_assets=report['asset_types'],
        no_data_assets=report.get('no_data_assets', []), scan_suggestion=scan, health_revisions_changed=changed,
        checked_health_revisions=prior, current_health_revisions=revisions,
    )
