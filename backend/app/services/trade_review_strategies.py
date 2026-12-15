"""Compare entry rules on the same cycles. The replay action is available only to the panel."""

from collections import Counter, defaultdict
from datetime import date
from statistics import fmean

import duckdb
import polars as pl

from app.services import daily_health
from app.services.trade_review_summary import performance

# Descriptive reference rules, not registrations in the user's strategy library.
RULES = (
    ('trend', '趋势延续', '前收高于 20 日均线，近 5 日涨跌为正',
     ('ma20_deviation', 'momentum_5d'), lambda deviation, momentum: deviation > 0 and momentum > 0),
    ('pullback', '均线上回调', '前收高于 20 日均线，近 5 日涨跌为负',
     ('ma20_deviation', 'momentum_5d'), lambda deviation, momentum: deviation > 0 and momentum < 0),
    ('volume_momentum', '放量走强', '前一日成交量至少为此前 5 日均量的 1.5 倍，近 5 日涨跌为正',
     ('volume_ratio_5d', 'momentum_5d'), lambda volume, momentum: volume >= 1.5 and momentum > 0),
    ('relative_strength', '逆势走强', '标的前收高于 20 日均线，基准前收低于自身 20 日均线',
     ('ma20_deviation', 'benchmark_ma20_deviation'), lambda deviation, benchmark: deviation > 0 > benchmark),
)


def _metrics(samples):
    stats = performance([t for t, _ in samples])
    excess = [p['excess_return'] for _, f in samples for p in f['post_entry']
              if p['sessions'] == 5 and p['excess_return'] is not None]
    return dict(cycle_ids=[f['cycle_id'] for _, f in samples], paired_5d=len(excess),
                mean_excess_5d=fmean(excess) if excess else None, **{
                    key: stats[key] for key in ('cycles', 'realized_cycles', 'win_rate', 'realized_pnl', 'expectancy')
                })


def _compare(samples, decisions, *, strategy_id, name, rule, source):
    groups = {True: [], False: []}
    excluded = Counter()
    for sample, decision in zip(samples, decisions, strict=True):
        if isinstance(decision, str):
            excluded[decision] += 1
        else:
            groups[decision].append(sample)
    n = sum(map(len, groups.values()))
    return dict(strategy_id=strategy_id, name=name, rule=rule, source=source, eligible=n, excluded=dict(excluded),
                match_rate=len(groups[True]) / n if n else None,
                matched=_metrics(groups[True]), control=_metrics(groups[False]))


def _decision(feature, fields, predicate):
    if feature['reason']:
        return feature['reason']
    ctx = feature['entry_context']
    if not ctx:
        return 'no_matching_session'
    for key in fields:
        if ctx[key] is None:
            return (ctx['benchmark_reason'] if key.startswith('benchmark') else ctx['reason']) or 'insufficient_data'
    return predicate(*(ctx[key] for key in fields))


def strategy_matches(trades, feature_rows, replay=None):
    samples = list(zip(trades, feature_rows, strict=True))
    rows = []
    for sid, name, rule, fields, predicate in RULES:
        decisions = [_decision(f, fields, predicate) for f in feature_rows]
        rows.append(_compare(samples, decisions, strategy_id=sid, name=name, rule=rule, source='reference_rule'))
    if replay is not None:
        decisions = replay(feature_rows)
        rows.append(_compare(samples, decisions, strategy_id='library_entry', name='策略库日线买点',
                             rule='用当前策略及参数重放首买前一个交易日的入场信号', source='strategy_engine'))
    return rows


def library_replay(repo, engine, sid):
    """Bind a single published daily stock strategy. Read endpoints never call this function."""
    from app.services.screener import ScreenerService
    from app.strategy.config import load_override

    if engine is None:
        raise ValueError('策略引擎尚未就绪')
    try:
        definition = engine.get(sid)
    except ValueError:
        raise ValueError('策略不存在') from None
    meta = definition.meta
    if (meta.get('research_only') or '1d' not in meta.get('timeframes', ['1d'])
            or 'stock' not in meta.get('asset_types', ['stock'])):
        raise ValueError('请选择已发布的股票日线策略')
    overrides = load_override(repo.store.data_dir, sid)
    params = overrides.get('params') or {}
    service = ScreenerService(repo)

    def replay(features):
        decisions = []
        groups = defaultdict(list)
        for i, f in enumerate(features):
            ctx = f['entry_context']
            decisions.append(f['reason'] or 'no_matching_session')
            if ctx and ctx['as_of']:
                if repo.resolve_asset_type(f['symbol']) != 'stock':
                    decisions[i] = 'asset_unsupported'
                    continue
                groups[date.fromisoformat(ctx['as_of'])].append(i)
        for day, indices in sorted(groups.items()):
            if engine.get(sid) is not definition:
                raise ValueError('重放期间策略已更新，请重新生成快照')
            try:
                # Use the full cross-section. A pool restricted to actual trades would distort rankings.
                context = service.build_strategy_context(engine, day, [sid], params_map={sid: params},
                                                         overrides_map={sid: overrides})
                frame = context.current
                if (frame is None or frame.is_empty() or not {'date', 'symbol'} <= set(frame.columns)
                        or set(frame['date'].to_list()) != {day} or context.as_of != day):
                    for i in indices:
                        decisions[i] = 'missing_strategy_session'
                    continue
                universe = set(frame['symbol'].to_list())
                result = engine.run(sid, context, params=params, overrides=overrides or None)
                if result.as_of != day:
                    raise ValueError('策略数据日期不匹配')
                hits = {r['symbol'] for r in result.entry_signal_hits}
                for i in indices:
                    symbol = features[i]['symbol']
                    decisions[i] = symbol in hits if symbol in universe else 'missing_strategy_symbol'
            except (OSError, ValueError, RuntimeError, daily_health.DailyIntegrityError, duckdb.Error,
                    pl.exceptions.PolarsError):
                for i in indices:
                    decisions[i] = 'strategy_evaluation_failed'
        return decisions

    return replay
