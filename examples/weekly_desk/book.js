// Only the active desk session owns this projection. It never enters the public snapshot.
function wdBookSummary(rows,incomplete){
  const good=rows.filter(r=>Number.isFinite(r.value)&&r.value>0)
  const value=good.reduce((v,r)=>v+r.value,0)
  const cost=good.reduce((v,r)=>v+r.cost,0)
  const partial=incomplete||good.length!==rows.length
  const held=rows.filter(r=>r.quote&&swingCode(r.symbol)).map(r=>{
    const q=r.quote,known=q.close>0&&q.m10>0,weak=known&&q.close<q.m10
    return {symbol:r.symbol,qty:r.qty,cost:r.cost/r.qty,weak,line:q.m10,
      label:known?weak?'低于十周线':'守住十周线':'缺少周线',
      reason:known?'周收盘比十周线'+(weak?'低':'高')+' '+weeklyUI.pct(Math.abs(q.close/q.m10-1),2,false):'等待完整行情'}
  })
  const positions=rows.filter(r=>swingCode(r.symbol)&&Number.isSafeInteger(r.qty)&&r.qty>0).map(({symbol,qty})=>({symbol,qty}))
  return {positions,count:rows.length,held,partial,value,gain:good.length?value-cost:null,rate:cost>0?value/cost-1:null}
}

