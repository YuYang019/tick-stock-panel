import { useEffect, useRef, useState } from 'react'
import { api, type ObservationCatalog, type ObservationEvents, type ObservationPreview, type ObservationReadingFact, type ObservationReport, type ObservationSeries, type ObservationView } from '@/lib/api'
import { dependencies, formatValue, newId, panelCurves, panelError, previewRequest } from './model'
import { card, line, priorRank, reference } from './presets'
import { buttonClass, inputClass, primaryButton } from './ui'

interface Props {
  explore?: { id: string; panel: string } | null
  view: ObservationView
  data?: ObservationPreview
  catalog?: ObservationCatalog
  day: string
  onDay: (day: string) => void
  onChange: (view: ObservationView) => void
}

function EvidenceDetails({ fact }: { fact: ObservationReadingFact }) {
  return <p className="mt-1 text-xs text-secondary">
    {fact.latest_day && <span>最近有读数 {fact.latest_day}{fact.lag_sessions ? ` · 距所选日 ${fact.lag_sessions} 个交易日` : ''}。 </span>}
    {fact.current_source_day && <span>当日所用数据归属 {fact.current_source_day}。 </span>}
    {fact.status === 'error' && <span>数据读取或计算失败。 </span>}
    {fact.status === 'missing' && <span>所选日缺值。 </span>}
    {fact.unit !== '条件' && fact.percentile != null && <span>历史分位 {fact.percentile.toFixed(1)} · 此前 {fact.history_window} 日区间 {formatValue(fact.history_low, fact.unit)} 至 {formatValue(fact.history_high, fact.unit)}。 </span>}
    {fact.unit !== '条件' && fact.history_window && fact.percentile == null && <span>历史样本 {fact.history_count}/{fact.history_window}。 </span>}
    {fact.change_5 != null && <span>较五个交易日前 {fact.change_5 > 0 ? '+' : ''}{formatValue(fact.change_5, fact.unit === '%' ? '百分点' : fact.unit)}。 </span>}
    {fact.time_basis}
  </p>
}

