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
  const confirmed=below && wasBelow && q.twice===true
  const longBreak=thirty && q.close<q.m30
  const danger=current && q.danger===true
  const risk=below || longBreak || danger
  const known=ten && thirty && typeof q.danger==='boolean'
  const complete=known && prior && q.twice===(below && wasBelow)
    && (!danger || valid(q.m5) && q.close<q.m5)
    && typeof q.accelerated==='boolean' && typeof q.return_watch==='boolean'
  const tags=[]
  if (below) {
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
  return {risk, confirmed, known, complete, tags}
}

// Account-level review only. Market data never supplies a personal high-water
// mark, and a favourable market cannot clear a drawdown lock.
function holdingBudget({day,swing,count,cap,assets,peak,cash,verified,locked,problem,rules}) {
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
  const limit=rules?.slots??(cap===3?3:2)
  const free=Math.max(0,limit-count)
  const target=positive(assets)?assets*(rules?.entry??.2):NaN
  const drawdown=verified===true && positive(assets) && positive(peak) && peak>=assets ? 1-assets/peak : NaN
  const pause=rules?.pause??.3,stop=rules?.lock??.4
  const lock=locked===true || drawdown>=stop-1e-12
  const reasons=[]
  if (lock) reasons.push('已触及回撤线，本页持续锁定')
  else if (drawdown>=pause-1e-12) reasons.push('回撤达到 '+Math.round(100*pause)+'%，暂停开仓和加仓并复核')
  if (swing?.ready!==true || swing.day!==day) reasons.push('同周候选名单待核对')
  if (problem) reasons.push(problem)
  if (!positive(assets) || !positive(peak)) reasons.push('缺少含现金总资产或历史净值高点')
  else if (peak<assets) reasons.push('历史高点不能低于当前总资产')
  else if (verified!==true) reasons.push('请填写同一账户的资金数据')
  if (!free) reasons.push(count>limit?'已超过持仓上限':'没有持仓空位')
  const transitional=state==='transition'||state==='dry'&&rules?.blockDry===false
  if (transitional) {
    if (count) reasons.push('过渡期仅空仓可复核试仓')
    else if (!Array.isArray(swing.reversal) || !swing.reversal.some(s=>typeof s==='string' && /^\d{6}\.(SH|SZ|BJ)$/.test(s))) {
      reasons.push('未确认符合条件的放量收复信号')
    }
  } else if (state!=='up') reasons.push('仅观察，留意现有持仓的退出线')
  if (!Number.isFinite(cash)||cash<0) reasons.push('现金与持仓待核对')
  else if (!rules&&cash+1e-8<target*(transitional ? .5 : 1)) reasons.push('现金低于单股目标金额')
  const trial=!reasons.length && transitional
  const review=!reasons.length && state==='up'
  return {state,marketLabel,limit,free,target,drawdown,lock,reasons,trial,review}
}

function wdCombineLots(snapshot,data){
  const positive=x=>Number.isFinite(x)&&x>0
  const market = new Map(snapshot.stocks.map(s=>[s.symbol,s]))
  const combined = new Map()
  let later=0, empty=0, undated=0
  for (const item of data) {
    const d=item.buy_date
    const date=/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d))
      && new Date(d).toISOString().slice(0,10)===d ? d : ''
    if (date && date > snapshot.day) {later++; continue}
    if (!item.symbol?.trim() || !positive(item.qty)) {empty++; continue}
    if (!date) undated++
    const symbol=item.symbol.trim().toUpperCase()
    const row=combined.get(symbol) || {symbol,qty:0,cost:0,value:0,count:0,buyDate:date}
    // The empty string sorts first. One undated lot makes the start unknown.
    if (date<row.buyDate) row.buyDate=date
    const quote=market.get(symbol)
    const unit=item.cost_price
    row.qty+=item.qty
    row.cost=positive(unit) ? row.cost+item.qty*unit : NaN
    // Ledger costs are raw. Adjusted closes are only compared with adjusted MAs.
    row.value+=positive(quote?.raw_close) ? item.qty*quote.raw_close : NaN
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
  return {rows,later,empty,undated}
}

