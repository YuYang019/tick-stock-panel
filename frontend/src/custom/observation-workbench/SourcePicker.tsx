import { useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { Modal } from '@/components/Modal'
import type { ObservationCatalog, ObservationSeries, ObservationSource } from '@/lib/api'
import { metricLabel } from './model'
import { buttonClass, iconButton, inputClass, pickerOverlay, segmented, segmentButton } from './ui'

export function SourcePicker({ catalog, loading, failed, onRetry, initial, onSelect, onClose, series, seriesLabel = '看板指标', title = '选择观测数据' }: {
  series?: ObservationSeries[]
  seriesLabel?: string
  catalog?: ObservationCatalog
  loading: boolean
  failed: boolean
  onRetry: () => void
  initial?: ObservationSource
  onSelect: (source: ObservationSource) => void
  onClose: () => void
  title?: string
}) {
  const search = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<ObservationSource['kind']>(initial?.kind ?? 'market')
  const [term, setTerm] = useState('')
  const code = term.trim().toUpperCase()
  const typed: ObservationSource = { kind: mode === 'etf' ? 'etf' : 'stock', field: 'close', symbol: code }
  const key = term.normalize('NFKC').trim().toLowerCase()
  const matching = useMemo(() => catalog?.indices.filter(item => `${item.name} ${item.symbol}`.toLowerCase().includes(key)) ?? [], [catalog, key])
  const metrics = catalog?.metrics.filter(item => `${metricLabel(item.id, item.label)} ${item.label} ${item.id}`.toLowerCase().includes(key)) ?? []
  return <Modal ariaLabel={title} initialFocusRef={search} onClose={onClose}
    overlayClassName={pickerOverlay}
    panelClassName="w-[92vw] max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain rounded-card border border-border bg-surface shadow-xl">
    <div className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <button aria-label="关闭" className={iconButton} onClick={onClose}><X size={16} /></button>
      </div>
      <div className={`${segmented} flex-wrap`} role="group" aria-label="数据来源">
        {series && <button className={segmentButton} aria-pressed={mode === 'series'} onClick={() => { setMode('series'); setTerm('') }}>{seriesLabel}</button>}
        {([['market', '市场指标'], ['index', '指数日线'], ['stock', '股票日线'], ['etf', 'ETF 日线']] as const).map(([kind, label]) => (
          <button key={kind} className={segmentButton} aria-pressed={mode === kind}
            onClick={() => { setMode(kind); setTerm('') }}>{label}</button>
        ))}
      </div>
      <label className="flex items-center gap-2"><Search size={16} className="shrink-0 text-muted" />
        <input ref={search} className={`${inputClass} w-full`} aria-label="名称或代码" value={term}
          placeholder={mode === 'stock' || mode === 'etf' ? '代码（如 600519.SH）' : '名称或代码'} onChange={event => setTerm(event.target.value)} />
      </label>
      {mode === 'series' && <div className="grid gap-1">{series?.filter(item => item.style === 'line' && item.name.includes(key)).map(item => <button className={buttonClass} key={item.id} onClick={() => onSelect({ kind: 'series', field: item.id })}>{item.name}</button>)}</div>}
      {(mode === 'market' || mode === 'index') && !catalog && (failed
        ? <p role="alert" className="text-xs text-danger">数据目录加载失败 <button className={buttonClass} onClick={onRetry}>重试</button></p>
        : <p role="status" className="text-xs text-muted">{loading ? '正在加载数据目录…' : '暂无可用数据目录'}</p>)}
      {mode === 'market' && catalog &&
        <div className="max-h-64 overflow-y-auto divide-y divide-border">
          {!metrics.length && <p role="status" className="p-2 text-xs text-muted">没有匹配的指标</p>}
          {metrics.map(item => <button key={item.id} className="block min-h-10 w-full break-words px-2 py-1.5 text-left text-sm hover:bg-base"
            title={item.description} onClick={() => onSelect({ kind: 'market', field: item.id })}>{metricLabel(item.id, item.label)}
            {item.pack && <small className="ml-2 text-muted">{item.synced ? '已同步' : '待同步'}</small>}</button>)}
        </div>
      }
      {mode === 'index' && catalog && <div className="max-h-64 overflow-y-auto divide-y divide-border">
        {!matching.length && <p className="p-2 text-xs text-muted">未找到指数</p>}
        {matching.map(item => {
          const source: ObservationSource = { kind: 'index', field: 'close', symbol: item.symbol }
          return <button key={item.symbol} className="flex min-h-10 w-full flex-wrap gap-x-2 px-2 py-2 text-left text-sm hover:bg-base"
            onClick={() => onSelect(source)}>{item.name}<span className="font-mono text-xs text-muted">{item.symbol}</span></button>
        })}
      </div>}
      {(mode === 'stock' || mode === 'etf') && <button className={buttonClass} disabled={!/^\d{6}\.(SH|SZ|BJ)$/.test(code)}
        onClick={() => onSelect(typed)}>选择{code ? ` ${code}` : ''}</button>}
    </div>
  </Modal>
}
