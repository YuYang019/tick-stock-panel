import type { ObservationPreview, ObservationView } from '@/lib/api'
import { changeUnit, formatValue } from './model'

const dimensions = [
  { field: 'breadth_above_ma20_pct', label: '站上 20 日均线占比', rise: '趋势覆盖扩大', fall: '趋势覆盖收窄', threshold: 5, unit: '个百分点', reverse: false },
  { field: 'breadth_relative_amount', label: '相对成交额', rise: '成交更活跃', fall: '成交转淡', threshold: 0.10, unit: '倍', reverse: false },
  { field: 'breadth_limit_down_pct', label: '收盘跌停占比', rise: '跌停压力加大', fall: '跌停压力减轻', threshold: 0.10, unit: '个百分点', reverse: true },
] as const

export function concludeBoard(view: ObservationView, data: ObservationPreview, day: string) {
  const index = data.dates.indexOf(day)
  if (index < 20) return null
  const attached = new Set(view.panels.flatMap(panel => panel.series))
  const results = new Map(data.series.map(item => [item.id, item]))
  const facts = dimensions.flatMap(dimension => {
    const curve = view.series.find(item => {
      if (!attached.has(item.id) || item.style !== 'line') return false
      const source = item.inputs[item.formula.trim()]
      return source?.kind === 'market' && source.field === dimension.field && item.unit === (dimension.unit === '倍' ? '倍' : '%')
    })
    const result = curve && results.get(curve.id)
    if (result?.status !== 'ok') return []
    const value = result.values[index], before = result.values[index - 20]
    if (value == null || before == null || !Number.isFinite(value) || !Number.isFinite(before)) return []
    const delta = value - before
    const direction = delta >= dimension.threshold - 1e-9 ? 1 : delta <= -dimension.threshold + 1e-9 ? -1 : 0
    return [{ ...dimension, delta, description: direction > 0 ? dimension.rise : direction < 0 ? dimension.fall : `${dimension.label}变化不大`, sign: direction === 0 ? 0 : dimension.reverse ? -direction : direction }]
  })
  if (facts.length < 2) return null
  const positive = facts.some(fact => fact.field !== 'breadth_relative_amount' && fact.sign > 0)
  const negative = facts.some(fact => fact.field !== 'breadth_relative_amount' && fact.sign < 0)
  const active = facts.find(fact => fact.field === 'breadth_relative_amount')
  const width = facts.find(fact => fact.field === 'breadth_above_ma20_pct')
  const pressure = facts.find(fact => fact.field === 'breadth_limit_down_pct')
  const returns = view.panels.flatMap(panel => {
    if (panel.axis !== 'raw') return []
    const lines = view.series.filter(curve => panel.series.includes(curve.id) && curve.style === 'line' && curve.unit === '%')
    const stock = lines.find(curve => curve.style === 'line' && curve.formula.trim() === 'a' &&
      curve.inputs.a?.kind === 'market' && curve.inputs.a.field === 'breadth_median_return_20d')
    const benchmark = lines.find(curve => curve.style === 'line' && curve.formula.replace(/\s+/g, '') === '100*(a/ts_delay(a,20)-1)' &&
      curve.inputs.a?.kind === 'index' && curve.inputs.a.symbol === '000300.SH')
    if (!stock || !benchmark) return []
    const stockReturn = results.get(stock.id)?.values[index], indexReturn = results.get(benchmark.id)?.values[index]
    return stockReturn == null || indexReturn == null || !Number.isFinite(stockReturn) || !Number.isFinite(indexReturn) ? [] : [{ stockReturn, indexReturn }]
  })[0]
  const returnSummary = returns && `近 20 个交易日个股涨跌幅中位数 ${formatValue(returns.stockReturn, '%')}，沪深 300 ${formatValue(returns.indexReturn, '%')}。`
  const oppositeReturns = returns && returns.stockReturn * returns.indexReturn < 0
  const headline = oppositeReturns ? '个股中位数与沪深 300 方向分化'
    : (positive && negative) || (positive && active?.sign === -1) || (negative && active?.sign === 1)
      ? '看板证据分化' : width?.sign ? width.description : pressure?.sign ? pressure.description
        : active?.sign ? '成交活跃度变化，方向线索未明显变化' : '所看读数较 20 个交易日前变化不大'
  return { headline, facts, baseline: data.dates[index - 20], returnSummary }
}

