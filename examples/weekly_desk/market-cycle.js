// Public evidence only. The existing 20-week policy is rendered separately.
function wdCycleSummary(cycle) {
  const unavailable = {title:'大周期待核对',text:'三项指数资料不足，暂不判断整体方向。',thin:false}
  if (!Array.isArray(cycle?.indices) || cycle.indices.length !== 3 ||
      !cycle.indices.every(row => ['up','down','mixed'].includes(row?.state))) return unavailable
  const broad = cycle.wide >= 2
  if (cycle.state === 'up') {
    if (cycle.thin === true) return {title:'指数上行，参与面收窄',text:'指数强，跟涨的股票少。先复核手里的强股。',thin:true}
    const trend = cycle.up === 3 ? '三指上行' : '多数上行'
    return {title:trend+(broad?'，参与面广':''),text:broad?'多数指数上行，参与面较广。':'指数上行，板内参与面待核对。',thin:false}
  }
  if (cycle.narrow === true && cycle.state === 'mixed')
    return {title:'走势分化，跟涨股少',text:'指数分化，多数板块站上 40 周线的股票不足一半。',thin:true}
  if (cycle.state === 'down') return {title:'多数下行',text:'大盘偏弱，留意个股风险。',thin:false}
  if (cycle.state === 'mixed') return {title:'走势分化',text:'指数方向不一致，留意强势行业的变化。',thin:false}
  return unavailable
}

function wdCycleEvidence(cycle) {
  const {tag,num,pct,ic} = weeklyUI
  const summary = wdCycleSummary(cycle)
  const entries = Array.isArray(cycle?.indices) ? cycle.indices.filter(Boolean) : []
  const pills = {up:'上行',mixed:'过渡',down:'下行'}
  const lines = entries.map(row => {
    const valid = Number.isFinite(row.width) && row.width >= 0 && row.width <= 1
    const phase = Object.hasOwn(pills,row.state) ? pills[row.state] : '资料不足'
    const color = row.state === 'up' ? 'blue' : row.state === 'down' ? 'amber' : ''
    const rail = valid ? '<i style="width:'+num(row.width*100,2)+'%"></i>' : ''
    return '<div class="wd-cycle-row"><b>'+esc(row.name)+'</b>'+tag(phase,color)+
      '<span class="wd-cycle-rail '+(valid && row.width<.5?'weak':'')+'" aria-hidden="true">'+rail+'</span>'+
      '<span class="wd-cycle-rate">'+(valid?pct(row.width,1,false):'待补')+'</span></div>'
  }).join('')
  const detail = entries.map(row => {
    const width = Number.isFinite(row.width) ? num(row.above,0)+' / '+num(row.total,0)+' 只在线上' :
      row.total == null ? '缺少当周股票池或可比行情' : '可比股票不足 10 只'
    const prices = row.state === 'missing' ? esc(row.reason || '资料不足') :
      '周收 '+num(row.close)+'，40 周线 '+num(row.ma40)+'，四周前 '+num(row.prior_ma40)
    return '<p><b>'+esc(row.name)+'</b>　'+prices+'。'+width+'。</p>'
  }).join('')
  return '<section class="wd-cycle" aria-label="大周期证据">'+
    '<div class="wd-cycle-title"><h2>大盘周期</h2><span>'+esc(cycle?.day||'')+'</span></div>'+
    '<div class="wd-cycle-tip '+(summary.thin||cycle?.state==='down'?'warn':'')+'">'+
    ic(summary.thin?'caution':'cycle',16)+'<b>'+esc(summary.text)+'</b></div>'+
    (entries.length?'<div class="wd-cycle-caption">板内站上 40 周线的比例</div>'+lines+
      '<details><summary>怎样判断？</summary>'+
      '<p>周收高于 40 周线，且均线高于四周前为上行。两项都低于为下行，其余为过渡。三指齐全才判断多数方向。</p>'+
      '<p>参与面按各板可比股票统计。至少两个板块各有过半股票站上线，参与面才算广。沪市 A 股包含科创板，科创50 代码为 000688。</p>'+
      detail+'</details>':'')+
    '<div class="wd-cycle-caption">三指只供观察，开仓条件仍看中证全指的 20 周规则。</div></section>'
}
