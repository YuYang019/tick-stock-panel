"""Shared ledger aggregation for the panel and Core research API."""

from datetime import date
from decimal import Decimal
from statistics import median

ZERO = Decimal(0)
SUMMARY_OUTCOMES = dict(net_win_cycles=0, net_loss_cycles=0, net_flat_cycles=0, avg_net_win=None, avg_net_loss=None,
                        avg_win_unit_capital_return=None, avg_loss_unit_capital_return=None)


def cash_totals(trade):
    net, fees = trade['_net'], trade['_fees']
    outcome, unit_return = None, None
    if trade['status'] == 'closed' and trade['cash_currency'] == 'CNY':
        outcome = 'win' if net > 0 else 'loss' if net < 0 else 'flat'
        buy_outflow = -sum(f['_net'] for f in trade['fills'] if f['side'] == 'buy')
        if buy_outflow > 0:
            unit_return = net / buy_outflow
    return net, fees, outcome, unit_return


def summarize(totals, group_by, *, split_date_basis=True):
    groups = {}
    returns = {}
    for cycle, close_day, close_basis, net, fees, unit_return in totals:
        basis = None
        if group_by.startswith('close_'):
            if not cycle['closed']:
                continue
            group = close_day[:4]
            if group_by == 'close_quarter':
                group += f'-Q{(int(close_day[5:7]) - 1) // 3 + 1}'
            if split_date_basis:
                basis = close_basis
        else:
            group = cycle['account_id' if group_by == 'account' else group_by]
        currency = cycle['currency'] or 'unverified'
        key = (group, currency, basis or '')
        row = groups.setdefault(key, dict(group=group, currency=currency, date_basis=basis, cycles=0,
                                          realized_cycles=0, realized_pnl=None, fees=None, **SUMMARY_OUTCOMES))
        row['cycles'] += 1
        outcome = cycle['net_outcome']
        if outcome is None:
            continue
        row['realized_cycles'] += 1
        row['realized_pnl'] = (row['realized_pnl'] or ZERO) + net
        row['fees'] = (row['fees'] or ZERO) + fees
        row[f'net_{outcome}_cycles'] += 1
        if outcome != 'flat':
            field = f'avg_net_{outcome}'
            row[field] = (row[field] or ZERO) + net
            if unit_return is not None:
                returns.setdefault((key, outcome), []).append(unit_return)
    for key, row in groups.items():
        for outcome in ('win', 'loss'):
            field = f'avg_net_{outcome}'
            if row[field] is not None:
                row[field] /= row[f'net_{outcome}_cycles']
            ratios = returns.get((key, outcome))
            if ratios:
                row[f'avg_{outcome}_unit_capital_return'] = sum(ratios) / len(ratios)
    return [{key: float(val) if isinstance(val, Decimal) else val for key, val in groups[group].items()}
            for group in sorted(groups)]


def holding_days(trade):
    if trade['status'] != 'closed' or trade['review_basis'] == 'mixed':
        return None
    return (date.fromisoformat(trade['end']) - date.fromisoformat(trade['start'])).days


def cycle_totals(trade):
    """The same input to all grouping queries, independent of the caller's ID namespace."""
    net, fees, outcome, unit_return = cash_totals(trade)
    cycle = dict(closed=trade['position_status'] == 'flat', currency=trade['cash_currency'],
                 net_outcome=outcome, account_id=trade['account_id'], symbol=trade['symbol'],
                 market=trade['symbol'].rsplit('.', 1)[-1])
    return cycle, trade['end'], trade['fills'][-1]['review_basis'], net, fees, unit_return


def _ratio(numerator, denominator):
    return float(numerator / denominator) if numerator is not None and denominator else None


def performance(trades):
    """Realized CNY only. Missing cash observations must remain distinct from zero P&L."""
    cny = [t for t in trades if t['cash_currency'] == 'CNY']
    realized = sorted((t for t in cny if t['status'] == 'closed'),
                      key=lambda t: (t['end'], int(t['fills'][-1]['id'])))
    count = len(realized)
    wins = [t['_net'] for t in realized if t['_net'] > 0]
    losses = [t['_net'] for t in realized if t['_net'] < 0]
    gains, loss = sum(wins, ZERO), -sum(losses, ZERO)
    net = gains - loss
    fees = sum((t['_fees'] for t in realized), ZERO)
    days = [n for t in realized if (n := holding_days(t)) is not None]
    daily, monthly, symbols = {}, {}, {}
    streak = longest = 0
    for t in realized:
        streak = streak + 1 if t['_net'] < 0 else 0
        longest = max(streak, longest)
        for groups, key in ((daily, t['end']), (monthly, t['end'][:7]), (symbols, t['symbol'])):
            row = groups.setdefault(key, dict(cycles=0, realized_pnl=ZERO))
            row['cycles'] += 1
            row['realized_pnl'] += t['_net']

    def series(groups, field):
        return [{field: key, 'cycles': row['cycles'], 'realized_pnl': float(row['realized_pnl'])}
                for key, row in groups.items()]

    cumulative = ZERO
    points = series(daily, 'date')
    for point in points:
        cumulative += daily[point['date']]['realized_pnl']
        point['cumulative_pnl'] = float(cumulative)
    return dict(
        currency='CNY', cycles=len(trades), realized_cycles=count, realized_ratio=_ratio(count, len(trades)),
        open_cycles=sum(t['status'] == 'open' for t in trades),
        unknown_cycles=sum(t['status'] == 'unknown' for t in trades),
        unverified_currency_cycles=sum(t['status'] == 'closed' and t['cash_currency'] is None for t in trades),
        proxy_cycles=sum(t['review_basis'] != 'trade_date' for t in realized),
        realized_pnl=float(net) if count else None, fees=float(fees) if count else None,
        all_cycle_fees=float(sum(t['_fees'] for t in cny)) if cny else None,
        fee_to_gross_profit=_ratio(fees, net + fees) if net + fees > 0 else None,
        win_cycles=len(wins), loss_cycles=len(losses), flat_cycles=count - len(wins) - len(losses),
        win_rate=_ratio(len(wins), count), avg_net_win=_ratio(gains, len(wins)),
        avg_net_loss=_ratio(-loss, len(losses)), expectancy=_ratio(net, count),
        payoff_ratio=_ratio(gains * len(losses), loss * len(wins)), profit_factor=_ratio(gains, loss),
        largest_win_share=_ratio(max(wins, default=None), gains),
        max_consecutive_losses=longest if count else None,
        median_holding_calendar_days=median(days) if days else None, holding_samples=len(days),
        close_days=len(daily), avg_cycles_per_close_day=_ratio(count, len(daily)),
        daily=points, monthly=series(monthly, 'month'),
        by_symbol=sorted(series(symbols, 'symbol'), key=lambda r: (-abs(r['realized_pnl']), r['symbol'])),
    )
