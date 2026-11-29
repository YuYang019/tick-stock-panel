import hashlib
import json
from collections import Counter
from dataclasses import dataclass
from datetime import date
from statistics import median
from typing import Literal

from anyio import to_thread

from app.services import ai_provider

from . import disclosures, research


class Selection(disclosures.QuarterKey):
    cohort: Literal['active-sample-v1']
    as_of: date


@dataclass(frozen=True)
class Portfolio:
    symbol: str
    name: str
    aliases: tuple[str, ...]
    evidence: str


SAMPLE = (
    Portfolio('005827.OF', '易方达蓝筹精选', (), 'AN202501211642379311'),
    Portfolio('110022.OF', '易方达消费行业', (), 'AN202501211642378637'),
    Portfolio('202003.OF', '南方绩优成长', ('006540.OF', '202004.OF'), 'AN202501221642427966'),
)
FIRST, LAST = date(2024, 12, 31), date(2026, 9, 30)


def _aggregate(points):
    holders, amounts = Counter(), Counter()
    for point in points:
        for row in point['holdings']:
            holders[row['symbol']] += 1
            amounts[row['symbol']] += row['market_value_yuan']
    ranking = sorted(holders, key=lambda symbol: (-holders[symbol], -amounts[symbol], symbol))[:20]
    enough = len(points) >= 2
    return {
        'ranking': [{'symbol': symbol, 'holders': holders[symbol], 'holder_pct': 100 * holders[symbol] / len(points)}
                    for symbol in ranking] if enough else [],
        'top20_value_pct': 100 * sum(amounts[symbol] for symbol in ranking) / amounts.total() if enough else None,
        'distinct_stocks': len(holders),
        'common_slot_pct': 100 * sum(count for count in holders.values() if count >= 2) / holders.total() if enough else None,
    }, holders


def compare(root, key):
    previous = disclosures.previous_quarter(key.period)
    members, current, paired, prior = [], [], [], []
    fields = ('status', 'ann_date', 'reported_count', 'top10_complete')
    for fund in SAMPLE:
        points = []
        for period in (key.period, previous):
            if not FIRST <= period <= LAST or key.as_of <= date(2025, 1, 22):
                points.append(dict(status='outside_cohort', ann_date=None, reported_count=None, top10_complete=False))
            else:
                report = disclosures.ReportKey(period=period, provider=key.provider, symbol=fund.symbol)
                points.append(disclosures.lookup(root, report, key.as_of))
        now, before = points
        members.append({'symbol': fund.symbol, 'name': fund.name, 'aliases': fund.aliases,
                        'source_url': f'https://pdf.dfcfw.com/pdf/H2_{fund.evidence}_1.pdf',
                        'current': {field: now[field] for field in fields}, 'previous': {field: before[field] for field in fields}})
        if now['top10_complete']:
            current.append(now)
            if before['top10_complete']:
                paired.append(now)
                prior.append(before)
    summary, _ = _aggregate(current)
    after_stats, after_counts = _aggregate(paired)
    before_stats, before_counts = _aggregate(prior)
    changes = [{'symbol': symbol, 'before': before_counts[symbol], 'after': after_counts[symbol],
                'delta': after_counts[symbol] - before_counts[symbol]} for symbol in after_counts.keys() | before_counts.keys()]
    nav = [point['concentration_pct'] for point in current if point['concentration_pct'] is not None]
    data = {**key.model_dump(mode='json'), **summary, 'previous_period': previous.isoformat(), 'members': members,
            'expected': sum(member['current']['status'] != 'outside_cohort' for member in members),
            'disclosed': sum(member['current']['status'] == 'disclosed' for member in members),
            'usable': len(current), 'paired': len(paired), 'nav_count': len(nav), 'nav_median_pct': median(nav) if nav else None,
            'paired_changes': sorted(changes, key=lambda item: (-item['delta'], item['symbol'])) if len(paired) >= 2 else [],
            'paired_current_pct': after_stats['common_slot_pct'], 'paired_previous_pct': before_stats['common_slot_pct'],
            'paired_common_slot_delta_pp': after_stats['common_slot_pct'] - before_stats['common_slot_pct'] if len(paired) >= 2 else None,
            'paired_top20_delta_pp': after_stats['top20_value_pct'] - before_stats['top20_value_pct'] if len(paired) >= 2 else None}
    return {**data, 'snapshot': hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()}


async def interpret(data):
    facts = {'coverage': f"截至 {data['as_of']}，样本应有 {data['expected']} 个组合，已披露 {data['disclosed']} 个，完整前十 {data['usable']} 个。"}
    if data['ranking']:
        lead = data['ranking'][0]
        facts['breadth'] = f"{lead['symbol']} 位于 {lead['holders']}/{data['usable']} 个有效组合的前十。共同持股占全部前十席位的 {data['common_slot_pct']:.1f}%。"
    delta = data['paired_common_slot_delta_pp']
    facts['comparison'] = (f"连续两季可比的 {data['paired']} 个组合，共同持股席位占比较上季变化 {delta:+.1f} 个百分点。"
                           if delta is not None else '连续两季可比的组合不足两个，无法判断共同重仓趋势。')
    base = {'snapshot': data['snapshot'], 'findings': [{'id': key, 'fact': value} for key, value in facts.items()], 'status': '事实摘要'}
    if not data['ranking'] or not await to_thread.run_sync(ai_provider.ai_configured):
        return base
    try:
        answer = await ai_provider.generate_ai_text([
            {'role': 'system', 'content': '面向初学者解释主动基金样本的季度持仓重叠。只用证据，不外推市场、不推断交易或给买卖建议。'
             '返回 JSON {findings:[{topic:"证据"或"不确定性"或"后续观察",text:"无数字的定性说明",evidence:["证据键"]}]}。每条引用一个键。'},
            {'role': 'user', 'content': json.dumps(facts, ensure_ascii=False)}], temperature=0.1, max_tokens=None, timeout=60)
        answer = answer.strip()
        if answer.startswith('```json\n') and answer.endswith('```'):
            answer = answer[8:-3].strip()
        report = research.Report.model_validate_json(answer)
        findings = []
        for item in report.findings:
            if len(item.evidence) != 1 or item.evidence[0] not in facts or any(char.isdigit() for char in item.text):
                raise ValueError('引用无效')
            evidence = item.evidence[0]
            findings.append({'id': evidence, 'text': item.text, 'fact': facts[evidence]})
        return {**base, 'status': 'AI 证据解读', 'findings': findings}
    except (ValueError, RuntimeError, OSError):
        return {**base, 'status': 'AI 暂不可用，显示事实摘要'}
