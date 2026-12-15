"""Reconstruct flat-to-flat positions from account-local signed cash and balances."""

from collections import defaultdict
from decimal import Decimal

from app.services.trade_review_import import digest
from app.services.trade_review_store import LedgerNotFoundError
from app.services.trade_review_summary import cash_totals, cycle_totals, performance, summarize

ZERO = Decimal(0)
VERSION = 'ledger-v5'


def _before(row):
    after = row['balance']
    if after is None:
        return None
    return Decimal(after) + Decimal(row['qty']) * (1 if row['side'] == 'sell' else -1)


def _ordered(rows, position):
    """Use broker times or a uniquely linked sequence of post-trade balances."""
    if len(rows) == 1:
        return rows, False
    if all(r['time'] for r in rows) and len({r['time'] for r in rows}) == len(rows):
        return sorted(rows, key=lambda r: r['time']), False
    if any(r['balance'] is None for r in rows):
        return rows, len({r['side'] for r in rows}) > 1
    by_before = defaultdict(list)
    endings = {Decimal(r['balance']) for r in rows}
    for row in rows:
        by_before[_before(row)].append(row)
    starts = set(by_before) - endings
    current = position if position in by_before else next(iter(starts)) if len(starts) == 1 else None
    ordered = []
    while current in by_before and len(by_before[current]) == 1:
        r = by_before.pop(current)[0]
        ordered.append(r)
        current = Decimal(r['balance'])
    return (ordered, False) if len(ordered) == len(rows) else (rows, True)


def _fill(row, ordering_verified):
    # review_date feeds charts and history comparison. Without a broker trade date it is the
    # settlement date, a proxy: never exposed as trade_date.
    return {
        **{k: row[k] for k in ('id', 'side', 'settlement_date', 'batch_id')},
        'trade_date': row['reported_trade_date'],
        'review_date': row['date'],
        'review_basis': 'trade_date' if row['reported_trade_date'] else 'settlement_proxy',
        'qty': float(row['qty']), 'price': float(row['price']), 'fees': float(row['fees']),
        'ordering_verified': ordering_verified, 'cash_currency': row.get('cash_currency'),
        '_net': Decimal(row['net']),
    }


def _basis(fills):
    kinds = {f['review_basis'] for f in fills}
    return kinds.pop() if len(kinds) == 1 else 'mixed'


def _adds_below_cost(fills):
    quantity = weighted_price = ZERO
    first_buy_date = None
    for fill in fills:
        qty, price = Decimal(str(fill['qty'])), Decimal(str(fill['price']))
        if fill['side'] == 'buy':
            if quantity > 0 and fill['review_date'] != first_buy_date and price < weighted_price:
                return True
            weighted_price = (quantity * weighted_price + qty * price) / (quantity + qty)
            quantity += qty
            first_buy_date = first_buy_date or fill['review_date']
        else:
            quantity -= qty
    return False


def _cycle(aid, symbol, name, fills, flags, position, fees, cash, batch_ids, flat):
    mainland = symbol.endswith(('.SH', '.SZ', '.BJ'))
    cash_currency = 'CNY' if mainland or all(fill.get('cash_currency') == 'CNY' for fill in fills) else None
    return dict(
        cash_currency=cash_currency,
        id=f"tr-{fills[0]['id']}", account_id=aid, symbol=symbol, name=name or symbol,
        start=fills[0]['review_date'], end=fills[-1]['review_date'],
        status='unknown' if flags else 'closed' if flat else 'open',
        position_status='flat' if flat else 'open', remaining_qty=float(position),
        cost_flags=sorted(flags), review_basis=_basis(fills),
        pnl=float(cash) if flat and not flags else None, _net=cash if flat and not flags else ZERO,
        fees=float(fees), _fees=fees, fills=list(fills), batch_ids=sorted(batch_ids),
    )


