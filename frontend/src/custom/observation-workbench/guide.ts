export type MetricGuide = { meaning: string; high?: string; low?: string; reference?: { value: number; label: string } }

export const METRIC_GUIDES: Record<string, MetricGuide> = {
  breadth_return_p10: { meaning: '约一成有效成交股票的涨跌幅低于此值。' },
  breadth_return_p90: { meaning: '约一成有效成交股票的涨跌幅高于此值。' },
  breadth_amount: { meaning: '沪深 A 股当日成交额合计，金额缺失时无法判断放量或缩量。' },
  breadth_relative_amount: { meaning: '当日成交额相对于此前 20 日典型水平的倍数。1 倍表示等于此前中位数。' },
  breadth_up_count: { meaning: '有效成交样本中的上涨家数。' },
  breadth_flat_count: { meaning: '有效成交样本中的平盘家数。' },
  breadth_down_count: { meaning: '有效成交样本中的下跌家数。' },
  breadth_up_volume: { meaning: '上涨组的成交量合计。' },
  breadth_down_volume: { meaning: '下跌组的成交量合计。' },
  breadth_up_pct: {
    meaning: '当天上涨的股票占比。指数涨、上涨的股票却少，就别把指数涨当成普涨。',
    high: '高于 50%：多数股票在涨，行情铺得开。',
    low: '低于 50%：上涨没过半，指数红盘也可能只靠少数权重股。',
    reference: { value: 50, label: '50% · 半数样本上涨' },
  },
  breadth_median_return_pct: {
    meaning: '看处在涨跌幅队列中间的位置，更接近普通个股的表现。',
    high: '大于 0：至少半数样本上涨。',
    low: '小于 0：多数个股在跌。指数涨、中位数为负，说明涨的是少数股票。',
    reference: { value: 0, label: '0% · 中位数持平' },
  },
  breadth_limit_down_pct: {
    meaning: '在能判定跌停的成交股中，收盘跌停的比例。',
    high: '升高：极端下跌在扩散，恐慌在蔓延。',
    low: '接近 0：没有明显的踩踏。比例上升不等于一定卖不掉。',
    reference: { value: 0, label: '0% · 样本内无收盘跌停' },
  },
  breadth_ad_line: {
    meaning: '把每天“上涨家数减下跌家数”一天天累加，看涨势是否有个股参与。数据断档后重新累计，只看走向，不看绝对值。',
    high: '向上：上涨的股票持续多于下跌的。',
    low: '向下：即使指数在涨，涨势也没有在个股中铺开，是背离信号。',
  },
  breadth_net_advances_20d: {
    meaning: '近 20 个交易日，上涨家数减下跌家数之和。把一个月放在一起看，不被单日行情带偏。',
    high: '大于 0：这一个月里上涨的覆盖面更广。',
    low: '小于 0：这一个月里下跌更普遍。',
    reference: { value: 0, label: '0 · 涨跌家次相抵' },
  },
  breadth_net_advances_norm20_pct: {
    meaning: '20 日净腾落除以样本数，换成百分比。样本数变了也能比较，两段行情哪次跌得更广，用它比直接数家数更合适。',
    high: '大于 0：近一个月上涨更普遍。',
    low: '小于 0：近一个月下跌更普遍，越低越广。',
    reference: { value: 0, label: '0% · 涨跌家次相抵' },
  },
  breadth_trin: {
    meaning: '看哪一边的个股平均成交更活跃。等于 1 只表示两组平均成交量相同。',
    high: '大于 1：下跌股更活跃。若下跌家数也多，就是跌得广、成交也活跃。',
    low: '小于 1：上涨股更活跃。上涨家数少时，不代表普涨。',
    reference: { value: 1, label: '1.00 · 两组量能相当' },
  },
  breadth_above_ma20_pct: {
    meaning: '收盘价站在自己 20 日均线之上的股票占比，衡量多数股票是否收复了近一个月的平均价格。',
    high: '高：多数股票处在近一个月的平均价之上，趋势偏强。',
    low: '低：今天即使涨的股票多，多数股票仍没收复近一个月的平均价。',
  },
  breadth_top20_amount_pct: {
    meaning: '成交额前 20 只股票占沪深 A 股成交额的比例，看交易是否集中。',
    high: '越高：交易越挤在少数股票里，热闹不代表全市场都热。',
    low: '越低：成交分散，参与面更广。',
  },
}
