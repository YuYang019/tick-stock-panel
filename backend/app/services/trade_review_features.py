"""Point-in-time entry context and retrospective daily labels for ledger cycles."""

from collections import Counter, defaultdict
from statistics import fmean

from app.services.core_market import MARKETS, _benchmark, read_daily_keys
from app.services.market_breadth import market_trading_dates

HORIZONS = (1, 3, 5, 10)
LOOKBACK = 20


def _reason(trade):
    if trade['review_basis'] != 'trade_date':
        return 'unverified_dates'
    if trade['status'] == 'unknown':
        return 'unverified_cycle'
    if trade['symbol'].rsplit('.', 1)[-1] not in MARKETS:
        return 'market_unsupported'
    return None


def _windows(trades, sessions):
    indices = {d.isoformat(): i for i, d in enumerate(sessions)}
    for t in trades:
        reason = _reason(t)
        entry = indices.get(t['start'])
        exit_at = indices.get(t['end']) if t['status'] == 'closed' else None
        if not reason and entry is None and exit_at is None:
            reason = 'no_matching_session'
        yield t, reason, entry, exit_at


def _load(repo, windows, days):
    keys = defaultdict(set)
    assets = {}
    for trade, reason, entry, exit_at in windows:
        if reason:
            continue
        symbol = trade['symbol']
        if symbol not in assets:
            assets[symbol] = repo.resolve_asset_type(symbol)
        benchmark = _benchmark(symbol)
        start = max(0, entry - LOOKBACK) if entry is not None else exit_at
        last = exit_at if exit_at is not None else entry
        for day in days[start:last + HORIZONS[-1] + 1]:
            keys[assets[symbol]].add((symbol, day))
            if benchmark:
                keys['index'].add((benchmark, day))
    return assets, read_daily_keys(repo, keys)


def _series(sources, asset, symbol, days):
    """Get a complete window. Never compress a suspended or blocked day out of the series."""
    if not symbol:
        return [], 'benchmark_not_configured'
    rows, reasons, issue = sources[asset]
    if issue:
        return [], issue
    bars = []
    for day in days:
        key = (symbol, day)
        if key not in rows:
            return [], reasons.get(key, 'missing_bar')
        bars.append(rows[key])
    return bars, None


def _return(bars):
    return bars[-1]['close'] / bars[0]['close'] - 1 if bars else None


def _deviation(bars):
    return bars[-1]['close'] / fmean(b['close'] for b in bars) - 1 if bars else None


def _context(days, entry, stock, index):
    # Today's high, close and volume are unavailable at entry.
    history = days[max(0, entry - LOOKBACK):entry]
    short, short_reason = stock(history[-6:]) if len(history) >= 6 else ([], 'short_history')
    bars, reason = stock(history) if len(history) == LOOKBACK else ([], 'short_history')
    peer, peer_reason = index(history) if len(history) == LOOKBACK else ([], 'short_history')
    volumes = [b['volume'] for b in short]
    ratio = None
    if volumes and None not in volumes and (mean := fmean(volumes[:-1])) > 0:
        ratio = volumes[-1] / mean
    return dict(as_of=history[-1].isoformat() if history else None, momentum_5d=_return(short),
                ma20_deviation=_deviation(bars), volume_ratio_5d=ratio, benchmark_ma20_deviation=_deviation(peer),
                reason=reason or short_reason or ('volume_unavailable' if ratio is None else None),
                benchmark_reason=peer_reason)


def compare_closes(bars, peer):
    """Each input contains the exact two endpoint bars, or is empty."""
    a, b = _return(bars), _return(peer)
    return dict(asset_return=a, benchmark_return=b, excess_return=a - b if bars and peer else None)