def rebuild(rows):
    groups = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r['side'] in {'buy', 'sell', 'corporate_action'}:
            groups[(r['account_id'], r['symbol'])][r['date']].append(r)
    result = []
    for (aid, symbol), days in groups.items():
        position = ZERO
        fills, flags, batch_ids = [], set(), set()
        fees = cash = ZERO
        name = ''

        for day_rows in (days[day] for day in sorted(days)):
            actions = [r for r in day_rows if r['side'] == 'corporate_action']
            if actions:
                flags.add('corporate_action')
                batch_ids.update(r['batch_id'] for r in actions)
            trades, ambiguous = _ordered([r for r in day_rows if r['side'] != 'corporate_action'], position)
            if ambiguous:
                flags.add('ambiguous_fill_order')
            for idx, r in enumerate(trades):
                before = _before(r)
                qty = Decimal(r['qty'])
                if before == 0 and position != 0 and fills and not ambiguous:
                    # An observed zero immediately before this fill establishes a new boundary,
                    # not a known exit price for the earlier incomplete cycle.
                    flags.add('position_discontinuity')
                    result.append(_cycle(aid, symbol, name, fills, flags, ZERO, fees, cash, batch_ids, True))
                    position, fees, cash = ZERO, ZERO, ZERO
                    fills, flags, batch_ids = [], set(), set()
                    if actions:
                        flags.add('corporate_action')
                        batch_ids.update(action['batch_id'] for action in actions)
                if before is None:
                    flags.add('missing_position_balance')
                elif before != position:
                    flags.add('missing_opening_cost' if not fills and before > 0 else 'position_discontinuity')
                    position = before
                if r['side'] == 'sell' and position < qty:
                    flags.add('missing_opening_cost' if not fills else 'position_discontinuity')
                if before is not None and before < 0:
                    flags.add('position_discontinuity')
                position = Decimal(r['balance']) if r['balance'] is not None else max(
                    ZERO, position + qty * (1 if r['side'] == 'buy' else -1),
                )
                name = r['name'] or name
                fills.append(_fill(r, not ambiguous))
                batch_ids.add(r['batch_id'])
                fees += Decimal(r['fees'])
                cash += Decimal(r['net'])
                if position == 0 and (not ambiguous or idx == len(trades) - 1):
                    result.append(_cycle(aid, symbol, name, fills, flags, position, fees, cash, batch_ids, True))
                    fills, flags, batch_ids = [], set(), set()
                    fees = cash = ZERO
                    if actions and idx < len(trades) - 1:
                        flags.add('corporate_action')
                        batch_ids.update(action['batch_id'] for action in actions)
        if fills:
            result.append(_cycle(aid, symbol, name, fills, flags, position, fees, cash, batch_ids, False))
    return sorted(result, key=lambda t: (t['end'], t['id']), reverse=True)


def _finding(rule, title, detail, predicate, selected, history):
    eligible, previous = [t for t in selected if t['status'] == 'closed'], [t for t in history if t['status'] == 'closed']
    hits = [t for t in eligible if predicate(t)]
    controls = [t for t in eligible if not predicate(t)]
    history_hits = sum(predicate(t) for t in previous)
    accounts = defaultdict(lambda: dict(count=0, total=0, pnl=ZERO))
    for t in eligible:
        accounts[t['account_id']]['total'] += 1
    for t in hits:
        account = accounts[t['account_id']]
        account['count'] += 1
        account['pnl'] += t['_net']

    def average(group):
        return float(sum((t['_net'] for t in group), ZERO) / len(group)) if group else None

    magnitudes = sorted((abs(t['_net']) for t in hits), reverse=True)
    total_magnitude = sum(magnitudes, ZERO)
    return dict(id=rule, title=title, detail=detail, count=len(hits), total=len(eligible),
                largest_share=float(magnitudes[0] / total_magnitude) if total_magnitude else None,
                history_count=history_hits, history_total=len(previous),
                recurrence_rate=len(hits) / len(eligible) if eligible else None,
                history_recurrence_rate=history_hits / len(previous) if previous else None,
                trade_ids=[t['id'] for t in sorted(hits, key=lambda t: abs(t['_net']), reverse=True)],
                pnl=float(sum((t['_net'] for t in hits), ZERO)),
                by_account=[dict(account_id=aid, **{**v, 'pnl': float(v['pnl'])}) for aid, v in sorted(accounts.items())],
                control_count=len(controls), matched_mean_pnl=average(hits), control_mean_pnl=average(controls))


