import type { ObservationCatalog } from '@/lib/api'
import { freshness, useDatasetStatus } from './SyncPanel'

type Metric = ObservationCatalog['metrics'][number]

export function DataPacks({ metrics, fields }: { metrics: Metric[]; fields: Set<string> }) {
  const { data } = useDatasetStatus()
  const selected = metrics.filter(metric => metric.pack && fields.has(metric.id))
  const packs = new Map(selected.map(metric => [metric.pack!, metric]))
  if (!packs.size) return null
  return <aside aria-label="看板数据" className="flex flex-wrap gap-x-4 gap-y-1 border-y border-border py-2 text-xs">
    {Array.from(packs, ([key, metric]) => {
      const item = data?.items.find(dataset => dataset.key === key)
      const summary = item ? `${freshness[item.freshness] ?? '状态未知'} · 截至 ${item.latest ?? '未知'}${item.active_provider ? ` · ${item.active_provider}` : ''}`
        : metric.synced ? '已有本地历史 · 新鲜度未知' : '尚未同步'
      return <p key={key}>{metric.pack_title} · {summary}{item && (!item.provider ? ' · 尚未选择来源' : !item.sources.includes(item.provider) ? ' · 当前来源不提供此项' : item.preparing ? ` · 正在准备 ${item.provider}` : '')} <a className="text-accent underline" aria-label={`查看${metric.pack_title}数据`} href={`/data#dataset-${key}`}>查看数据</a></p>
    })}
  </aside>
}
