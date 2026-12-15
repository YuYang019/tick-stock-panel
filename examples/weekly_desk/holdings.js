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
  else if (drawdown>=pause-1e-12) reasons.push('回撤达到 '+Math.round(100*pause)+'%，暂停新增并复核')
  if (swing?.ready!==true || swing.day!==day) reasons.push('同周候选名单待核对')
  if (problem) reasons.push(problem)
  if (!positive(assets) || !positive(peak)) reasons.push('缺少含现金总资产或历史净值高点')
  else if (peak<assets) reasons.push('历史高点不能低于当前总资产')
  else if (verified!==true) reasons.push('请先核对同一账户的净值口径')
  if (!free) reasons.push(count>limit?'已超过持仓上限':'没有持仓空位')
  const transitional=state==='transition'||state==='dry'&&rules?.blockDry===false
  if (transitional) {
    if (count) reasons.push('过渡期仅跟踪空仓试验')
    else if (!Array.isArray(swing.reversal) || !swing.reversal.some(s=>typeof s==='string' && /^\d{6}\.(SH|SZ|BJ)$/.test(s))) {
      reasons.push('未确认符合条件的放量收复信号')
    }
  } else if (state!=='up') reasons.push('仅观察，继续复核已有持仓')
  if (!Number.isFinite(cash)||cash<0) reasons.push('现金与持仓待核对')
  else if (!rules&&cash+1e-8<target*(transitional ? .5 : 1)) reasons.push('现金低于单股目标金额')
  const trial=!reasons.length && transitional
  const review=!reasons.length && state==='up'
  return {state,marketLabel,limit,free,target,drawdown,lock,reasons,trial,review}
}

