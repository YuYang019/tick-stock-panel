// Preserve every applicable condition. A missing average cannot rule out a
// separate, observable break, and a missing prior week cannot confirm one.
function holdingWeek(q) {
  const valid=x=>Number.isFinite(x) && x>0
  const current=valid(q?.close)
  const ten=current && valid(q.m10)
  const thirty=current && valid(q.m30)
  const prior=valid(q?.prev_close) && valid(q.prev_m10)
  const below=ten && q.close<q.m10
  const wasBelow=prior && q.prev_close<q.prev_m10
  const longBreak=thirty && q.close<q.m30
  const danger=current && q.danger===true
  const risk=below || longBreak || danger
  const known=ten && thirty && typeof q.danger==='boolean'
  const complete=known && prior && q.twice===(below && wasBelow)
    && (!danger || valid(q.m5) && q.close<q.m5)
    && typeof q.accelerated==='boolean' && typeof q.return_watch==='boolean'
  const tags=[]
  if (below) {
    const confirmed=wasBelow && q.twice===true
    const first=prior && !wasBelow && q.twice===false
    tags.push(['risk',confirmed?'连续两周低于十周线':first?'首次跌破十周线':'低于十周线'])
  }
  if (longBreak) tags.push(['risk','跌破三十周线'])
  if (danger) tags.push(['risk','加速后转弱'])
  if (ten && !below && wasBelow) tags.push(['up','收回十周线'])
  if (current && q.accelerated===true) tags.push(['hot','本周加速'])
  if (!complete) tags.push(['soft',current?'周线依据不全':'周线缺失'])
  if (current && q.return_watch===true) tags.push(['soft','破位后收复 · 观察'])
  else if (current && q.retry===true) tags.push(['soft','收复四周收盘高点'])
  if (!tags.length) tags.push(['soft','十周线和三十周线之上或持平'])
  return {risk, known, complete, tags}
}

// Account-level review only. Market data never supplies a personal high-water
// mark, and a favourable market cannot clear a drawdown lock.
function holdingBudget({day,swing,count,cap,assets,peak,cash,verified,locked,problem}) {
  const positive=x=>Number.isFinite(x)&&x>0
  const market=swing?.market
  const names={up:'强市',dry:'缩量下跌',down:'下跌',transition:'过渡',side:'震荡'}
  const known=typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day && market?.day===day
    && Object.hasOwn(names,market.state)
    && [market.close,market.ma10,market.ma20,market.ma20_prev,market.volume_ratio].every(positive)
    && Number.isFinite(market.return4)
  const state=known?market.state:'missing'
  const marketLabel=known?names[state]:'同周大盘数据不足'
  const limit=cap===3?3:2
  const free=Math.max(0,limit-count)
  const target=positive(assets)?assets*.2:NaN
  const drawdown=verified===true && positive(assets) && positive(peak) && peak>=assets ? 1-assets/peak : NaN
  const lock=locked===true || drawdown>=.4-1e-12
  const reasons=[]
  if (lock) reasons.push('已触及 40% 回撤线，本页持续锁定')
  else if (drawdown>=.3-1e-12) reasons.push('回撤达到 30%，暂停新增并复核')
  if (swing?.ready!==true || swing.day!==day) reasons.push('同周候选名单待核对')
  if (problem) reasons.push(problem)
  if (!positive(assets) || !positive(peak)) reasons.push('缺少含现金总资产或历史净值高点')
  else if (peak<assets) reasons.push('历史高点不能低于当前总资产')
  else if (verified!==true) reasons.push('请先核对同一账户的净值口径')
  if (!free) reasons.push(count>limit?'已超过持仓上限':'没有持仓空位')
  if (state==='transition') {
    if (count) reasons.push('过渡期仅跟踪空仓试验')
    else if (!Array.isArray(swing.reversal) || !swing.reversal.some(s=>typeof s==='string' && /^\d{6}\.(SH|SZ|BJ)$/.test(s))) {
      reasons.push('未确认符合条件的放量收复信号')
    }
  } else if (state!=='up') reasons.push('仅观察，继续复核已有持仓')
  if (!Number.isFinite(cash)||cash<0) reasons.push('现金与持仓待核对')
  else if (cash+1e-8<target*(state==='transition' ? .5 : 1)) reasons.push('现金低于单股目标金额')
  const trial=!reasons.length && state==='transition'
  const review=!reasons.length && state==='up'
  return {marketLabel,limit,free,target,drawdown,lock,reasons,trial,review}
}

