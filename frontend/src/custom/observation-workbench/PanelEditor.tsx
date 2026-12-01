import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query'
import { ChevronDown, Plus, Trash2, X } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { api, type ObservationCatalog, type ObservationClause, type ObservationPanel, type ObservationPreview, type ObservationSeries, type ObservationSource, type ObservationView } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { CURVE_COLORS, releaseChartGroup } from './Chart'
import { FormulaInput } from './FormulaInput'
import { PanelView } from './PanelView'
import { COMPARISONS, DEFAULT_VIEW, dependencies, newId, panelCurves, panelError, previewRequest, sourceLabel, sourceTitle, sourceUnit, validCurve, validName } from './model'
import { SourcePicker } from './SourcePicker'
import { detectRecipe, lineFromSource, MAX_PERIOD, MIN_PERIOD, recipeInputs, RECIPES } from './recipes'
import { CONDITION_TEMPLATES, FORMULA_TEMPLATES } from './templates'
import { buttonClass, ghostButton, iconButton, inputClass, pickerOverlay, primaryButton, segmented, segmentButton } from './ui'

const emptyClause: ObservationClause = { label: '', left: 'a', op: '>', right: 0 }
const functionsFallback: ObservationCatalog['functions'] = []
const numberText = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i
const formulaTexts = (curve: ObservationSeries) => curve.style === 'line' ? [curve.formula]
  : curve.clauses.flatMap(clause => typeof clause.right === 'string' ? [clause.left, clause.right] : [clause.left])

function reorder<Item>(items: Item[], index: number, direction: number) {
  const next = [...items]
  const target = index + direction
  if (target >= 0 && target < items.length) [next[index], next[target]] = [next[target], next[index]]
  return next
}

type Recipe = (typeof RECIPES)[number]
type Line = Extract<ObservationSeries, { style: 'line' }>
type SourceTarget = { type: 'add' } | { type: 'variable'; curveId: string; key?: string }
  | { type: 'data'; curveId: string; key?: string } | { type: 'benchmark'; curveId: string; recipe: Recipe }
type EditorTarget = { panelId: string } | { source: ObservationSource }

