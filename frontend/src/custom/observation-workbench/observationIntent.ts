import type { ObservationCatalog, ObservationPanel, ObservationSeries, ObservationSource, ObservationView } from '@/lib/api'
import { sourceLabel, sourceUnit } from './model'

export const intents = [
  { id: 'trend', label: '看走势', description: '最近往哪变？' },
  { id: 'position', label: '看位置', description: '和自己的历史比，现在高还是低？' },
  { id: 'comparison', label: '做比较', description: '两项各自怎么变化？' },
  { id: 'pattern', label: '查规律', description: '某个现象出现后，大盘通常怎样？' },
] as const
export type Intent = typeof intents[number]['id']

type Settings = {
  intent: Intent
  sources: ObservationSource[]
  condition: 'low' | 'high'
  symbol: string
  horizon: number
  ids: readonly string[]
  definitions?: ObservationSeries[]
  historyDays?: 250 | 750 | 1250
}
type Observation = {
  panel: ObservationPanel
  series: ObservationSeries[]
  study?: NonNullable<ObservationView['studies']>[number]
  explanation: string
}
const noisy = new Set(['breadth_up_pct', 'breadth_median_return_pct', 'breadth_return_p10', 'breadth_return_p90', 'breadth_limit_down_pct', 'failed_limit_pct'])
const price = (source: ObservationSource) => ['index', 'stock', 'etf'].includes(source.kind)
export const rankFormula = (input: string, days = 250) => `100 * (ts_rank(${input}, ${days + 1}) - 1) / ${days}`
const returnFormula = '100 * (a / ts_delay(a, 20) - 1)'

export function compileObservation({ intent, sources, condition, symbol, horizon, ids, definitions = [], historyDays = 250 }: Settings, catalog?: ObservationCatalog): Observation | null {
  const [first, second] = sources
  if (!first || (intent === 'comparison' && !second)) return null
  const selected = intent === 'comparison' ? [first, second] : [first]
  const defined = (source: ObservationSource) => {
    const item = source.kind === 'series' ? definitions.find(item => item.id === source.field) : undefined
    return item?.style === 'line' ? item : undefined
  }
  if (selected.some(source => source.kind === 'series' && !defined(source))) return null
  const label = (source: ObservationSource) => defined(source)?.name ?? sourceLabel(source, catalog).split(' · ')[0]
  const sameMetric = second && first.kind === second.kind && first.field === second.field &&
    ('symbol' in first ? first.symbol : undefined) === ('symbol' in second ? second.symbol : undefined)
  if (intent === 'comparison' && sameMetric) return null
  if (intent === 'pattern' && !symbol) return null

  const returnSources = selected.every(source => price(source) ||
    (source.kind === 'market' && source.field === 'breadth_median_return_20d'))
  const compareReturns = intent === 'comparison' && returnSources
  const inputFormula = (source: ObservationSource) => price(source) ? returnFormula
    : source.kind === 'market' && source.field === 'margin_net' ? 'ts_sum(a, 20)' : 'a'
  const inputLabel = (source: ObservationSource) => price(source) ? '20 日涨跌'
    : source.kind === 'market' && source.field === 'margin_net' ? '20 日累计净买入' : '原值'
  const rankInputs = inputLabel(first)
  if (intent !== 'trend' && !compareReturns && selected.some(source => source.kind === 'market' && source.field === 'breadth_median_return_since_start')) return null
  let explanation = ''
  const series: ObservationSeries[] = selected.map((source, index) => {
    let formula = 'a'
    let unit = defined(source)?.unit ?? sourceUnit(source, catalog)
    if (intent === 'trend') {
      if (price(source)) {
        formula = returnFormula; unit = '%'; explanation = '看相对 20 个交易日前的滚动涨跌幅，便于分辨几周尺度的走势。'
      } else if (source.field === 'margin_net') {
        formula = 'ts_sum(a, 20)'; explanation = '融资净买入是每日流量，按最近 20 个交易日加总。'
      } else if (noisy.has(source.field)) {
        formula = 'ts_mean(a, 20)'; explanation = '显示包含当日的过去 20 日均值，减少单日波动。'
      } else {
        explanation = '用原值保持指标的单位和口径；缺失不补零。'
      }
    } else if (compareReturns) {
      formula = price(source) ? returnFormula : 'a'; unit = '%'; explanation = '两项使用相同的 20 个交易日窗口，以百分比比较涨跌幅。'
    } else {
      const input = inputFormula(source)
      formula = rankFormula(input === returnFormula ? `(${input})` : input, historyDays); unit = '分位'
      explanation = `将${inputLabel(source)}与此前 ${historyDays} 个交易日比较。样本不足留空。`
    }
    return { id: ids[index], style: 'line', name: label(source).slice(0, 40), inputs: { a: source }, formula, unit }
  })
  if (intent === 'comparison' && !compareReturns) explanation = `比较各自此前 ${historyDays} 个交易日的历史位置。${selected.map(source => `${label(source)}用${inputLabel(source)}`).join('，')}。`
  let study: Observation['study']
  if (intent === 'pattern') {
    const trigger = ids[1]
    series.push({ id: trigger, style: 'condition', name: condition === 'low' ? '进入历史低位' : '进入历史高位', match: 'all',
      inputs: { a: { kind: 'series', field: series[0].id } },
      clauses: [{ label: '历史位置', left: 'a', op: condition === 'low' ? '<=' : '>=', right: condition === 'low' ? 10 : 90 }] })
    study = { condition: trigger, symbol, horizon }
    explanation = `用${rankInputs}的历史分位。只统计首次进入条件、窗口已完成且不重叠的事件。后续涨跌是历史统计，不是交易回测。`
  }
  const title = intent === 'comparison' ? `${label(first)}和${label(second)}怎么走？` : `${label(first)}${{ trend: '最近怎么变？', position: '处在历史什么位置？', pattern: '进入极端位置后会怎样？' }[intent]}`
  const rankAxis = series.some(item => item.style === 'line' && item.unit === '分位')
  series[0] = { ...series[0], note: explanation.slice(0, 200) }
  return { series, study, explanation, panel: { id: ids[2], title: title.slice(0, 80), size: 'aux', axis: 'raw', series: series.map(item => item.id),
    references: rankAxis ? [{ value: 10, label: '历史低位' }, { value: 90, label: '历史高位' }] : [] } }
}
