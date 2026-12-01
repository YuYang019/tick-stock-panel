import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { DataProfileCard } from '@/components/ext-data/DataProfileCard'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type ObservationDataset } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { HistoryRow } from '@/components/data/SectionTitle'
import { SettingsModal } from '@/components/data/SettingsModal'
import type { FrontendSlotContextMap } from '@/extensions/types'
import { buttonClass, inputClass } from './ui'

function routeLink(key: string) {
  const quarterly = key === 'active-sample-v1'
  return <a className="text-accent" href={`/settings?tab=data-sources#capability-${quarterly ? 'fund_disclosure' : 'observation_daily'}`}>{quarterly ? '设置基金季报来源' : '设置日频观测来源'}</a>
}

export const freshness: Record<string, string> = { covered: '检查范围已齐', gaps: '历史有缺口', behind: '最新一期待补', partial: '部分到达',
  missing: '暂无可用读数', outside_cohort: '本季样本尚未核验', unreadable: '快照不可读', source_conflict: '来源混杂，待核查', calendar_unknown: '本地日历待核实' }
const outcomes: Record<string, string> = { success: '检查完成', failed: '检查失败', permission: '权限受限', rate_limit: '来源限频', running: '正在检查', interrupted: '任务中断', no_data: '本次未取到数据', unavailable: '连接或上游故障', partial: '取得部分数据' }
const abnormal = (item: ObservationDataset) => item.preparing || item.freshness !== 'covered' || !item.sources.includes(item.provider ?? '') || item.rate_limit_until || (item.last && !['success', 'partial', 'running'].includes(item.last.outcome))
function issueLabel(item: ObservationDataset) {
  if (item.freshness === 'source_conflict') return '历史来源冲突，请核查快照与原订阅'
  if (!item.provider) return '尚未选择来源'
  if (!item.sources.includes(item.provider)) return '当前来源不提供此项'
  if (item.rate_limit_until) return '来源限频'
  if (item.last && !['success', 'partial', 'running'].includes(item.last.outcome)) return outcomes[item.last.outcome] ?? '检查异常'
  return item.preparing ? '新来源准备中' : freshness[item.freshness] ?? '状态未知'
}
const time = (value: string | null | undefined) => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '无记录'
export function useDatasetStatus() {
  return useQuery({ queryKey: QK.observationSyncStatus, queryFn: api.observationSyncStatus, staleTime: 10_000, refetchInterval: 30_000, retry: false })
}

export function useWorkbenchFreshness() {
  const status = useDatasetStatus()
  const client = useQueryClient()
  const previous = useRef<ObservationDataset[] | null>(null)
  useEffect(() => {
    const items = status.data?.items
    if (!items) return
    const before = previous.current
    previous.current = items
    if (!before) return
    const changed = items.filter(item => before.find(old => old.key === item.key)?.generation !== item.generation)
    if (changed.length) void client.invalidateQueries({ queryKey: QK.observationCatalog })
    if (changed.some(item => item.key !== 'active-sample-v1')) void client.invalidateQueries({ queryKey: QK.observationPreviewPrefix })
    if (changed.some(item => item.key === 'active-sample-v1')) {
      void client.invalidateQueries({ queryKey: ['observation-crowding'] })
      void client.invalidateQueries({ queryKey: ['observation-fund'] })
    }
  }, [client, status.data])
}