export function PanelEditor({ view, target, catalog, loading, failed, boardData, onRetry, onCommit, onClose }: {
  view: ObservationView
  target: EditorTarget
  catalog?: ObservationCatalog
  loading: boolean
  failed: boolean
  boardData?: ObservationPreview
  onRetry: () => void
  onCommit: (view: ObservationView) => void
  onClose: () => void
}) {
  const group = useId()
  const [activePanel, setActivePanel] = useState(() => 'panelId' in target ? target.panelId : newId())
  const [draft, setDraft] = useState(() => {
    if ('panelId' in target) return view
    const line = lineFromSource(target.source, catalog)
    const panel: ObservationPanel = { id: activePanel, title: '', size: view.panels.length ? 'aux' : 'main', axis: 'raw', series: [line.id], references: [] }
    return { ...view, series: [...view.series, line], panels: [...view.panels, panel] }
  })
  const [selected, setSelected] = useState('')
  const [picker, setPicker] = useState<SourceTarget | 'condition' | null>(null)
  const [periodText, setPeriodText] = useState<string | null>(null)
  const [hoverDay, setHoverDay] = useState<string | null>(null)
  const [checkedDraft, setCheckedDraft] = useState(draft)
  const [liveRequest, setLiveRequest] = useState<ReturnType<typeof previewRequest> | null>(null)
  const panel = draft.panels.find(item => item.id === activePanel)
  const displayCurves = useMemo(() => panel ? panelCurves(draft, panel) : [], [draft, panel])
  const curve = displayCurves.find(item => item.id === selected) ?? displayCurves[0]
  const editedCurves = useMemo(() => draft.series.filter(item => !view.series.includes(item)), [draft.series, view.series])
  const validationCurves = useMemo(() => [...new Map([...displayCurves, ...editedCurves].map(item => [item.id, item])).values()],
    [displayCurves, editedCurves])

  useEffect(() => () => releaseChartGroup(group), [group])
  useEffect(() => {
    const timer = window.setTimeout(() => setCheckedDraft(draft), 250)
    return () => window.clearTimeout(timer)
  }, [draft])

  const formulaRequests = validationCurves.map(item => ({ inputs: Object.keys(item.inputs).sort(), formulas: formulaTexts(item) }))
  const requestKeys = formulaRequests.map(({ inputs, formulas }) => JSON.stringify([inputs, formulas]))
  const uniqueRequests = [...new Map(formulaRequests.map((request, index) => [requestKeys[index], request])).values()]
  const checks = useQueries({ queries: uniqueRequests.map(({ inputs, formulas }) => ({
    queryKey: QK.observationCheck(inputs, formulas),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.observationCheck(inputs, formulas, signal),
    enabled: checkedDraft === draft && inputs.every(validName), staleTime: Infinity, retry: false,
  })) })
  const checksByKey = new Map([...new Set(requestKeys)].map((key, index) => [key, checks[index].data?.formulas]))
  const ready = validationCurves.every((item, index) => validCurve(item) && checksByKey.get(requestKeys[index])?.every(formula => formula.ok))
  const checksFailed = checks.some(result => result.isError)
  const boardError = draft.panels.map(item => panelError(item, panelCurves(draft, item))).find(Boolean)
  const chosenCheck = curve ? checksByKey.get(requestKeys[validationCurves.findIndex(item => item.id === curve.id)]) : undefined
  const pendingPreview = useMemo(() => previewRequest({ ...draft, series: dependencies(draft.series, panel?.series ?? []) }), [draft, panel])
  const useBoardData = !!boardData && displayCurves.every(item => view.series.includes(item))
  useEffect(() => {
    if (useBoardData || !ready || boardError || !pendingPreview.series.length) return
    const timer = window.setTimeout(() => setLiveRequest(pendingPreview), 600)
    return () => window.clearTimeout(timer)
  }, [pendingPreview, ready, boardError, useBoardData])

  const preview = useQuery({ queryKey: liveRequest ? QK.observationPreview(liveRequest) : QK.observationPreview(null),
    queryFn: async ({ signal }) => ({ request: liveRequest!, data: await api.observationPreview(liveRequest!, signal) }), enabled: !useBoardData && liveRequest !== null,
    placeholderData: keepPreviousData, staleTime: 30_000, retry: false })

  function editPanel(fields: Partial<ObservationPanel>) {
    setDraft(current => ({ ...current, panels: current.panels.map(item => item.id === activePanel ? { ...item, ...fields } : item) }))
  }

  function editCurve(next: ObservationSeries) {
    if (next.id.startsWith('pub1_')) return
    setDraft(current => ({ ...current, series: current.series.map(item => item.id === next.id ? next : item) }))
  }

  function addCurve(item: ObservationSeries) {
    if (!panel) return
    setDraft(current => ({ ...current, series: [...current.series, item],
      panels: current.panels.map(entry => entry.id === panel.id ? { ...entry, series: [...entry.series, item.id] } : entry) }))
    selectCurve(item.id)
  }

  function selectCurve(id: string) {
    setSelected(id)
    setPeriodText(null)
  }

  function removeCurve(id: string) {
    setDraft(current => ({ ...current,
      panels: current.panels.map(entry => entry.id === panel?.id ? { ...entry, series: entry.series.filter(item => item !== id) } : entry) }))
    if (id === curve?.id) setPeriodText(null)
  }

  function removePanel() {
    if (!panel) return
    setDraft(current => ({ ...current,
      panels: current.panels.filter(entry => entry.id !== panel.id) }))
  }

  function moveCurve(id: string, destination: string) {
    if (!panel || !destination) return
    setDraft(current => ({ ...current, panels: current.panels.flatMap(entry => {
      if (entry.id === destination) return [{ ...entry, series: [...new Set([...entry.series, id])] }]
      if (entry.id !== panel.id) return [entry]
      return entry.series.length > 1 ? [{ ...entry, series: entry.series.filter(item => item !== id) }] : []
    }) }))
    setActivePanel(destination)
    selectCurve(id)
  }

  function applyRecipe(item: Line, recipe: Recipe, period?: number, benchmark?: ObservationSource) {
    const names = Object.keys(item.inputs)
    const [first = names[0], second = names.find(name => name !== first) ?? (first === 'b' ? 'a' : 'b')] = recipeInputs(item.formula, names)
    if (!first) return
    const baseline = benchmark ?? item.inputs[second]
    if (recipe.inputs === 2 && !baseline) {
      setPicker({ type: 'benchmark', curveId: item.id, recipe })
      return
    }
    const inputs = recipe.inputs === 2 ? { [first]: item.inputs[first], [second]: baseline } : { [first]: item.inputs[first] }
    const sourceName = (source: ObservationSource) => source.kind === 'series' ? draft.series.find(entry => entry.id === source.field)?.name ?? source.field
      : sourceLabel(source, catalog).split(' · ')[0]
    const name = recipe.inputs === 2 && baseline ? `${sourceName(inputs[first])} / ${sourceName(baseline)} · ${recipe.label}`.slice(0, 40) : item.name
    editCurve({ ...item, name, inputs, formula: recipe.build(first, second, period), unit: recipe.unit(unitOf(inputs[first])) })
  }

  function unitOf(source: ObservationSource) {
    const definition = source.kind === 'series' ? draft.series.find(item => item.id === source.field) : undefined
    return definition?.style === 'line' ? definition.unit : sourceUnit(source, catalog)
  }

  function chooseSource(source: ObservationSource) {
    if (!picker || picker === 'condition') return
    setPicker(null)
    setPeriodText(null)
    const bound = { ...lineFromSource(source, catalog), unit: unitOf(source), name: source.kind === 'series'
      ? draft.series.find(item => item.id === source.field)?.name ?? source.field : sourceLabel(source, catalog).slice(0, 40) }
    if (picker.type === 'add') { addCurve(bound); return }
    const item = draft.series.find(entry => entry.id === picker.curveId)
    if (!item) return
    if (picker.type === 'benchmark') {
      if (item.style === 'line') applyRecipe(item, picker.recipe, detectRecipe(item.formula, Object.keys(item.inputs))?.period, source)
      return
    }
    const key = picker.key ?? [...'abcdef'].find(name => !Object.hasOwn(item.inputs, name))
    if (!key) return
    const next = { ...item, inputs: { ...item.inputs, [key]: source } }
    if (next.style !== 'line' || picker.type === 'variable') { editCurve(next); return }
    if (!picker.key) { editCurve({ ...bound, id: next.id, note: next.note }); return }
    const recipe = RECIPES.find(entry => entry.id === detectRecipe(next.formula, Object.keys(next.inputs))?.id)
    const oldSource = item.inputs[key]
    const oldLabel = sourceLabel(oldSource, catalog).slice(0, 40)
    const defaultName = oldSource.kind === 'market' ? DEFAULT_VIEW.series.find(entry => entry.id === oldSource.field)?.name : undefined
    editCurve({ ...next, name: next.name === oldLabel || next.name === defaultName ? sourceLabel(source, catalog).slice(0, 40) : next.name,
      unit: recipe ? recipe.unit(unitOf(source)) : next.unit })
  }

  function renameVariable(oldName: string, newName: string) {
    if (!curve || oldName === newName || Object.hasOwn(curve.inputs, newName) || !validName(newName)) return false
    const pattern = new RegExp(`\\b${oldName}\\b`, 'g')
    const inputs = Object.fromEntries(Object.entries(curve.inputs).map(([key, source]) => [key === oldName ? newName : key, source]))
    if (curve.style === 'line') editCurve({ ...curve, inputs, formula: curve.formula.replace(pattern, newName) })
    else editCurve({ ...curve, inputs, clauses: curve.clauses.map(clause => ({ ...clause,
      left: clause.left.replace(pattern, newName), right: typeof clause.right === 'string' ? clause.right.replace(pattern, newName) : clause.right,
    })) })
    return true
  }

  const variableNames = curve ? Object.keys(curve.inputs) : []
  const functions = catalog?.functions ?? functionsFallback
  const panelIndex = draft.panels.findIndex(item => item.id === activePanel)
  const activeRecipe = curve?.style === 'line' ? detectRecipe(curve.formula, variableNames) : null
  const recipe = RECIPES.find(item => item.id === activeRecipe?.id)
  const isRelative = recipe?.inputs === 2
  const benchmark = curve?.style === 'line' && isRelative ? curve.inputs[recipeInputs(curve.formula, variableNames)[1]] : undefined
  const full = draft.series.length >= 12 || (panel?.series.length ?? 0) >= 6
  const formulaError = checks.flatMap(check => check.data?.formulas ?? []).find(formula => !formula.ok)?.errors[0]?.message
  const invalidRatio = draft.series.some(item => { if (item.style !== 'line' || item.unit !== '倍') return false
    const pair = item.formula.trim().match(/^([a-z]\w*)\s*\/\s*([a-z]\w*)$/)
    return pair && item.inputs[pair[1]] && item.inputs[pair[2]] && unitOf(item.inputs[pair[1]]) !== unitOf(item.inputs[pair[2]]) })
  const completionError = periodText !== null ? `周期须为 ${MIN_PERIOD}–${MAX_PERIOD} 日的整数。` : invalidRatio ? '比值以倍数显示时，两项数据必须使用相同单位。' : boardError
    ?? (validationCurves.some(item => !validCurve(item)) ? '请填写曲线名称，并至少绑定一个有效变量。'
      : checksFailed ? '公式校验请求失败。' : formulaError ?? (!ready ? '正在校验公式…' : undefined))
  const isStale = !useBoardData && (liveRequest !== pendingPreview || preview.isPlaceholderData)
  const previewData = useBoardData ? boardData : preview.data?.data ?? (displayCurves.some(item => view.series.includes(item)) ? boardData : undefined)
  const previousPreview = isStale ? preview.data?.request : undefined
  const previewCurves = previousPreview ? displayCurves.map(item => previousPreview.series.find(previous => previous.id === item.id) ?? item) : displayCurves
  const sourcePick = picker === 'condition' ? null : picker
  const pickedCurve = sourcePick && 'curveId' in sourcePick ? draft.series.find(item => item.id === sourcePick.curveId) : undefined
  const initialSource = sourcePick?.type === 'benchmark' ? benchmark
    : sourcePick && 'key' in sourcePick && sourcePick.key ? pickedCurve?.inputs[sourcePick.key] : undefined

  return <>
    <Modal active={!picker} closeOnBackdrop={!picker} ariaLabel="编辑图" onClose={onClose}
      overlayClassName="fixed inset-0 z-[10000] flex justify-end bg-black/50"
      panelClassName="flex h-dvh w-full flex-col border-l border-border bg-surface shadow-xl md:w-[560px]">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="font-semibold">{'source' in target ? '新建图' : '编辑图'}</h2>
          <p className="mt-0.5 text-xs text-muted">选择要看的数据，再用算法比较或平滑走势。</p>
          {curve && panel && <div className="flex items-center gap-2 text-xs">修改此项影响 {draft.panels.filter(entry => entry.series.includes(curve.id)).length} 张直接引用图、
            {draft.series.filter(item => Object.values(item.inputs).some(source => source.kind === 'series' && source.field === curve.id)).length} 项直接依赖。
            <button className={buttonClass} disabled={draft.series.length >= 12} onClick={() => {
              const copy = { ...curve, id: newId(), name: `${curve.name.slice(0, 35)}·副本` }
              setDraft({ ...draft, series: [...draft.series, copy], panels: draft.panels.map(entry => entry.id === panel.id ? { ...entry, series: entry.series.map(id => id === curve.id ? copy.id : id) } : entry) }); selectCurve(copy.id)
            }}>仅修改副本</button></div>}
        </div>
        <button className={iconButton} aria-label="关闭编辑器" onClick={onClose}><X size={16} /></button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto overscroll-contain p-4 text-sm">
        {panel ? <>
          <section className="space-y-2" aria-label="数据">
            <StepTitle step={1}>数据</StepTitle>
            {displayCurves.map((item, index) => {
              const current = curve?.id === item.id
              const names = Object.keys(item.inputs)
              const key = item.style === 'line' ? recipeInputs(item.formula, names)[0] ?? names[0] : undefined
              const source = key ? item.inputs[key] : undefined
              const label = item.style === 'line' ? source ? sourceLabel(source, catalog) : '选择数据' : item.name || '未命名条件'
              const itemRecipe = item.style === 'line' ? detectRecipe(item.formula, names) : null
              return <div className={`flex items-center gap-1 rounded-card border px-1.5 ${current ? 'border-accent/35 bg-accent/5' : 'border-border bg-elevated/40'}`} key={item.id}>
                <button className={`${ghostButton} min-w-0 flex-1 !justify-start !text-foreground`} title={item.style === 'line' ? `更换数据：${label}` : label}
                  onClick={() => { selectCurve(item.id); if (item.style === 'line' && !item.id.startsWith('pub1_')) setPicker({ type: 'data', curveId: item.id, key }) }}>
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: CURVE_COLORS[index] }} />
                  <span className="truncate">{label}</span>{item.style === 'line' && <ChevronDown size={12} className="shrink-0 text-muted" />}
                </button>
                <button className={`${buttonClass} shrink-0`} aria-label={`编辑${item.style === 'line' ? '算法' : '条件'}：${item.name}`} aria-pressed={current}
                  onClick={() => selectCurve(item.id)}>{item.style === 'condition' ? '条件' : RECIPES.find(entry => entry.id === itemRecipe?.id)?.label ?? '自定义'}</button>
                <button className={`${iconButton} shrink-0 hover:!text-danger`} aria-label={`删除曲线：${item.name}`} title="删除曲线" onClick={() => removeCurve(item.id)}><Trash2 size={14} /></button>
              </div>
            })}
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass} disabled={full} onClick={() => setPicker({ type: 'add' })}><Plus size={14} />添加数据</button>
              <button className={buttonClass} disabled={full || displayCurves.filter(item => item.style === 'condition').length >= 2}
                onClick={() => setPicker('condition')}><Plus size={14} />条件</button>
            </div>
          </section>
          {curve?.id.startsWith('pub1_') && <div>固定版本 {curve.id.slice(5, 13)} · {curve.style === 'line' && curve.formula} <button className={buttonClass} disabled={full}
            onClick={() => addCurve({ ...curve, id: newId(), name: `${curve.name.slice(0, 36)}草稿` })}>复制为草稿</button></div>}
          {curve?.style === 'line' && !curve.id.startsWith('pub1_') && <section className="space-y-2" aria-label="算法">
            <StepTitle step={2}>算法</StepTitle>
            <div className={`${segmented} flex-wrap`} role="group" aria-label="选择算法">
              {RECIPES.filter(item => item.inputs === 1).map(item => <button key={item.id} className={segmentButton} disabled={!variableNames.length}
                aria-pressed={item.id === recipe?.id} onClick={() => { setPeriodText(null); if (item.id !== recipe?.id) applyRecipe(curve, item) }}>{item.label}</button>)}
              <button className={segmentButton} aria-pressed={isRelative} disabled={!variableNames.length} onClick={() => {
                if (!isRelative) setPicker({ type: 'benchmark', curveId: curve.id, recipe: RECIPES.find(item => item.id === 'ratio')! })
              }}>相对…</button>
              {!recipe && <span className="inline-flex items-center rounded-btn bg-accent/15 px-2 text-xs text-accent">自定义</span>}
            </div>
            {isRelative && <div className="flex flex-wrap items-center gap-2">
              <div className={segmented} role="group" aria-label="相对算法">
                {RECIPES.filter(item => item.inputs === 2).map(item => <button key={item.id} className={segmentButton} aria-pressed={item.id === recipe.id}
                  onClick={() => { setPeriodText(null); if (item.id !== recipe.id) applyRecipe(curve, item) }}>{item.label}</button>)}
              </div>
              <button className={`${buttonClass} min-w-0`} title="更换基准" onClick={() => setPicker({ type: 'benchmark', curveId: curve.id, recipe })}>
                <span className="truncate">基准：{benchmark ? sourceLabel(benchmark, catalog) : '选择数据'}</span><ChevronDown size={12} className="shrink-0" />
              </button>
            </div>}
            {activeRecipe?.period !== undefined && recipe && <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
              <label className="inline-flex items-center gap-2">周期 <input type="number" aria-label="周期" aria-invalid={periodText !== null}
                className={`${inputClass} w-20 font-mono ${periodText !== null ? 'border-danger' : ''}`} min={MIN_PERIOD} max={MAX_PERIOD} step={1}
                value={periodText ?? activeRecipe.period} onChange={event => {
                  const period = event.target.valueAsNumber
                  if (Number.isInteger(period) && period >= MIN_PERIOD && period <= MAX_PERIOD) { setPeriodText(null); applyRecipe(curve, recipe, period) }
                  else setPeriodText(event.target.value)
                }} /> 日</label>
              <span>按交易日计算</span>
            </div>}
            {recipe && curve.unit && <p className="text-xs text-muted">输出单位：{curve.unit}</p>}
          </section>}
          {curve?.style === 'condition' && <section className="space-y-2" aria-label="编辑条件">
            <StepTitle step={2}>条件规则</StepTitle>
            <div className={segmented} role="group" aria-label="匹配方式">
              {([['all', '全部满足'], ['any', '任一满足']] as const).map(([match, label]) => <button key={match} className={segmentButton} aria-pressed={curve.match === match}
                onClick={() => editCurve({ ...curve, match })}>{label}</button>)}
            </div>
            {curve.clauses.map((clause, index) => {
              const update = (fields: Partial<ObservationClause>) => editCurve({ ...curve, clauses: curve.clauses.map((item, position) => position === index ? { ...item, ...fields } : item) })
              const checkIndex = index + curve.clauses.slice(0, index).filter(item => typeof item.right === 'string').length
              return <div key={index} role="group" aria-label={`子条件 ${index + 1}`}
                className="grid grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1.5fr)_auto_minmax(0,1fr)_auto] items-start gap-1 rounded-card border border-border bg-elevated/30 p-1.5">
                <input aria-label={`子条件 ${index + 1} 标签`} placeholder="标签" title={clause.label} className={`${inputClass} w-full min-w-0 !px-1.5`} value={clause.label} maxLength={24} onChange={event => update({ label: event.target.value })} />
                <span aria-hidden className="self-start leading-9 text-muted md:leading-8">·</span>
                <FormulaInput compact label={`子条件 ${index + 1} 左公式`} value={clause.left} inputs={variableNames} functions={functions} check={chosenCheck?.[checkIndex]} onChange={left => update({ left })} />
                <select aria-label={`子条件 ${index + 1} 运算符`} className={`${inputClass} !px-0.5 font-mono`} value={clause.op} onChange={event => update({ op: event.target.value as ObservationClause['op'] })}>
                  {COMPARISONS.map(op => <option key={op}>{op}</option>)}
                </select>
                <FormulaInput compact label={`子条件 ${index + 1} 右值或公式`} value={String(clause.right)} inputs={variableNames} functions={functions}
                  check={typeof clause.right === 'string' ? chosenCheck?.[checkIndex + 1] : undefined}
                  onChange={right => update({ right: numberText.test(right.trim()) && Number.isFinite(Number(right)) ? Number(right) : right })} />
                <button className={iconButton} aria-label={`删除子条件 ${index + 1}`} disabled={curve.clauses.length <= 1}
                  onClick={() => editCurve({ ...curve, clauses: curve.clauses.filter((_, position) => position !== index) })}><X size={14} /></button>
              </div>
            })}
            <button className={buttonClass} disabled={curve.clauses.length >= 6} onClick={() => editCurve({ ...curve, clauses: [...curve.clauses, emptyClause] })}><Plus size={14} />子条件</button>
          </section>}
          {curve && !curve.id.startsWith('pub1_') && <EditorDetails key={curve.id} title={curve.style === 'line' ? '自定义公式（高级）' : '条件变量（高级）'}
            expand={curve.style === 'line' ? !recipe : !variableNames.length}>
            <div className="flex flex-wrap gap-2">
              <label className="flex min-w-0 flex-1 items-center gap-2">曲线名称 <input className={`${inputClass} min-w-0 flex-1`} maxLength={40}
                value={curve.name} onChange={event => editCurve({ ...curve, name: event.target.value })} /></label>
              {curve.style === 'line' && <label>单位 <input className={`${inputClass} w-16`} maxLength={8} value={curve.unit}
                onChange={event => editCurve({ ...curve, unit: event.target.value })} /></label>}
            </div>
            {Object.entries(curve.inputs).map(([key, source]) => <div key={key} className="flex items-center gap-1.5">
              <VariableName name={key} onRename={name => renameVariable(key, name)} />
              <span className="min-w-0 flex-1 truncate text-secondary" title={sourceTitle(source, catalog)}>= {sourceTitle(source, catalog)}</span>
              <button className={buttonClass} aria-label={`更换变量 ${key} 的来源`} onClick={() => setPicker({ type: 'variable', curveId: curve.id, key })}>更换</button>
              <button className={iconButton} aria-label={`删除变量 ${key}`} onClick={() => {
                const inputs = { ...curve.inputs }; delete inputs[key]; setPeriodText(null); editCurve({ ...curve, inputs })
              }}><Trash2 size={14} /></button>
            </div>)}
            <button className={buttonClass} disabled={variableNames.length >= 6} onClick={() => setPicker({ type: 'variable', curveId: curve.id })}><Plus size={14} />变量</button>
            {curve.style === 'line' && <FormulaInput label="公式" value={curve.formula} inputs={variableNames} functions={functions} check={chosenCheck?.[0]}
              onChange={formula => { setPeriodText(null); editCurve({ ...curve, formula }) }}>
              <select aria-label="公式模板" className={`${inputClass} max-w-[65%]`} value="" onChange={event => {
                if (event.target.value === '') return
                const template = FORMULA_TEMPLATES[Number(event.target.value)]
                const [first, second] = variableNames
                setPeriodText(null)
                editCurve({ ...curve, formula: template.formula(first, second), unit: template.unit(sourceUnit(curve.inputs[first], catalog)) })
              }}>
                <option value="">公式模板</option>
                {FORMULA_TEMPLATES.map((template, index) => <option key={template.name} value={index} disabled={variableNames.length < template.inputs}>{template.name}</option>)}
              </select>
            </FormulaInput>}
            <label className="flex items-center gap-2">备注 <input className={`${inputClass} min-w-0 flex-1`} value={curve.note ?? ''} maxLength={200}
              onChange={event => editCurve({ ...curve, note: event.target.value })} /></label>
          </EditorDetails>}
          <section className="space-y-1.5" aria-label="实时预览">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <h3 className="text-xs font-semibold">实时预览</h3>
              {hoverDay ? <span className="font-mono text-xs text-muted">悬停 {hoverDay}</span>
                : ready && !boardError && (preview.isFetching || isStale) && <span role="status" className="text-xs text-muted">正在更新单图预览…</span>}
            </div>
            {!useBoardData && preview.isError && <p role="alert" className="text-danger">{preview.error.message} <button className={buttonClass} onClick={() => void preview.refetch()}>重试</button></p>}
            {displayCurves.length ? <PanelView panel={panel} curves={previewCurves} data={previewData} catalog={catalog} group={group} showDates
              hoverDay={hoverDay} onHover={setHoverDay} pending={!previewData && !boardError && !formulaError && !checksFailed} stale={isStale} />
              : <p className="rounded-card border border-border bg-elevated/30 p-3 text-xs text-muted">添加数据后预览走势。</p>}
          </section>
          <EditorDetails title="图设置">
            <label className="flex items-center gap-2">标题 <input className={`${inputClass} min-w-0 flex-1`} value={panel.title} maxLength={80}
              placeholder={displayCurves[0]?.name || '新建图'} onChange={event => editPanel({ title: event.target.value })} /></label>
            <label className="flex items-center gap-2">分组 <input className={`${inputClass} min-w-0 flex-1`} value={panel.group ?? ''} maxLength={24}
              placeholder="例如 资金与估值" onChange={event => editPanel({ group: event.target.value || undefined })} /></label>
            <div className="flex flex-wrap gap-3">
              <label>大小 <select className={inputClass} value={panel.size} onChange={event => editPanel({ size: event.target.value as ObservationPanel['size'] })}>
                <option value="main">主图</option><option value="aux">辅助</option>
              </select></label>
              <label>纵轴 <select className={inputClass} value={panel.axis} onChange={event => editPanel({ axis: event.target.value as ObservationPanel['axis'] })}>
                <option value="raw">原值</option><option value="base100">定基 100</option>
              </select></label>
            </div>
            {panel.references.map((reference, index) => <div key={index} className="flex gap-1">
              <input type="number" aria-label={`参考线 ${index + 1} 数值`} className={`${inputClass} w-24`} value={Number.isFinite(reference.value) ? reference.value : ''}
                onChange={event => editPanel({ references: panel.references.map((ref, position) => position === index ? { ...ref, value: event.target.valueAsNumber } : ref) })} />
              <input aria-label={`参考线 ${index + 1} 标签`} className={`${inputClass} min-w-0 flex-1`} value={reference.label}
                onChange={event => editPanel({ references: panel.references.map((ref, position) => position === index ? { ...ref, label: event.target.value } : ref) })} />
              <button className={iconButton} aria-label={`删除参考线 ${index + 1}`} onClick={() => editPanel({ references: panel.references.filter((_, position) => position !== index) })}><Trash2 size={14} /></button>
            </div>)}
            <button className={buttonClass} disabled={panel.references.length >= 3} onClick={() => editPanel({ references: [...panel.references, { value: 0, label: '' }] })}><Plus size={14} />参考线</button>
            {curve && <div className="flex flex-wrap gap-2">
              {displayCurves.length > 1 && [-1, 1].map(direction => {
                const index = panel.series.indexOf(curve.id)
                return <button key={direction} className={buttonClass} disabled={index + direction < 0 || index + direction >= panel.series.length}
                  onClick={() => editPanel({ series: reorder(panel.series, index, direction) })}>{direction < 0 ? '上移曲线' : '下移曲线'}</button>
              })}
              <select aria-label="移到其他图" className={inputClass} value="" disabled={draft.panels.length < 2} onChange={event => moveCurve(curve.id, event.target.value)}>
                <option value="">移到其他图</option>
                {draft.panels.filter(item => item.id !== panel.id).map(item => <option key={item.id} value={item.id}
                  disabled={item.series.length >= 6 || (curve.style === 'condition' && panelCurves(draft, item).filter(item => item.style === 'condition').length >= 2)}>
                  {item.title || panelCurves(draft, item)[0]?.name || '未命名图'}</option>)}
              </select>
            </div>}
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass} disabled={panelIndex === 0} onClick={() => setDraft({ ...draft, panels: reorder(draft.panels, panelIndex, -1) })}>上移图</button>
              <button className={buttonClass} disabled={panelIndex === draft.panels.length - 1} onClick={() => setDraft({ ...draft, panels: reorder(draft.panels, panelIndex, 1) })}>下移图</button>
              <button className={`${buttonClass} text-danger`} onClick={() => { setPeriodText(null); removePanel() }}>删除此图</button>
            </div>
          </EditorDetails>
        </> : <p>此图已从草稿移除。点击完成应用更改。</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-4 py-3">
        {completionError && <div className="mr-auto min-w-0 basis-full text-xs text-secondary sm:flex-1 sm:basis-auto" role="status">
          {completionError}
          {panel?.axis === 'raw' && new Set(displayCurves.flatMap(item => item.style === 'line' ? [item.unit] : [])).size > 1 &&
            <button className={`${ghostButton} !text-accent`} onClick={() => editPanel({ axis: 'base100' })}>改为定基 100</button>}
          {checksFailed && <button className={ghostButton} onClick={() => checks.filter(result => result.isError).forEach(result => void result.refetch())}>重试</button>}
        </div>}
        <button className={buttonClass} onClick={onClose}>取消</button>
        <button className={primaryButton} disabled={!!completionError} onClick={() => onCommit(draft)}>完成</button>
      </footer>
    </Modal>
    {sourcePick && <SourcePicker catalog={catalog} loading={loading} failed={failed} onRetry={onRetry} onClose={() => setPicker(null)}
      series={draft.series.filter(item => !pickedCurve || !dependencies(draft.series, [item.id]).some(dep => dep.id === pickedCurve.id))}
      initial={initialSource} title={sourcePick.type === 'benchmark' ? '选择基准数据' : undefined} onSelect={chooseSource} />}
    {picker === 'condition' && <Modal ariaLabel="选择条件模板" onClose={() => setPicker(null)}
      overlayClassName={pickerOverlay}
      panelClassName="max-h-[90dvh] w-[92vw] max-w-lg overflow-auto overscroll-contain rounded-card border border-border bg-surface p-4 shadow-xl">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">选择条件模板</h2>
        <button className={iconButton} aria-label="关闭条件模板" onClick={() => setPicker(null)}><X size={16} /></button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {CONDITION_TEMPLATES.map(template => <button key={template.name} className="min-w-0 rounded-card border border-border bg-elevated/50 p-3 text-left hover:border-accent/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          onClick={() => { addCurve({ id: newId(), style: 'condition', match: 'all', ...template }); setPicker(null) }}>
          <span className="block text-sm font-semibold">{template.name}</span>
          <span className="mt-1 block text-xs leading-relaxed text-secondary">{template.clauses.map(clause => clause.label).join(' · ')}</span>
        </button>)}
      </div>
      <button className={`${buttonClass} mt-3`} onClick={() => {
        addCurve({ id: newId(), style: 'condition', name: '新条件', inputs: {}, match: 'all', clauses: [emptyClause] }); setPicker(null)
      }}>空白条件</button>
    </Modal>}
  </>
}

