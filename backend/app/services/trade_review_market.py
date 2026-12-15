"""Trade chart projection over the same raw daily bars as Core alignment."""

from datetime import date, timedelta

from app.services.core_market import MARKETS, _benchmark, _read_daily
from app.services.index_const import CORE_INDEX_NAMES
from app.services.trade_review_features import HORIZONS, compare_closes

POST_SESSIONS = HORIZONS[-1]


def market(repo, trade, cutoff_date=None):
    symbol = trade['symbol']
    benchmark = _benchmark(symbol)
    result = dict(stock=[], index=[], index_name=CORE_INDEX_NAMES.get(benchmark, ''),
                  comparison=None, marker_dates=[], marker_basis={}, marker_price_basis='date_only', price_basis='raw')
    days = {}
    for fill in trade['fills']:
        day = date.fromisoformat(fill['review_date'])
        basis = fill['review_basis']
        days[day] = 'settlement_proxy' if 'settlement_proxy' in (basis, days.get(day)) else basis
    if not days or symbol.rsplit('.', 1)[-1] not in MARKETS:
        return dict(result, reason='没有可用于对齐行情的日期或市场日线。')
    start, last = min(days), max(days)
    first = date.fromordinal(max(date.min.toordinal(), start.toordinal() - 40))
    end = last + timedelta(days=min(30, date.max.toordinal() - last.toordinal()))
    if cutoff_date:
        end = min(end, cutoff_date)

    stock, _, stock_issue = _read_daily(repo, repo.resolve_asset_type(symbol), [symbol], first, end)
    index, _, index_issue = _read_daily(repo, 'index', [benchmark], first, end) if benchmark else ({}, {}, None)
    if start < last and all((symbol, d) in stock and (benchmark, d) in index for d in (start, last)):
        prices = compare_closes([stock[symbol, start], stock[symbol, last]],
                                [index[benchmark, start], index[benchmark, last]])
        result['comparison'] = dict(start=start.isoformat(), end=last.isoformat(), **prices)
    after = sorted({day for _, day in (*stock, *index) if day > last})
    cutoff = after[POST_SESSIONS - 1] if len(after) >= POST_SESSIONS else end
    for key, bars in (('stock', stock), ('index', index)):
        result[key] = [bars[pair] for pair in sorted(bars) if pair[1] <= cutoff]
    matched = sorted(day for day in days if (symbol, day) in stock)
    result['marker_dates'] = [day.isoformat() for day in matched]
    result['marker_basis'] = {day.isoformat(): days[day] for day in matched}
    result['coverage'] = dict(requested=len(days), matched=len(matched),
                              stock_status=stock_issue or ('available' if stock else 'no_matching_bars'),
                              index_status=('benchmark_not_configured' if not benchmark else
                                            index_issue or ('available' if index else 'no_matching_bars')))
    warnings = []
    if len(matched) != len(days):
        warnings.append('本地个股日K覆盖不足；没有对应日K的日期不标注，也不平移到相邻日。')
    if not index and stock:
        warnings.append('没有可用的本地指数日K，仅展示个股。')
    if len(after) < POST_SESSIONS:
        warnings.append(f'观察期内最后一笔成交后的日K不足 {POST_SESSIONS} 个交易日。')
    if warnings:
        result['reason'] = ''.join(warnings)
    return result
