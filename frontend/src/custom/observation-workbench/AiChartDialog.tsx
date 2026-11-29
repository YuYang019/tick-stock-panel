import { useEffect, useId, useRef, useState } from 'react'
import { Plus, Sparkles, X } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { api, friendlyStreamError, type ObservationAiClarification, type ObservationAiResult, type ObservationCatalog, type ObservationPanel, type ObservationPreview, type ObservationSeries, type ObservationSource, type ObservationView } from '@/lib/api'
import { releaseChartGroup } from './Chart'
import { commonBaseIndex, newId, panelError, previewRequest, sourceLabel, sourceUnit } from './model'
import { PanelView } from './PanelView'
import { RECIPES } from './recipes'
import { SourcePicker } from './SourcePicker'
import { buttonClass, iconButton, inputClass, primaryButton } from './ui'

const EXAMPLES = ['画站上 20 日线比例', '比较沪深 300 和科创芯片的 20 日变化率', '画科创芯片相对沪深 300 的 20 日强弱']
const AI_DEADLINE_MS = 620_000
const sourceKey = (source: ObservationSource) => `${source.kind}:${'symbol' in source ? source.symbol : source.field}`
type Line = Extract<ObservationSeries, { style: 'line' }>
type DraftResult = Extract<ObservationAiResult, { type: 'draft' }>

export interface AiPanel {
  panel: ObservationPanel
  curves: Line[]
}

export function appendAiPanel(view: ObservationView, draft: AiPanel): ObservationView {
  return { ...view, panels: [...view.panels, draft.panel], series: [...view.series, ...draft.curves] }
}

export function makeAiPanel(result: DraftResult, view: ObservationView, catalog: ObservationCatalog): AiPanel {
  const curves = result.draft.curves.map<Line>(spec => {
    const source = result.sources[spec.source]
    const benchmark = spec.benchmark ? result.sources[spec.benchmark] : undefined
    const recipe = RECIPES.find(item => item.id === spec.recipe)
    if (!source || !recipe || (recipe.inputs === 2 && !benchmark)) throw new Error('草稿的数据或算法不完整。')
    const period = spec.period ?? recipe.period
    const algorithm = recipe.id === 'raw' ? '' : ` · ${period ? `${period} 日` : ''}${recipe.label}`
    return { id: newId(), style: 'line' as const, name: `${sourceLabel(source, catalog).slice(0, 40 - algorithm.length)}${algorithm}`,
      inputs: { a: source, ...(benchmark ? { b: benchmark } : {}) }, formula: recipe.build('a', benchmark ? 'b' : undefined, period),
      unit: recipe.unit(sourceUnit(source, catalog)) }
  })
  const panel: ObservationPanel = { id: newId(), title: result.draft.title.trim(), size: view.panels.length ? 'aux' : 'main',
    axis: result.draft.axis, references: [], series: curves.map(curve => curve.id) }
  const error = panelError(panel, curves)
  if (error) throw new Error(error)
  if (view.panels.length >= 6 || view.series.length + curves.length > 12) throw new Error('草稿超过看板剩余容量。')
  const assets = new Set([...view.series, ...curves].flatMap(curve => Object.values(curve.inputs)
    .flatMap(source => 'symbol' in source ? [`${source.kind}:${source.symbol}`] : [])))
  if (assets.size > 12) throw new Error('看板最多可读取 12 份独立标的。')
  return { panel, curves }
}

type PreviewedDraft = { result: DraftResult; chart: AiPanel; data: ObservationPreview }
type Status = 'generating' | 'previewing' | null