// One account at a time. Never persist holdings or send orders from this view.
function mountHoldings(el, ctx, tools) {
  const demo = !!(ctx.demo || tools.demo)
  const locks=tools.holdingLocks || new Set()
  el.innerHTML = `
    <style>
      .wd-book {container-type:inline-size; font-variant-numeric:tabular-nums; overflow-wrap:anywhere}
      .wd-book a {color:var(--brand); text-underline-offset:3px}
      .wd-book .card {margin:12px 0}
      .wd-book .metrics {margin:10px 0}
      .wd-book .metrics div {min-width:0}
      .wd-book .metrics b {display:block}
      .wd-book .metrics small {font-size:12px}
      .wd-book .wd-budget input[type=text] {max-width:100%; width:145px}
      .wd-book .wd-budget label {font-size:13px; overflow-wrap:anywhere}
      .wd-book .wd-budget .bar {margin:8px 0}
      .wd-book .wd-budget [data-budget-status] {margin-top:10px}
      .wd-line {display:grid; grid-template-columns:1.4fr 1fr 1fr auto; gap:8px 16px; align-items:center;
        text-align:right; padding:13px 0; border-top:1px solid var(--line)}
      .wd-line [data-holding] {padding:0; border:none; text-align:left; justify-self:start}
      .wd-line [data-holding]:disabled {cursor:default; opacity:1}
      .wd-line [data-risk-symbol] {justify-self:end; font-size:13px; color:var(--brand)}
      .wd-line [data-risk-symbol]::after {content:' ＋'}
      .wd-line [aria-expanded=true]::after {content:' −'}
      .wd-line .wd-checks {grid-column:1/-1; display:flex; flex-wrap:wrap; align-items:center; gap:5px 8px; text-align:left}
      .wd-line > div {min-width:0}
      .wd-strip {height:6px; background:var(--line); border-radius:5px; margin:6px 0 0; overflow:hidden}
      .wd-scenarios{display:grid;gap:6px;margin:10px 0}
      .wd-scenarios>div{display:grid;grid-template-columns:50px 1fr minmax(118px,auto);align-items:center;gap:10px;font-size:13px;text-align:right;color:var(--muted)}
      .wd-scenarios>div.on{color:var(--caution);font-weight:600}
      .wd-scenarios .wd-strip{margin:0}.wd-scenarios .on i{background:var(--caution)}
      .wd-strip i {display:block; height:100%; background:var(--brand)}
      .wd-book .row {border:none; padding:4px 0}
      .wd-book .wd-sector {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px 24px}
      @container(max-width:680px){
        .wd-line {grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:8px}
        .wd-line > :nth-child(odd) {text-align:left}
        .wd-book .wd-sector {grid-template-columns:1fr}
        .wd-book .metrics {grid-template-columns:repeat(2,minmax(0,1fr))}
        .wd-book .metrics b {font-size:16px}
      }
    </style>
    <section class="wd-book">
      <div class="head">
        <div class="bar"><label>来源 <select data-book><option value="">持仓提醒 · 登记批次</option></select></label>
          <button data-reload>刷新</button>${demo ? '<span class="tag hot">虚构持仓示例</span>' : '<a href="/lots">持仓提醒 ↗</a><a href="/paper">模拟盘 ↗</a>'}
        </div>
        <small>只读复盘 · 不会下单</small>
      </div>
      <small role="status" data-status></small>
      <div data-budget></div>
      <div data-review></div>
    </section>`
  const $ = selector => el.querySelector(selector)
  const book = $('[data-book]')
  const review = $('[data-review]')
  const status = $('[data-status]')
  const budget = $('[data-budget]')
  const positive = x => Number.isFinite(x) && x > 0
  const amount = x => Number.isFinite(x) ? x.toLocaleString('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2}) : '—'
  const share = x => Number.isFinite(x) ? (100*x).toFixed(1)+'%' : '—'
  const sum = rows => rows.reduce((v,r)=>v+r.value, 0)
  const metric = (label, value, note) => `<div><small>${label}</small><b>${value}</b><small>${note}</small></div>`
  const preview = ctx.ui?.openStockPreview
  let generation = 0, disposed = false, shock = 10, active = null

  function closeReview() {
    if (!active) return
    const {button,panel,dispose}=active
    active=null
    button.setAttribute('aria-expanded','false')
    panel.hidden=true
    dispose?.()
    panel.replaceChildren()
  }
  function toggleReview(button,{symbol,name,buyDate},weekDay) {
    const collapse=active?.button===button
    closeReview()
    if (collapse) return
    const panel=$('#'+button.getAttribute('aria-controls'))
    active={button,panel}
    panel.hidden=false
    button.setAttribute('aria-expanded','true')
    try {
      active.dispose=mountRiskReview(panel,ctx,{symbol,name,buyDate,weekDay})
    } catch {
      panel.textContent='退出复核暂不可用。请核对扩展版本，或收起后重试。'
    }
  }

  function showBudget(snapshot,payload,paper,rows,incomplete) {
    const key=paper?'paper:'+book.value:'lots'
    const invested=sum(rows)
    const day=esc(snapshot.day||'日期待核')
    // The paper overview can be live, or use average cost for a missing quote.
    // Only accept a complete stock-only ledger reconciled to this week's raw prices.
    const paperMatch=!paper || (payload.account_id===book.value && payload.initialized===true
      && payload.status==='active' && payload.estimating===false && Array.isArray(payload.holdings)
      && Number.isFinite(payload.cash) && positive(payload.total)
      && Math.abs(payload.total-payload.cash-invested)<=.01*(rows.length+1)
      && rows.every(r=>positive(r.quote?.raw_close) && Math.abs(r.qty*r.quote.raw_close-r.value)<=.011))
    const problem=!paperMatch?'模拟盘状态、现金或同周收盘估值未核实':
      incomplete||rows.some(r=>!r.complete || !positive(r.value))?'持仓日期、价格或周线依据不全':''
    const entry='type="text" inputmode="decimal" autocomplete="off" placeholder="待核对"'
    budget.innerHTML=`<section class="card wd-budget">
      <div class="head"><h3>新增仓位复核 · ${day}</h3>
        <label>持仓上限 <select data-budget-limit><option value="2">2 只</option><option value="3">3 只对照</option></select></label>
      </div>
      <div class="bar">
        <label>含现金总资产 / 元 ${paper?'<b>'+amount(payload.total)+'</b>':'<input data-budget-assets '+entry+'>'}</label>
        <label>历史净值高点 / 元 <input data-budget-peak ${entry}></label>
      </div>
      <label><input type="checkbox" data-budget-verified autocomplete="off"> 已核对本账户截至该周的全部持仓、总资产和历史最高总资产，已调整出入金影响。</label>
      <div data-budget-status role="status"></div>
      <small>回撤 30% 暂停新增，40% 锁定本账户至离开观察台。切换来源或刷新后需重填，输入仅留在本页。</small>
      <small>20% 是单股参考目标，实际仓位可随价格漂移。个股还需核对涨幅、可用现金和近 20 日均成交额的 1% 上限。仅复盘，不自动调仓。</small>
    </section>`
    const limit=$('[data-budget-limit]'),peak=$('[data-budget-peak]'),verified=$('[data-budget-verified]')
    const nav=paper?null:$('[data-budget-assets]')
    limit.value='2'
    peak.value=''
    verified.checked=false
    if (nav) nav.value=''
    const read=input=>{
      const value=input.value.trim()
      return /^\d+(?:\.\d{1,2})?$/.test(value)&&Number(value)<=Number.MAX_SAFE_INTEGER/100 ? Number(value) : NaN
    }
    function update() {
      const assets=paper?payload.total:read(nav)
      const cash=paper?payload.cash:incomplete?NaN:Math.round((assets-invested)*100)/100
      const b=holdingBudget({
        day:snapshot.day,swing:snapshot.swing,count:rows.length,cap:Number(limit.value),
        assets,peak:read(peak),cash,verified:verified.checked && paperMatch,locked:locks.has(key),problem
      })
      if (b.lock) locks.add(key)
      const title=b.lock?'风险锁定':b.review?'仅复核趋势候选':b.trial?'空仓过渡 · 仅模拟观察':'暂停新增'
      const detail=b.trial?'放量收复仅模拟 1 只，10% 参考金额 '+amount(b.target/2)+' 元。':
        b.review?'账户与大盘条件已核对，仍需单独检查个股。':b.reasons.join(' · ')
      // Do not round a value just below a threshold onto that threshold.
      const loss=Number.isFinite(b.drawdown)?(Math.floor(b.drawdown*1e4+1e-8)/100).toFixed(2)+'%':'—'
      const drift=positive(assets) && paperMatch && !incomplete && cash>=0 ? rows.map(r=>{
        const w=r.value/assets,delta=Math.round((w-.2)*1000)/10
        return '<span>'+esc(r.name)+' '+share(w)+'（'+(delta>0?'+':'')+delta.toFixed(1)+' 个百分点）</span>'
      }).join(''):''
      $('[data-budget-status]').innerHTML=`
        <div class="bar"><span class="tag ${b.lock||b.drawdown>=.3-1e-12?'risk':'soft'}">${title}</span>
          <b>中证全指 · ${b.marketLabel}</b><span>${detail}</span></div>
        <div class="metrics">
          ${metric('持仓 / 上限',rows.length+' / '+b.limit+' 只',incomplete?'空位待核':'空位 '+b.free+' 只')}
          ${metric('距净值高点回撤',loss,'按含现金总资产')}
          ${metric('常规单股目标 / 元',amount(b.target),'总资产的 20%')}
          ${metric('现金 / 元',amount(cash),paper?'模拟盘余额':'总资产减持仓市值')}
        </div>
        ${drift?'<small>占总资产比重 · 括号内为相对 20% 的漂移</small><div class="bar">'+drift+'</div>':''}`
    }
    const edited=()=>{verified.checked=false;update()}
    if (nav) nav.oninput=edited
    peak.oninput=edited
    limit.onchange=verified.onchange=update
    update()
  }

  function present(snapshot, payload, paper) {
    const data = paper ? payload.holdings ?? [] : payload.lots
    const market = new Map(snapshot.stocks.map(s=>[s.symbol,s]))
    const combined = new Map()
    let later=0, empty=0, undated=0
    for (const item of data) {
      const d=paper?'':item.buy_date
      const date=/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d))
        && new Date(d).toISOString().slice(0,10)===d ? d : ''
      if (date && date > snapshot.day) {later++; continue}
      if (!item.symbol?.trim() || !positive(item.qty)) {empty++; continue}
      if (!paper && !date) undated++
      const symbol=item.symbol.trim().toUpperCase()
      const row=combined.get(symbol) || {symbol,qty:0,cost:0,value:0,count:0,buyDate:date}
      // The empty string sorts first. One undated lot makes the start unknown.
      if (date<row.buyDate) row.buyDate=date
      const quote=paper && item.asset_type && item.asset_type!=='stock' ? undefined : market.get(symbol)
      const unit=paper ? item.avg_cost : item.cost_price
      row.qty+=item.qty
      row.cost=positive(unit) ? row.cost+item.qty*unit : NaN
      // Ledger costs are raw. Adjusted closes are only compared with adjusted MAs.
      row.value+=paper ? (positive(item.market_value) ? item.market_value : NaN)
                       : (positive(quote?.raw_close) ? item.qty*quote.raw_close : NaN)
      row.count++
      row.quote=quote
      combined.set(symbol,row)
    }

    const rows=[...combined.values()]
    for (const r of rows) {
      const q=r.quote
      r.name=q?.name || r.symbol
      r.sector=q?.l1_name
      Object.assign(r,holdingWeek(q))
    }
    rows.sort((a,b)=>Number(b.risk)-Number(a.risk) || (b.value||0)-(a.value||0))
    const priced=rows.filter(r=>positive(r.value))
    const weak=priced.filter(r=>r.risk)
    const sectors=new Map()
    for (const r of priced) if (r.sector) sectors.set(r.sector,(sectors.get(r.sector)||0)+r.value)
    const groups=[...sectors].sort((a,b)=>b[1]-a[1])
    const total=paper ? payload.total : sum(priced)
    const weight=v=>positive(total) ? v/total : NaN
    const warnings=[]
    if (later) warnings.push(`晚于周线日的 ${later} 笔已排除`)
    if (undated) warnings.push(`${undated} 笔买入日缺失或无效，按现有登记计算，相关股票不推定建仓日`)
    if (empty) warnings.push(`${empty} 笔代码或数量无效，已排除`)
    if (priced.length<rows.length) warnings.push(`${rows.length-priced.length} 只缺市值，未计入汇总`)
    if (priced.some(r=>!r.sector)) warnings.push(`${share(weight(sum(priced.filter(r=>!r.sector))))} 未匹配一级行业`)
    const partial=priced.filter(r=>!r.complete)
    if (partial.length) warnings.push(`${share(weight(sum(partial)))} 周线依据不全，仅统计已确认的转弱条件`)
    showBudget(snapshot,payload,paper,rows,!!(later||undated||empty||priced.length!==rows.length))
    if (!rows.length) {
      review.innerHTML=`<div class="card">${paper?'该账户暂无持仓。':'暂无有效批次。可在持仓提醒中登记股票、数量和成本。'}<small>${warnings.join(' · ')}</small></div>`
      return
    }
    const basis=paper?'账户总资产':'已定价持仓'
    const note=paper ? `当前模拟盘${payload.estimating?'盘中估值':'估值'}，权重包含现金。行情缺失时宿主可能按成本计价。仅技术状态采用周线日期。`
                     : '按登记股数和当周未复权收盘价估算，不含现金。请在持仓提醒中核对卖出、分红和送转后的数量与成本。'
    const weakValue=sum(weak)
    const weakLabel=weak.length||priced.some(r=>r.known)?share(weight(weakValue)):'—'
    const max=priced.reduce((v,r)=>Math.max(v,r.value),0)
    review.innerHTML=`
      <div class="card">
        <h3>${snapshot.day ? '周线截至 '+esc(snapshot.day)+' · '+esc(snapshot.source) : '周线暂不可用，仅显示模拟盘估值'}</h3>
        <div class="metrics">
          ${metric(basis+' / 元',amount(paper||priced.length?total:NaN),paper?'现金 '+amount(payload.cash):'已定价 '+priced.length+' / '+rows.length+' 只')}
          ${metric('最大单股权重',share(weight(max)),esc(priced.find(r=>r.value===max)?.name || '—'))}
          ${metric('最大行业权重',share(weight(groups[0]?.[1])),esc(groups[0]?.[0] || '—'))}
          ${metric('已识别转弱权重',weakLabel,weak.length+' 只可估值')}
        </div>
        <small>${note}</small>
        ${warnings.length?'<p class="note">'+warnings.join(' · ')+'</p>':''}
        ${groups.length ? `<div class="wd-sector">${groups.slice(0,4).map(([name,v])=>`
          <div><div class="row"><span>${esc(name)}</span><b>${share(weight(v))}</b></div>
          <div class="wd-strip"><i style="width:${positive(total)?Math.min(weight(v)*100,100):0}%"></i></div></div>`).join('')}</div>` : ''}
        <div class="bar note"><label>若转弱持仓同时再跌 <select data-shock aria-label="转弱持仓跌幅">
          ${[5,10,20].map(x=>`<option value="${x}" ${x===shock?'selected':''}>${x}%</option>`).join('')}
        </select></label><b data-impact></b></div>
        ${weakValue>0?`<div class="wd-scenarios" aria-label="转弱持仓压力测试 · 估计减少金额">${[5,10,20].map(n=>`<div data-scenario="${n}"><span>跌 ${n}%</span>
          <div class="wd-strip"><i style="width:${n*5}%"></i></div><span>−${amount(weakValue*n/100)} 元</span></div>`).join('')}</div>`:''}
        <small>转弱指周收低于十周线或三十周线，或近四周加速后周收低于五周线。每只只计一次，其他资产价格不变。情景估算不代表预测。</small>
      </div>
      <div class="card">
        <div class="head"><h3>持仓逐只核对 · 转弱优先</h3><select data-scope aria-label="持仓范围">
          <option value="all">全部持仓</option><option value="risk">仅看转弱</option><option value="unknown">数据不完整</option>
        </select></div>
        <div data-lines></div>
        <small>到线幅度从本周复权收盘价算至当周均线。趋势看十周线，周期反转另看二十四周线。首次跌破相对上周判断，连续两周按各周十周线确认。</small>
        <small>“破位后收复 · 观察”指此前 13 周有连续破位，现收于十周线和上行的三十周线上，周收高于前四周收盘高点。公开形态不取消持仓风险记录。</small>
        <small>浮盈按估值与持有成本计算，批次成本按股数加权。退出复核按需读取行情，不计入上方压力测试。</small>
      </div>`
    const impact=()=>{
      for(const bar of review.querySelectorAll('[data-scenario]'))bar.classList.toggle('on',Number(bar.dataset.scenario)===shock)
      const loss=weakValue*shock/100
      $('[data-impact]').textContent=weak.length ? `估计减少 ${amount(loss)} 元，约占${basis} ${share(weight(loss))}` : '暂无可估值的转弱持仓'
    }
    $('[data-shock]').onchange=e=>{shock=Number(e.target.value);impact()}
    impact()
    const levels=({quote:q})=>{
      if (!positive(q?.close)) return ''
      const price=value=>positive(value)?money(value):'—'
      const line=value=>positive(value)?price(value)+'（'+weeklyLineMove(q.close,value)+'）':'—'
      const fields=[
        '周收 '+money(q.close),
        '十周线 '+line(q.m10),
        '二十四周线 '+line(q.m24),
        '三十周线 '+price(q.m30),
        '上周收盘 / 十周线 '+price(q.prev_close)+' / '+price(q.prev_m10)
      ]
      if (q.accelerated) fields.push('近 4 周 '+pct(q.r4)+' · 近 26 周 '+pct(q.r26))
      if (q.danger) fields.push('五周线 '+price(q.m5))
      const phase=weeklyPublicPhase(q.phase_v1,snapshot.day,q.close)
      return '<small>'+fields.join(' · ')+'</small>'+(phase?phaseSummary(phase):'')
    }
    const list=()=>{
      closeReview()
      const scope=$('[data-scope]').value
      const selected=rows.filter(r=>scope==='all'||(scope==='risk'?r.risk:!r.complete||!positive(r.value)||!r.sector))
      const navList=selected.map(({symbol,name})=>({symbol,name}))
      $('[data-lines]').innerHTML=selected.map((r,i)=>`
        <div class="wd-line">
          <button data-holding="${esc(r.symbol)}" data-i="${i}" ${preview?'':'disabled'}>
            <b>${esc(r.name)} ${preview?'↗':''}</b>
            <small>${esc(r.symbol)} · ${esc(r.sector||'行业未知')}</small>
          </button>
          <div><b>${share(weight(r.value))}</b><small>市值 ${amount(r.value)} 元</small></div>
          <div>浮盈 ${pct(r.value/r.cost-1)}<small>${r.count>1?r.count+' 批 · ':''}均价 ${money(r.cost/r.qty)}</small></div>
          <button data-risk-symbol="${esc(r.symbol)}" data-i="${i}" aria-expanded="false"
            aria-controls="wd-review-${i}" aria-label="${esc(r.name)} 退出复核">退出复核</button>
          <div class="wd-checks">
            ${r.tags.map(([tone,label])=>`<span class="tag ${tone}">${label}</span>`).join('')}
            ${levels(r)}
          </div>
        </div><div id="wd-review-${i}" hidden></div>`).join('')||'<p>没有符合条件的持仓。</p>'
      $('[data-lines]').onclick=e=>{
        const button=e.target.closest('[data-risk-symbol]')
        if (button) return toggleReview(button,selected[Number(button.dataset.i)],snapshot.day)
        const target=e.target.closest('[data-holding]')
        if (target && preview) ctx.ui.openStockPreview({...navList[Number(target.dataset.i)],navList})
      }
    }
    $('[data-scope]').onchange=list
    list()
  }

  async function load() {
    const id=book.value
    const ticket=++generation
    status.textContent='正在读取持仓与周线…'
    closeReview()
    budget.replaceChildren()
    review.replaceChildren()
    try {
      const weekly=Promise.resolve().then(()=>tools.getSnapshot()).catch(()=>null)
      const [snapshot,payload]=await Promise.all([weekly,id ? ctx.api.paperOverview(id) : ctx.api.lotsList()])
      if (disposed || ticket!==generation) return
      if (id && payload.account_id && payload.account_id!==id) throw new Error('Account mismatch')
      if (id && payload.initialized===false) {
        status.textContent='模拟账户尚未初始化，请先在模拟盘检查。'
        return
      }
      if (!snapshot && !id) {
        status.textContent='周线暂不可用，无法核对批次日期和估值。可刷新重试，或切换至模拟盘。'
        return
      }
      present(snapshot||{stocks:[]},payload,!!id)
      status.textContent=''
    } catch {
      if (disposed || ticket!==generation) return
      budget.replaceChildren()
      review.replaceChildren()
      status.textContent='无法读取所选持仓或周线，请核对账户权限、行情和行业归档，或切换来源。'
    }
  }
  async function refresh() {
    const id=book.value
    const ticket=++generation
    book.disabled=true
    closeReview()
    budget.replaceChildren()
    review.replaceChildren()
    status.textContent='读取账户列表…'
    let accounts
    try {accounts=(await ctx.api.paperAccounts()).accounts} catch {accounts=null}
    if (disposed || ticket!==generation) return
    book.disabled=false
    book.options.length=1
    for (const a of accounts||[]) book.add(new Option('模拟盘 · '+(a.name||a.id),a.id))
    book.value=id
    if (id && book.value!==id) {
      review.replaceChildren()
      book.selectedIndex=-1
      status.textContent='该账户不可用，请重新选择持仓来源。'
      return
    }
    await load()
    if (!disposed && generation===ticket+1 && !accounts) status.textContent+=' 模拟盘账户列表不可用。'
  }
  $('[data-reload]').onclick=refresh
  book.onchange=load
  refresh()
  return ()=>{disposed=true; generation++;closeReview();el.replaceChildren()}
}