// One account at a time. Persist only explicitly submitted host lots. Never place orders.
function mountHoldings(el, ctx, tools) {
  const demo = !!(ctx.demo || tools.demo)
  const locks=tools.holdingLocks || new Set()
  const {rules,session={}}=tools
  let releaseTrades, adviceTicket=0
  el.innerHTML = `
    <style>
      .wd-book {
        --line:var(--bd,light-dark(#dce3ea,#2b313c));--wash:var(--bg,light-dark(white,#15191f));
        --subtle:var(--lift,light-dark(#f1f5f8,#1c222c));--muted:var(--dim,light-dark(#516171,#a0adbe));
        --brand:var(--teal,light-dark(#087065,#58ded1));--caution:var(--amber,light-dark(#895106,#f3bf70));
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
      .wd-book .wd-budget input[type=text] {width:130px}
      .wd-book .wd-budget label {font-size:13px}
      .wd-book [data-budget-verified] {accent-color:var(--brand);vertical-align:middle}
      .wd-book .wb-hint {border-radius:8px;padding:10px 13px;background:var(--subtle);font-size:13px}
      .wd-book .wb-alert {background:var(--warm);color:var(--caution)}
      .wd-book .wb-gauge {height:7px;margin:13px 0 32px;background:var(--line);position:relative;border-radius:4px}
      .wd-book .wb-gauge i {height:100%;display:block;background:var(--brand);border-radius:4px}
      .wd-book .wb-gauge i::after {
        content:"";display:block;float:right;width:12px;height:12px;border-radius:50%;
        background:var(--brand);border:2px solid var(--wash);transform:translate(50%,-2px);box-sizing:border-box
      }
      .wd-book .wb-gauge span {position:absolute;top:-4px;height:15px;border-left:2px solid var(--caution)}
      .wd-book .wb-gauge small {position:absolute;top:14px;white-space:nowrap;transform:translateX(-50%)}
      .wd-book .wb-key {font-size:13px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 8px}
      .wd-book .wb-key b {color:var(--caution)}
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
      .wd-book .wd-strip {height:6px;background:var(--line);border-radius:5px;margin:6px 0 0;overflow:hidden}
      .wd-book .wd-scenarios {display:grid;gap:6px;margin:10px 0}
      .wd-book .wd-scenarios>div {display:grid;grid-template-columns:50px 1fr minmax(118px,auto);align-items:center;gap:10px;font-size:13px;text-align:right;color:var(--muted)}
      .wd-book .wd-scenarios>div.on {color:var(--caution);font-weight:600}
      .wd-book .wd-scenarios .wd-strip {margin:0}
      .wd-book .wd-scenarios .on i {background:var(--caution)}
      .wd-book .wd-strip i {display:block;height:100%;background:var(--brand)}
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
        .wd-book .wb-gauge small {font-size:11px}
        .wd-book .wb-gauge span:first-of-type small {transform:translateX(-85%)}
        .wd-book .wb-gauge span:last-of-type small {transform:translateX(-40%)}
      }
    </style>
    <section class="wd-book">
      <div data-lot-editor></div>
      <details data-account open>
      <summary>账户详情 · <span data-account-name>先核对总资产与历史净值高点</span></summary>
      <div class="wb-head">
        <div class="wb-flex"><label>来源 <select data-book><option value="">持仓提醒 · 登记批次</option></select></label>
          <button data-reload>刷新</button>${demo ? '<span class="tag hot">虚构持仓示例</span>' : '<a href="/lots">持仓提醒 ↗</a><a href="/paper">模拟盘 ↗</a>'}
        </div>
        <small>模拟盘只读 · 不会下单</small>
      </div>
      <small role="status" data-status></small>
      <div data-budget></div>
      </details>
      <div data-trades></div>
      <details data-evidence open><summary>持仓明细、退出复核与压力测试 · 标准周线口径</summary>
      <div data-review></div></details>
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
  let currentAssets=NaN, showWeights=()=>{}
  let releaseCharts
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
      active.dispose=mountRiskReview(panel,ctx,{symbol,name,buyDate,weekDay,...(rules?{peakDrop:rules.peakDrop}:{})})
    } catch {
      panel.textContent='退出复核暂不可用。请核对扩展版本，或收起后重试。'
    }
  }

  function showBudget(snapshot,payload,paper,rows,incomplete) {
    const entryPct=Math.round(100*(rules?.entry??.2))
    const pause=Math.round(100*(rules?.pause??.3)),stop=Math.round(100*(rules?.lock??.4))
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
      incomplete||rows.some(r=>!r.complete || !positive(r.value) || !Number.isSafeInteger(r.qty))?'持仓日期、价格或周线依据不全':''
    const entry='type="text" inputmode="decimal" autocomplete="off" placeholder="待核对"'
    budget.innerHTML=`<section class="wd-budget">
      <div class="wb-panel">
        <div class="wb-head"><div class="wb-flex"><h3>账户概况</h3><small>周线截至 ${day}</small></div>
          ${rules?'<small>持仓上限 '+rules.slots+' 只 · 可在交易规则修改</small>':'<label>持仓上限 <select data-budget-limit><option value="2">2 只</option><option value="3">3 只</option></select></label>'}
        </div>
        <div class="wb-flex">
          ${paper?'':'<label>含现金总资产 / 元 <input data-budget-assets '+entry+'></label>'}
          <label>历史净值高点 / 元 <input data-budget-peak ${entry}></label>
          <label><input type="checkbox" data-budget-verified autocomplete="off"> 已核对全部持仓与同口径净值，已调整出入金</label>
          ${rules?'<small>勾选后将持仓、总成本、净值、星标和规则发往本工作台试算，不保存试算请求。</small>':''}
        </div>
        <div data-budget-status role="status"></div>
        <details>
          <summary>仓位与净值口径</summary>
          <small>回撤 ${pause}% 暂停新增，${stop}% 锁定本账户至离开观察台。该提示无法保证实际亏损上限。切换来源或刷新后需重新核对。</small>
          <small>${entryPct}% 是总资产中的首次建仓参考目标，实际仓位可随价格漂移。个股还需核对涨幅、可用现金和近 20 日均成交额的 1% 上限。仅复盘，不自动调仓。</small>
        </details>
      </div>
    </section>`
    const limit=$('[data-budget-limit]'),peak=$('[data-budget-peak]'),verified=$('[data-budget-verified]')
    const nav=paper?null:$('[data-budget-assets]')
    const fingerprint=JSON.stringify([key,snapshot.day,snapshot.swing?.source_id,payload.cash,payload.total,problem,
      rows.map(r=>[r.symbol,r.buyDate,r.qty,r.cost,r.value,r.sellable])])
    const saved=session.account?.fingerprint===fingerprint?session.account:null
    const draft=session.account?.id===book.value?session.account:null
    const cycles=saved?.cycles||new Set()
    if(limit)limit.value='2'
    peak.value=draft?.peak||''
    verified.checked=saved?.verified||false
    if (nav) nav.value=draft?.nav||''
    const read=input=>{
      const value=input.value.trim()
      return /^\d+(?:\.\d{1,2})?$/.test(value)&&Number(value)<=Number.MAX_SAFE_INTEGER/100 ? Number(value) : NaN
    }
    async function update() {
      const ticket=++adviceTicket
      const assets=paper?payload.total:read(nav)
      const cash=paper?payload.cash:incomplete?NaN:Math.round((assets-invested)*100)/100
      const inputs={day:snapshot.day,swing:snapshot.swing,count:rows.length,cap:Number(limit?.value),
        assets,peak:read(peak),cash,verified:verified.checked && paperMatch,locked:locks.has(key),rules,
        problem:tools.current&&!tools.current()?'已跨周，请重新扫描':problem}
      const b=holdingBudget(inputs)
      if (b.lock) locks.add(key)
      let plan
      if(rules){
        // A quick visit to this tab may finish before advice returns. Retain
        // the last verified recap only for an identical ledger and decision input.
        const context=JSON.stringify([fingerprint,assets,inputs.peak,[...cycles],[...tools.watch],rules])
        const recap=inputs.verified&&!inputs.problem&&session.account?.context===context?session.account.recap:null
        session.account={context,recap,fingerprint,id:book.value,peak:peak.value,nav:nav?.value,verified:verified.checked,cycles}
        releaseTrades?.()
        releaseTrades=null
        const view=$('[data-trades]')
        view.replaceChildren()
        if(inputs.verified&&!inputs.problem&&tools.data.planReady&&Number.isFinite(b.drawdown)&&
          Number.isFinite(cash)&&cash>=0&&invested<=assets+.01){
          view.textContent='正在核对当周仓位…'
          $('[data-budget-status]').replaceChildren()
          try{
            plan=await wdFetchAdvice(ctx.api,inputs,rows,cycles,tools)
          }catch{
            plan={blocked:'无法核对当周仓位，请检查持仓后刷新重试'}
          }
          if(disposed||ticket!==adviceTicket)return
          if(tools.current&&!tools.current())plan={blocked:'已跨周，请重新扫描'}
          view.replaceChildren()
        }else{
          plan={blocked:inputs.problem||(!tools.data.planReady?'同周规则数据待核对':'先核对账户与净值')}
        }
        const confirmed=plan.ready===true
        $('[data-evidence]').open=!confirmed
        $('[data-evidence]').hidden=!rows.length&&!incomplete
        $('[data-account]').open=!confirmed
        $('[data-account-name]').textContent=(paper?book.selectedOptions[0].textContent:'登记批次')+
          (confirmed?' · 已核对 · 净值回撤 '+share(b.drawdown):' · 请核对全部持仓与净值')
        if(!confirmed)delete session.account.recap
        if(confirmed)tools.onReview?.(plan)
        if(confirmed)releaseTrades=wdTradePanel(view,plan,tools,symbol=>{
          if(cycles.has(symbol))cycles.delete(symbol)
          else cycles.add(symbol)
          session.selected=symbol
          update()
        })
      }
      const title=b.lock?'风险锁定':plan?(plan.blocked?'暂停新增':'账户核对完成'):b.review?'仅复核趋势候选':b.trial?'空仓过渡 · 仅模拟观察':'暂停新增'
      const detail=plan?(inputs.problem||plan.blocked||'每只股票的买卖条件见下方建议。'):b.trial?'放量收复仅模拟 1 只，'+Math.round(100*(rules?.trial??.1))+'% 参考金额 '+amount(assets*(rules?.trial??.1))+' 元。':
        b.review?'账户与大盘条件已核对，仍需单独检查个股。':b.reasons.join(' · ')
      // Do not round a value just below a threshold onto that threshold.
      const loss=Number.isFinite(b.drawdown)?(Math.floor(b.drawdown*1e4+1e-8)/100).toFixed(2)+'%':'—'
      const usable=positive(assets) && paperMatch && !incomplete && cash>=0
      currentAssets=usable?assets:NaN
      showWeights()
      const drift=usable?rows.map(r=>{
        const w=r.value/assets,delta=Math.round((w-entryPct/100)*1000)/10
        return '<span>'+esc(r.name)+' '+share(w)+'（'+(delta>0?'+':'')+delta.toFixed(1)+' 个百分点）</span>'
      }).join(''):''
      const warning=plan?!!plan.blocked:b.reasons.length>0
      const width=Number.isFinite(b.drawdown)?Math.min(100,b.drawdown*100):0
      $('[data-budget-status]').innerHTML=`
        <div class="wb-group wb-hint ${warning?'wb-alert':''}">
          <b>${title}　·　中证全指${b.marketLabel}</b>　${detail}
        </div>
        <div class="metrics">
          ${metric('含现金总资产 / 元',positive(assets)?amount(assets):'—',paper?'模拟盘估值':'手动核对')}
          ${metric('现金 / 元',amount(cash),paper?'模拟盘余额':'总资产减持仓市值')}
          ${metric('持仓占比',usable?share(invested/assets):'—','占含现金总资产')}
          ${metric('持仓 / 上限',rows.length+' / '+b.limit+' 只',incomplete?'空位待核':'空位 '+b.free+' 只')}
        </div>
        <div class="wb-totals">
          <div>
            <div class="wb-key">距净值高点回撤　<b>${loss}</b><small>净值高点 ${amount(read(peak))} 元</small></div>
            <div class="wb-gauge" aria-hidden="true">
              ${Number.isFinite(b.drawdown)?'<i style="width:'+width+'%"></i>':''}
              <span style="left:${pause}%"></span><span style="left:${stop}%"></span>
              <small style="transform:none;left:0">回撤 ${pause}% 暂停新增 · ${stop}% 锁定</small>
            </div>
          </div>
          <div class="wb-hint">
            常规单股参考目标　<b>${amount(b.target)} 元</b>（总资产的 ${entryPct}%）
            ${drift?'<details><summary>各股占比与目标偏差</summary><div class="wb-flex">'+drift+'</div></details>':''}
          </div>
        </div>`
    }
    const edited=()=>{verified.checked=false;update()}
    if (nav) nav.oninput=edited
    peak.oninput=edited
    if(limit)limit.onchange=update
    verified.onchange=update
    update()
  }

  function present(snapshot, payload, paper) {
    const data = paper ? payload.holdings ?? [] : payload.lots
    if(!paper&&!demo&&ctx.api.lotSave&&tools.current){
      wdRegisterLots($('[data-lot-editor]'),ctx,snapshot,data,tools,()=>{
        load()
      })
    }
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
      if(paper&&Number.isSafeInteger(item.available_qty)&&item.available_qty>=0&&item.available_qty<=item.qty)
        row.sellable=(row.sellable??0)+item.available_qty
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
    if(tools.session)session.heldKeys=rows.map(r=>r.symbol)
    for (const r of rows) {
      const q=r.quote
      r.name=q?.name || r.symbol
      r.sector=q?.l1_name
      Object.assign(r,holdingWeek(q))
    }
    rows.sort((a,b)=>Number(b.confirmed)-Number(a.confirmed)
      || Number(b.risk)-Number(a.risk) || (b.value||0)-(a.value||0))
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
      review.innerHTML=`<div class="wb-panel wb-group">${paper?'该账户暂无持仓。':'暂无有效批次。请先添加持仓，或选择已有模拟盘。'}<small>${warnings.join(' · ')}</small></div>`
      return
    }
    const basis=paper?'账户总资产':'已定价持仓'
    const note=paper ? `当前模拟盘${payload.estimating?'盘中估值':'估值'}，权重包含现金。行情缺失时宿主可能按成本计价。仅技术状态采用周线日期。`
                     : '持仓市值按登记股数和当周未复权收盘价估算。请在持仓提醒中核对卖出、分红和送转后的数量与成本。'
    const weakValue=sum(weak)
    const weakLabel=weak.length||priced.some(r=>r.known)?share(weight(weakValue)):'—'
    const max=priced.reduce((v,r)=>Math.max(v,r.value),0)
    review.innerHTML=`
      ${warnings.length?'<p class="wb-group wb-alert wb-hint">'+warnings.join(' · ')+'</p>':''}
      <div class="wb-head"><h3>持仓逐只复核</h3>
        <div class="wb-flex"><small>转弱优先 · ${rows.filter(r=>r.risk).length} 只需要复核</small>
          <select data-scope aria-label="持仓范围"><option value="all">全部持仓</option>
            <option value="risk">仅看转弱</option><option value="unknown">数据不完整</option>
          </select>
        </div>
      </div>
      <div data-lines></div>
      <small class="wb-group">${note}</small>
      <details class="wb-panel" data-stress>
        <summary>行业集中与压力测试　·　已识别转弱权重 ${weakLabel}（占${basis}）</summary>
        <small>${snapshot.day ? '周线截至 '+esc(snapshot.day)+' · '+esc(snapshot.source) : '周线暂不可用，仅显示模拟盘估值'}</small>
        <div class="metrics">
          ${metric(basis+' / 元',amount(paper||priced.length?total:NaN),paper?'现金 '+amount(payload.cash):'已定价 '+priced.length+' / '+rows.length+' 只')}
          ${metric('最大单股权重',share(weight(max)),esc(priced.find(r=>r.value===max)?.name || '—'))}
          ${metric('最大行业权重',share(weight(groups[0]?.[1])),esc(groups[0]?.[0] || '—'))}
          ${metric('已识别转弱权重',weakLabel,weak.length+' 只可估值')}
        </div>
        ${groups.length ? `<div class="wd-sector">${groups.slice(0,4).map(([name,v])=>`
          <div><div class="wb-key"><span>${esc(name)}</span><b>${share(weight(v))}</b></div>
          <div class="wd-strip"><i style="width:${positive(total)?Math.min(weight(v)*100,100):0}%"></i></div></div>`).join('')}</div>` : ''}
        <div class="wb-flex wb-group"><label>若转弱持仓同时再跌 <select data-shock aria-label="转弱持仓跌幅">
          ${[5,10,20].map(x=>`<option value="${x}" ${x===shock?'selected':''}>${x}%</option>`).join('')}
        </select></label><b data-impact></b></div>
        ${weakValue>0?`<div class="wd-scenarios" aria-label="转弱持仓压力测试 · 估计减少金额">${[5,10,20].map(n=>`<div data-scenario="${n}"><span>跌 ${n}%</span>
          <div class="wd-strip"><i style="width:${n*5}%"></i></div><span>−${amount(weakValue*n/100)} 元</span></div>`).join('')}</div>`:''}
        <small>转弱指周收低于十周线或三十周线，或近四周加速后周收低于五周线。每只只计一次，其他资产价格不变。情景估算不代表预测。</small>
      </details>
      <details class="wb-panel">
        <summary>持仓复核口径</summary>
        <small>距十周线按前复权周收相对十周线的偏离计算。持仓成本和浮动使用登记成本或模拟盘估值。</small>
        <small>到线幅度从本周复权收盘价算至当周均线。趋势看十周线，周期反转另看二十四周线。首次跌破相对上周判断，连续两周按各周十周线确认。</small>
        <small>“破位后收复 · 观察”指此前 13 周有连续破位，现收于十周线和上行的三十周线上，周收高于前四周收盘高点。公开形态不取消持仓风险记录。</small>
        <small>浮盈按估值与持有成本计算，批次成本按股数加权。退出复核按需读取行情，不计入上方压力测试。</small>
      </details>`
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
      releaseCharts?.()
      releaseCharts=undefined
      closeReview()
      const scope=$('[data-scope]').value
      const selected=rows.filter(r=>scope==='all'||(scope==='risk'?r.risk:!r.complete||!positive(r.value)||!r.sector))
      const navList=selected.map(({symbol,name})=>({symbol,name}))
      const plots=[]
      function miniChart({symbol,quote,name}){
        if(!positive(quote?.close))return ''
        if(tools.attachCharts && swingCode(symbol)){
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
          gap<0?'已跌破十周线。核对下一个完整周收盘，区分持续失守和收回。':
          q.danger===true?'加速后回落，复核五周线和峰值回撤，跟踪下一周的收盘位置。':
          r.risk?'长周期转弱，核对周收能否重回三十周线。':
          !r.complete?'周线依据不足，请补齐数据再作判断。':
          '下周复核十周线，周期反转同时检查二十四周线。'
        return `<article class="wb-panel wb-holding">
          <div class="wb-head">
            <div class="wb-flex">
              <button data-holding="${esc(r.symbol)}" data-i="${i}" ${preview||q&&tools.inspect?'':'disabled'}>
                ${esc(r.name)}${q&&tools.inspect?' ›':preview?' ↗':''}
              </button>
              <small>${esc(r.symbol)} · ${esc(r.sector||'行业未知')}</small>
              ${tags}
            </div>
            ${q && tools.inspect?`<button data-inspect data-i="${i}">查看周线 ›</button>`:''}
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
                aria-controls="wd-review-${i}" aria-label="${esc(r.name)} 退出复核">退出复核</button>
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
    $('[data-lot-editor]').replaceChildren()
    ++adviceTicket
    if(tools.session&&!disposed&&!session.account)session.heldKeys=[]
    releaseTrades?.()
    releaseTrades=null
    if(rules){
      $('[data-trades]').replaceChildren()
      $('[data-account]').open=true
      $('[data-account-name]').textContent='待核对'
      $('[data-evidence]').hidden=true
    }
    currentAssets=NaN
    showWeights=()=>{}
    releaseCharts?.()
    releaseCharts=undefined
    closeReview()
    budget.replaceChildren()
    review.replaceChildren()
  }
  async function load() {
    const id=book.value
    const ticket=++generation
    status.textContent='正在读取持仓与周线…'
    clearAccount()
    try {
      const weekly=Promise.resolve().then(()=>tools.getSnapshot()).catch(()=>null)
      const [snapshot,payload]=await Promise.all([weekly,id ? ctx.api.paperOverview(id) : ctx.api.lotsList()])
      if (disposed || ticket!==generation) return
      if (id && payload.account_id && payload.account_id!==id) throw new Error('Account mismatch')
      if (id && payload.initialized===false) {
        session.account=null
        session.heldKeys=[]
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
      session.account=null
      clearAccount()
      status.textContent='无法读取所选持仓或周线，请核对账户权限、行情和行业归档，或切换来源。'
    }
  }
  async function refresh(restore=false) {
    if(!restore&&session.account)delete session.account.recap
    const id=restore&&session.account?session.account.id:book.value
    const ticket=++generation
    book.disabled=true
    clearAccount()
    status.textContent='读取账户列表…'
    let accounts
    try {accounts=(await ctx.api.paperAccounts()).accounts} catch {accounts=null}
    if (disposed || ticket!==generation) return
    book.disabled=false
    book.options.length=1
    const AccountOption=book.ownerDocument?.defaultView?.Option ?? Option
    for (const a of accounts||[]) book.add(new AccountOption('模拟盘 · '+(a.name||a.id),a.id))
    book.value=id
    if (id && book.value!==id) {
      review.replaceChildren()
      book.selectedIndex=-1
      session.account=null
      session.heldKeys=[]
      status.textContent='该账户不可用，请重新选择持仓来源。'
      return
    }
    await load()
    if (!disposed && generation===ticket+1 && !accounts) status.textContent+=' 模拟盘账户列表不可用。'
  }
  $('[data-reload]').onclick=()=>{session.account=null;return refresh()}
  book.onchange=()=>{session.account=null;return load()}
  refresh(true)
  return ()=>{disposed=true; generation++;clearAccount();el.replaceChildren()}
}

