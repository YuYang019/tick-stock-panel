import type { ObservationPanel, ObservationSeries, ObservationSource, ObservationView } from '@/lib/api'
import { CONDITION_TEMPLATES } from './templates'

export const priorRank = (name: string, days: number) => `100 * (ts_rank(${name}, ${days + 1}) - 1) / ${days}`
const market = (field: string): ObservationSource => ({ kind: 'market', field })
export const reference = (field: string): ObservationSource => ({ kind: 'series', field })
const index = (symbol: string): ObservationSource => ({ kind: 'index', symbol, field: 'close' })
export function line(id: string, name: string, inputs: Record<string, ObservationSource>, formula = 'a', unit = '%'): ObservationSeries {
  return { id, name, inputs, style: 'line', formula, unit }
}
export const card = (id: string, title: string, ...series: string[]): ObservationPanel => ({ id, title, series, axis: 'raw', size: 'aux', references: [] })

const width = line('width', '站上 20 日均线的股票占比', { a: market('breadth_above_ma20_pct') })
const low = line('lower', '下尾涨跌幅 P10', { a: market('breadth_return_p10') })
const limit = line('limit', '收盘跌停占比', { a: market('breadth_limit_down_pct') })
const rule = (position: number): ObservationSeries => {
  const { inputs, clauses, name, note } = CONDITION_TEMPLATES[position]
  const bound = position === 1 || position === 2 ? { ...inputs, c: reference('chip') }
    : position === 3 ? { ...inputs, c: index('000300.SH') } : inputs
  return { id: `rule-${position}`, name: position === 3 ? '恐慌后沪深 300 修复' : name, note, inputs: bound, clauses, style: 'condition', match: 'all' }
}

export const HEALTH: ObservationView = {
  days: 120,
  series: [line('index-return', '沪深 300 日涨跌幅', { a: index('000300.SH') }, '100 * (a / ts_delay(a, 1) - 1)'),
    low, line('middle', '个股涨跌幅中位数', { a: market('breadth_median_return_pct') }),
    line('upper', '上尾涨跌幅 P90', { a: market('breadth_return_p90') }), width,
    line('up', '上涨占比', { a: market('breadth_up_pct') }), limit,
    line('activity', '相对成交额', { a: market('breadth_relative_amount') }, 'a', '倍'),
    line('concentration', '成交额前 20 名占比', { a: market('breadth_top20_amount_pct') })],
  panels: [{ ...card('distribution', '指数和多数股票是否同向？', 'lower', 'middle', 'upper', 'index-return'), size: 'main' },
    card('participation', '上涨是否扩散到了中期趋势？', 'up', 'width'), card('extremes', '多少股票收盘跌停？', 'limit'),
    { ...card('turnover', '成交比平时活跃吗？', 'activity'), references: [{ value: 1, label: '近期典型水平' }] },
    card('concentrated', '成交集中在哪里？', 'concentration')],
}

export const MARKET_OVERVIEW: ObservationView = {
  days: 250,
  series: [
    line('median-20', '个股近 20 日涨跌幅中位数', { a: market('breadth_median_return_20d') }),
    line('index-20', '沪深 300 近 20 日涨跌幅', { a: index('000300.SH') }, '100 * (a / ts_delay(a, 20) - 1)'),
    width, limit, line('activity', '相对成交额', { a: market('breadth_relative_amount') }, 'a', '倍'),
  ],
  panels: [
    { ...card('market-return', '多数股票跟得上沪深 300 吗？', 'median-20', 'index-20'), group: '市场表现', size: 'main' },
    { ...card('market-width', '上涨扩散到更多股票了吗？', 'width'), group: '市场表现' },
    { ...card('market-activity', '成交比近期活跃吗？', 'activity'), group: '交易与风险', references: [{ value: 1, label: '此前 20 日中位数' }] },
    { ...card('market-risk', '收盘跌停占比怎么变？', 'limit'), group: '交易与风险' },
  ],
}

