import type { ObservationCatalog, ObservationPanel, ObservationPreview, ObservationPreviewRequest, ObservationSeries, ObservationSource, ObservationView } from '@/lib/api'
import { METRIC_GUIDES } from './guide'

const breadthAboveMa20Label = '站上 20 日线比例'
const defaults = [
  { field: 'breadth_up_pct', name: '上涨占比', unit: '%' },
  { field: 'breadth_above_ma20_pct', name: breadthAboveMa20Label, unit: '%' },
  { field: 'breadth_median_return_pct', name: '个股涨跌幅中位数', unit: '%' },
]
export const DEFAULT_VIEW: ObservationView = {
  days: 120,
  series: defaults.map(({ field, name, unit }) => ({ id: field, name, unit, style: 'line', inputs: { a: { kind: 'market', field } }, formula: 'a' })),
  panels: defaults.map(({ field }, index) => ({ id: `panel-${field}`, title: '', size: index === 0 ? 'main' : 'aux', axis: 'raw',
    series: [field], references: METRIC_GUIDES[field].reference ? [METRIC_GUIDES[field].reference] : [] })),
}
export const RANGE_DAYS = [60, 120, 250, 500] as const
export const COMPARISONS = ['<', '<=', '>', '>=', '==', '!='] as const
export const INPUT_NAME = /^[a-z][a-z0-9_]{0,15}$/
const identifier = /^[A-Za-z0-9_-]{1,64}$/
const operators = new Set(['and', 'or', 'not', 'industry', 'group_rank', 'group_mean', 'group_zscore', 'rank', 'zscore', 'winsorize',
  'ts_mean', 'ts_std', 'ts_sum', 'ts_max', 'ts_min', 'ts_delay', 'ts_delta', 'ts_rank', 'ts_zscore', 'ts_corr', 'ts_cov', 'ts_quantile',
  'decay_linear', 'power', 'clamp', 'if_else', 'min', 'max', 'log', 'abs', 'sign', 'sqrt'])
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && [...value].length <= limit
const isId = (value: unknown): value is string => typeof value === 'string' && identifier.test(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const validName = (name: string) => INPUT_NAME.test(name) && !operators.has(name)
export const newId = () => Array.from(crypto.getRandomValues(new Uint32Array(3)), part => part.toString(16).padStart(8, '0')).join('')
export const formatValue = (value: number | null | undefined, unit = '') => finite(value)
  ? `${value.toLocaleString('zh-CN', Math.abs(value) >= 1 || value === 0 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 })}${unit}` : '暂无读数'
/** 日变化的单位：百分比的差是百分点，倍数的差不是倍数。 */
export const changeUnit = (unit: string) => unit === '%' ? ' 百分点' : unit === '倍' ? '' : unit
export const formatCondition = (value: number | null | undefined) => value === 1 ? '成立' : value === 0 ? '不成立' : '无法判定'
export type SeriesResult = ObservationPreview['series'][number]

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return finite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

function validSource(value: unknown): value is ObservationSource {
  if (!record(value) || typeof value.field !== 'string') return false
  if (value.kind === 'series') return isId(value.field) && !('symbol' in value)
  if (value.kind === 'market') return /^[a-z][a-z0-9_]{0,63}$/.test(value.field) && !('symbol' in value) && !('benchmark' in value)
  if (value.field !== 'close' || typeof value.symbol !== 'string' || 'benchmark' in value) return false
  if (value.kind === 'index') return /^[A-Z0-9]{1,16}\.[A-Z]{2,8}$/.test(value.symbol)
  return (value.kind === 'stock' || value.kind === 'etf') && /^\d{6}\.(SH|SZ|BJ)$/.test(value.symbol)
}

export function validCurve(curve: unknown): curve is ObservationSeries {
  if (!record(curve) || !isId(curve.id) || !text(curve.name, 40) || !curve.name.trim() ||
      (curve.note !== undefined && !text(curve.note, 200)) || !record(curve.inputs)) return false
  const inputs = Object.entries(curve.inputs)
  if (inputs.length < 1 || inputs.length > 6 || !inputs.every(([name, source]) => validName(name) && validSource(source))) return false
  if (curve.style === 'line') return text(curve.formula, 400) && text(curve.unit, 8) && !('match' in curve) && !('clauses' in curve)
  return curve.style === 'condition' && (curve.match === 'all' || curve.match === 'any') &&
    !('unit' in curve) && !('formula' in curve) && Array.isArray(curve.clauses) && curve.clauses.length >= 1 && curve.clauses.length <= 6 &&
    curve.clauses.every(clause => record(clause) && text(clause.label, 24) && text(clause.left, 400) &&
      COMPARISONS.some(op => op === clause.op) && (finite(clause.right) || text(clause.right, 400)))
}

function validPanel(panel: unknown): panel is ObservationPanel {
  return record(panel) && isId(panel.id) && typeof panel.title === 'string' && (panel.group === undefined || text(panel.group, 24)) && ['main', 'aux'].includes(String(panel.size)) &&
    ['raw', 'base100'].includes(String(panel.axis)) && Array.isArray(panel.series) && panel.series.length >= 1 && panel.series.length <= 6 &&
    panel.series.every(isId) && Array.isArray(panel.references) && panel.references.length <= 3 &&
    panel.references.every(ref => record(ref) && finite(ref.value) && typeof ref.label === 'string')
}

export function panelError(panel: ObservationPanel, curves: ObservationSeries[]) {
  if (!curves.length || curves.length > 6) return '每张图须有 1 至 6 条曲线。'
  if (curves.filter(curve => curve.style === 'condition').length > 2) return '每张图最多有 2 条条件曲线。'
  const units = new Set(curves.flatMap(curve => curve.style === 'line' ? [curve.unit] : []))
  if (panel.axis === 'raw' && units.size > 1) return '请改为定基 100，或把这条曲线移到新图。'
  if (!panel.references.every(ref => finite(ref.value))) return '参考线需要有效数值。'
}

export function panelCurves(view: ObservationView, panel: ObservationPanel) {
  return panel.series.flatMap(id => { const curve = view.series.find(item => item.id === id); return curve ? [curve] : [] })
}

export function dependencies(series: ObservationSeries[], ids: string[]) {
  const needed = new Set<string>()
  const visit = (id: string) => {
    if (needed.has(id)) return
    needed.add(id)
    const curve = series.find(item => item.id === id)
    for (const source of Object.values(curve?.inputs ?? {})) if (source.kind === 'series') visit(source.field)
  }
  ids.forEach(visit)
  return series.filter(item => needed.has(item.id))
}

export function readDraft(draft: unknown): ObservationView {
  if (!record(draft) || draft.version !== 3 || !record(draft.view)) return DEFAULT_VIEW
  const { days, start, end, series, panels } = draft.view
  if (!RANGE_DAYS.some(option => option === days) || (start !== undefined && !validDate(start)) ||
      (end !== undefined && !validDate(end)) || (typeof start === 'string' && typeof end === 'string' && start > end) ||
      !Array.isArray(series) || series.length > 12 || !series.every(validCurve) ||
      !Array.isArray(panels) || panels.length > 6 || !panels.every(validPanel)) return DEFAULT_VIEW
  const memberships = panels.flatMap(panel => panel.series)
  const ids = new Set(series.map(curve => curve.id))
  if (ids.size !== series.length || new Set(panels.map(panel => panel.id)).size !== panels.length ||
      !memberships.every(id => ids.has(id))) return DEFAULT_VIEW
  const view = { days, start, end, series, panels, studies: draft.view.studies } as ObservationView
  if (view.studies !== undefined && (!Array.isArray(view.studies) || view.studies.length > 12 || !view.studies.every(study =>
    record(study) && series.some(item => item.id === study.condition && item.style === 'condition') && typeof study.symbol === 'string' && /^[A-Z0-9]{1,16}\.[A-Z]{2,8}$/.test(study.symbol) && Number.isInteger(study.horizon) && study.horizon >= 1 && study.horizon <= 120))) return DEFAULT_VIEW
  if (series.some(curve => Object.values(curve.inputs).some(source => source.kind === 'series' &&
    (!series.some(item => item.id === source.field && item.style === 'line') || dependencies(series, [source.field]).some(item => item.id === curve.id))))) return DEFAULT_VIEW
  return panels.some(panel => panelError(panel, panelCurves(view, panel))) ? DEFAULT_VIEW : view
}

export function previewRequest({ days, start, end, series }: ObservationPreviewRequest): ObservationPreviewRequest {
  return { days, start, end, series }
}

export function commonBaseIndex(values: (number | null)[][], count: number) {
  if (!values.length) return -1
  for (let index = 0; index < count; index++) {
    if (values.every(series => finite(series[index]) && Number(series[index]) > 0)) return index
  }
  return -1
}

export function reading(values: (number | null)[], index: number) {
  const value = values[index]
  if (!finite(value)) return { value: null, change: null, percentile: null }
  const previous = values[index - 1]
  const valid = values.filter(finite)
  return { value, change: finite(previous) ? value - previous : null,
    percentile: valid.length < 20 ? null : 100 * valid.filter(item => item <= value).length / valid.length }
}

export function metricLabel(id: string, label: string) {
  return id === 'breadth_above_ma20_pct' ? breadthAboveMa20Label : label
}

export function sourceLabel(source: ObservationSource, catalog?: ObservationCatalog) {
  if (source.kind === 'series') return `看板指标 · ${source.field}`
  if (source.kind === 'market') return metricLabel(source.field, catalog?.metrics.find(metric => metric.id === source.field)?.label ?? source.field)
  const name = catalog?.indices.find(item => item.symbol === source.symbol)?.name ?? source.symbol
  return `${name} · ${source.kind === 'index' ? '收盘点位' : '前复权收盘价'}`
}

export function sourceTitle(source: ObservationSource, catalog?: ObservationCatalog) {
  return source.kind === 'market' ? `全市场 · ${sourceLabel(source, catalog)}` : sourceLabel(source, catalog)
}

export function sourceUnit(source: ObservationSource | undefined, catalog?: ObservationCatalog) {
  if (!source) return ''
  if (source.kind === 'series') return ''
  if (source.kind === 'market') return catalog?.metrics.find(metric => metric.id === source.field)?.unit ?? ''
  return source.kind === 'index' ? '点' : '元'
}