// Uses the host lot store. Only explicitly submitted lots leave the form.
// New lots are registration-only. Existing alert conditions are never invented.
function wdRegisterLots(el,ctx,snapshot,lots,tools,reload){
  const market=new Map(snapshot.stocks.map(s=>[s.symbol,s]))
  const name=k=>esc(market.get(k)?.name||k)
  const alert=lot=>!!(lot.remind_date||lot.stop_pct>0||lot.target_pct>0)
  el.innerHTML='<div class="wb-head"><div><b>登记持仓　→　核对账户　→　查看建议</b><small>与持仓提醒共用批次。新登记不会创建提醒或订单。</small></div><button class="btn primary" data-add-lot>＋ 添加持仓</button></div>'+
    '<div data-lot-form></div><details '+(!lots.length?'hidden':'')+'><summary>查看或修改登记批次 · '+lots.length+' 笔</summary>'+
    lots.map((lot,i)=>'<div class="wb-head cut"><span>'+name(lot.symbol)+'　'+esc(lot.symbol)+'<small>'+esc(lot.buy_date||'日期缺失')+' · '+esc(lot.qty)+' 股 · 成本 '+esc(lot.cost_price)+(alert(lot)?' · 已设提醒':'')+'</small></span><button data-change-lot="'+i+'">修改</button></div>').join('')+'</details>'
  const add=el.querySelector('[data-add-lot]'),dest=el.querySelector('[data-lot-form]')
  function edit(old){
    dest.innerHTML='<form class="wb-panel wp-lot"><div class="wb-head"><h3>'+(old?'修改批次':'添加持仓')+'</h3><button type="button" data-cancel>取消</button></div>'+
      '<div class="grid g2"><label>标的<input required autocomplete="off" name="symbol" placeholder="股票名称或代码" '+(old?'readonly':'')+'></label>'+
      '<label>持仓股数<input required name="qty" type="number" min="1" step="1"></label>'+
      '<label>每股成本（元）<input required name="cost" type="number" min="0" step="any"></label>'+
      '<label>买入日期<input required type="date" name="day" max="'+cutoff()+'"></label></div>'+
      '<div data-matches class="wb-flex mt"></div><small>周收估值截至 '+esc(snapshot.day)+'。晚于该日的批次暂不计入周线建议。'+
      (old&&alert(old)?'本批次保留原止盈、止损及到期条件，价格提醒随成本重算。':'可在持仓提醒单独设置通知。')+'</small>'+
      '<div class="wb-head"><span role="alert" class="amber"></span><button type="submit" class="btn primary">保存持仓</button></div></form>'
    const form=dest.querySelector('form'),field=form.elements.symbol,choices=form.querySelector('[data-matches]')
    const error=form.querySelector('[role=alert]'),submit=form.querySelector('[type=submit]')
    const buttons=el.querySelectorAll('button')
    const match=q=>[...market.keys()].filter(k=>k===q||k.slice(0,6)===q||market.get(k).name===q)
    field.oninput=()=>{
      const q=field.value.trim().toUpperCase()
      const keys=q?[...market.keys()].filter(k=>k.includes(q)||market.get(k).name?.includes(q)).slice(0,7):[]
      choices.innerHTML=keys.map(k=>'<button type="button" data-symbol="'+esc(k)+'">'+name(k)+' '+esc(k)+'</button>').join('')
    }
    choices.onclick=e=>{if(e.target.dataset.symbol){field.value=e.target.dataset.symbol;choices.replaceChildren()}}
    form.querySelector('[data-cancel]').onclick=()=>dest.replaceChildren()
    if(old){
      field.value=old.symbol
      form.elements.qty.value=old.qty
      form.elements.cost.value=old.cost_price
    }
    form.elements.day.value=old?old.buy_date||'':snapshot.day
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
      buttons.forEach(b=>b.disabled=true)
      submit.textContent='保存中…'
      try{
        if(tools.session?.account){
          tools.session.account.verified=false
          delete tools.session.account.recap
        }
        const result=await ctx.api.lotSave(record)
        if(!result?.ok||result.lot?.symbol!==record.symbol)throw Error()
        if(form.isConnected)reload()
      }catch{
        error.textContent='未确认保存。请刷新核对批次及宿主版本，避免重复登记。'
        buttons.forEach(b=>b.disabled=false)
        submit.textContent='保存持仓'
      }
    }
  }
  add.onclick=()=>edit()
  el.querySelectorAll('[data-change-lot]').forEach(b=>b.onclick=()=>edit(lots[Number(b.dataset.changeLot)]))
}
