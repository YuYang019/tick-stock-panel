import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/Modal'
import { api, type ObservationCatalog, type ObservationSource, type ObservationView } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { releaseChartGroup } from './Chart'
import { PanelView } from './PanelView'
import { SourcePicker } from './SourcePicker'
import { dependencies, newId, previewRequest, sourceLabel } from './model'
import { compileObservation, intents, type Intent } from './observationIntent'
import { buttonClass, inputClass, primaryButton, segmentButton, segmented } from './ui'

type CatalogState = { catalog?: ObservationCatalog; loading: boolean; failed: boolean; onRetry: () => void }

export function AddObservation({ view, onAdd, onClose, ...catalogState }: CatalogState & {
  view: ObservationView
  onClose: () => void
  onAdd: (view: ObservationView, study?: { id: string; panel: string }) => void
}) {
  const { catalog } = catalogState
  const group = useId()
  const [ids] = useState(() => [newId(), newId(), newId()])
  const [intent, chooseIntent] = useState<Intent>('trend')
  const [sources, chooseSources] = useState<ObservationSource[]>([])
  const [picker, setPicker] = useState<0 | 1 | null>(null)
  const [condition, setCondition] = useState<'low' | 'high'>('low')
  const [symbol, setSymbol] = useState('000300.SH')
  const [horizon, setHorizon] = useState(20)
  const [historyDays, setHistoryDays] = useState<250 | 750 | 1250>(250)
  const [targetGroup, setTargetGroup] = useState('')
  const [prompt, setPrompt] = useState('')
  const [aiError, setAiError] = useState('')
  const [composing, setComposing] = useState(false)
  const composer = useRef<AbortController | null>(null)
  const library = useQuery({ queryKey: QK.observationPublications, queryFn: api.observationPublications, enabled: picker !== null, retry: false })
  const available = useMemo(() => [...new Map([...view.series, ...(library.data?.flatMap(item => item.series) ?? [])].map(item => [item.id, item])).values()], [view.series, library.data])
  const roots = new Set(library.data?.map(item => item.root))
  const plan = useMemo(() => compileObservation({ intent, sources, condition, symbol, horizon, ids, definitions: available, historyDays }, catalog), [intent, sources, condition, symbol, horizon, ids, available, historyDays, catalog])
  const previewSeries = plan ? dependencies([...available, ...plan.series], plan.panel.series) : []
  const additions = previewSeries.filter(item => !view.series.some(existing => existing.id === item.id))
  const request = plan ? previewRequest({ ...view, series: previewSeries }) : null
  const hasRoom = view.panels.length < 6 && !!plan && view.series.length + additions.length <= 12
    && (!plan.study || (view.studies?.length ?? 0) < 12)
  const { data, isError, isFetching, refetch } = useQuery({ queryKey: QK.observationPreview(request),
    queryFn: async ({ signal }) => ({ request, data: await api.observationPreview(request!, signal) }),
    enabled: !!request && hasRoom, retry: false, staleTime: 30_000, select: result => result.data })
  useEffect(() => () => { releaseChartGroup(group); composer.current?.abort() }, [group])
  async function compose() {
    composer.current?.abort()
    const task = new AbortController()
    composer.current = task
    setComposing(true)
    setAiError('')
    try {
      const draft = await api.observationAiCompose(prompt.trim(), task.signal)
      if (task.signal.aborted) return
      chooseIntent(draft.intent)
      chooseSources(draft.sources)
      setCondition(draft.condition)
      setHorizon(draft.horizon)
    } catch (error) {
      if (!task.signal.aborted) setAiError(error instanceof Error ? error.message : 'AI 匹配失败，可继续手动选择。')
    } finally {
      if (composer.current === task && !task.signal.aborted) setComposing(false)
    }
  }
  const recommendations = [
    { label: '市场参与面', intent: 'trend', field: 'breadth_above_ma20_pct' },
    { label: '成交算活跃吗？', intent: 'position', field: 'breadth_relative_amount' },
    { label: '融资最近怎么变？', intent: 'trend', field: 'margin_net' },
    { label: '下跌压力怎么变？', intent: 'trend', field: 'breadth_limit_down_pct' },
    { label: '沪深 300 估值位置', intent: 'position', field: 'hs300_pe' },
    { label: '站上均线的股票很少时，后来怎样？', intent: 'pattern', field: 'breadth_above_ma20_pct' },
    { label: '沪深 300 市净率的位置', intent: 'position', field: 'hs300_pb' },
    { label: '成交集中度', intent: 'position', field: 'breadth_top20_amount_pct' },
    { label: '涨停后没封住的比例', intent: 'trend', field: 'failed_limit_pct' },
    { label: '弱势股票跌了多少', intent: 'trend', field: 'breadth_return_p10' },
    { label: '转债溢价的位置', intent: 'position', field: 'cb_premium_median' },
    { label: '银行间短期利率', intent: 'trend', field: 'shibor_1w' },
    { label: '银行间三月利率的位置', intent: 'position', field: 'shibor_3m' },
    { label: '沪深 300 ETF 份额变化', intent: 'trend', field: 'etf300_share_change' },
    { label: '中证 500 ETF 份额变化', intent: 'trend', field: 'etf500_share_change' },
    { label: '中证 1000 ETF 份额变化', intent: 'trend', field: 'etf1000_share_change' },
    { label: '融资余额的历史位置', intent: 'position', field: 'margin_balance' },
    { label: '成交冷清后市场怎样？', intent: 'pattern', field: 'breadth_relative_amount' },
    { label: '市场环境趋势分', intent: 'trend', field: 'trend_score' },
    { label: '普通股票近一个月涨跌', intent: 'trend', field: 'breadth_median_return_20d' },
  ] as const
  const availableRecommendations = recommendations.filter(item => catalog?.metrics.some(metric => metric.id === item.field))
  const chooseRecommendation = (item: typeof recommendations[number]) => {
    chooseIntent(item.intent)
    chooseSources([{ kind: 'market', field: item.field }])
    setCondition('low')
    setSymbol('000300.SH')
    setHorizon(20)
  }
  const ready = hasRoom && !composing && !!data?.dates.length && !isFetching && !isError && !!data.series.length && data.series.every(item => item.status !== 'error')
  return <>
    <Modal ariaLabel="新建观测" onClose={onClose} active={picker === null} closeOnBackdrop={picker === null}
      panelClassName="max-h-[90dvh] w-[94vw] max-w-3xl overflow-auto rounded-card border border-border bg-surface shadow-xl">
      <div className="space-y-4 p-4">
        <div className="flex items-center justify-between"><h2 className="text-base font-semibold">新建观测</h2><button className={buttonClass} onClick={onClose}>取消</button></div>
        <section aria-label="推荐观测" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">推荐</span>{availableRecommendations.slice(0, 6).map(item => (
            <button key={item.label} className={buttonClass} onClick={() => chooseRecommendation(item)}>{item.label}</button>))}
          {availableRecommendations.length > 6 && <details className="w-full text-muted">
            <summary className="cursor-pointer">更多推荐</summary>
            <div className="mt-2 flex flex-wrap gap-2">{availableRecommendations.slice(6).map(item => (
              <button key={item.label} className={buttonClass} onClick={() => chooseRecommendation(item)}>{item.label}</button>))}</div>
          </details>}
        </section>
        <details className="rounded-card border border-border px-3 py-2 text-sm">
          <summary className="cursor-pointer">用一句话填写观测</summary>
          <div className="mt-2 flex flex-wrap items-end gap-2"><label className="flex min-w-48 flex-1 flex-col gap-1">想看什么
            <input className={inputClass} value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={500} placeholder="例如，比较沪深 300 和中证 1000 最近的涨跌" />
          </label>{composing ? <button className={buttonClass} onClick={() => { composer.current?.abort(); setComposing(false) }}>停止匹配</button>
            : <button className={buttonClass} onClick={() => void compose()} disabled={!prompt.trim()}>让 AI 填写</button>}</div>
          {aiError && <p role="alert" className="mt-1 text-danger">{aiError}</p>}
        </details>
        <fieldset className="space-y-2"><legend className="font-medium">1. 你想知道什么？</legend>
          <div className={segmented}>{intents.map(item => <button className={segmentButton} aria-pressed={intent === item.id} title={item.description}
            key={item.id} onClick={() => chooseIntent(item.id)}>{item.label}</button>)}</div>
          <p className="text-sm text-muted">{intents.find(item => item.id === intent)!.description}</p>
        </fieldset>
        <fieldset className="space-y-2"><legend className="font-medium">2. 选择数据</legend>
          {[0, ...(intent === 'comparison' ? [1] : [])].map(i => {
            const source = sources[i]
            return <div key={i} className="flex flex-wrap items-center gap-2"><button className={buttonClass} onClick={() => setPicker(i as 0 | 1)}>
              {source?.kind === 'series' ? available.find(item => item.id === source.field)?.name : source ? sourceLabel(source, catalog) : i ? '选择比较对象' : '选择观测对象'}</button>
              {source?.kind === 'market' && <span className="text-xs text-muted">{catalog?.metrics.find(item => item.id === source.field)?.description}</span>}
            </div>
          })}
          {plan?.series.some(curve => curve.style === 'line' && curve.unit === '分位') && <label className="text-sm">历史比较窗口 <select className={inputClass} value={historyDays} onChange={event => setHistoryDays(Number(event.target.value) as typeof historyDays)}>
            <option value={250}>250 个交易日（约 1 年）</option><option value={750}>750 个交易日（约 3 年）</option><option value={1250}>1250 个交易日（约 5 年）</option>
          </select></label>}
          {intent === 'pattern' && <div className="flex flex-wrap gap-2 text-sm">
            <label>条件 <select className={inputClass} value={condition} onChange={event => setCondition(event.target.value === 'high' ? 'high' : 'low')}><option value="low">进入历史低位（≤ 10 分位）</option><option value="high">进入历史高位（≥ 90 分位）</option></select></label>
            <label>观察对象 <select className={inputClass} value={symbol} onChange={event => setSymbol(event.target.value)}><option value="000300.SH">沪深 300</option>{catalog?.indices.filter(item => item.symbol !== '000300.SH').map(item => <option key={item.symbol} value={item.symbol}>{item.name}</option>)}</select></label>
            <label>之后 <select className={inputClass} value={horizon} onChange={event => setHorizon(Number(event.target.value))}>{[5, 20, 60].map(days => <option key={days} value={days}>{days} 个交易日</option>)}</select></label>
          </div>}
          {sources[0] && (intent !== 'comparison' || sources[1]) && !plan && <p role="alert">{sources.slice(0, intent === 'comparison' ? 2 : 1).some(source => source.field === 'breadth_median_return_since_start')
            ? '自区间起点以来的收益只用于看走势。比较历史位置时请选择固定周期的数据。'
            : '请选择能够比较的不同观测对象。'}</p>}
        </fieldset>
        <section aria-label="预览" className="space-y-2"><h3 className="font-medium">3. 预览并添加</h3>
          {!plan ? <p className="text-sm text-muted">选好数据后，这里会预览结果和计算口径。</p> : <>
            {!hasRoom ? <p role="alert">看板空间不足，请先删除不用的图或未引用的数据。</p> : isError ? <p role="alert">预览加载失败 <button className={buttonClass} onClick={() => void refetch()}>重试</button></p> : <>
              <PanelView panel={plan.panel} curves={plan.series} data={data} group={group} hoverDay={null} onHover={() => {}} showDates pending={isFetching} />
              {data?.series.some(item => item.status === 'empty') && <p className="text-sm text-muted">部分数据没有可用读数，可能是历史不足或未同步。</p>}
            </>}
          </>}
        </section>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <label className="text-xs text-muted">分组（可选） <input className={inputClass} value={targetGroup} maxLength={24} placeholder="例如 资金与估值" list={`${group}-groups`} onChange={event => setTargetGroup(event.target.value)} /></label>
          <datalist id={`${group}-groups`}>{[...new Set(view.panels.flatMap(panel => panel.group ? [panel.group] : []))].map(item => <option key={item} value={item} />)}</datalist>
          <button className={primaryButton} disabled={!ready} onClick={() => {
          if (!ready || !plan) return
          const section = targetGroup.trim() || undefined
          const index = view.panels.findLastIndex(panel => panel.group === section)
          const panels = [...view.panels]
          panels.splice(index < 0 ? panels.length : index + 1, 0, { ...plan.panel, group: section })
          onAdd({ ...view, panels, series: [...view.series, ...additions],
            studies: plan.study ? [...(view.studies ?? []), plan.study] : view.studies }, plan.study && { id: plan.study.condition, panel: plan.panel.id })
        }}>{intent === 'pattern' ? '添加并打开研究' : '添加到看板'}</button></div>
      </div>
    </Modal>
    {picker !== null && <SourcePicker {...catalogState} series={available.filter(item => roots.has(item.id))} seriesLabel="我的指标" initial={sources[picker]} onClose={() => setPicker(null)} onSelect={source => {
      chooseSources(current => picker === 0 ? [source, ...current.slice(1)] : [current[0], source]); setPicker(null)
    }} />}
  </>
}