// This view reads registered lots only. Nothing is written until the user submits a change.
function mountHoldings(el, ctx, tools) {
  const demo = !!(ctx.demo || tools.demo)
  const locks=tools.holdingLocks || new Set()
  const {rules,session={}}=tools
  let releaseBoard, releaseEditor
  el.innerHTML = `
    <style>
      .wd-book {
        --line:var(--bd,light-dark(#dce3ea,#2b313c));--wash:var(--bg,light-dark(white,#15191f));
        --subtle:var(--lift,light-dark(#f1f5f8,#1c222c));--muted:var(--dim,light-dark(#516171,#a0adbe));
        --brand:var(--blue,light-dark(#2059ac,#85b5ff));--caution:var(--amber,light-dark(#895106,#f3bf70));
        --warm:light-dark(#fff5df,#30271f);
        container-type:inline-size;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;line-height:1.6
      }
      .wd-book small {font-size:12px;color:var(--muted);display:block}
      .wd-book h3 {font-size:16px;margin:0}
      .wd-book a,.wd-book [data-inspect] {color:var(--brand);font-size:13px;text-decoration:none}
      .wd-book a:hover {text-decoration:underline}
      .wd-book :where(input:not([type=checkbox]),button,select) {
        background:var(--wash);border:1px solid var(--line);border-radius:7px;padding:6px 10px;
        font-size:13px;min-height:34px;min-width:0;max-width:100%;color:inherit
      }
      .wd-book [data-inspect],.wd-book [data-holding] {
        background:transparent;margin:0;padding:0;border:0;min-height:unset;text-align:start;white-space:normal
      }
      .wd-book [data-holding] {font-size:17px;font-weight:600}
      .wd-book [data-holding]:disabled {cursor:default;opacity:1}
      .wd-book [data-inspect],.wd-book button:enabled:hover,.wd-book summary:hover {color:var(--brand)}
      .wd-book [data-risk-symbol]::after {content:' ＋'}
      .wd-book [data-risk-symbol][aria-expanded=true]::after {content:' −'}
      .wd-book .wb-flex,.wd-book .wb-head,.wd-book .head {
        display:flex;flex-wrap:wrap;align-items:center;gap:7px 12px
      }
      .wd-book .wb-head,.wd-book .head {justify-content:space-between}
      .wd-book .wb-head,.wd-book .wb-group {margin:14px 0 10px}
      .wd-book .wb-panel>.wb-head:first-child {margin-top:0}
      .wd-book .head {position:static;background:transparent;border-bottom:0;margin-bottom:10px}
      .wd-book .wb-panel,.wd-book .card {
        background:var(--wash);border:1px solid var(--line);border-radius:12px;padding:16px 19px;
        text-align:left;white-space:normal;cursor:auto;min-width:0
      }
      .wd-book details.wb-panel+.wb-panel {margin-top:12px}
      .wd-book .metrics,.wd-book .wb-pairs {
        display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;
        margin:12px 0;padding:0;border:0
      }
      .wd-book .metrics > div+div {border-left:1px solid var(--line);padding-left:14px}
      .wd-book .metrics b {font-size:20px;display:block}
      .wd-book .wb-pairs {grid-template-columns:repeat(2,minmax(0,1fr));column-gap:22px}
      .wd-book .wb-pairs > div {display:flex;justify-content:space-between;gap:6px;align-items:center;font-size:13px}
      .wd-book .wb-pairs b {font-weight:500}
      .wd-book .wb-hint {border-radius:8px;padding:10px 13px;background:var(--subtle);font-size:13px}
      .wd-book .wb-alert {background:var(--warm);color:var(--caution)}
      .wd-book summary {cursor:pointer;line-height:1.8;font-size:13px}
      .wd-book details[open] > summary {margin-bottom:8px}
      .wd-book details summary::marker {color:var(--brand)}
      .wd-book .wb-line {border-top:1px solid var(--line);padding-top:10px;margin-top:10px}
      .wd-book [data-lines],.wd-book .wd-sector,.wd-book .wb-totals {
        display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start
      }
      .wd-book .wb-totals {align-items:center;gap:12px 26px;margin-bottom:8px}
      .wd-book .wb-holding:has([data-risk-symbol][aria-expanded=true]) {grid-column:1/-1}
      .wd-book .wb-quote {font-size:22px;line-height:1.3}
      .wd-book .wb-gain {color:var(--red,light-dark(#bd3038,#ff767c))}
      .wd-book .wb-loss {color:var(--green,light-dark(#007352,#48cd9e))}
      .wd-book .sw-spark {width:110px;height:46px;color:var(--brand)}
      .wd-book .plot.mini {width:min(180px,54%);height:56px;margin:0}
      .wd-book .tag {display:inline-block;border-radius:5px;padding:3px 7px;font-size:12px;background:var(--subtle)}
      .wd-book .tag.risk,.wd-book .tag.hot {color:var(--caution);background:var(--warm)}
      .wd-book .tag.up {color:var(--brand)}
      @container(max-width:800px){
        .wd-book [data-lines],.wd-book .wd-sector,.wd-book .wb-totals {grid-template-columns:1fr}
        .wd-book .metrics {grid-template-columns:repeat(2,minmax(0,1fr))}
        .wd-book .metrics > div:nth-child(odd) {border:0;padding-left:0}
        .wd-book .metrics b {font-size:16px}
      }
      @container(max-width:480px){
        .wd-book .wb-panel,.wd-book .card {padding:12px}
        .wd-book .wb-pairs {column-gap:12px}
        .wd-book .wb-pairs > div {flex-wrap:wrap;gap:2px}
      }
    </style>
    <section class="wd-book">
      <div class="wb-head wh-toolbar">
        <div class="wb-flex">
          <button type="button" data-reload>刷新持仓</button>
          ${demo ? '<span class="tag hot">虚构持仓示例</span>' : '<a href="/lots">持仓提醒 ↗</a>'}
        </div>
        <div class="wb-flex">${rules?'<button data-open-calc disabled>填写总资产</button>':''}<div data-lot-editor></div></div>
      </div>
      <small role="status" data-status></small>
      <div data-board></div><div class="amber" data-book-note role="status"></div>
      <dialog class="wh-dialog" data-calc aria-label="账户金额与回撤"></dialog>
      <div data-chart></div>
      <details data-evidence ${rules?'':'open'}><summary>更多周线依据与持仓记录</summary>
      <div data-review></div></details>
    </section>`
  const $ = selector => el.querySelector(selector)
  const review = $('[data-review]')
  const status = $('[data-status]')
  const positive = x => Number.isFinite(x) && x > 0
  const amount = x => Number.isFinite(x) ? x.toLocaleString('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2}) : '—'
  const share = x => Number.isFinite(x) ? (100*x).toFixed(1)+'%' : '—'
  const sum = rows => rows.reduce((v,r)=>v+r.value, 0)
  const preview = ctx.ui?.openStockPreview
  let currentAssets=NaN, showWeights=()=>{}
  let releaseCharts
  let generation = 0, disposed = false, active = null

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
      active.dispose=mountRiskReview(panel,ctx,{symbol,name,buyDate,weekDay,...(rules?{peakDrop:rules.peakDrop}:{})})
    } catch {
      panel.textContent='暂时无法读取退出条件。请核对扩展版本，或收起后重试。'
    }
  }

  function present(snapshot, payload) {
    const data = payload.lots
    if (!Array.isArray(data)) throw Error('持仓记录不可用')
    if(rules)tools.onSource?.()
    if(!demo&&ctx.api.lotSave&&tools.current){
      releaseEditor=wdRegisterLots(el,ctx,snapshot,data,tools,load)
    }
    const {rows,later,empty,undated}=wdCombineLots(snapshot,data)
    if(tools.session)session.heldKeys=rows.map(r=>r.symbol)
    rows.sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)
      || Number(b.risk)-Number(a.risk) || (b.value||0)-(a.value||0))
    const priced=rows.filter(r=>positive(r.value))
    const total=sum(priced)
    const weight=v=>positive(total) ? v/total : NaN
    const warnings=[]
    if (later) warnings.push(`晚于周线日的 ${later} 笔已排除`)
    if (undated) warnings.push(`${undated} 笔买入日缺失或无效，按现有登记计算，相关股票不推定建仓日`)
    if (empty) warnings.push(`${empty} 笔代码或数量无效，已排除`)
    if (priced.length<rows.length) warnings.push(`${rows.length-priced.length} 只缺市值，未计入汇总`)
    if (priced.some(r=>!r.sector)) warnings.push(`${share(weight(sum(priced.filter(r=>!r.sector))))} 未匹配一级行业`)
    const partial=priced.filter(r=>!r.complete)
    if (partial.length) warnings.push(`${share(weight(sum(partial)))} 周线依据不全，仅统计已确认的转弱条件`)
    $('[data-evidence]').hidden=!rows.length
    if(rules){
      const incomplete=!!(later||undated||empty||priced.length!==rows.length)
      const problem=incomplete||rows.some(r=>!r.complete||!Number.isSafeInteger(r.qty))?'持仓日期、价格或周线依据不全':''
      releaseBoard=wdBookPanel(el,ctx,tools,{snapshot,payload,rows,problem,incomplete,locks,
        showWeights:assets=>{currentAssets=assets;showWeights()}})
    }
    if (!rows.length) {
      if(!rules)review.innerHTML='<div class="wb-panel wb-group">暂无有效批次。<small>'+warnings.join(' · ')+'</small></div>'
      return
    }
    review.innerHTML=`
      ${warnings.length?'<p class="wb-group wb-alert wb-hint">'+warnings.join(' · ')+'</p>':''}
      <div class="wb-head"><h3>各股风险</h3>
        <div class="wb-flex"><small>风险优先 · ${rows.filter(r=>r.risk).length} 只需留意</small>
          <select data-scope aria-label="持仓范围"><option value="all">全部持仓</option>
            <option value="risk">仅看转弱</option><option value="unknown">数据不完整</option>
          </select>
        </div>
      </div>
      <div data-lines></div>
      <small class="wb-group">市值按未复权周收计算，均线按前复权价格判断。卖出、分红或送转后，请核对股数和成本。</small>`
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
      releaseCharts?.()
      releaseCharts=undefined
      closeReview()
      const scope=$('[data-scope]').value
      const selected=rows.filter(r=>scope==='all'||(scope==='risk'?r.risk:!r.complete||!positive(r.value)||!r.sector))
      const navList=selected.map(({symbol,name})=>({symbol,name}))
      const plots=[]
      function miniChart({symbol,quote,name}){
        if(!positive(quote?.close))return ''
        if(!rules&&tools.attachCharts && swingCode(symbol)){
          // Share only the public symbol with the desk's lazy weekly chart reader.
          plots.push({symbol})
          return `<div class="plot mini" data-mode="mini" data-plot="${esc(symbol)}"
            role="group" aria-label="${esc(name)} 周 K"></div>`
        }
        const track=tools.tracks?.get(symbol)
        return track?.path?.at(-1)?.day===snapshot.day && typeof swingSpark==='function'
          ? swingSpark(track) : ''
      }
      const cards=selected.map((r,i)=>{
        const q=r.quote
        const change=r.value/r.cost-1
        const gap=positive(q?.close)&&positive(q.m10)?q.close/q.m10-1:NaN
        const tags=r.tags.map(([tone,label])=>`<span class="tag ${tone}">${label}</span>`).join('')
        const next=!positive(q?.close)?'缺少同周收盘，请核对行情后复查。':
          r.confirmed?'连续两周收在十周线下，优先核对退出条件，观察反弹能否收复十周线。':
          gap<0?'已跌破十周线。下周收盘再看能否站回十周线。':
          q.danger===true?'加速后回落，看五周线和从高点回落的幅度，跟踪下一周的收盘位置。':
          r.risk?'长周期转弱，核对周收能否重回三十周线。':
          !r.complete?'周线依据不足，请补齐数据再作判断。':
          '下周看能否守住十周线，周期反转同时检查二十四周线。'
        return `<article class="wb-panel wb-holding">
          <div class="wb-head">
            <div class="wb-flex">
              <button data-holding="${esc(r.symbol)}" data-i="${i}" ${preview||q&&tools.inspect?'':'disabled'}>
                ${esc(r.name)}${q&&tools.inspect?' ›':preview?' ↗':''}
              </button>
              <small>${esc(r.symbol)} · ${esc(r.sector||'行业未知')}</small>
              ${tags}
            </div>
            ${q && tools.inspect?`<button data-inspect data-i="${i}">完整走势 ›</button>`:''}
          </div>
          <div class="wb-head">
            <div><small>前复权周收</small><b class="wb-quote">${money(q?.close)}</b>
              <small>持仓浮动　<b class="${change>0?'wb-gain':change<0?'wb-loss':''}">${pct(change)}</b></small>
            </div>
            ${miniChart(r)}
          </div>
          <div class="wb-pairs">
            <div><small>持仓成本</small><b>${money(r.cost/r.qty)}</b></div>
            <div><small>十周线</small><b>${money(q?.m10)}</b></div>
            <div><small>占总资产</small><b data-position-weight data-i="${i}">—</b></div>
            <div><small>距十周线</small><b>${pct(gap)}</b></div>
          </div>
          ${tools.tape&&q?wdDailyText(tools.tape,tools.data,r.symbol,true):''}
          <div class="wb-hint">周收 ${esc(snapshot.day)} · ${next}</div>
          <div class="wb-head">
            <small>${r.count>1?r.count+' 批 · ':''}${r.qty} 股　市值 ${amount(r.value)} 元</small>
            <div class="wb-flex">
              ${q && tools.decide?`<button data-decide data-i="${i}">记录判断</button>`:''}
              <button data-risk-symbol="${esc(r.symbol)}" data-i="${i}" aria-expanded="false"
                aria-controls="wd-review-${i}" aria-label="${esc(r.name)} 查看退出条件">查看退出条件</button>
            </div>
          </div>
          ${q?`<details class="wb-line"><summary>均线与阶段证据</summary>${levels(r)}</details>`:''}
          <div id="wd-review-${i}" hidden></div>
        </article>`
      })
      $('[data-lines]').innerHTML=cards.join('')||'<p>没有符合条件的持仓。</p>'
      if(plots.length)releaseCharts=tools.attachCharts($('[data-lines]'),plots)
      showWeights=()=>{
        for(const label of review.querySelectorAll('[data-position-weight]')){
          label.textContent=share(selected[Number(label.dataset.i)].value/currentAssets)
        }
      }
      showWeights()
      $('[data-lines]').onclick=e=>{
        const button=e.target.closest('[data-risk-symbol]')
        if (button) return toggleReview(button,selected[Number(button.dataset.i)],snapshot.day)
        const inspect=e.target.closest('[data-inspect]')
        if (inspect) return tools.inspect(selected[Number(inspect.dataset.i)].symbol)
        const decide=e.target.closest('[data-decide]')
        if (decide) return tools.decide(selected[Number(decide.dataset.i)].symbol)
        const target=e.target.closest('[data-holding]')
        if(target&&tools.inspect&&selected[Number(target.dataset.i)].quote)return tools.inspect(target.dataset.holding)
        if (target && preview) ctx.ui.openStockPreview({...navList[Number(target.dataset.i)],navList})
      }
    }
    $('[data-scope]').onchange=list
    list()
  }

  function clearAccount() {
    releaseBoard?.()
    releaseEditor?.()
    releaseBoard=releaseEditor=null
    $('[data-lot-editor]').replaceChildren()
    if(tools.session&&!disposed&&!session.account)session.heldKeys=[]
    if(rules)$('[data-evidence]').hidden=true
    currentAssets=NaN
    showWeights=()=>{}
    releaseCharts?.()
    releaseCharts=undefined
    closeReview()
    review.replaceChildren()
  }
  async function load() {
    const ticket=++generation
    status.textContent='正在读取登记持仓…'
    clearAccount()
    try {
      const [snapshot,payload]=await Promise.all([tools.getSnapshot(),ctx.api.lotsList()])
      if (disposed || ticket!==generation) return
      if (!snapshot?.day || (tools.current&&!tools.current())) {
        session.account=session.summary=null
        session.heldKeys=[]
        status.textContent='周线暂不可用或已跨周，请刷新行情后再核对。'
        return
      }
      present(snapshot,payload)
      status.textContent=''
    } catch {
      if (disposed || ticket!==generation) return
      session.account=session.summary=null
      clearAccount()
      status.textContent='暂时无法读取登记持仓，请核对账户权限与周线行情后刷新。'
    }
  }
  $('[data-reload]').onclick=()=>{session.account=session.summary=null;return load()}
  load()
  return ()=>{disposed=true; generation++;clearAccount();el.replaceChildren()}
}

