"""End-of-day CNY account estimates. Only a complete, contiguous window has a period return."""

from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal

from app.services.core_market import MARKETS, read_daily_keys
from app.services.market_breadth import market_trading_dates
from app.services.trade_review import ZERO, _before, _ordered

SHARE_ACTIONS = {'红股入账', '托管转出', '权证上账', '送股', '配股', '股份转入', '股份转出'}
CASH_ONLY = {'利息归本', '指定交易', '港股通组合费', '港股通组合费收取'}
ONE = Decimal(1)


def _broker_close(rows):
    """Resolve the unique end of a connected chain of cash balances, independent of file order."""
    if not rows or any(r.get('cash_balance') is None for r in rows):
        return None
    edges = defaultdict(set)
    degree = Counter()
    for row in rows:
        after = Decimal(row['cash_balance'])
        before = after - Decimal(row['net'])
        edges[before].add(after)
        edges[after].add(before)
        degree[before] -= 1
        degree[after] += 1
    if len(edges) == 1:
        return next(iter(edges))
    if sorted(n for n in degree.values() if n) != [-1, 1]:
        return None
    last = next(amount for amount, n in degree.items() if n == 1)
    stack = [last]
    seen = set()
    while stack:
        node = stack.pop()
        if node not in seen:
            seen.add(node)
            stack.extend(edges[node] - seen)
    return last if len(seen) == len(edges) else None


def _positions(rows, positions, uncertain):
    """Broker share balances can restore the next close after a discontinuity."""
    trades = defaultdict(list)
    actions = defaultdict(list)
    reason = None
    for row in rows:
        if row['side'] in ('buy', 'sell'):
            trades[row['symbol']].append(row)
            if not row['reported_trade_date']:
                reason = 'settlement_proxy'
        elif row['operation'] in SHARE_ACTIONS:
            actions[row['symbol']].append(row.get('action_balance'))
            reason = 'share_action'
    for symbol, balances in actions.items():
        if len(balances) == 1 and balances[0] is not None and symbol not in trades:
            uncertain.discard(symbol)
            if Decimal(balances[0]):
                positions[symbol] = Decimal(balances[0])
            else:
                positions.pop(symbol, None)
        else:
            uncertain.add(symbol)
    for symbol, fills in trades.items():
        position = positions.get(symbol, ZERO)
        ordered, ambiguous = _ordered(fills, position)
        if ambiguous:
            uncertain.add(symbol)
            reason = 'ambiguous_order'
            continue
        for fill in ordered:
            before = _before(fill)
            if before is None:
                uncertain.add(symbol)
                reason = 'missing_position_balance'
                continue
            if before != position or before < 0 or symbol in uncertain:
                reason = 'position_discontinuity'
            position = Decimal(fill['balance'])
            uncertain.discard(symbol)
        if position:
            positions[symbol] = position
        else:
            positions.pop(symbol, None)
    return reason or ('unverified_position' if uncertain else None)


def _timeline(account, records, sessions, start, end):
    first = min(records)
    marks = {date.fromisoformat(day): Decimal(v) for day, v in account.get('marks', {}).items()
             if (not end or day <= end.isoformat()) and day >= first.isoformat()}
    last = max([max(records), *marks])
    if end:
        last = min(end, max(last, sessions[-1])) if sessions else last
    days = sorted(set(records) | set(marks) | {d for d in sessions if first <= d <= last})
    manual = account.get('opening_cash')
    valid = manual is not None and account['opening_day'] == first.isoformat()
    cash = Decimal(manual) if valid else None
    source = 'manual' if valid else 'missing'
    positions, uncertain = {}, set()
    result = []
    for day in days:
        rows = records.get(day, [])
        change = sum((Decimal(r['net']) for r in rows), ZERO)
        flows = [Decimal(r['net']) for r in rows if r['side'] == 'transfer']
        deposits = sum((v for v in flows if v > 0), ZERO)
        withdrawals = -sum((v for v in flows if v < 0), ZERO)
        close = _broker_close(rows)
        reason = _positions(rows, positions, uncertain)
        if any(r['side'] == 'other' and r['operation'] not in CASH_ONLY for r in rows):
            reason = 'unverified_cash_event'
        if any(r['symbol'].endswith('.HK') and r.get('cash_currency') != 'CNY' for r in rows):
            cash = None
            reason = 'unverified_currency'
        elif cash is None:
            if close is not None:
                cash = close - change
                source = 'broker' if day == first else 'late_broker'
            else:
                reason = 'stale_opening_cash' if manual is not None else 'missing_opening_cash'
        previous = cash
        if cash is not None:
            cash += change
            if close is not None and cash != close:
                reason = 'cash_discontinuity'
                cash = close
        if any(s.rsplit('.', 1)[-1] not in MARKETS for s in positions):
            reason = 'unsupported_market'
        point = dict(day=day, mark=marks.get(day), cash=cash, positions=positions.copy(), reason=reason,
                     deposits=deposits, withdrawals=withdrawals, opening=previous if day == first else None)
        # Carry only the immediately preceding close into a sliced window.
        if start and day < start:
            result = [point]
        else:
            result.append(point)
    return result, source


