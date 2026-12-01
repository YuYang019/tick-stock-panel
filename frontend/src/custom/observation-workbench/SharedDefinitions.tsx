import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type ObservationView, type PublishedObservation } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { dependencies, newId } from './model'
import { detectRecipe } from './recipes'
import { buttonClass, inputClass } from './ui'

export function SharedDefinitions({ view, onChange }: { view: ObservationView; onChange: (view: ObservationView) => void }) {
  const [open, setOpen] = useState(false)
  const [selected, select] = useState('')
  const client = useQueryClient()
  const library = useQuery({ queryKey: QK.observationPublications, queryFn: api.observationPublications, enabled: open, retry: false })
  const publish = useMutation({ mutationFn: api.publishObservation, onSuccess: () => client.invalidateQueries({ queryKey: QK.observationPublications }) })
  const lines = view.series.filter(item => item.style === 'line' && !item.id.startsWith('pub1_') && dependencies(view.series, [item.id]).every(curve => {
    if (curve.style !== 'line') return false
    const recipe = detectRecipe(curve.formula, Object.keys(curve.inputs))?.id
    if (recipe === 'ratio') {
      const [first, second] = Object.values(curve.inputs)
      return curve.unit === '倍' && first.kind === second.kind && 'symbol' in first && 'symbol' in second && first.symbol !== second.symbol
    }
    return recipe === 'raw' || recipe === 'mean' || recipe === 'delta' || recipe === 'zscore'
  }))
  const id = lines.find(item => item.id === selected)?.id ?? lines[0]?.id
  function append(item: PublishedObservation) {
    const extra = item.series.filter(curve => !view.series.some(local => local.id === curve.id))
    const root = item.series.find(curve => curve.id === item.root)!
    onChange({ ...view, series: [...view.series, ...extra], panels: [...view.panels, { id: newId(), title: root.name,
      series: [item.root], size: 'aux', axis: 'raw', references: [] }] })
  }
  return <details className="border-b border-border px-2 py-2 text-xs" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">共享指标库 · 跨看板复用</summary>
    {open && <div className="space-y-2 py-2"><p>发布会固定数据来源、单位、公式和引用的指标。支持原值、均线、两期差值、Z 分数和同类证券比值。发布后可在「加观测 → 我的指标」复用。</p>
      {!id && <p>当前看板没有可发布的草稿。你仍可引用下方已发布的版本。</p>}
      {id && <div className="flex flex-wrap items-center gap-2"><label>本看板指标 <select className={inputClass} value={id} onChange={event => { select(event.target.value); publish.reset() }}>
        {lines.map(line => <option value={line.id} key={line.id}>{line.name}</option>)}</select></label>
        <button className={buttonClass} disabled={publish.isPending} onClick={() => publish.mutate({ root: id, series: dependencies(view.series, [id]) })}>发布固定版本</button></div>}
      {publish.data && <p role="status">已发布 · {publish.data.root.slice(5, 13)}</p>}{publish.error && <p role="alert">{publish.error.message}</p>}
      {library.isLoading && <p role="status">正在读取共享库…</p>}{library.error && <p role="alert">{library.error.message}</p>}
      {library.data?.length === 0 && <p>还没有发布的指标。</p>}
      {library.data?.map(item => { const root = item.series.find(curve => curve.id === item.root)!
        const exists = view.panels.some(panel => panel.series.includes(item.root))
        const full = view.panels.length >= 6 || view.series.length + item.series.filter(curve => !view.series.some(local => local.id === curve.id)).length > 12
        return <div key={item.root} className="flex flex-wrap items-center gap-2"><span>{root.name} · 版本 {item.root.slice(5, 13)} · {root.style === 'line' && `${root.formula} (${root.unit})`}</span>
          <button className={buttonClass} disabled={exists || full} onClick={() => append(item)}>{exists ? '已在看板中' : full ? '看板容量已满' : '引用到本看板'}</button></div>})}
    </div>}
  </details>
}