// Carry a holding's exit basis within this mounted desk only. Matching a symbol
// alone is unsafe after a sale and a fresh registration under the same code.
function wdLotCycles(session,lots){
  const chosen=session.cycleLots??=new Map()
  const present=new Map()
  for(const x of lots){
    const k=x.symbol?.trim().toUpperCase()
    if(!k||x.id==null)continue
    if(!present.has(k))present.set(k,new Set())
    present.get(k).add(x.id)
  }
  for(const [k,ids] of chosen){
    if(!ids.some(id=>present.get(k)?.has(id)))chosen.delete(k)
  }
  return new Set(chosen.keys())
}
function wdBookPanel(el,ctx,tools,account){
  const {snapshot,payload,rows,problem,incomplete,locks,showWeights}=account
  const {session,data,rules}=tools
  const {ic,btn,num,ret,pct,ratio}=weeklyUI
  const $=s=>el.querySelector(s)
  const amount=x=>Number.isFinite(x)?x.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
  const signed=x=>(x>0?'+':'')+amount(x)
  const colour=x=>x>0?'red':x<0?'green':''
  const key='lots'
  const {day}=snapshot
  const summary=wdBookSummary(rows,incomplete)
  const {held,value,gain,partial}=summary
  const facts=new Map(held.map(i=>[i.symbol,i]))
  const lots=payload.lots
  const editor=!ctx.demo&&!tools.demo&&ctx.api.lotSave&&tools.current
  const fingerprint=JSON.stringify([key,day,snapshot.swing?.source_id,problem,
    rows.map(r=>[r.symbol,r.buyDate,r.qty,r.cost,r.value])])
  const previous=session.account?.fingerprint===fingerprint?session.account:null
  const cycles=wdLotCycles(session,lots)
  const state=session.account=previous||{fingerprint,cycles}
  const dynamic=typeof wdPortfolioMark==='function'
  if(dynamic)wdPortfolioMark(summary,data,rules,cycles)
  session.summary=summary
  function firstRisk(){
    const risk=held.filter(i=>i.weak)
    return risk.length?esc(rows.find(r=>r.symbol===risk[0].symbol).name)+(risk.length>1?'等 '+risk.length+' 只':'')+'低于退出线':
      !rows.length?'暂无计入的持仓':partial||rows.some(r=>!r.known)||held.some(i=>!(i.line>0))?'部分资料不完整':'持仓均守住退出线'
  }
  const board=$('[data-board]'),chart=$('[data-chart]')
  let ticket=0,stopChart,disposed=false
  function actions(i){
    if(!editor||!lots[i]?.id)return ''
    const label=esc(lots[i].symbol)
    return `<div class="wh-ops"><button data-change-lot="${i}" aria-label="修改 ${label}">修改</button>
      ${ctx.api.lotDelete?'<button class="wh-delete" data-delete-lot="'+i+'" aria-label="删除 '+label+'">'+ic('trash',13)+'删除</button>':''}</div>`
  }
  const linked=new Map()
  lots.forEach((l,i)=>{
    if(l.buy_date>day||!Number.isFinite(l.qty)||l.qty<=0)return
    const k=l.symbol?.trim().toUpperCase()
    if(!k)return
    if(!linked.has(k))linked.set(k,[])
    linked.get(k).push(i)
  })
  const line=i=>{
    const lot=lots[i]
    return `<div class="wh-lot"><span>${esc(lot.symbol)}　${esc(lot.buy_date||'日期缺失')}　${esc(lot.qty)} 股　成本 ${num(lot.cost_price)} 元${lot.target_pct||lot.stop_pct||lot.remind_date?' · 已设置提醒':''}</span>${actions(i)}</div>`
  }
  const included=new Set([...linked.values()].flat())
  const skipped=lots.map((_,i)=>i).filter(i=>!included.has(i))
  function row(r,i){
    const q=r.quote,x=facts.get(r.symbol),indexes=linked.get(r.symbol)||[]
    const profit=r.value-r.cost,price=q?.raw_close
    const change=ratio(q?.close,q?.prev_close)
    const flag=x?.weak?'amber':x?.line>0?'blue':'quiet'
    return `<div class="wh-row" data-idx="${i}">
      <button class="wh-name" data-select-stock="${i}" data-holding="${esc(r.symbol)}"><b>${esc(r.name)}</b><small>${esc(r.symbol)}</small></button>
      <span class="plot mini" ${x?'data-mode="mini" data-bars="26" data-plot="'+r.symbol+'"':''}></span>
      <span class="wh-num">${r.qty.toLocaleString('zh-CN')} 股<small>成本 ${num(r.cost/r.qty)}</small></span>
      <span class="wh-num">${num(price)}<small>${ret(change,2)}</small></span>
      <span class="wh-num ${colour(profit)}">${signed(profit)}<small>${ret(ratio(r.value,r.cost),2)}</small></span>
      <span class="wh-why" data-pf-state="${i}"><span class="wh-state ${flag}">${ic(x?.weak?'caution':x?.line>0?'check':'help',13)}${x?.label||'缺少周线'}</span>
      <span>${x?.weak?'优先看风险':x?.line>0?'继续跟踪':''}</span><small>${x?.reason||'等待完整行情'}</small></span>
      ${indexes.length>1?'<button class="wh-toggle" data-batches="'+i+'" aria-expanded="false">'+indexes.length+' 笔登记 '+ic('next',13)+'</button>':actions(indexes[0])||'<small>只读</small>'}
    </div>${indexes.length>1?'<div class="wh-batches" data-lots="'+i+'" hidden>'+indexes.map(line).join('')+'</div>':''}`
  }
  board.innerHTML=`<div class="panel wh-list">
    <div class="wh-stats" ${!rows.length&&!partial?'hidden':''}>
      <div><small>${partial?'已计价':''}持仓市值（元）</small><strong>${rows.length&&!value?'待核对':amount(value)}</strong></div>
      <div><small>浮动盈亏（元）</small><strong class="${colour(gain)}">${signed(gain)}</strong> ${ret(summary.rate,2)}</div>
      <div><small>需要关注</small><b data-pf-first class="${held.some(i=>i.weak)?'amber':''}">${firstRisk()}</b></div>
      <small>${esc(day)} 周收<br>${partial?'仅汇总可估值部分':rows.length+' 只股票'}</small>
    </div>
    <div class="wh-funds" data-funds hidden></div>
    ${dynamic?'<details class="pf-summary" data-pf-tabs><summary data-pf-tab="risk">组合风险 <span data-pf-status></span></summary><div data-portfolio-risk></div></details>':''}
    ${rows.length?'<div class="wh-row wh-head"><span>股票</span><span>近 26 周</span><span>股数 / 成本</span><span>周收盘价</span><span>浮动盈亏</span><span>持仓状态</span><span>操作</span></div>'+rows.map(row).join(''):'<div class="empty">'+(skipped.length?'本周没有可估值的登记。':'暂无已登记持仓。添加后可查看盈亏和风险。')+'</div>'}
    ${skipped.length?'<div class="wh-extra"><b>未计入周收估值 · 买入晚于周收日或数量缺失</b>'+skipped.map(line).join('')+'</div>':''}
    ${rows.length?'<div class="wh-help"><span>'+ic('help',14)+' 点股票查看走势和退出条件</span><span>盈亏按原价计算，均线用前复权价</span></div>':''}
  </div>`
  const review=dynamic?wdPortfolioDisclosure(board,tools,summary):null
  const stopMini=tools.attachCharts(board,rows.filter(r=>facts.has(r.symbol)).map(r=>({symbol:r.symbol})))
  const msg=$('[data-book-note]'),funds=$('[data-funds]')
  const dialog=$('[data-calc]')
  dialog.innerHTML=`<form><h2>账户金额与回撤</h2>
    <p>用于本页仓位上限和回撤核对。不填写也能看持仓盈亏和走势。</p>
    <label>${esc(day)} 收盘时总资产（元）<input data-budget-assets required inputmode="decimal" autocomplete="off"></label>
    <small>填入已登记的股票市值 ${amount(value)} 元加现金。请确认已登记全部持仓。</small>
    <label>账户最高金额（元，选填）<input data-budget-peak inputmode="decimal" autocomplete="off"></label>
    <small>高点后有入金就加上，有出金就减去。金额仅本页使用，刷新后清除。</small>
    <div role="alert" class="amber"></div><div class="wh-actions"><button type="button" data-cancel>取消</button><button type="submit" class="btn primary" data-budget-verified>确认金额</button></div>
  </form>`
  const nav=$('[data-budget-assets]'),peak=$('[data-budget-peak]')
  function resetFields(){
    nav.value=state.nav||''
    peak.value=state.peak||''
    dialog.querySelector('[role=alert]').textContent=''
  }
  resetFields()
  const open=$('[data-open-calc]')
  open.disabled=false
  open.onclick=()=>{resetFields();dialog.showModal()}
  dialog.querySelector('[data-cancel]').onclick=()=>dialog.close()
  function focus(i){
    const r=rows[i]
    if(!r)return
    session.selected=r.symbol
    for(const b of board.querySelectorAll('[data-select-stock]')){
      const selected=b.dataset.selectStock===String(i)
      b.setAttribute('aria-pressed',String(selected))
      b.closest('.wh-row').classList.toggle('wh-selected',selected)
    }
    const q=r.quote,x=facts.get(r.symbol)
    stopChart?.()
    chart.replaceChildren()
    if(!x||!(q.close>0)){chart.textContent='缺少本周行情，请检查行情同步。';return}
    const pause=data.market.state==='dry'&&rules.blockDry
    const point=x.weak?'观察能否重新站上十周线。日线反弹不会取消已触发的退出条件。':'周五收盘再看能否守住当时的十周线。'
    chart.innerHTML=`<div class="wh-analysis"><section class="panel"><div class="row wrap pad"><h2>${esc(r.name)} <small>${r.symbol}</small></h2>
      ${btn('stk:'+r.symbol,'完整走势','next','link')}</div><slot name="native-chart"></slot></section>
      <section class="panel pad"><div class="row wrap"><h2>${esc(r.name)} · 持仓判断</h2>${btn('edit:'+r.symbol,'记录判断','edit','link')}</div>
        ${dynamic?`<label class="pf-type">持仓退出依据 <select data-pf-cycle><option value="trend">趋势 · ${rules.exitWeeks} 周</option><option value="cycle" ${x.cycle?'selected':''}>周期 · ${rules.cycleWeeks} 周</option></select></label>
        <div data-pf-detail="${r.symbol}">${wdPortfolioDetail(summary,r.symbol,tools.tape,data)}</div>`:`
        <div class="wh-focus ${x.weak?'warn':''}"><b>${x.label}</b><p>${pause?'大盘缩量下跌，按当前规则暂停开新仓和加仓。':'趋势仓和周期仓的退出条件见交易规则。'}</p></div>
        <div class="wh-fact"><b>${esc(day)} · 周线</b><p>周收 ${num(q.close)} 元，十周线 ${num(q.m10)} 元，五周线 ${num(q.m5)} 元。周期仓参考二十四周线 ${num(q.m24)} 元。</p></div>
        ${wdDailyText(tools.tape,data,r.symbol,true)}
        <div class="wh-fact"><b>接下来关注</b><p>${x.line>0?point:'等待补齐均线资料。'}</p></div>`}
        <details><summary>这些数字怎么算？</summary><p>市值按股数乘估值单价计算，浮动盈亏为市值减买入成本，多次买入按股数计算平均成本。</p></details>
      </section></div>`
    const cycle=chart.querySelector('[data-pf-cycle]')
    if(cycle)cycle.onchange=()=>{
      if(cycle.value==='cycle'){
        cycles.add(r.symbol)
        session.cycleLots.set(r.symbol,lots.filter(a=>a.symbol?.trim().toUpperCase()===r.symbol&&a.id!=null).map(a=>a.id))
      }else{
        cycles.delete(r.symbol)
        session.cycleLots.delete(r.symbol)
      }
      calculate()
    }
    stopChart=tools.mountPlan(r.symbol,60,q.close)
  }
  board.onclick=e=>{
    const batches=e.target.closest('[data-batches]')
    if(batches){
      const target=$('[data-lots="'+batches.dataset.batches+'"]')
      target.hidden=!target.hidden
      batches.setAttribute('aria-expanded',String(!target.hidden))
      return
    }
    const row=e.target.closest('[data-idx]')
    if(row&&!e.target.closest('.wh-ops,[data-retry]'))focus(+row.dataset.idx)
  }
  function selectCurrent(){
    focus(Math.max(0,rows.findIndex(r=>r.symbol===session.selected)))
  }
  async function calculate(){
    const current=++ticket
    delete state.recap
    const assets=Number(state.nav)
    const peakValue=state.peak?Number(state.peak):NaN
    const cash=Math.round((assets-value)*100)/100
    const ready=!!state.verified&&!problem&&tools.current()
    const inputs={assets,cash,peak:peakValue,day,swing:snapshot.swing,rules,verified:ready,count:rows.length,locked:locks.has(key)}
    const b=holdingBudget(inputs)
    if(b.lock)locks.add(key)
    const canValue=state.verified&&assets>0&&cash>=0&&!partial
    summary.locked=b.lock
    summary.funds=canValue?{assets,peak:Number.isFinite(peakValue)?peakValue:null}:null
    summary.limits=null
    showWeights(canValue?assets:NaN)
    funds.hidden=!canValue
    funds.replaceChildren()
    open.textContent=canValue?'修改总资产':'填写总资产'
    if(canValue){
      funds.innerHTML=`<b>总仓位 ${pct(value/assets,1,false)}</b><span>现金 ${amount(cash)} 元</span><span>总资产 ${amount(assets)} 元</span>
        <span>${Number.isFinite(b.drawdown)?'账户回撤 '+pct(b.drawdown,2,false):'未计算回撤'}</span>
        <button type="button" data-clear-money>清除资金</button>`
      $('[data-clear-money]').onclick=()=>{
        state.verified=false;state.peak=state.nav=''
        resetFields();calculate();open.focus({preventScroll:true})
      }
    }
    msg.textContent=b.lock?'账户触及回撤锁定线，本页持续暂停开仓和加仓。':
      Number.isFinite(b.drawdown)&&b.drawdown>=rules.pause-1e-12?'账户回撤已达暂停线，暂停开仓和加仓。':
      state.verified&&problem?problem:''
    if(dynamic){
      summary.risk=summary.decision=null
      summary.failed=summary.reviewFailed=false
      wdPortfolioMark(summary,data,rules,cycles)
      review.paint()
      const first=$('[data-pf-first]')
      first.innerHTML=firstRisk()
      first.classList.toggle('amber',held.some(i=>i.weak))
      rows.forEach((r,i)=>{
        const x=facts.get(r.symbol)
        if(!x)return
        const button=$('[data-pf-state="'+i+'"]')
        button.innerHTML='<span class="wh-state '+(x.weak?'amber':'blue')+'">'+ic(x.weak?'caution':'check',13)+x.label+'</span>'+
          '<small>'+esc(x.reason)+'</small>'
      })
    }
    selectCurrent()
    if(!tools.current())return
    function paint(){
      if(state!==session.account||session.summary!==summary)return
      if(disposed){tools.onSummary?.(summary);return}
      if(current!==ticket)return
      review?.paint()
      for(const box of el.querySelectorAll('[data-pf-detail]')){
        const expanded=!!box.querySelector('details[open]')
        const focused=box.getRootNode().activeElement===box.querySelector('summary')
        box.innerHTML=wdPortfolioDetail(summary,box.dataset.pfDetail,tools.tape,data)
        if(expanded)box.querySelector('details')?.setAttribute('open','')
        if(focused)box.querySelector('summary')?.focus({preventScroll:true})
      }
    }
    if(dynamic)wdPortfolioRefresh(ctx.api,session,data,rules,tools.tape,{
      current:()=>session.account===state&&tools.current(),source:snapshot.swing.source_id,
      cycles,locked:b.lock,assets:canValue?assets:null,peak:summary.funds?.peak,repaint:paint
    })
    if(!ready||!data.planReady||!Number.isFinite(b.drawdown)||!canValue)return
    // Only the existing positions need the verified account's formal risk checks.
    // Starred stock order never determines a purchase or consumes any cash here.
    try{
      const plan=await wdFetchAdvice(ctx.api,inputs,rows,cycles,{...tools,watch:[]})
      if(disposed||current!==ticket||state!==session.account||!tools.current()||!state.verified)return
      summary.limits=plan.items.filter(x=>['退出','减仓','待核对'].includes(x.action))
        .map(({symbol,action,reason})=>({symbol,action,reason}))
      tools.onReview(plan)
      paint()
    }catch{
      if(disposed||current!==ticket||state!==session.account)return
      msg.textContent+='暂时无法核对完整持仓限制，请刷新行情与持仓。'
    }
  }
  dialog.querySelector('form').onsubmit=e=>{
    e.preventDefault()
    const money=s=>/^\d+(?:\.\d{1,2})?$/.test(s)&&Number(s)>0&&Number(s)<=Number.MAX_SAFE_INTEGER/100
    const high=peak.value.trim(),assets=nav.value.trim()
    const error=(!money(assets)||Number(assets)<value)?'总资产必须为正数，且不能低于持仓市值。':
      high&&(!money(high)||Number(high)<Number(assets))?'最高金额不能低于总资产，请检查输入。':
      partial?'有未计入的登记或缺失行情，请先核对持仓。':''
    if(error){dialog.querySelector('[role=alert]').textContent=error;return}
    Object.assign(state,{verified:true,nav:assets,peak:high})
    if(dialog.open)dialog.close()
    calculate()
  }
  calculate()
  return ()=>{
    disposed=true
    ++ticket
    if(dialog.open)dialog.close()
    open.disabled=true
    open.onclick=board.onclick=null
    review?.dispose()
    stopMini?.()
    stopChart?.()
    for(const node of [dialog,board,chart,msg])node.replaceChildren()
  }
}