export function AiChartDialog({ view, catalog, loading, failed, onRetry, onClose, onAdd, onEdit }: {
  view: ObservationView
  catalog?: ObservationCatalog
  loading: boolean
  failed: boolean
  onRetry: () => void
  onClose: () => void
  onAdd: (draft: AiPanel) => void
  onEdit: (draft: AiPanel) => void
}) {
  const group = useId()
  const request = useRef<AbortController | null>(null)
  const promptField = useRef<HTMLTextAreaElement>(null)
  const [aiStatus, setAiStatus] = useState<'loading' | 'ready' | 'unconfigured' | 'error'>('loading')
  const [statusAttempt, setStatusAttempt] = useState(0)
  const [prompt, setPrompt] = useState('')
  const [answer, setAnswer] = useState('')
  const [selected, setSelected] = useState<ObservationSource[]>([])
  const [picker, setPicker] = useState(false)
  const [accepted, setAccepted] = useState<PreviewedDraft | null>(null)
  const [clarification, setClarification] = useState<ObservationAiClarification | null>(null)
  const [clarificationSelection, setClarificationSelection] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const [error, setError] = useState('')
  const [hoverDay, setHoverDay] = useState<string | null>(null)
  const maxCurves = Math.min(6, 12 - view.series.length)

  useEffect(() => {
    let active = true
    api.strategyAiStatus().then(result => { if (active) setAiStatus(result.configured ? 'ready' : 'unconfigured') },
      () => { if (active) setAiStatus('error') })
    return () => { active = false }
  }, [statusAttempt])
  useEffect(() => () => { request.current?.abort(); releaseChartGroup(group) }, [group])

  const canGenerate = aiStatus === 'ready' && !!catalog && !!prompt.trim() && maxCurves > 0 && !status
    && (!clarification || (clarification.needs_source ? clarificationSelection : !!answer.trim()))

  async function generate() {
    if (!canGenerate || !catalog || request.current) return
    const controller = new AbortController()
    request.current = controller
    const signal = controller.signal
    const timeout = window.setTimeout(() => {
      controller.abort()
      if (request.current === controller) {
        request.current = null
        setStatus(null)
        setError('AI 画图超时，请重试。')
      }
    }, AI_DEADLINE_MS)
    signal.addEventListener('abort', () => window.clearTimeout(timeout), { once: true })
    setError('')
    setStatus('generating')
    try {
      const result = await api.observationAiDraft({ prompt: prompt.trim(), max_curves: maxCurves, selected,
        previous: accepted?.result.draft, clarification: clarification ?? undefined, answer: answer.trim() || undefined }, signal)
      if (signal.aborted) return
      if (result.type === 'clarification') {
        setClarification({ question: result.question, needs_source: result.needs_source })
        setClarificationSelection(false)
        setAnswer('')
        return
      }
      if (result.type === 'unsupported') { setError(result.message); return }
      setStatus('previewing')
      const chart = makeAiPanel(result, view, catalog)
      const checked = await Promise.all(chart.curves.map(curve => api.observationCheck(Object.keys(curve.inputs), [curve.formula], signal)))
      if (signal.aborted) return
      if (checked.some(item => item.formulas.length !== 1 || !item.formulas[0].ok)) throw new Error('草稿公式未通过校验。')
      const data = await api.observationPreview(previewRequest({ ...view, series: chart.curves }), signal)
      if (signal.aborted) return
      const readings = chart.curves.map(curve => data.series.find(item => item.id === curve.id))
      const missing = readings.findIndex(item => item?.status !== 'ok' || !item.values.some(Number.isFinite))
      if (missing !== -1) throw new Error(`${chart.curves[missing].name}：${readings[missing]?.message ?? '当前区间没有可用读数。'}`)
      if (chart.panel.axis === 'base100' && commonBaseIndex(readings.map(item => item!.values), data.dates.length) < 0) {
        throw new Error('所选证券在当前区间内没有共同的有效定基日。')
      }
      setAccepted({ result, chart, data })
      setHoverDay(null)
      setClarification(null)
      setAnswer('')
      setPrompt('')
    } catch (cause) {
      if (!signal.aborted) setError(friendlyStreamError(cause instanceof Error ? cause.message : 'AI 画图失败，请重试。'))
    } finally {
      window.clearTimeout(timeout)
      if (request.current === controller) { request.current = null; if (!signal.aborted) setStatus(null) }
    }
  }

  return <>
    <Modal active={!picker} closeOnBackdrop={!picker} ariaLabel="AI 画图" initialFocusRef={promptField} onClose={onClose}
      panelClassName="flex max-h-[92dvh] w-[94vw] max-w-2xl flex-col rounded-card border border-border bg-surface shadow-xl">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} className="text-accent" />AI 画图</h2>
        <button type="button" aria-label="关闭 AI 画图" className={iconButton} onClick={onClose}><X size={16} /></button>
      </header>
      <div className="min-h-0 space-y-3 overflow-auto overscroll-contain px-4 py-3 text-sm">
        {aiStatus === 'loading' && <p role="status" className="text-muted">正在检查 AI 配置…</p>}
        {aiStatus === 'unconfigured' && <p role="status">尚未配置 AI。 <a className="text-accent underline" href="/settings?tab=ai">打开 AI 设置</a></p>}
        {aiStatus === 'error' && <p role="alert">无法检查 AI 配置。 <button className={buttonClass} onClick={() => {
          setAiStatus('loading'); setStatusAttempt(attempt => attempt + 1)
        }}>重试</button></p>}
        {!catalog && (failed ? <p role="alert">数据目录加载失败。 <button className={buttonClass} onClick={onRetry}>重试目录</button></p>
          : <p role="status">{loading ? '正在加载数据目录…' : '暂无可用数据目录。'}</p>)}
        <label className="block text-xs font-semibold">{accepted ? '修改需求' : '想看什么？'}
          <textarea ref={promptField} className={`${inputClass} mt-1 block min-h-20 w-full resize-y py-2 leading-relaxed`}
            rows={2} maxLength={1200} value={prompt} readOnly={!!clarification || !!status}
            placeholder={accepted ? '例如：再加一条 20 日均线' : EXAMPLES[0]} onChange={event => { setPrompt(event.target.value); setError('') }} />
        </label>
        {!accepted && !clarification && <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map(example => <button key={example} className={`${buttonClass} h-auto whitespace-normal text-left`} disabled={!!status}
            onClick={() => { setPrompt(example); setError(''); promptField.current?.focus() }}>{example}</button>)}
        </div>}
        {!!selected.length && <ul aria-label="已选数据" className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {selected.map(source => <li key={sourceKey(source)} className="flex min-w-0 items-center gap-1">
            <span className="break-all">{sourceLabel(source, catalog)}</span>
            <button className={iconButton} disabled={!!status || accepted?.chart.curves.some(curve => Object.values(curve.inputs)
              .some(input => sourceKey(input) === sourceKey(source)))}
              type="button" aria-label={`移除${sourceLabel(source, catalog)}`} onClick={() => {
                setSelected(items => items.filter(item => item !== source)); setClarificationSelection(false)
              }}><X size={13} /></button>
          </li>)}
        </ul>}
        {clarification && <div className="space-y-2 border-l-2 border-accent pl-3">
          <p role="status" className="break-words">{clarification.question}</p>
          <input className={`${inputClass} w-full`} aria-label="补充说明" placeholder="补充说明" maxLength={300}
            value={answer} disabled={!!status} onChange={event => setAnswer(event.target.value)} />
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          <button className={buttonClass} disabled={!!status || selected.length >= 12} onClick={() => setPicker(true)}><Plus size={14} />选择数据</button>
          {clarification && <button className={buttonClass} disabled={!!status} onClick={() => {
            setClarification(null); setAnswer(''); setError('')
          }}>改写需求</button>}
          <button className={primaryButton} disabled={!canGenerate} onClick={() => void generate()}>
            <Sparkles size={14} />{clarification ? '继续生成' : accepted ? '修改草稿' : '生成草稿'}
          </button>
          {status && <span role="status" className="text-xs text-muted">{status === 'generating' ? '正在生成草稿…' : '正在校验并加载真实读数…'}</span>}
        </div>
        {error && <p role="alert" className="break-words text-xs text-danger">{error}{accepted ? ' 已保留上一版预览。' : ''}</p>}
        {accepted && <div className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
            <span>{status || error || clarification ? '上一版预览' : '草稿预览'}</span>
            {accepted.chart.panel.axis === 'base100' && <span className="text-muted">定基 100</span>}
          </div>
          <ul className="space-y-1 text-xs text-secondary">
            {accepted.result.draft.curves.map((spec, index) => {
              const recipe = RECIPES.find(item => item.id === spec.recipe)!
              const period = spec.period ?? recipe.period
              const curve = accepted.chart.curves[index]
              return <li key={curve.id} className="break-words">{sourceLabel(curve.inputs.a, catalog)} · {period ? `${period} 日` : ''}{recipe.label}
                {curve.inputs.b ? ` · 基准：${sourceLabel(curve.inputs.b, catalog)}` : ''}{curve.unit ? ` · ${curve.unit}` : ''}</li>
            })}
          </ul>
          <PanelView panel={accepted.chart.panel} curves={accepted.chart.curves} data={accepted.data} catalog={catalog} group={group} hoverDay={hoverDay} onHover={setHoverDay} showDates />
        </div>}
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">
        <button className={buttonClass} onClick={onClose}>取消</button>
        <button className={buttonClass} disabled={!accepted || !!status} onClick={() => { if (accepted) onEdit(accepted.chart) }}>手动调整</button>
        <button className={primaryButton} disabled={!accepted || !!status} onClick={() => { if (accepted) onAdd(accepted.chart) }}>加入看板</button>
      </footer>
    </Modal>
    {picker && <SourcePicker catalog={catalog} loading={loading} failed={failed} onRetry={onRetry} title="为 AI 选择数据"
      onClose={() => setPicker(false)} onSelect={source => {
        setSelected(items => items.some(item => sourceKey(item) === sourceKey(source)) ? items : [...items, source])
        setClarificationSelection(true)
        setPicker(false)
      }} />}
  </>
}