function StepTitle({ step, children }: { step: number; children: React.ReactNode }) {
  return <h3 className="flex items-center gap-2 text-sm font-semibold">
    <span aria-hidden className="grid size-5 place-items-center rounded-full bg-accent/15 font-mono text-[11px] text-accent">{step}</span>{children}
  </h3>
}

function EditorDetails({ title, expand, children }: { title: string; expand?: boolean; children: React.ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null)
  useEffect(() => { if (expand && details.current) details.current.open = true }, [expand])
  return <details ref={details} className="group rounded-card border border-border bg-elevated/30">
    <summary tabIndex={0} className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-card px-2.5 text-xs font-medium text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
      <ChevronDown size={14} className="-rotate-90 transition-transform group-open:rotate-0" />{title}
    </summary>
    <div className="space-y-2 border-t border-border p-2.5">{children}</div>
  </details>
}

function VariableName({ name, onRename }: { name: string; onRename: (name: string) => boolean }) {
  const [value, setValue] = useState(name)
  const [invalid, setInvalid] = useState(false)
  const rename = () => setInvalid(value !== name && !onRename(value))
  return <input aria-label={`变量名 ${name}`} title={invalid ? '请输入不重复的变量名，例如 a 或 close_1' : undefined}
    aria-invalid={invalid} className={`${inputClass} w-20 font-mono ${invalid ? 'border-danger' : ''}`} value={value} maxLength={16}
    onChange={event => { setValue(event.target.value); setInvalid(false) }} onBlur={rename} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
}