def _public_trade(trade):
    fills = trade['fills']
    result = {k: v for k, v in trade.items() if not k.startswith('_') and k != 'fills'}
    result['fills'] = [{k: v for k, v in f.items() if not k.startswith('_')} for f in fills]
    _, _, result['net_outcome'], unit_return = cash_totals(trade)
    if trade['status'] != 'closed':
        return result
    buys = [f for f in fills if f['side'] == 'buy']
    capital = -sum((f['_net'] for f in buys), ZERO)
    result.update(buy_capital=float(capital), buy_capital_return_pct=float(unit_return * 100) if unit_return is not None else None,
                  gross_pnl=float(trade['_net'] + trade['_fees']))
    return result


def _realized_groups(trades):
    totals = [cycle_totals(t) for t in trades if t['status'] == 'closed' and t['cash_currency'] == 'CNY']
    return {
        name: [dict(key=row['group'], count=row['realized_cycles'], realized_pnl=row['realized_pnl'])
               for row in summarize(totals, name, split_date_basis=False)]
        for name in ('close_year', 'close_quarter', 'account')
    }


def select_cycles(raw, start=None, end=None, *, selection=(), batch=None,
                  symbol=None, market=None, status=None, outcome=None):
    """Rebuild through the upper bound before applying the lower bound or cycle filters."""
    def matches_symbol(code):
        return ((not symbol or symbol in (code, code.partition('.')[0]))
                and (not market or code.endswith('.' + market)))

    rows = [r for r in raw if (not end or r['date'] <= end) and matches_symbol(r['symbol'])]
    all_trades = [t for t in rebuild(rows) if (not status or t['status'] == status)
                  and (not outcome or cash_totals(t)[2] == outcome)]

    def in_range(day):
        return (not start or day >= start) and (not end or day <= end)

    def selected_entry(row):
        return (not selection or row['batch_id'] in selection) and in_range(row['date'])

    selected = [t for t in all_trades if (not selection or selection.intersection(t['batch_ids']))
                and ((selection and not start and not end) or any(
                    (not selection or f['batch_id'] in selection) and in_range(f['review_date']) for f in t['fills']))]
    bounds = [d for d in (start, batch['start'] if batch else None) if d]
    cutoff = max(bounds) if bounds else None
    selected_ids = {t['id'] for t in selected}
    previous = [t for t in all_trades if cutoff and t['end'] < cutoff and t['id'] not in selected_ids
                and t['cash_currency'] == 'CNY']
    relevant = [r for r in rows if selected_entry(r)]
    return selected, previous, cutoff, relevant


def behaviors(selected, previous):
    settled_cny = [t for t in selected if t['cash_currency'] == 'CNY']
    return [
        _finding('net-loss', '净亏损周期', '对照：同范围已完成且成本可核算的非亏损周期。',
                 lambda t: t['_net'] < 0, settled_cny, previous),
        _finding('net-win', '净盈利周期', '对照：同范围已完成且成本可核算的非盈利周期。',
                 lambda t: t['_net'] > 0, settled_cny, previous),
        _finding('multiple-buys', '跨日多次买入', '至少两个不同记录日期有买入；同日分笔成交不单独算为加仓。比较命中与未命中的已完成周期，不代表因果。',
                 lambda t: len({f['review_date'] for f in t['fills'] if f['side'] == 'buy'}) > 1, settled_cny, previous),
        _finding('adds-below-cost', '低于持仓均价时跨日加仓',
                 '用加仓成交价与加仓前的移动加权成交均价对照，不含费用。对照为未观察到此行为的已完成周期，不等同于止损或加仓效果。',
                 lambda t: _adds_below_cost(t['fills']), settled_cny, previous),
        _finding('fees-over-gross-profit', '费用吞噬毛利', '毛利大于零但扣费用后不盈利；其余可核算周期为对照。',
                 lambda t: t['_net'] <= 0 < t['_net'] + t['_fees'], settled_cny, previous),
    ]