// Uses the host lot store. Only explicitly submitted lots leave the form.
// New lots are registration-only. Existing alert conditions are never invented.
function wdRegisterLots(el,ctx,snapshot,lots,tools,reload){
  const market=new Map(snapshot.stocks.map(s=>[s.symbol,s]))
  const name=k=>esc(market.get(k)?.name||k)
  const alert=lot=>!!(lot.remind_date||lot.stop_pct>0||lot.target_pct>0)
  const parent=el.querySelector('[data-lot-editor]')
  parent.innerHTML='<button class="btn primary" data-add-lot>＋ 添加持仓</button><dialog class="wh-dialog" data-lot-form></dialog>'
  const add=parent.querySelector('[data-add-lot]'),dest=parent.querySelector('[data-lot-form]')
  let busy=false,disposed=false
  const hide=()=>{if(!busy){dest.close();dest.replaceChildren()}}
  dest.oncancel=e=>{if(busy)e.preventDefault()}
  function invalidate(){
    if(tools.session){
      tools.session.account=tools.session.summary=null
      tools.session.heldKeys=[]
    }
  }
  function remove(lot){
    dest.setAttribute('aria-label','删除持仓')
    dest.innerHTML=`<h2>删除这笔持仓？</h2>
      <div class="wh-lot-info"><b>${name(lot.symbol)}　${esc(lot.qty)} 股</b><small>${esc(lot.symbol)} · ${esc(lot.buy_date||'日期缺失')} · 每股成本 ${esc(lot.cost_price)} 元</small></div>
      <p>将从观察台和持仓提醒中删除这笔登记${alert(lot)?'及关联的提醒':''}。同股其他批次保留，不会卖出股票或生成交易记录。</p>
      <div class="amber" role="alert"></div><div class="wh-actions"><button type="button" autofocus data-cancel>取消</button><button type="button" data-confirm-delete>确认删除</button></div>`
    dest.querySelector('[data-cancel]').onclick=hide
    const submit=dest.querySelector('[data-confirm-delete]')
    submit.onclick=async()=>{
      if(busy)return
      busy=true
      submit.disabled=true
      submit.textContent='删除中…'
      try{
        if(!tools.current())throw Error()
        const fresh=(await ctx.api.lotsList()).lots.find(x=>x.id===lot.id)
        if(disposed)return
        if(!tools.current()||!fresh||['symbol','qty','cost_price','buy_date','target_pct','stop_pct','remind_date','lead_days'].some(k=>fresh[k]!==lot[k]))throw Error()
        invalidate()
        const result=await ctx.api.lotDelete(lot.id)
        if(!result?.ok)throw Error()
        if(!disposed){dest.close();reload()}
      }catch{
        if(!disposed){
          dest.querySelector('[role=alert]').textContent='未确认删除。请关闭后刷新持仓，检查这笔登记是否有变化。'
          submit.textContent='未确认删除'
        }
      }finally{busy=false}
    }
    dest.showModal()
  }
  function edit(old){
    if(!tools.current())return
    dest.innerHTML='<form class="wb-panel wp-lot"><div class="wb-head"><h3>'+(old?'修改批次':'添加持仓')+'</h3><button type="button" data-cancel>取消</button></div>'+
      '<div class="grid g2"><label>标的<input required autocomplete="off" name="symbol" placeholder="股票名称或代码" '+(old?'readonly':'')+'></label>'+
      '<label>持仓股数<input required name="qty" type="number" min="1" step="1"></label>'+
      '<label>每股成本（元）<input required name="cost" type="number" min="0" step="any"></label>'+
      '<label>买入日期<input required type="date" name="day" max="'+cutoff()+'"></label></div>'+
      '<div data-matches class="wb-flex mt"></div><small>周收估值截至 '+esc(snapshot.day)+'。晚于该日的批次暂不计入本周市值。'+
      (old&&alert(old)?'本批次保留原止盈、止损及到期条件，价格提醒随成本重算。':'可在持仓提醒单独设置通知。')+'</small>'+
      '<div class="wb-head"><span role="alert" class="amber"></span><button type="submit" class="btn primary">保存持仓</button></div></form>'
    const form=dest.querySelector('form'),field=form.elements.symbol,choices=form.querySelector('[data-matches]')
    const error=form.querySelector('[role=alert]'),submit=form.querySelector('[type=submit]')
    const buttons=dest.querySelectorAll('button')
    const match=q=>[...market.keys()].filter(k=>k===q||k.slice(0,6)===q||market.get(k).name===q)
    field.oninput=()=>{
      const q=field.value.trim().toUpperCase()
      const keys=q?[...market.keys()].filter(k=>k.includes(q)||market.get(k).name?.includes(q)).slice(0,7):[]
      choices.innerHTML=keys.map(k=>'<button type="button" data-symbol="'+esc(k)+'">'+name(k)+' '+esc(k)+'</button>').join('')
    }
    choices.onclick=e=>{if(e.target.dataset.symbol){field.value=e.target.dataset.symbol;choices.replaceChildren()}}
    form.querySelector('[data-cancel]').onclick=hide
    if(old){
      field.value=old.symbol
      form.elements.qty.value=old.qty
      form.elements.cost.value=old.cost_price
    }
    form.elements.day.value=old?old.buy_date||'':snapshot.day
    dest.setAttribute('aria-label',old?'修改持仓':'添加持仓')
    dest.showModal()
    field.focus()
    form.onsubmit=async e=>{
      e.preventDefault()
      if(submit.disabled)return
      const symbol=old?[old.symbol]:match(field.value.trim().toUpperCase())
      const qty=form.elements.qty.valueAsNumber,cost=form.elements.cost.valueAsNumber,day=form.elements.day.value
      if(symbol.length!==1||!swingCode(symbol[0])){error.textContent='请在本周行情中选择唯一的股票。';return}
      if(!Number.isSafeInteger(qty)||qty<1||!Number.isFinite(cost)||cost<=0||!swingValidDay(day)||day>cutoff()){
        error.textContent='请核对股数、成本和买入日期。';return
      }
      if(!tools.current()){error.textContent='已跨周，请重新扫描。';return}
      const record={...old,symbol:symbol[0],qty,cost_price:cost,buy_date:day,registration_only:!old||!alert(old)}
      if(!old&&lots.some(l=>l.symbol===symbol[0]&&l.buy_date===day&&l.qty===qty&&l.cost_price===cost)&&!form.querySelector('[data-confirm]')?.checked){
        error.innerHTML='<label><input type="checkbox" data-confirm> 已有相同批次，确认另存一笔</label>';return
      }
      busy=true
      buttons.forEach(b=>b.disabled=true)
      submit.textContent='保存中…'
      try{
        invalidate()
        const result=await ctx.api.lotSave(record)
        if(!result?.ok||result.lot?.symbol!==record.symbol)throw Error()
        if(!disposed&&form.isConnected){dest.close();reload()}
      }catch{
        busy=false
        error.textContent='未确认保存。请刷新核对批次及宿主版本，避免重复登记。'
        buttons.forEach(b=>b.disabled=false)
        submit.textContent='保存持仓'
      }
    }
  }
  add.onclick=()=>edit()
  const onAction=e=>{
    const button=e.target.closest('[data-change-lot],[data-delete-lot]')
    if(!button||disposed||busy||!tools.current())return
    const {changeLot,deleteLot}=button.dataset
    const lot=lots[Number(changeLot??deleteLot)]
    if(!lot?.id)return
    if(changeLot!=null)edit(lot)
    else remove(lot)
  }
  el.addEventListener('click',onAction)
  return ()=>{
    disposed=true
    el.removeEventListener('click',onAction)
    if(dest.open)dest.close()
  }
}
