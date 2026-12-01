import { useMemo } from 'react'
import { Pencil } from 'lucide-react'
import type { ObservationCatalog, ObservationPanel, ObservationPreview, ObservationSeries } from '@/lib/api'
import { pctClass } from '@/components/dashboard/shared'
import { Chart, CURVE_COLORS } from './Chart'
import { HelpTip } from './HelpTip'
import { changeUnit, commonBaseIndex, formatCondition, formatValue, reading } from './model'
import { iconButton } from './ui'

const NO_DATES: string[] = []

export function PanelView({ panel, curves, data, catalog, hoverDay, currentDay, onHover, group, showDates, onEdit, onLock, onExplore, pending, stale }: {
  panel: ObservationPanel
  curves: ObservationSeries[]
  data?: ObservationPreview
  catalog?: ObservationCatalog
  hoverDay: string | null
  onHover: (day: string | null) => void
  group: string
  showDates: boolean
  onEdit?: () => void
  onLock?: (day: string) => void
  onExplore?: (id: string) => void
  currentDay?: string
  pending?: boolean
  stale?: boolean
}) {
  const dates = data?.dates ?? NO_DATES
  const selectedDate = hoverDay === null ? -1 : dates.indexOf(hoverDay)
  const index = selectedDate < 0 ? (currentDay ? dates.indexOf(currentDay) : dates.length - 1) : selectedDate
  const { results, chartCurves, baseIndex, unit, missingBase } = useMemo(() => {
    const results = new Map(data?.series.map(item => [item.id, item]))
    const lines = curves.filter(curve => curve.style === 'line')
    const rebase = panel.axis === 'base100' && lines.length > 0
    const baseIndex = rebase ? commonBaseIndex(lines.map(curve => results.get(curve.id)?.values ?? []), dates.length) : -1
    const chartCurves = curves.map(curve => {
      const values = results.get(curve.id)?.values ?? []
      const base = values[baseIndex]
      const rebased = rebase && curve.style === 'line'
      const field = curve.style === 'line' && curve.inputs[curve.formula.trim()]?.kind === 'market' ? curve.inputs[curve.formula.trim()].field : undefined
      const cumulativeFlow = curve.style === 'line' && curve.formula === 'ts_sum(a, 20)' && curve.inputs.a?.kind === 'market' && curve.inputs.a.field === 'margin_net'
      return { id: curve.id, name: curve.name, style: curve.style, field, flow: cumulativeFlow || catalog?.metrics.find(metric => metric.id === field)?.flow,
        values: rebased ? values.map((value, position) => {
          const relative = base != null && value != null && position >= baseIndex ? 100 * (value / base) : null
          return relative != null && Number.isFinite(relative) ? relative : null
        }) : values,
        breaks: Object.values(curve.inputs).some(source => source.field === 'breadth_ad_line') ? data?.market_segment_starts : undefined }
    })
    return { results, chartCurves, baseIndex, unit: rebase ? '' : lines[0]?.unit ?? '', missingBase: rebase && baseIndex === -1 }
  }, [curves, panel.axis, dates.length, data, catalog])
  const title = panel.title.trim() || curves[0]?.name || '新建图'
  const titleSource = curves[0] && Object.keys(curves[0].inputs).length === 1 ? Object.values(curves[0].inputs)[0] : undefined
  const comparable = panel.axis === 'raw' && curves.length === 2 && curves.every(curve => curve.style === 'line' && curve.unit === '%' &&
    (curve.formula === '100 * (a / ts_delay(a, 20) - 1)' || (curve.formula === 'a' && curve.inputs.a?.field === 'breadth_median_return_20d')))
  const [left, right] = comparable && !stale ? chartCurves.map(curve => curve.values[index]) : []
  const difference = left == null || right == null ? null : left - right

  return <section className="group h-full min-w-0 rounded-card border border-border bg-surface px-3 pb-2 sm:px-4" aria-label={title}>
    <div className="flex min-h-9 items-center gap-1.5">
      <span aria-hidden className="h-3 w-0.5 shrink-0 rounded-full bg-gradient-to-b from-accent to-accent/30" />
      <h2 className={`min-w-0 break-words font-semibold ${panel.size === 'main' ? 'text-[13px]' : 'text-xs'}`}>{title}</h2>
      {titleSource && <HelpTip source={titleSource} description={catalog?.metrics.find(metric => metric.id === titleSource.field)?.description} compact />}
      {onEdit && <button className={`${iconButton} ml-auto shrink-0 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}
        aria-label={`编辑图：${title}`} title={`编辑图：${title}`} onClick={onEdit}><Pencil size={14} /></button>}
    </div>
    <div className="flex flex-wrap gap-1.5 pb-2">
      {curves.map((curve, curveIndex) => {
        const result = stale ? undefined : results.get(curve.id)
        const { value, change } = reading(result?.values ?? [], index)
        const prior = result?.values[index - 20]
        const position = curve.style === 'line' && curve.unit === '分位' && value != null
          ? value < 10 ? '历史很低' : value < 30 ? '历史偏低' : value < 70 ? '历史中间' : value < 90 ? '历史偏高' : '历史很高'
          : null
        const formula = curve.style === 'line' ? curve.formula : curve.clauses.map(clause => `${clause.left} ${clause.op} ${clause.right}`).join('\n')
        return <div key={curve.id} className="relative min-w-0 rounded-card border border-border/60 bg-elevated/35 px-2.5 py-1.5" title={[formula, curve.note].filter(Boolean).join('\n')}>
          {(curves.length > 1 || curve.name !== title) && <div className="flex min-w-0 items-center gap-1.5 break-all text-[11px] text-muted">
            <span className="size-1.5 shrink-0 rounded-full" style={{ background: CURVE_COLORS[curveIndex] }} />{curve.name}
          </div>}
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            {result?.status === 'error'
              ? <span role="alert" className="break-all text-xs text-danger">{result.errors?.map(error => error.message).join('；') ?? result.message ?? '计算失败'}</span>
              : curve.style === 'line' ? <>
                <span className={`font-mono font-semibold leading-tight tabular-nums ${value === null ? 'text-xs text-muted' : panel.size === 'main' ? 'text-2xl' : 'text-lg'}`}>{formatValue(value, curve.unit)}</span>
                {position && <span className="text-[11px] text-muted">{position}</span>}
                {value != null && prior != null && <span className="text-[11px] text-muted">较 20 个交易日前 {formatValue(value - prior, changeUnit(curve.unit))}</span>}
                {result && <details className="w-full text-[11px] text-muted">
                  <summary className="cursor-pointer">读数详情</summary>
                  <div className="flex flex-wrap gap-x-2">
                    {change !== null && <span>较前日 <span className={`font-mono tabular-nums ${pctClass(change)}`}>{change > 0 ? '+' : ''}{formatValue(change, changeUnit(curve.unit))}</span></span>}
                    {result.samples?.[index] != null && <span>有效样本 {result.samples[index]}{result.eligible_samples?.[index] != null && ` / ${result.eligible_samples[index]}`} {result.sample_unit ?? '家'}</span>}
                    {result.counts?.limit_down?.[index] != null && <span>跌停 {result.counts.limit_down[index]} 家</span>}
                    {result.counts?.up?.[index] != null && <span>涨 {result.counts.up[index]} · 平 {result.counts.flat[index]} · 跌 {result.counts.down[index]}</span>}
                    {result.source_dates?.[index] && <span>来源交易日 {result.source_dates[index]}</span>}
                    {!result.source_dates && result.time_basis && <span>{result.time_basis}</span>}
                    {result.history_window && <span>此前有效 {result.history_count?.[index] ?? 0}/{result.history_window} 日 · 不含当日</span>}
                  </div>
                </details>}
                {panel.axis === 'base100' && baseIndex >= 0 && index >= baseIndex && chartCurves[curveIndex].values[index] != null && !stale &&
                  <span className="font-mono text-[11px] tabular-nums text-muted">较起算日 {formatValue(Number(chartCurves[curveIndex].values[index]) - 100, '%')}</span>}
              </> : <span className="text-xs font-semibold">{formatCondition(value)}</span>}
          </div>
          {onExplore && <button className="text-[11px] text-accent" onClick={() => onExplore(curve.id)}>{curve.style === 'line' ? '比较 / 设条件 / 解读' : '查历史 / 解读'}</button>}
          {curve.style === 'condition' && selectedDate >= 0 && result?.clauses && <ul className="space-y-1 text-xs text-secondary">
            {curve.clauses.map((clause, clauseIndex) => {
              const values = result.clauses?.[clauseIndex]
              return <li className="break-all tabular-nums" key={clauseIndex}>
                {clause.label || clause.left} · {formatValue(values?.left[index])} {clause.op} {formatValue(Array.isArray(values?.right) ? values.right[index] : values?.right)} · {formatCondition(values?.result[index])}
              </li>
            })}
          </ul>}
        </div>
      })}
    </div>
    {dates.length > 0 && <Chart dates={dates} curves={chartCurves} panel={panel} baseIndex={baseIndex} unit={unit} group={group} showDates={showDates} onHover={onHover} onLock={onLock} />}
    {difference != null && <p className="px-1 text-xs text-secondary">近 20 日涨跌幅差 · {curves[0].name}减{curves[1].name} {difference > 0 ? '+' : ''}{formatValue(difference, ' 个百分点')}</p>}
    {curves[0]?.note && <p className="pb-1 pt-2 text-xs text-muted">{curves[0].note}</p>}
    {dates.length > 0 && missingBase && <p className="py-1 text-sm text-secondary">可见区间内没有所有数值曲线均为正值的共同起算日。</p>}
    {!dates.length && <p className="py-2 text-sm text-secondary">{pending ? '正在加载读数…' : '区间内暂无数据'}</p>}
  </section>
}

export function PanelTable({ curves, data }: { curves: ObservationSeries[]; data?: ObservationPreview }) {
  const results = new Map(data?.series.map(item => [item.id, item]))
  if (!data?.dates.length) return <p className="py-2 text-sm text-secondary">区间内暂无数据</p>
  return <div className="max-h-[65dvh] overflow-auto rounded-card border border-border bg-surface">
    <table className="w-full border-collapse whitespace-nowrap text-left text-xs tabular-nums">
      <thead className="sticky top-0 bg-elevated text-[11px] text-muted"><tr><th scope="col" className="px-3 py-2">日期</th>{curves.flatMap(curve => [
        <th scope="col" className={`px-3 py-2 ${curve.style === 'line' ? 'text-right' : ''}`} key={curve.id}>{curve.name}{curve.style === 'line' && curve.unit ? `（${curve.unit}）` : ''}</th>,
        ...(curve.style === 'condition' ? curve.clauses.map((clause, index) => <th scope="col" className="px-3 py-2" key={`${curve.id}:${index}`}>{clause.label || `子条件 ${index + 1}`}</th>) : []),
      ])}</tr></thead>
      <tbody>{data.dates.map((date, index) => <tr key={date} className="border-t border-border/60 hover:bg-elevated/50">
        <td className="px-3 py-1.5 font-mono text-secondary">{date}</td>{curves.flatMap(curve => {
          const result = results.get(curve.id)
          return [<td className={`px-3 py-1.5 ${curve.style === 'line' ? 'text-right font-mono' : ''}`} key={curve.id}>{curve.style === 'line' ? formatValue(result?.values[index], curve.unit) : formatCondition(result?.values[index])}</td>,
            ...(curve.style === 'condition' ? curve.clauses.map((clause, position) => {
              const values = result?.clauses?.[position]
              return <td className="px-3 py-1.5 font-mono" key={`${curve.id}:${position}`}>{formatValue(values?.left[index])} {clause.op} {formatValue(Array.isArray(values?.right) ? values.right[index] : values?.right)} · {formatCondition(values?.result[index])}</td>
            }) : [])]
        })}
      </tr>)}</tbody>
    </table>
  </div>
}