def _compare(days, start, stop, stock, index):
    result = dict(date=None, asset_return=None, benchmark_return=None, excess_return=None,
                  reason=None, benchmark_reason=None)
    if start is None or stop is None or stop >= len(days):
        reason = 'no_matching_session' if start is None or stop is None else 'beyond_coverage'
        return dict(result, reason=reason, benchmark_reason=reason)
    pair = [days[start], days[stop]]
    bars, reason = stock(pair)
    peer, peer_reason = index(pair)
    return dict(date=pair[-1].isoformat(), **compare_closes(bars, peer), reason=reason, benchmark_reason=peer_reason)


def _holding(days, entry, exit_at, stock, index):
    result = _compare(days, entry, exit_at, stock, index)
    result.update(mfe=None, mae=None)
    if result['reason']:
        return result
    bars, reason = stock(days[entry:exit_at + 1])
    if reason:
        return dict(result, reason=reason)
    # Daily approximation: only boundary closes and full intervening sessions.
    # Using a fill price here would allow its recovery from read:ledger.
    base, last = bars[0]['close'], bars[-1]['close']
    highs = [base, last, *(b['high'] for b in bars[1:-1])]
    lows = [base, last, *(b['low'] for b in bars[1:-1])]
    return dict(result, mfe=max(highs) / base - 1, mae=min(lows) / base - 1)


def _row(window, days, assets, sources):
    t, reason, entry, exit_at = window
    symbol = t['symbol']
    benchmark = _benchmark(symbol)
    row = dict(symbol=symbol, status=t['status'], closed=t['position_status'] == 'flat',
               start=t['start'], end=t['end'], date_basis=t['review_basis'], benchmark_symbol=benchmark,
               reason=reason, entry_context=None, holding=None, post_entry=[], post_exit=[])
    if reason:
        return row

    def stock(dates):
        return _series(sources, assets[symbol], symbol, dates)

    def index(dates):
        return _series(sources, 'index', benchmark, dates)

    def after(at):
        return [dict(sessions=n, **_compare(days, at, at + n if at is not None else None, stock, index))
                for n in HORIZONS]

    if entry is not None:
        row['entry_context'] = _context(days, entry, stock, index)
    row['post_entry'] = after(entry)
    if row['closed']:
        row['holding'] = _holding(days, entry, exit_at, stock, index)
        row['post_exit'] = after(exit_at)
    return row


def feature_summary(rows):
    def horizons(name):
        result = []
        for i, n in enumerate(HORIZONS):
            points = [r[name][i] for r in rows if r[name]]
            asset = [p['asset_return'] for p in points if p['asset_return'] is not None]
            excess = [p['excess_return'] for p in points if p['excess_return'] is not None]
            result.append(dict(sessions=n, samples=len(asset), mean_return=fmean(asset) if asset else None,
                               paired_samples=len(excess), mean_excess=fmean(excess) if excess else None))
        return result

    return dict(excluded=dict(Counter(r['reason'] for r in rows if r['reason'])),
                holding_samples=sum(bool(r['holding'] and r['holding']['mfe'] is not None) for r in rows),
                post_entry=horizons('post_entry'), post_exit=horizons('post_exit'))


def features(repo, trades, end=None, *, cycle_ids=None):
    """One selection, one calendar and one batch per local asset class, including benchmarks."""
    days = market_trading_dates(repo.store.data_dir) if trades else []
    if end:
        days = [day for day in days if day <= end]
    windows = list(_windows(trades, days))
    assets, sources = _load(repo, windows, days)
    rows = []
    for window in windows:
        tid = window[0]['id']
        identity = dict(trade_id=tid) if cycle_ids is None else dict(cycle_id=cycle_ids[tid])
        rows.append(dict(identity, **_row(window, days, assets, sources)))
    return rows, dict(price_basis='raw', calendar_basis='local_market_partitions',
                      last_session=days[-1].isoformat() if days else None,
                      entry_basis='previous_close', return_basis='event_close_to_close',
                      excursion_basis='boundary_closes_and_interior_high_low', summary=feature_summary(rows))