export function compareBoardReadings(view: ObservationView, data: ObservationPreview, day: string) {
  const index = data.dates.indexOf(day)
  if (index < 20) return null
  const attached = new Set(view.panels.flatMap(panel => panel.series))
  const results = new Map(data.series.map(item => [item.id, item]))
  const readings = view.series.flatMap(curve => {
    const result = results.get(curve.id)
    if (!attached.has(curve.id) || curve.style !== 'line' || result?.status !== 'ok') return []
    const current = result.values[index], prior = result.values[index - 20]
    if (current == null || prior == null || !Number.isFinite(current) || !Number.isFinite(prior)) return []
    const delta = current - prior
    return [{ id: curve.id, name: curve.name, current, prior, delta, unit: curve.unit }]
  })
  if (readings.length < 2) return null
  const up = readings.filter(item => item.delta > 0).length
  const down = readings.filter(item => item.delta < 0).length
  const flat = readings.length - up - down
  const headline = up && down ? '本看板读数有升有降' : up ? '本看板有读数上升' : down ? '本看板有读数下降' : '本看板读数持平'
  return { readings, headline, counts: `上升 ${up} 项，下降 ${down} 项，持平 ${flat} 项`, baseline: data.dates[index - 20] }
}

export function weeklyChanges(view: ObservationView, data: ObservationPreview, day: string) {
  const index = data.dates.indexOf(day)
  const lookback = 60, week = 5
  if (index < lookback + week) return []
  const attached = new Set(view.panels.flatMap(panel => panel.series))
  const results = new Map(data.series.map(series => [series.id, series]))
  return view.series.flatMap(curve => {
    const series = results.get(curve.id)
    if (curve.style !== 'line' || !attached.has(curve.id) || series?.status !== 'ok') return []
    const current = series.values[index], prior = series.values[index - week]
    const history = series.values.slice(index - week - lookback, index - week)
    const finite = (value: number | null): value is number => value !== null && Number.isFinite(value)
    if (!finite(current) || !finite(prior) || history.length !== lookback || !history.every(finite)) return []
    const position = (value: number) => 100 * history.reduce((rank, sample) => rank + (sample < value ? 1 : sample === value ? 0.5 : 0), 0) / lookback
    const movement = Math.abs(position(current) - position(prior))
    return movement ? [{ id: curve.id, name: curve.name, unit: curve.unit, current, prior, movement }] : []
  }).sort((left, right) => right.movement - left.movement).slice(0, 3)
}

export function BoardConclusion({ view, data, day }: { view: ObservationView; data?: ObservationPreview; day: string }) {
  if (!view.panels.length) return null
  const result = data && concludeBoard(view, data, day)
  const comparison = !result && data ? compareBoardReadings(view, data, day) : null
  const weekly = data ? weeklyChanges(view, data, day) : []
  return <section aria-label="本看板综合结论" className="space-y-1.5 rounded-card border border-border bg-surface px-4 py-3">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 className="font-semibold">本看板综合结论</h2>
      {day && <span className="text-xs tabular-nums text-muted">截至 {day}</span>}
    </div>
    {result ? <>
      <p className="font-medium text-foreground">{result.headline}</p>
      <p className="text-xs text-secondary">{result.returnSummary}{result.facts.map(fact => fact.description).join('，')}。</p>
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">查看依据 · 与前 20 个交易日比较（{result.baseline}）</summary>
        <ul className="ml-4 mt-1 list-disc space-y-1">
          {result.facts.map(fact => <li key={fact.field}>{fact.label} {fact.delta > 0 ? '+' : ''}{fact.delta.toFixed(2)} {fact.unit}；变化阈值 {fact.threshold} {fact.unit}</li>)}
        </ul>
        <p className="mt-1">仅综合本看板有据可查的原值序列，不是预测。</p>
      </details>
    </> : comparison ? <>
      <p className="font-medium text-foreground">{comparison.headline}</p>
      <p className="text-xs text-secondary">{comparison.counts}。升降只描述读数变化。</p>
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">查看依据 · 与前 20 个交易日比较（{comparison.baseline}）</summary>
        <ul className="ml-4 mt-1 list-disc space-y-1">
          {comparison.readings.map(item => <li key={item.id}>{item.name} · {formatValue(item.prior, item.unit)} → {formatValue(item.current, item.unit)}（{item.delta > 0 ? '+' : ''}{formatValue(item.delta, changeUnit(item.unit))}）</li>)}
        </ul>
      </details>
    </> : <p className="text-xs text-muted">{data ? '至少两项观测需要同时有当日和 20 个交易日前的读数，才能综合比较。' : '当前没有可用读数。'}</p>}
    {weekly.length > 0 && <details className="text-xs text-secondary">
      <summary className="cursor-pointer">近 5 个交易日变化较大的观测</summary>
      <ul className="mt-1 space-y-1">{weekly.map(item => <li key={item.id}>
        <a className="text-accent hover:underline" href={`#observation-${view.panels.find(panel => panel.series.includes(item.id))?.id}`}>{item.name}</a>
        {' · '}{formatValue(item.prior, item.unit)} → {formatValue(item.current, item.unit)}
      </li>)}</ul>
      <p className="mt-1 text-muted">按各指标在同一段此前 60 个交易日里的历史位置变化排序。</p>
    </details>}
  </section>
}