function DatasetRow({ item, tick, focused, automaticMemoryBlock }: { item: ObservationDataset; tick: string | null; focused: boolean; automaticMemoryBlock: string | null }) {
  const client = useQueryClient()
  const [days, setDays] = useState(60)
  const provider = item.provider ?? ''
  const update = useMutation({ mutationFn: async (action: 'check' | 'backfill') => {
    if (action === 'backfill') return api.observationSyncPack(item.key, days)
    return api.checkObservationDataset(item.key)
  }, onSettled: async () => {
    await client.invalidateQueries({ queryKey: QK.observationSyncStatus })
    await Promise.all([QK.observationCatalog, QK.observationPreviewPrefix].map(queryKey => client.invalidateQueries({ queryKey })))
  } })
  const busy = update.isPending || item.last?.outcome === 'running'
  const isFund = item.key === 'active-sample-v1'
  const earliest = tick && item.enabled ? [tick, item.last?.due, item.rate_limit_until].filter((value): value is string => !!value).sort((first, second) => Date.parse(second) - Date.parse(first))[0] : null
  const canFetch = !busy && item.sources.includes(provider) && !item.rate_limit_until
  return <li id={`dataset-${item.key}`} tabIndex={-1} className="scroll-mt-6 space-y-1.5 border-b border-border/60 py-3 text-xs last:border-0">
    <details open={focused || undefined}><summary className="cursor-pointer py-1"><strong className="text-sm">{item.title}</strong>{item.latest && <span className="text-muted"> · 截至 {item.latest}</span>} · {issueLabel(item)}</summary>
    <div className="my-2 space-y-2 rounded-lg bg-elevated/40 p-3">
    <div className="flex flex-wrap items-center gap-x-2 text-muted">
      {provider && <span>更新来源 {provider}</span>}
      {(item.active_provider ?? item.owners[0]) && <span>本地来源 {item.active_provider ?? item.owners[0]}</span>}
      {item.preparing && <span>{item.remaining != null ? `新来源还需 ${item.remaining} ${isFund ? '份季报' : '个交易日'}` : '正在准备新来源'}</span>}
      {!item.sources.includes(provider) && routeLink(item.key)}
    </div>
    {item.target && <p className="text-secondary">{isFund ? '报告期' : '应覆盖至'} {item.target}{item.expected > 0 && ` · ${isFund ? '可比基金' : '完整交易日'} ${item.expected - item.missing}/${item.expected}`}</p>}
    {item.last && item.last.outcome !== 'success' && <p className="break-all text-secondary">{outcomes[item.last.outcome]}：{item.last.message || '处理中'}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button className={buttonClass} disabled={!canFetch} onClick={() => update.mutate('check')}><RefreshCw size={13} />检查缺口</button>
      <span className="text-muted">{item.enabled && item.last?.outcome === 'permission' ? '自动检查暂停，恢复权限后请检查缺口' : !item.enabled ? '未安排自动检查' : automaticMemoryBlock ? '等待内存恢复' : earliest ? `最早 ${time(earliest)} 可自动检查` : '调度器未运行'}</span></div>
    {item.rate_limit_until && <p className="text-secondary">来源限频，预计 {time(item.rate_limit_until)} 后可重试</p>}
    {update.error && update.error.message !== automaticMemoryBlock && <p role="alert" className="break-all text-danger">{update.error.message}</p>}
    {item.gaps.length > 0 && <details className="text-muted">
      <summary className="cursor-pointer">{isFund ? `${item.gaps.length} 份基金报告待补` : `${item.gaps.length} 个交易日待补 · ${item.gaps[0]}${item.gaps.length > 1 ? ` 至 ${item.gaps.at(-1)}` : ''}`}</summary>
      <ul className="mt-2 grid max-h-28 grid-cols-2 gap-1 overflow-auto tabular-nums sm:grid-cols-3">
        {item.gaps.map(gap => <li key={gap}>{gap}</li>)}
      </ul>
    </details>}
    {!isFund && <details className="text-muted">
      <summary className="cursor-pointer">补历史数据</summary>
      <div className="mt-2 flex flex-wrap items-center gap-2"><label>历史范围 <select className={inputClass} value={days} onChange={event => setDays(Number(event.target.value))}>
        {[60, 120, 250, 400, ...(['valuation', 'margin'].includes(item.key) ? [1250] : [])].map(value => <option key={value} value={value}>最近 {value} 个交易日</option>)}
      </select></label><button className={buttonClass} disabled={!canFetch} onClick={() => update.mutate('backfill')}>补历史</button></div>
    </details>}
    {update.isSuccess && <p role="status">已完成检查，具体覆盖见数据截至与检查详情。</p>}</div></details>
  </li>
}

function SuggestedSubscriptions({ items }: { items: ObservationDataset[] }) {
  const client = useQueryClient()
  const [selection, setSelection] = useState<Record<string, boolean>>({})
  const update = useMutation({ mutationFn: (choices: Record<string, boolean>) => api.saveObservationSubscriptions(choices), onSuccess: async () => {
    setSelection({})
    await client.invalidateQueries({ queryKey: QK.observationSyncStatus })
  } })
  const pending = Object.entries(selection).filter(([key, enabled]) => items.some(item => item.key === key && item.enabled !== enabled))
  const groups = [
    { label: '市场观测（日频）', rows: items.filter(item => item.key !== 'active-sample-v1') },
    { label: '基金季报', rows: items.filter(item => item.key === 'active-sample-v1') },
  ]
  return <div className="py-3 text-xs">
    <p className="text-secondary">勾选需要后台更新的数据，保存后生效。停止更新会保留本地数据。</p>
    <div className="mt-3 space-y-4">
      {groups.filter(group => group.rows.length).map(group => <fieldset key={group.label} className="min-w-0"><legend className="font-medium">{group.label}</legend>
        <div className="flex justify-between gap-2 border-b border-border py-2 text-muted"><span>{group.rows[0].provider ?? '尚未选择来源'}</span>{routeLink(group.rows[0].key)}</div>
        {group.rows.map(item => {
          const key = item.key
          const source = item.provider ?? ''
          const available = item.sources.includes(source)
          return <label key={key} className="flex min-h-9 items-center gap-2 border-b border-border/40"><input type="checkbox" disabled={(!item.enabled && !available) || update.isPending} checked={selection[key] ?? item.enabled} onChange={event => setSelection({ ...selection, [key]: event.target.checked })} /><span className="flex-1">{item.title}</span>{source && !available && <span className="text-muted">当前来源不提供此项</span>}</label>
        })}
      </fieldset>)}
    </div>
    <button className={`${buttonClass} mt-3`} disabled={!pending.length || update.isPending} onClick={() => update.mutate(Object.fromEntries(pending))}>保存{pending.length ? ` · ${pending.length} 项更改` : ''}</button>
    {update.error && <p role="alert" className="text-danger">{update.error.message}</p>}
    {update.isSuccess && !pending.length && <p role="status">已保存自动更新设置</p>}
  </div>
}

const linkedDataset = () => window.location.hash.match(/^#dataset-([\w-]+)$/)?.[1] ?? ''

export function DatasetPanel({ visible = true }: FrontendSlotContextMap['data.profile.cards']) {
  const status = useDatasetStatus()
  const [focus, setFocus] = useState(linkedDataset)
  const [tab, setTab] = useState<'details' | 'manage' | null>(() => linkedDataset() ? 'details' : null)
  const items = status.data?.items
  const memoryBlock = status.data?.memory_block
  const tick = status.data?.next_tick ?? null
  const subscribed = (items ?? []).filter(item => item.enabled).sort((first, second) => Number(!!abnormal(second)) - Number(!!abnormal(first)))
  const waitingForMemory = new Set(memoryBlock && tick ? subscribed.filter(item =>
    item.sources.includes(item.provider ?? '') && !item.rate_limit_until &&
    item.last?.outcome !== 'permission' && item.last?.outcome !== 'running' &&
    (!item.last?.due || Date.parse(item.last.due) <= status.dataUpdatedAt),
  ).map(item => item.key) : [])
  const automaticMemoryBlock = waitingForMemory.size ? memoryBlock ?? null : null
  const issues = subscribed.filter(abnormal)
  const firstIssue = issues[0]
  const focused = items?.find(item => item.key === focus)
  const local = (items ?? []).filter(item => item.enabled || (item.has_snapshot ?? !!item.owners.length)).sort((first, second) => Number(!!abnormal(second)) - Number(!!abnormal(first)))
  const rows = focused && !local.includes(focused) ? [focused, ...local] : local
  useEffect(() => {
    const follow = () => { setFocus(linkedDataset()); setTab(linkedDataset() ? 'details' : null) }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  useEffect(() => {
    if (focused && tab === 'details') document.getElementById(`dataset-${focus}`)?.focus()
  }, [focus, focused?.key, tab])
  const close = () => {
    if (linkedDataset()) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    setFocus(''); setTab(null)
  }
  const feedback = status.error ? <p role="alert" className="text-sm text-danger">状态暂不可读 <button className={buttonClass} onClick={() => void status.refetch()}>重试</button></p>
    : status.isLoading ? <p role="status">正在读取同步状态…</p> : null
  return <>{visible && <DataProfileCard title="观测数据" badge="日频 · 季报" settingsLabel="观测数据订阅管理" onSettings={() => setTab('manage')}>
    {feedback ? <div className="px-4 py-3">{feedback}</div> : <button type="button" className="flex w-full flex-1 flex-col items-stretch text-left" onClick={() => setTab('details')}>
      <span className="flex flex-1 flex-col gap-1 px-4 pb-3 pt-2"><strong className="text-sm">{subscribed.length} 项已订阅{issues.length > 0 && ` · ${issues.length} 项${issues.every(item => item.missing > 0) ? '待补' : '待核查'}`}</strong>
        <span className="text-xs text-secondary">{automaticMemoryBlock ?? (firstIssue ? `${firstIssue.title} · ${issueLabel(firstIssue)}${firstIssue.latest ? ` · 截至 ${firstIssue.latest}` : ''}` : subscribed.length ? '已订阅数据覆盖完整' : '跟踪融资、估值、基金持仓等市场数据。')}</span></span>
      <span className="flex flex-col gap-1 border-t border-border/60 px-4 py-3 text-xs"><span className="flex justify-between text-secondary"><span>已有本地数据</span><span className="tabular-nums">{items?.filter(item => item.has_snapshot ?? !!item.owners.length).length ?? 0} 项</span></span>
        <span className="flex justify-between"><span className="text-secondary">自动更新</span><span>{subscribed.length ? `${subscribed.length} 项` : '未启用'}</span></span>
        <span className="text-accent">查看本地数据 →</span></span></button>}
    </DataProfileCard>}
    {tab && <SettingsModal title={tab === 'details' ? '观测数据 · 本地数据' : '观测数据 · 自动更新'} onClose={close} width="max-w-xl">
      {feedback || <>{tab === 'manage' && items && <SuggestedSubscriptions items={items} />}
        {tab === 'details' && focus && !focused && <p role="status">该数据集已不可用</p>}
        {tab === 'details' && automaticMemoryBlock && <p role="status" className="my-2 rounded-lg bg-elevated px-3 py-2 text-sm text-secondary">{automaticMemoryBlock}</p>}
        {tab === 'details' && (rows?.length ? <ul>{rows.map(item => <DatasetRow key={item.key} item={item} tick={tick} focused={focus === item.key} automaticMemoryBlock={waitingForMemory.has(item.key) ? automaticMemoryBlock : null} />)}</ul>
          : <p className="py-4 text-sm text-secondary">暂无本地数据 <button className={buttonClass} onClick={() => setTab('manage')}>设置自动更新</button></p>)}</>}
    </SettingsModal>}</>
}

export function DatasetHistory({ pipeline = [], tables = [], openPipelineJob }: Partial<FrontendSlotContextMap['data.sync-history']>) {
  const { data, error, isLoading } = useDatasetStatus()
  const [filter, setFilter] = useState('all')
  const rows = [
    ...pipeline.map(job => ({ id: `pipeline:${job.id}`, origin: 'pipeline', at: job.started_at, body: <HistoryRow job={job} onClick={() => openPipelineJob?.(job.id)} /> })),
    ...tables.flatMap(table => {
      const pull = table.pull
      if (!pull?.last_run) return []
      const attempts = pull.run_history?.length ? pull.run_history : [
        { at: pull.last_run, status: pull.last_status ?? null, trigger: 'unknown', rows: pull.last_rows ?? null, date: null },
      ]
      return attempts.map((run, index) => ({ id: `ext:${table.id}:${index}`, origin: 'extension', at: run.at,
        body: <div className="space-y-1 px-4 py-2"><p><strong>{table.label}</strong> · {time(run.at)}</p>
          <p className="break-words text-secondary">{run.status === 'success' ? '成功' : run.status === 'skipped' ? '跳过' : run.status === 'error' ? '失败' : '状态未知'}
            {run.trigger !== 'unknown' && ` · ${run.trigger === 'scheduled' ? '自动' : '手动'}`}{run.date && ` · 写入分区 ${run.date}`}
            {run.rows != null && ` · ${run.rows} 条`}{run.at === pull.last_run && pull.last_message && ` · ${pull.last_message}`}</p></div> }))
    }),
    ...(data?.history.map(run => ({ id: `observation:${run.id}`, origin: 'observation', at: run.started,
      body: <div className="space-y-1 px-4 py-2"><p><strong>{data.items.find(item => item.key === run.key)?.title ?? run.key}</strong> · {time(run.started)}</p>
        <p className="break-words text-secondary">{run.provider} · {run.trigger === 'scheduled' ? '自动' : '手动'} · {outcomes[run.outcome] ?? run.outcome} · {run.message}</p>
        {run.target && <p className="text-muted">当时截至 {run.latest ?? '未知'} · 应查 {run.target}{run.expected != null && run.missing != null && ` · 完整 ${run.expected - run.missing}/${run.expected}`}
          {run.request_start && ` · 请求 ${run.request_start} 至 ${run.request_end}`}</p>}</div> })) ?? []),
  ].filter(row => filter === 'all' || row.origin === filter).sort((first, second) => (Date.parse(second.at ?? '') || 0) - (Date.parse(first.at ?? '') || 0))
  return <div className="mt-3 space-y-2 text-xs">
    <label className="flex flex-wrap items-center gap-2">记录范围 <select className={inputClass} value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="all">全部</option><option value="pipeline">主行情</option><option value="extension">扩展表</option><option value="observation">观测更新</option>
    </select></label>
    {error && <p role="status" className="text-danger">观测更新记录暂不可读</p>}
    {isLoading && <p role="status">正在读取观测更新记录…</p>}
    <ul className="max-h-96 divide-y divide-border overflow-auto rounded-card border border-border">{rows.slice(0, 60).map(row => <li key={row.id}>{row.body}</li>)}</ul>
    {!rows.length && !isLoading && <p className="p-2 text-muted">暂无此类同步记录</p>}
  </div>
}
