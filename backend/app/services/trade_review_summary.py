"""Shared ledger aggregation for the panel and Core research API."""

from decimal import Decimal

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