export const PRESETS: Record<string, ObservationView> = {
  市场全景: MARKET_OVERVIEW,
  资金观察: { days: 250, series: [
    line('funding-flow', '20 日融资净买入', { a: market('margin_net') }, 'ts_sum(a, 20)', '亿元'),
    line('funding-etf', '沪深 300 ETF 近 5 日份额变化', { a: market('etf300_share_change') }),
    line('funding-rate', '一周 Shibor', { a: market('shibor_1w') }),
  ], panels: [
    { ...card('funding-flow', '近一个月融资净买入多少？', 'funding-flow'), group: '融资与 ETF', size: 'main' },
    { ...card('funding-etf', '沪深 300 ETF 份额怎么变？', 'funding-etf'), group: '融资与 ETF' },
    { ...card('funding-rate', '银行间短期利率怎么变？', 'funding-rate'), group: '资金价格' },
  ] },
  估值与风格: { days: 250, series: [
    line('style-pe', '沪深 300 市盈率近 250 日分位', { a: market('hs300_pe') }, priorRank('a', 250), '分位'),
    line('style-pb', '沪深 300 市净率近 250 日分位', { a: market('hs300_pb') }, priorRank('a', 250), '分位'),
    line('style-small', '中证 1000 近 20 日涨跌幅', { a: index('000852.SH') }, '100 * (a / ts_delay(a, 20) - 1)'),
    line('style-large', '沪深 300 近 20 日涨跌幅', { a: index('000300.SH') }, '100 * (a / ts_delay(a, 20) - 1)'),
  ], panels: [
    { ...card('style-valuation', '当前估值在历史的什么位置？', 'style-pe', 'style-pb'), group: '估值' },
    { ...card('style-size', '小盘和大盘近一个月表现如何？', 'style-small', 'style-large'), group: '大小盘风格' },
  ] },
  市场体检: HEALTH,
  成交与情绪: { days: 250, series: [
    line('amount', '沪深 A 股成交额', { a: market('breadth_amount') }, 'a / 100000000', '亿元'),
    line('amount-rank', '成交额近 120 日分位', { a: market('breadth_amount_rank120') }, 'a', '分位'),
    line('up-count', '上涨家数', { a: market('breadth_up_count') }, 'a', '家'),
    line('down-count', '下跌家数', { a: market('breadth_down_count') }, 'a', '家'),
    line('limit-up-count', '收盘涨停家数', { a: market('breadth_limit_up_count') }, 'a', '家'),
    line('limit-down-count', '收盘跌停家数', { a: market('breadth_limit_down_count') }, 'a', '家'),
  ], panels: [{ ...card('amount', '市场成交额', 'amount'), size: 'main' },
    { ...card('amount-rank', '成交额比过去半年高还是低？', 'amount-rank'), references: [{ value: 50, label: '历史中间水平' }] },
    card('advances', '上涨与下跌家数', 'up-count', 'down-count'),
    card('limits', '收盘涨停与跌停家数', 'limit-up-count', 'limit-down-count')] },
  估值观察: { days: 250, series: [
    line('pe', '沪深300滚动市盈率', { a: market('hs300_pe') }, 'a', '倍'),
    line('pb', '沪深300市净率', { a: market('hs300_pb') }, 'a', '倍'),
    line('pe-rank', '市盈率近 120 日分位', { a: reference('pe') }, priorRank('a', 120), '分位'),
    line('pb-rank', '市净率近 120 日分位', { a: reference('pb') }, priorRank('a', 120), '分位'),
  ], panels: [card('pe', '市盈率', 'pe'), card('pb', '市净率', 'pb'), card('valuation-rank', '当前估值在历史上的位置', 'pe-rank', 'pb-rank')] },
  波动与资金价格: { days: 120, series: [line('realized-vol', '沪深300近20日实现波动率（年化）', { a: index('000300.SH') },
    '100 * sqrt(252) * ts_std(log(a / ts_delay(a, 1)), 20)'),
    line('size-return', '中证1000相对沪深300近20日收益', { a: index('000852.SH'), b: index('000300.SH') },
      '100 * ((a / b) / ts_delay(a / b, 20) - 1)'),
    line('short-rate', '一周 Shibor', { a: market('shibor_1w') }), line('term-rate', '三个月 Shibor', { a: market('shibor_3m') }),
    { ...line('if-basis', 'IF 下季末基差率', { a: market('if_next_quarter_close'), b: index('000300.SH') }, '100 * (a / ts_delay(b, 1) - 1)'),
      note: '期货和沪深300均取前一交易日收盘；正值升水，负值贴水。换约首日断开，期限变化会影响比较。' },
    line('days-left', 'IF 距最后交易日', { a: market('if_days_left') }, 'a', '天'),
    line('cb-premium', '成交转债转股溢价率中位数', { a: market('cb_premium_median') })],
    panels: [card('volatility', '指数过去一个月实际波动了多少？', 'realized-vol'),
      card('style-return', '小盘股最近跑赢大盘股了吗？', 'size-return'), card('funding-rates', '银行间短期资金报价怎么变？', 'short-rate', 'term-rate'),
      card('basis', '股指期货较同日现货升水还是贴水？', 'if-basis'), card('maturity', '当前比较的合约还有多长时间到期？', 'days-left'),
      card('convertible', '转债价格比转股价值高多少？', 'cb-premium')] },
  资金与风险: { days: 120, series: [line('turnover-ratio', '相对成交额', { a: market('breadth_relative_amount') }, 'a', '倍'),
    line('margin-flow', '近 5 日融资净买入', { a: market('margin_net_5d') }, 'a', '亿元'),
    line('share-change', '沪深300 ETF 近 5 日份额变化', { a: market('etf300_share_change') }),
    line('failed-limits', '非 ST 炸板率', { a: market('failed_limit_pct') })], panels: [
      { ...card('volume', '成交比平时活跃吗？', 'turnover-ratio'), references: [{ value: 1, label: '此前 20 日典型水平' }] },
      card('leverage', '杠杆资金是在加仓还是还钱？', 'margin-flow'), card('shares', '沪深300 ETF 的份额在增加吗？', 'share-change'),
      card('risk', '触及涨停的股票，有多少没封住？', 'failed-limits')] },
  高位风险: { days: 250, series: [line('chip', '科创芯片收盘点位', { a: index('000685.SH') }, 'a', '点'), rule(1), rule(2)],
    panels: [{ ...card('top', '指数高位与市场宽度', 'chip', 'rule-1', 'rule-2'), size: 'main' }] },
  恐慌与修复: { days: 250, series: [width, low, limit, rule(0), rule(3),
    line('width-stress', '趋势覆盖压力', { a: reference('width') }, `100 - (${priorRank('a', 120)})`, '分位'),
    line('tail-stress', '下尾压力', { a: reference('lower') }, `100 - (${priorRank('a', 120)})`, '分位'),
    line('limit-stress', '跌停压力', { a: reference('limit') }, priorRank('a', 120), '分位'),
    line('pressure', '市场压力分', { w: reference('width-stress'), p: reference('tail-stress'), d: reference('limit-stress') },
      '(50 * w + 25 * p + 25 * d) / 100', '分')],
    panels: [{ ...card('pressure-chart', '市场压力与修复条件', 'pressure', 'rule-0', 'rule-3'), size: 'main' },
      card('trend', '趋势覆盖面', 'width'), card('tail', '弱势股跌幅', 'lower'), card('limits', '收盘跌停占比', 'limit')] },
  空白看板: { days: 120, series: [], panels: [] },
}
