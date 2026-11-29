import type { ObservationClause, ObservationSource } from '@/lib/api'
import { RECIPES } from './recipes'

export const FORMULA_TEMPLATES = [
  ...RECIPES.map(recipe => ({ name: recipe.period === undefined ? recipe.label : `${recipe.period} 日${recipe.label}`,
    formula: recipe.build, inputs: recipe.inputs, unit: recipe.unit })),
  { name: '过去 60 日 90 分位（不含当日）', formula: (first: string) => `ts_delay(ts_quantile(${first}, 60, 0.9), 1)`,
    inputs: 1, unit: (unit: string) => unit },
]

const width: ObservationSource = { kind: 'market', field: 'breadth_above_ma20_pct' }
const net: ObservationSource = { kind: 'market', field: 'breadth_net_advances_norm20_pct' }
const close: ObservationSource = { kind: 'index', field: 'close', symbol: '000685.SH' }
const benchmark: ObservationSource = { kind: 'index', field: 'close', symbol: '000300.SH' }
const panic = '(w <= 15) and (n <= -10)'
export const CONDITION_TEMPLATES: { name: string; note: string; inputs: Record<string, ObservationSource>; clauses: ObservationClause[] }[] = [
  { name: '全市场恐慌', note: '阈值未经检验，仅供参考。部分缺值时，已知不成立的子条件仍可判定整体不成立。', inputs: { w: width, n: net }, clauses: [
    { label: '站上 20 日线比例低', left: 'w', op: '<=', right: 15 }, { label: '净腾落偏弱', left: 'n', op: '<=', right: -10 },
  ] },
  { name: '指数高位、宽度弱', note: '阈值未经检验，仅供参考。高点窗口缺值时，宽度不满足仍可判定整体不成立。', inputs: { c: close, n: net }, clauses: [
    { label: '接近 60 日高点', left: 'c / ts_max(c, 60)', op: '>=', right: 0.98 }, { label: '净腾落偏弱', left: 'n', op: '<', right: -5 },
  ] },
  { name: '指数趋势转弱', note: '阈值未经检验，仅供参考。相对强弱用窗口两端读数，均线比较以零为界，当天无宽度样本也可计算。', inputs: { c: close, b: benchmark }, clauses: [
    { label: '当日低于均线', left: 'c - ts_mean(c, 20)', op: '<', right: 0 },
    { label: '前日低于均线', left: 'ts_delay(c - ts_mean(c, 20), 1)', op: '<', right: 0 },
    { label: '相对强弱为负', left: '100 * ((c / b) / ts_delay(c / b, 20) - 1)', op: '<', right: 0 },
  ] },
  { name: '恐慌后修复', note: '阈值未经检验，仅供参考。部分缺值时仍可由不成立的子条件判定整体不成立，均线比较以零为界。', inputs: { w: width, n: net, c: close }, clauses: [
    { label: '当日脱离恐慌', left: panic, op: '==', right: 0 },
    { label: '此前十日出现恐慌', left: `ts_max(ts_delay(${panic}, 1), 10)`, op: '==', right: 1 },
    { label: '宽度较五日前回升', left: 'ts_delta(w, 5)', op: '>=', right: 5 },
    { label: '当日站上十日均线', left: 'c - ts_mean(c, 10)', op: '>', right: 0 },
    { label: '前日站上十日均线', left: 'ts_delay(c - ts_mean(c, 10), 1)', op: '>', right: 0 },
  ] },
]