def _mark(point, assets, sources):
    if point['reason']:
        return None, None, point['reason']
    values = []
    for symbol, qty in point['positions'].items():
        key = symbol, point['day']
        asset = assets.get(symbol)
        if not asset or asset not in sources:
            return None, None, 'missing_bar'
        bars, reasons, issue = sources[asset]
        if key not in bars:
            return None, None, issue or reasons.get(key, 'missing_bar')
        values.append(qty * Decimal(str(bars[key]['close'])))
    return sum(values, ZERO), max(values, default=ZERO), None


def _number(value):
    return float(value) if value is not None else None


def _series(ref, timeline, source, assets, sources, start):
    rows = []
    previous = None
    nav = peak = ONE
    worst = total_pnl = net_flow = ZERO
    peak_day = trough_day = worst_peak = None
    issues = Counter()
    for point in timeline:
        day, cash = point['day'], point['cash']
        market, largest, reason = _mark(point, assets, sources)
        value = cash + market if market is not None else None
        reported = point['mark'] is not None
        if reported:
            value, market, largest, reason = point['mark'], None, None, None
        if start and day < start:
            previous = value
            continue
        if point['opening'] is not None:
            previous = point['opening']
        inflow, outflow = point['deposits'], point['withdrawals']
        flow = inflow - outflow
        net_flow += flow
        pnl = rate = drawdown = unit = None
        if value is not None and previous is not None:
            pnl = value - previous - flow
            total_pnl += pnl
            # Start-of-day deposits participate in returns. End-of-day withdrawals do not.
            if previous + inflow > 0 and value >= 0 and nav > 0:
                rate = pnl / (previous + inflow)
                nav *= ONE + rate
                if nav > peak:
                    peak, peak_day = nav, day
                drawdown = nav / peak - ONE
                unit = nav
                if drawdown < worst:
                    worst, worst_peak, trough_day = drawdown, peak_day, day
            else:
                reason = 'invalid_capital'
        elif reason is None:
            reason = 'missing_previous_close'
        if reason:
            issues[reason] += 1
            nav = peak = ONE
            peak_day = None
        rows.append(dict(account_id=ref, date=day.isoformat(), cash=_number(cash), market_value=_number(market),
                         valuation_source='reported' if reported else 'estimated' if value is not None else None,
                         equity=_number(value), net_flow=float(flow), pnl=_number(pnl), daily_return=_number(rate),
                         nav=_number(unit), drawdown=_number(drawdown), holdings=len(point['positions']),
                         exposure=float(market / value) if market is not None and value and value > 0 else None,
                         largest_weight=float(largest / value) if largest is not None and value and value > 0 else None, reason=reason))
        previous = value
    complete = bool(rows) and not issues
    return rows, dict(account_id=ref, opening_source=source, days=len(rows), valued_days=sum(
        r['equity'] is not None for r in rows), issues=dict(issues), net_flow=float(net_flow),
        pnl=float(total_pnl) if complete else None, total_return=float(nav - ONE) if complete else None,
        max_drawdown=float(worst) if complete else None,
        peak_date=worst_peak.isoformat() if complete and worst_peak else None,
        trough_date=trough_day.isoformat() if complete and trough_day else None)


def equity(repo, raw, accounts, refs, start=None, end=None):
    by_account = defaultdict(lambda: defaultdict(list))
    for entry in raw:
        day = date.fromisoformat(entry['date'])
        if not end or day <= end:
            by_account[entry['account_id']][day].append(entry)
    sessions = market_trading_dates(repo.store.data_dir) if by_account else []
    session_set = set(sessions)
    timelines, assets = {}, {}
    keys = defaultdict(set)
    for aid, records in by_account.items():
        timeline, source = _timeline(accounts[aid], records, sessions, start, end)
        timelines[refs[aid]] = timeline, source
        for point in timeline:
            if point['mark'] is not None or point['reason'] or point['day'] not in session_set:
                continue
            for symbol in point['positions']:
                if symbol not in assets:
                    assets[symbol] = repo.resolve_asset_type(symbol)
                keys[assets[symbol]].add((symbol, point['day']))
    sources = read_daily_keys(repo, keys)
    rows, summaries = [], []
    for ref, (timeline, source) in sorted(timelines.items()):
        series, summary = _series(ref, timeline, source, assets, sources, start)
        if series:
            rows.extend(series)
            summaries.append(summary)
    return rows, dict(accounts=summaries, currency='CNY', price_basis='raw', calendar_basis='local_sessions_and_records',
                      flow_basis='deposit_at_open_withdrawal_at_close', nav_basis='reset_after_gap',
                      start=start.isoformat() if start else None, end=end.isoformat() if end else None)
