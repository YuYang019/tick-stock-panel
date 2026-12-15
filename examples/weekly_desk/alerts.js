// The server owns eligibility and the four-week lookback. Keep warnings out of
// the formal pools and never interpret a missing comparison as a new alert.
function weeklyAlert(s, r) {
  return (
    s.planReady &&
    Number.isSafeInteger(s.settings?.alert_weeks) &&
    r.alert === true &&
    !r.trend_rank &&
    !r.reversal_rank &&
    !r.plan_trend &&
    [r.alert_rps, r.alert_return, r.vol, r.close, r.m10, r.h4].every(Number.isFinite)
  )
}

function alertLabel(r) {
  const { tag } = weeklyUI
  return r.alert_fresh === true
    ? tag('新出现', 'teal')
    : r.alert_fresh === false
      ? tag('再次出现')
      : tag('历史不足', 'amber')
}

function alertRules(weeks) {
  return `在当周已上市的非 ST 股票中，排除进入趋势、收复池或满足自定义趋势条件的标的。近 ${weeks} 周涨幅的市场百分位（RPS）至少为 90，周收盘同时高于十周线和此前四周的盘中最高价，周内日均成交量达到此前十周均值的 1.5 倍。此前四周未触发相同预警的标为“新出现”。`
}

function alertIntro(weeks) {
  const { ic } = weeklyUI
  return `<div class="hint gap mb">
    <div class="flex wrap">
      <strong class="purple">${ic('bolt')} ${weeks} 周放量突破</strong>
      <span>仅供提前研究，本周未进入趋势或收复池，不占精选名额。</span>
    </div>
    <details class="mt6"><summary>预警规则</summary>${alertRules(weeks)}</details>
  </div>`
}

function alertIndustry(ui, keys, st) {
  const names = [...new Set(keys.map((k) => st(k).l1_name).filter((n) => typeof n === 'string' && n))].sort(
    (a, b) => a.localeCompare(b, 'zh-CN')
  )
  return `<select class="select" id="industry" aria-label="筛选申万一级行业"><option value="">全部行业</option>${names
    .map((n) => '<option ' + (n === ui.industry ? 'selected' : '') + '>' + esc(n) + '</option>')
    .join('')}</select>`
}

function alertTable(weeks, keys, st, titleCell, mini, star) {
  const { num, ret, pct, ratio, table, bar } = weeklyUI
  return table(
    [
      '标的 / 行业 / 概念',
      weeks + ' 周 RPS',
      '近 18 周',
      weeks + ' 周涨幅',
      '周量比',
      '周收盘',
      '前四周高点',
      '距十周线',
      '13 周涨幅',
      '预警状态',
      ''
    ],
    keys
      .map((k) => {
        const r = st(k)
        return `<tr tabindex="0" data-a="stk:${k}">${titleCell(k)}
        <td><b class="purple">${num(r.alert_rps, 1)}</b>${bar((r.alert_rps - 90) / 10, 'var(--violet)')}</td>
        <td><span class="tiny">${mini(k)}</span></td>
        <td>${ret(r.alert_return)}</td><td>${num(r.vol)}×</td>
        <td>${num(r.close)}</td><td>${num(r.h4)}</td><td>${pct(ratio(r.close, r.m10))}</td>
        <td>${ret(r.r13)}</td><td>${alertLabel(r)}</td><td>${star(k)}</td></tr>`
      })
      .join('')
  )
}

function alertEvidence(weeks, r, facts) {
  const { kv, num, pct, ratio, ret } = weeklyUI
  return (
    facts(
      '仅观察 · 启动预警',
      alertLabel(r) +
        '<p class="mt6">短期强度和成交量同步上升。预警不触发开仓，继续观察能否进入趋势或收复池。</p>',
      'bolt',
      'purple'
    ) +
    facts(
      '为什么触发',
      kv(weeks + ' 周涨幅', ret(r.alert_return, 2)) +
        kv(weeks + ' 周 RPS', num(r.alert_rps, 1) + ' / 100') +
        kv('高于前四周高点 ' + num(r.h4), pct(ratio(r.close, r.h4))) +
        kv('高于十周线 ' + num(r.m10), pct(ratio(r.close, r.m10))) +
        kv('日均量 / 此前十周均值', num(r.vol) + ' 倍'),
      'stock'
    ) +
    facts(
      '下周看什么',
      '观察周收能否守住 <b>' + num(r.h4) + '</b>。跌回这一高点下方时，复查突破是否有效。',
      'date'
    )
  )
}
