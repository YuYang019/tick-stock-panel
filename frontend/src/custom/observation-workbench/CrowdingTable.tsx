import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { api, type CrowdingKey, type CrowdingPoint } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { formatValue } from './model'
import { buttonClass } from './ui'

function pointLabel(point: CrowdingPoint) {
  if (point.status === 'outside_cohort') return '超出样本核验期'
  if (point.status === 'not_synced') return '未同步'
  if (point.status === 'not_disclosed') return '截止日尚未披露'
  return `${point.ann_date} · ${point.top10_complete ? '完整前十' : `首批 ${point.reported_count} 项，不参与统计`}`
}

export function CrowdingTable({ selection }: { selection: CrowdingKey }) {
  const client = useQueryClient()
  const prefix = QK.observationCrowdingPrefix(selection.provider)
  const query = useQuery({ queryKey: [...prefix, selection.cohort, selection.period, selection.as_of],
    queryFn: ({ signal }) => api.observationCrowding(selection, signal), retry: false })
  const sync = useMutation({ mutationFn: api.syncObservationFund, onSuccess: (_, saved) => Promise.all([
    client.invalidateQueries({ queryKey: prefix }), client.invalidateQueries({ queryKey: QK.observationFundPrefix(saved.provider, saved.symbol) }),
  ]) })
  const reading = useMutation({ mutationFn: api.interpretCrowding })
  const data = query.data
  if (query.error) return <p role="alert">{query.error.message} <button className={buttonClass} onClick={() => void query.refetch()}>重试</button></p>
  if (!data) return <p role="status">正在读取季报样本…</p>
  const findings = !query.isFetching && !sync.isPending && reading.data?.snapshot === data.snapshot ? reading.data : undefined
  return <section className="space-y-2">
    <p>截至 {selection.as_of} · 固定样本 v1，不代表全部主动基金。公告次日起可见，历史按现存披露回看。</p>
    <p><strong>应有 {data.expected} 个组合 · 已披露 {data.disclosed} · 完整前十 {data.usable}</strong> · 两季可比 {data.paired}</p>
    <details open={data.usable < data.expected || !data.expected}><summary className="cursor-pointer">样本、数据来源与同步</summary>
      <ul className="divide-y divide-border">{data.members.map(member => <li className="py-1" key={member.symbol}>
        <a className="underline" href={member.source_url} target="_blank" rel="noreferrer">{member.name}</a> · {member.symbol}{member.aliases.length > 0 && `（${member.aliases.join('、')} 不重复计数）`}
        {(['current', 'previous'] as const).map(slot => { const period = slot === 'current' ? data.period : data.previous_period
          return <div className="flex flex-wrap items-center gap-2 text-secondary" key={slot}>{period} · {pointLabel(member[slot])}
            {member[slot].status !== 'outside_cohort' && <button className={buttonClass} disabled={sync.isPending} aria-label={`同步 ${member.name} ${period}`}
              onClick={() => sync.mutate({ symbol: member.symbol, period, provider: selection.provider })}>{sync.isPending && sync.variables?.symbol === member.symbol && sync.variables.period === period ? '同步中…' : '同步'}</button>}</div>})}
      </li>)}</ul></details>
    {sync.error && <p role="alert">{sync.error.message}</p>}
    {!data.expected ? <p>这一季度或截止日不在样本核验范围内。</p> : data.usable < 2 ? <p>完整前十不足两个组合，无法判断共同重仓。未披露不是零持仓。</p> : <>
      <p>共同持股占前十席位 <strong>{formatValue(data.common_slot_pct, '%')}</strong>（每只基金十席，同一股票至少被两只基金持有才计入）。</p>
      <p>同基金环比：{data.paired_common_slot_delta_pp === null ? '两季可比组合不足两个' : `${formatValue(data.paired_common_slot_delta_pp)} 个百分点`}。</p>
      {data.paired >= 2 && <figure className="max-w-lg"><figcaption>同一批基金的共同持股席位占比</figcaption>
        {[[data.previous_period, data.paired_previous_pct], [data.period, data.paired_current_pct]].map(([period, value]) => <div className="flex items-center gap-2 tabular-nums" key={String(period)}>
          <span>{period}</span><progress className="min-w-0 flex-1 accent-accent" aria-label={`${period} 共同持股席位占比`} value={Number(value)} max={100} /><span>{formatValue(Number(value), '%')}</span></div>)}
      </figure>}
      <table className="w-full max-w-lg text-left tabular-nums"><caption className="text-left font-medium">本季持有组合数排名 · 最多二十只</caption><thead><tr><th>股票</th><th>持有 / 有效</th><th>组合占比</th></tr></thead>
        <tbody>{data.ranking.map(row => <tr key={row.symbol}><td>{row.symbol}</td><td>{row.holders} / {data.usable}</td><td>{formatValue(row.holder_pct, '%')}</td></tr>)}</tbody></table>
      <p>榜内股票市值 / 全部披露前十市值：{formatValue(data.top20_value_pct, '%')}。{data.distinct_stocks <= 20 && '样本不超过二十只不同股票，该占比自然是满值。'}</p>
      <p>单基金前十占净资产的中位数：{formatValue(data.nav_median_pct, '%')}（分母可核对的 {data.nav_count} 只基金）。</p>
      {data.paired >= 2 && <details><summary className="cursor-pointer">同一批基金：逐股比较上季 → 本季</summary>
        <p>仅比较连续两季完整披露的 {data.paired} 个组合。退出前十不等于清仓。</p>
        <ul>{data.paired_changes.map(row => <li key={row.symbol}>{row.symbol}：{row.before} → {row.after} 个组合</li>)}</ul></details>}
    </>}
    <button className={buttonClass} disabled={reading.isPending || sync.isPending || query.isFetching} onClick={() => reading.mutate(selection)}><Sparkles size={14} />{reading.isPending ? '解读中…' : '解读本季样本'}</button>
    {reading.error && <p role="alert">{reading.error.message}</p>}
    {findings && <div aria-live="polite"><strong>{findings.status}</strong><ul>{findings.findings.map((item, index) => <li key={index}>{item.text && <p>{item.text}</p>}{item.fact}</li>)}</ul></div>}
    {reading.data && !findings && !sync.isPending && !query.isFetching && <p>季报快照已变化，请刷新数据后重新解读。 <button className={buttonClass} onClick={() => void query.refetch()}>刷新</button></p>}
  </section>
}