export function ResearchDesk({ view, data, catalog, day, onDay, onChange, explore }: Props) {
  const [id, setId] = useState('')
  const selected = view.series.find(item => item.id === id) ?? view.series[0]
  const [windowDays, setWindowDays] = useState(120)
  const [threshold, setThreshold] = useState('90')
  const [op, setOp] = useState<'>' | '<'>('>')
  const [destination, setDestination] = useState('')
  const [symbol, setSymbol] = useState('000300.SH')
  const [horizon, setHorizon] = useState(5)
  const [question, setQuestion] = useState('当前市场表现如何？哪些证据支持，又有哪些不确定性？')
  const [scope, setScope] = useState('current')
  const [charts, setCharts] = useState<string[]>([])
  const [cases, setCases] = useState<ObservationEvents>()
  const [report, setReport] = useState<ObservationReport>()
  const [outdated, setOutdated] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [model, setModel] = useState('')
  const [weights, setWeights] = useState([50, 25, 25])
  const currentFormula = selected?.style === 'line' ? selected.formula : ''
  useEffect(() => {
    const values = ['w', 'p', 'd'].map(key => Number(currentFormula.match(new RegExp(`(\\d+(?:\\.\\d+)?) \\* ${key}\\b`))?.[1] ?? 0))
    if (values.some(value => value > 0)) setWeights(values)
  }, [currentFormula, id])
  const controller = useRef<AbortController | null>(null)
  const drawer = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!explore || !drawer.current) return
    setId(explore.id); setScope(explore.panel)
    const study = view.studies?.find(item => item.condition === explore.id)
    if (study) { setSymbol(study.symbol); setHorizon(study.horizon) }
    drawer.current.open = true; drawer.current.scrollIntoView?.({ block: 'start' })
  }, [explore, view.studies])
  const [worstFirst, setWorstFirst] = useState(false)
  useEffect(() => {
    controller.current?.abort(); setCases(undefined); setOutdated(true); setMessage(''); setBusy(false)
    return () => controller.current?.abort()
  }, [view, data, day, id, symbol, horizon, question, scope, charts])
  if (!selected) return null
  const target = view.panels.find(panel => panel.id === destination)
  const condition = selected.style === 'condition'
  const atLimit = view.series.length >= 12
  const attached = view.panels.filter(panel => panel.series.includes(selected.id))
  const used = view.series.filter(curve => Object.values(curve.inputs).some(source => source.kind === 'series' && source.field === selected.id))
  function add(item: ObservationSeries) {
    if (atLimit) return
    const suggested = !target && item.style === 'condition' ? attached[0] : target
    const host = suggested && !panelError(suggested, [...panelCurves(view, suggested), item]) ? suggested : undefined
    if (target && !host) { setMessage(panelError(target, [...panelCurves(view, target), item]) ?? '目标图不支持此指标'); return }
    if (!host && view.panels.length >= 6) { setMessage('图表已满，请选择可容纳此指标的目标图。'); return }
    const panels = host ? view.panels.map(panel => panel.id === host.id ? { ...panel, series: [...panel.series, item.id] } : panel)
      : [...view.panels, card(newId(), item.name, item.id)]
    onChange({ ...view, series: [...view.series, item], panels }); setId(item.id); setScope('current')
  }
  function attach() {
    if (!target) {
      if (view.panels.length < 6) onChange({ ...view, panels: [...view.panels, card(newId(), selected.name, selected.id)] })
      return
    }
    if (target.series.includes(selected.id)) return
    const error = panelError(target, [...panelCurves(view, target), selected])
    if (error) { setMessage(error); return }
    onChange({ ...view, panels: view.panels.map(panel => panel.id === target.id ? { ...panel, series: [...panel.series, selected.id] } : panel) })
  }
  async function run(mode: 'study' | 'interpret') {
    controller.current?.abort()
    const task = new AbortController(); controller.current = task
    setBusy(true); setMessage('')
    const preview = previewRequest(view)
    try {
      if (mode === 'study') {
        const result = await api.observationEvents({ ...preview, end: day }, selected.id, symbol, horizon, task.signal)
        if (!task.signal.aborted) setCases(result)
      } else {
        const ids = scope === 'multiple' ? [...new Set(view.panels.filter(panel => charts.includes(panel.id)).flatMap(panel => panel.series))]
          : scope === 'all' ? view.series.map(item => item.id) : view.panels.find(panel => panel.id === scope)?.series ?? [selected.id]
        const result = await api.observationInterpret({ ...preview, series: dependencies(view.series, ids) }, day, ids, question, task.signal,
          cases && ids.includes(selected.id) ? { condition: selected.id, symbol, horizon } : undefined)
        if (!task.signal.aborted) { setReport(result); setOutdated(false) }
      }
    } catch (error) { if (!task.signal.aborted) setMessage(error instanceof Error ? error.message : '请求失败，请重试') }
    finally { if (!task.signal.aborted) setBusy(false) }
  }
  const currentStudy = { condition: selected.id, symbol, horizon }
  const studies = view.studies ?? []
  const pressureInputs = selected.style === 'line' && selected.unit === '分' && ['w', 'p', 'd'].every(key => selected.inputs[key]?.kind === 'series')
    ? ['w', 'p', 'd'].map(key => view.series.find(item => item.id === selected.inputs[key].field)) : []
  return <details ref={drawer} className="rounded-card border border-border bg-surface p-3" onToggle={event => {
    if (event.currentTarget.open && !model) api.observationModel().then(value => setModel(value.model || '未配置')).catch(() => setModel('状态未知'))
  }}>
    <summary className="cursor-pointer font-semibold">组合指标 · 历史研究 · AI 解读</summary>
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2"><label>选择指标 <select className={inputClass} value={selected.id} onChange={event => setId(event.target.value)}>
        {view.series.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>目标图 <select className={inputClass} value={destination} onChange={event => setDestination(event.target.value)}><option value="">自动（条件标在来源图）</option>
          {view.panels.map(panel => <option value={panel.id} key={panel.id}>{panel.title || panelCurves(view, panel)[0]?.name}</option>)}</select></label>
        <button className={buttonClass} disabled={target ? target.series.includes(selected.id) : view.panels.length >= 6} onClick={attach}>{condition ? '标到图上' : '加到图里'}</button>
        <span className="text-xs text-muted">用于 {attached.length} 张图、{used.length} 项计算</span>
        {!attached.length && !used.length && !studies.some(item => item.condition === selected.id) && <button className={buttonClass} onClick={() => { onChange({ ...view, series: view.series.filter(item => item.id !== selected.id) }); setId('') }}>移除未引用的定义</button>}</div>
      {pressureInputs.length > 0 && selected.style === 'line' && <div className="space-y-1"><p>压力分项 · 当前公式 {selected.formula}</p>
        {pressureInputs.map((source, index) => { const value = data?.series.find(item => item.id === source?.id)?.values[data.dates.indexOf(day)]
          return <label className="mr-2 inline-block" key={index}>{source?.name} {formatValue(value, '分位')} × <input className={`${inputClass} w-16`} type="number" min={0} max={100} value={weights[index]} onChange={event => setWeights(weights.map((old, position) => index === position ? Number(event.target.value) : old))} />% = {formatValue(value == null ? null : value * weights[index] / 100, '分')}</label> })}
        <button className={buttonClass} disabled={weights.reduce((sum, value) => sum + value, 0) !== 100 || weights.some(value => value < 0 || value > 100)} onClick={() => {
          const terms = ['w', 'p', 'd'].flatMap((key, index) => weights[index] > 0 ? [`${weights[index]} * ${key}`] : [])
          onChange({ ...view, series: view.series.map(curve => curve.id === selected.id ? { ...selected, formula: `(${terms.join(' + ')}) / 100` } : curve) })
        }}>应用权重（合计 100%）</button></div>}
      {!condition && <div className="flex flex-wrap gap-2 items-center"><label>此前 <select className={inputClass} value={windowDays} onChange={event => setWindowDays(Number(event.target.value))}>{[60, 120, 250].map(days => <option key={days}>{days}</option>)}</select> 个交易日</label>
        <button className={buttonClass} disabled={atLimit} onClick={() => add(line(newId(), `${selected.name}·历史位置`.slice(0, 40), { a: reference(selected.id) }, priorRank('a', windowDays), '分位'))}>和历史比</button>
        <select aria-label="条件方向" className={inputClass} value={op} onChange={event => setOp(event.target.value as typeof op)}><option value=">">高于</option><option value="<">低于</option></select>
        <input className={`${inputClass} w-20`} type="number" aria-label="条件阈值" value={threshold} onChange={event => setThreshold(event.target.value)} />{selected.unit}
        <button className={buttonClass} disabled={atLimit || !threshold || !Number.isFinite(Number(threshold))} onClick={() => add({ id: newId(), name: `${selected.name}${op}${threshold}`.slice(0, 40), style: 'condition', match: 'all', inputs: { a: reference(selected.id) }, clauses: [{ label: '读数满足阈值', left: 'a', op, right: Number(threshold) }] })}>设为条件</button></div>}
      {studies.length > 0 && <div className="flex flex-wrap gap-2">已保存研究 {studies.map((study, position) => <button className={buttonClass} key={position} onClick={() => { setId(study.condition); setSymbol(study.symbol); setHorizon(study.horizon) }}>{view.series.find(item => item.id === study.condition)?.name} · {study.symbol} · {study.horizon} 日</button>)}</div>}
      {condition && <div className="flex flex-wrap gap-2 items-center"><label>观察指数 <select className={inputClass} value={symbol} onChange={event => setSymbol(event.target.value)}><option value="000300.SH">沪深 300</option>{catalog?.indices.filter(item => item.symbol !== '000300.SH').map(item => <option key={item.symbol} value={item.symbol}>{item.name}</option>)}</select></label>
        <label>触发后 <input type="number" min={1} max={120} className={`${inputClass} w-20`} value={horizon} onChange={event => setHorizon(Number(event.target.value))} /> 日</label>
        <button className={primaryButton} disabled={!day || busy || !Number.isInteger(horizon) || !(horizon >= 1 && horizon <= 120)} onClick={() => void run('study')}>查历史</button>
        {studies.some(item => item.condition === selected.id && item.horizon === horizon && item.symbol === symbol)
          ? <button className={buttonClass} onClick={() => onChange({ ...view, studies: studies.filter(item => item.condition !== selected.id || item.horizon !== horizon || item.symbol !== symbol) })}>移除研究配置</button>
          : <button className={buttonClass} disabled={studies.length >= 12 || !Number.isInteger(horizon) || horizon < 1 || horizon > 120} onClick={() => onChange({ ...view, studies: [...studies, currentStudy] })}>保存研究配置</button>}</div>}
      {cases && <div className="space-y-2"><p>截至 {day} · 按现存历史重算 · {symbol} 触发后 {horizon} 日市场表现</p>
        <p>确定触发 {cases.cases.filter(row => row.status !== '起点未知').length} 次，已完成 {cases.cases.filter(row => row.return_pct != null && row.status !== '起点未知').length} 次，纳入 {cases.events.count} 次。其中上涨 {cases.events.up} 次，中位收益 {formatValue(cases.events.median, '%')}，期间最深跌幅 {formatValue(cases.events.worst, '%')}。</p>
        <p>同期普通起点 {cases.baseline.count} 个，中位收益 {formatValue(cases.baseline.median, '%')}。{cases.events.count < 20 && '独立样本少于 20 次，结果仅供参考。'}</p>
        {cases.subperiods?.length ? <details><summary className="cursor-pointer">按触发日期分段对比</summary>
          <ul className="space-y-1 text-xs text-secondary">{cases.subperiods.map(period => <li key={period.start}>{period.start} 至 {period.end} · {period.events.count} 次 · 中位收益 {formatValue(period.events.median, '%')} · 同期基准 {formatValue(period.baseline.median, '%')}</li>)}</ul>
        </details> : null}
        {cases.sensitivity?.length ? <details><summary className="cursor-pointer">分位阈值改动后的结果</summary>
          <ul className="space-y-1 text-xs text-secondary">{cases.sensitivity.map(row => <li key={row.threshold}>分位阈值 {row.threshold} · {row.events.count} 次 · 中位收益 {formatValue(row.events.median, '%')}</li>)}</ul>
        </details> : null}
        <label><input type="checkbox" checked={worstFirst} onChange={event => setWorstFirst(event.target.checked)} /> 按最差收益排序</label>
        <div className="max-h-48 overflow-auto">{[...cases.cases].sort((left, right) => worstFirst ? (left.return_pct ?? Infinity) - (right.return_pct ?? Infinity) : left.date.localeCompare(right.date)).map(row => <div key={row.date}><button className={buttonClass} onClick={() => onDay(row.date)}>{row.date} · 回看当日</button> {row.status} · 收益 {formatValue(row.return_pct, '%')} · 最深跌幅 {formatValue(row.adverse_pct, '%')}</div>)}</div></div>}
      <div className="flex flex-wrap gap-2 items-center"><label>发送给当前 AI 模型 <select className={inputClass} value={scope} onChange={event => setScope(event.target.value)}><option value="current">选中指标</option><option value="multiple">勾选多张图</option><option value="all">整个看板</option>{view.panels.map(panel => <option key={panel.id} value={panel.id}>{panel.title || panelCurves(view, panel)[0]?.name}</option>)}</select></label>
        <input className={`${inputClass} min-w-0 flex-1`} aria-label="解读问题" value={question} maxLength={500} onChange={event => setQuestion(event.target.value)} />
        <button className={primaryButton} disabled={!day || busy || !question.trim() || (scope === 'multiple' && !view.panels.some(panel => charts.includes(panel.id)))} onClick={() => void run('interpret')}>解读这一天</button></div>
      {scope === 'multiple' && <div className="flex flex-wrap gap-3">{view.panels.map(panel => <label key={panel.id}><input type="checkbox" checked={charts.includes(panel.id)} onChange={event => setCharts(event.target.checked ? [...charts, panel.id] : charts.filter(id => id !== panel.id))} /> {panel.title || panelCurves(view, panel)[0]?.name}</label>)}</div>}
      <p className="text-xs text-muted">{day || '无确认日期'} · {model || '当前配置的模型'} · 发送所选指标的近六日读数、历史比较摘要、定义、条件及本次问题。{cases && '含截至该日已完成的所选条件研究统计。'}无模型时显示事实摘要。</p>
      {busy && <button className={buttonClass} onClick={() => { controller.current?.abort(); setBusy(false) }}>计算中 · 取消</button>}
      {message && <p role="alert">{message}</p>}
      {report && outdated && <p role="status">{report.day} 的上一份解读已过期，请重新解读。</p>}
      {report && !outdated && <section className="space-y-2"><strong>{report.day} · {report.status}{report.assessment && ` · ${report.assessment}`}</strong>{report.findings.map((item, index) => <p key={index}>{item.topic}：{item.text} {item.evidence.map(key => <a key={key} className="text-accent" href={`#fact-${key}`}>〔{report.facts[key].name}〕</a>)}</p>)}
        {Object.entries(report.facts).map(([key, fact]) => <div className="rounded-btn border border-border p-2" id={`fact-${key}`} key={key}>{fact.name} · {fact.unit === '条件' ? (fact.values.at(-1) == null ? '无法判定' : fact.values.at(-1) ? '成立' : '不成立') : formatValue(fact.values.at(-1), fact.unit)}
          {fact.research && <span> · {fact.research.symbol} 后 {fact.research.horizon} 日：{fact.research.events.count} 次，收益中位数 {formatValue(fact.research.events.median, '%')}</span>}
          {view.panels.some(panel => panel.series.includes(key)) && <a className="ml-1 text-accent" href={`#observation-${view.panels.find(panel => panel.series.includes(key))!.id}`} onClick={() => onDay(report.day)}>定位图表</a>}
          <EvidenceDetails fact={fact} /></div>)}</section>}
    </div></details>
}