def review_selection(ledger, account_id=None, batch_id=None, start=None, end=None, *, batch_ids=None, **filters):
    if batch_ids is not None and (batch_id or not batch_ids or len(batch_ids) > 100 or not all(batch_ids)):
        raise ValueError("请提供 1 至 100 个批次，且不要与单批次同时使用")
    group = tuple(sorted(set(batch_ids or ())))
    selection = set(group or ((batch_id,) if batch_id else ()))
    start = start.isoformat() if start else None
    end = end.isoformat() if end else None
    if start and end and start > end:
        raise ValueError('起始日期须不晚于结束日期')
    _, raw, batch = ledger.snapshot(account_id, batch_id, batch_ids=group)
    selected, previous, cutoff, relevant = select_cycles(
        raw, start, end, selection=selection, batch=batch, **filters,
    )
    evidence = digest([VERSION, account_id, group or batch_id, start, end, filters,
                       [r['id'] for r in raw if not end or r['date'] <= end]])
    return selected, previous, cutoff, relevant, evidence


def overview(ledger, account_id=None, batch_id=None, start=None, end=None, *, batch_ids=None, **filters):
    selected, previous, cutoff, relevant, evidence = review_selection(
        ledger, account_id, batch_id, start, end, batch_ids=batch_ids, **filters,
    )
    metrics = performance(selected)
    net = metrics['realized_pnl']
    for t in selected:
        t['pnl_contribution'] = t['pnl'] / net if t['cash_currency'] == 'CNY' and t['status'] == 'closed' and net else None
    transfers = [{**{k: r[k] for k in ('id', 'account_id', 'batch_id', 'date', 'operation')}, 'amount': float(r['net'])}
                 for r in relevant if r['side'] == 'transfer']
    actions = [{k: r[k] for k in ('id', 'account_id', 'batch_id', 'date', 'symbol', 'operation')}
               for r in relevant if r['side'] == 'corporate_action']
    warnings = []
    if any(t['review_basis'] != 'trade_date' for t in selected):
        warnings.append('部分成交只有交收日：图表标注与历史对比按交收日代理定位，不是实际成交日，也不代表当时已知信息。日期筛选使用券商原始记录日期。')
    unknown = [t for t in selected if t['status'] == 'unknown']
    if unknown:
        # One coverage note; the per-cycle reasons stay in each trade's cost_flags.
        warnings.append(f'{len(unknown)} 个周期成本或持仓顺序不可核算，未计入已实现净盈亏；原因见各周期详情。')
    currency_unknown = [t for t in selected if t['cash_currency'] is None]
    if currency_unknown:
        warnings.append(f'{len(currency_unknown)} 个周期缺少可核验的结算币种，保留明细，不计入人民币盈亏和费用。')
    if any(r['side'] == 'other' for r in relevant):
        warnings.append('回购、冻结、利息等其他交易已单独记录，不计入股票周期。')
    return dict(
        performance=metrics,
        summary=dict(count=metrics['cycles'], realized_pnl=net or 0, fees=metrics['all_cycle_fees'] or 0,
                     open_count=metrics['open_cycles'], unknown_count=metrics['unknown_cycles']),
        realized_groups=_realized_groups(selected),
        trades=[_public_trade(t) for t in selected],
        findings=behaviors(selected, previous), transfers=transfers, corporate_actions=actions, warnings=warnings,
        finding_version=VERSION, history_before=cutoff,
        evidence_version=evidence,
    )


def get_trade(ledger, trade_id, end=None):
    # IDs are based on the first fill. Restrict the rebuild to that fill's account.
    fill_id = trade_id.removeprefix('tr-')
    if trade_id.startswith('tr-') and fill_id.isascii() and fill_id.isdigit() and len(fill_id) < 19:
        with ledger.connection() as db:
            row = db.execute('SELECT account_id FROM entry WHERE id=?', (int(fill_id),)).fetchone()
        if row:
            _, rows, _ = ledger.snapshot(row['account_id'])
            if end:
                rows = [r for r in rows if r['date'] <= end.isoformat()]
            for t in rebuild(rows):
                if t['id'] == trade_id:
                    return t
    raise LedgerNotFoundError('持仓周期不存在或在后续导入后已重建')
