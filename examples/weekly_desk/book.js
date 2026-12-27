// Only the active desk session owns this projection. It never enters the public snapshot.
function wdBookSummary(rows,paper,incomplete){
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
  return {positions,count:rows.length,held,partial,paper,value,gain:value-cost,rate:cost>0?value/cost-1:null}
}

function wdBookPanel(el,ctx,tools,account){
  const {snapshot,payload,paper,rows,problem,paperMatch,incomplete,locks,showWeights}=account
  const {session,data,rules,watch}=tools
  const {ic,btn,num,ret,pct,ratio}=weeklyUI
  const $=s=>el.querySelector(s)
  const amount=x=>Number.isFinite(x)?x.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
  const signed=x=>(x>0?'+':'')+amount(x)
  const colour=x=>x>0?'red':x<0?'green':''
  const id=$('[data-book]').value,key=paper?'paper:'+id:'lots'
  const {day}=snapshot
  const summary=wdBookSummary(rows,paper,incomplete)
  const {held,value,gain,partial}=summary
  const facts=new Map(held.map(i=>[i.symbol,i]))
  const lots=paper?[]:payload.lots
  const editor=!paper&&ctx.api.lotSave&&tools.current
  const fingerprint=JSON.stringify([key,day,snapshot.swing?.source_id,payload.cash,payload.total,problem,
    rows.map(r=>[r.symbol,r.buyDate,r.qty,r.cost,r.value,r.sellable])])
  const previous=session.account?.fingerprint===fingerprint?session.account:null
  const cycles=previous?.cycles||new Set()
  const state=session.account=previous||{id,fingerprint,cycles}
  const dynamic=typeof wdPortfolioMark==='function'
  if(dynamic)wdPortfolioMark(summary,data,rules,cycles)
  summary.level=session.portfolioLevel||10
  session.summary=summary
  function firstRisk(){
    const risk=held.filter(i=>i.weak)
    return risk.length?esc(rows.find(r=>r.symbol===risk[0].symbol).name)+(risk.length>1?'等 '+risk.length+' 只':'')+'低于退出线':
      !rows.length?'暂无计入的持仓':partial||rows.some(r=>!r.known)||held.some(i=>!(i.line>0))?'部分资料不完整':'持仓均守住退出线'
  }
  const board=$('[data-board]'),advice=$('[data-trades]'),chart=$('[data-chart]')
  let ticket=0,stopChart,stopAdvice,disposed=false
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
    const profit=r.value-r.cost,price=paper?r.value/r.qty:q?.raw_close
    const change=ratio(q?.close,q?.prev_close)
    const flag=x?.weak?'amber':x?.line>0?'blue':'quiet'
    return `<div class="wh-row" data-idx="${i}">
      <button class="wh-name" data-select-stock="${i}" data-holding="${esc(r.symbol)}"><b>${esc(r.name)}</b><small>${esc(r.symbol)}</small></button>
      <span class="plot mini" ${x?'data-mode="mini" data-bars="26" data-plot="'+r.symbol+'"':''}></span>
      <span class="wh-num">${r.qty.toLocaleString('zh-CN')} 股<small>成本 ${num(r.cost/r.qty)}</small></span>
      <span class="wh-num">${num(price)}<small>${paper?'周涨跌 ':''}${ret(change,2)}</small></span>
      <span class="wh-num ${colour(profit)}">${signed(profit)}<small>${ret(ratio(r.value,r.cost),2)}</small></span>
      <span class="wh-why" data-pf-state="${i}"><span class="wh-state ${flag}">${ic(x?.weak?'caution':x?.line>0?'check':'help',13)}${x?.label||'缺少周线'}</span>
      <span>${x?.weak?'优先看风险':x?.line>0?'继续跟踪':''}</span><small>${x?.reason||'等待完整行情'}</small></span>
      ${indexes.length>1?'<button class="wh-toggle" data-batches="'+i+'" aria-expanded="false">'+indexes.length+' 笔登记 '+ic('next',13)+'</button>':actions(indexes[0])||'<small>只读</small>'}
    </div>${indexes.length>1?'<div class="wh-batches" data-lots="'+i+'" hidden>'+indexes.map(line).join('')+'</div>':''}`
  }
  board.innerHTML=`${dynamic?'<div class="pf-head" data-pf-tabs></div><div data-portfolio-risk hidden></div>':''}<div class="panel wh-list">
    <div class="wh-stats" ${!rows.length&&!partial?'hidden':''}>
      <div><small>${partial?'已计价':''}持仓市值（元）</small><strong>${amount(value)}</strong></div>
      <div><small>浮动盈亏（元）</small><strong class="${colour(gain)}">${signed(gain)}</strong> ${ret(summary.rate,2)}</div>
      <div><small>若持仓一起跌 10%</small><strong>${amount(value?-value*.1:0)}</strong> 元</div>
      <div><small>本周先看</small><b data-pf-first class="${held.some(i=>i.weak)?'amber':''}">${firstRisk()}</b></div>
      <small>${paper?'模拟盘估值 · 只读':'按 '+esc(day)+' 收盘价估算'}<br>${partial?'仅汇总可估值部分':rows.length+' 只股票'}</small>
    </div>
    <div class="wh-funds" data-funds hidden></div>
    ${rows.length?'<div class="wh-row wh-head"><span>股票</span><span>近 26 周</span><span>股数 / 成本</span><span>'+(paper?'估值单价':'周收盘价')+'</span><span>浮动盈亏</span><span>本周看点</span><span>操作</span></div>'+rows.map(row).join(''):'<div class="empty">'+(paper?'模拟盘暂无持仓。':'暂无已登记持仓。点击“添加持仓”即可查看盈亏和风险，未登记也能查看自动推荐。')+'</div>'}
    ${skipped.length?'<div class="wh-extra"><b>未计入周收估值 · 买入晚于周收日或数量缺失</b>'+skipped.map(line).join('')+'</div>':''}
    <div class="wh-help" ${!rows.length?'hidden':''}><span>${ic('help',14)} 点击股票名称切换下方图表。想看股票占总资产的比例，可点「算仓位」。</span><span>均线按前复权价格判断</span></div>
  </div>`
  const tabs=dynamic?wdPortfolioTabs(board,tools,summary,selectCurrent):null
  const stopMini=tools.attachCharts(board,rows.filter(r=>facts.has(r.symbol)).map(r=>({symbol:r.symbol})))
  const msg=$('[data-book-note]'),funds=$('[data-funds]')
  const dialog=$('[data-calc]')
  dialog.innerHTML=`<form><h2>算仓位与回撤</h2>
    <p>本次计入的股票市值为 ${amount(value)} 元。只看盈亏和走势可以跳过。</p>
    ${paper?'<p>模拟盘总资产 '+amount(payload.total)+' 元，现金 '+amount(payload.cash)+' 元。</p>':'<label>'+esc(day)+' 收盘时总资产（元）<input data-budget-assets required inputmode="decimal" autocomplete="off"></label><small>股票市值加现金。请确保已登记全部持仓。</small>'}
    <label>账户曾达到的最高金额（元，选填）<input data-budget-peak inputmode="decimal" autocomplete="off"></label>
    <small>用来计算从最高点回落了多少。最高点后有入金就加上，有出金就减去。不填也能算仓位。</small>
    <p>填齐后，点「计算」即确认持仓已全部登记，工作台将按交易规则估算股数。不保存资金数据，不下单。</p>
    <div role="alert" class="amber"></div><div class="wh-actions"><button type="button" data-cancel>取消</button><button type="submit" class="btn primary" data-budget-verified>计算</button></div>
  </form>`
  const nav=$('[data-budget-assets]'),peak=$('[data-budget-peak]')
  function resetFields(){
    if(nav)nav.value=state.nav||''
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
    if(advice.querySelector('.tp-table')){
      const match=[...advice.querySelectorAll('.tp-stock')].find(b=>b.dataset.symbol===r.symbol)
      match?.closest('[data-order]')?.querySelector('[data-select]')?.click()
      return
    }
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
        <details><summary>如果再跌，还会损失多少？</summary><p>持有 ${r.qty} 股。再跌 5% 约损失 ${amount(r.value*.05)} 元，再跌 10% 约损失 ${amount(r.value*.1)} 元。</p></details>
        <details><summary>这些数字怎么算？</summary><p>市值按股数乘估值单价计算，浮动盈亏为市值减买入成本，多次买入按股数计算平均成本。</p></details>
      </section></div>`
    const cycle=chart.querySelector('[data-pf-cycle]')
    if(cycle)cycle.onchange=()=>{
      if(cycle.value==='cycle')cycles.add(r.symbol)
      else cycles.delete(r.symbol)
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
    if(dynamic){
      summary.task=(summary.task||0)+1
      summary.risk=summary.plan=summary.decision=null
      summary.failed=summary.reviewFailed=false
      summary.clearable=!!state.verified
      wdPortfolioMark(summary,data,rules,cycles)
      tabs.paint()
      const first=$('[data-pf-first]')
      first.innerHTML=firstRisk()
      first.classList.toggle('amber',held.some(i=>i.weak))
      rows.forEach((r,i)=>{
        const x=facts.get(r.symbol)
        if(!x)return
        const button=$('[data-pf-state="'+i+'"]')
        button.innerHTML='<span class="wh-state '+(x.weak?'amber':'blue')+'">'+ic(x.weak?'caution':'check',13)+x.label+'</span><span>'+(x.cycle?'周期仓':'趋势仓')+'</span><small>'+esc(x.reason)+'</small>'
      })
    }
    stopAdvice?.()
    advice.replaceChildren()
    msg.textContent=''
    funds.hidden=true
    open.textContent='算仓位'
    const assets=paper?payload.total:Number(state.nav)
    const peakValue=state.peak?Number(state.peak):NaN
    const cash=paper?payload.cash:Math.round((assets-value)*100)/100
    const ready=state.verified&&paperMatch&&!problem&&tools.current()
    const inputs={assets,cash,peak:peakValue,day,swing:snapshot.swing,rules,verified:ready,count:rows.length,locked:locks.has(key)}
    const b=holdingBudget(inputs)
    if(b.lock)locks.add(key)
    const canValue=(paper||state.verified)&&assets>0&&cash>=0&&!partial&&paperMatch
    // Keep confirmed funds with this snapshot while asynchronous risk checks finish.
    summary.funds=canValue?{assets,peak:state.verified?peakValue:null}:null
    function refresh(plan){
      if(!dynamic||!tools.current())return
      summary.plan=plan
      const costs=new Map(rows.map(r=>[r.symbol,{cost:Number.isFinite(r.cost)&&r.cost>0?r.cost:null,
        ...(Number.isSafeInteger(r.sellable)?{sellable:r.sellable}:{})}]))
      wdPortfolioRefresh(ctx.api,session,data,rules,tools.tape,{
        current:()=>session.account===state&&tools.current(),source:snapshot.swing.source_id,
        unmatched:!paperMatch,cycles,locked:locks.has(key),assets:canValue?assets:null,
        peak:state.verified?peakValue:null,plan,costs,watch:[...watch],
        repaint(){
          if(disposed){tools.onSummary?.(summary);return}
          if(current!==ticket)return
          tabs.paint()
          for(const box of el.querySelectorAll('[data-pf-detail]')){
            box.innerHTML=wdPortfolioDetail(summary,box.dataset.pfDetail,tools.tape,data)
          }
        }
      })
    }
    showWeights(canValue?assets:NaN)
    if(canValue){
      open.textContent='修改资金'
      funds.hidden=false
      funds.innerHTML=`<b>总仓位 ${pct(value/assets,1,false)}</b><span>现金 ${amount(cash)} 元</span><span>总资产 ${amount(assets)} 元</span>
        <span>${Number.isFinite(b.drawdown)?'距账户高点回落 '+pct(b.drawdown,2,false):'未计算回撤'}</span>
        ${state.verified?'<button data-clear-money>清除资金</button>':''}`
      const clear=$('[data-clear-money]')
      if(clear)clear.onclick=()=>{state.verified=false;state.peak=state.nav='';delete state.recap;resetFields();calculate()}
    }
    if(!ready||!data.planReady||!Number.isFinite(b.drawdown)||!canValue){
      delete state.recap
      if(b.lock)msg.textContent='账户已触及回撤限制，本次仍暂停开仓和加仓。'
      else if(state.verified)msg.textContent=problem||(!state.peak?'只算了仓位。需要参考股数时，请补充账户最高金额。':'暂时无法计算参考股数，请检查行情和资金。')
      selectCurrent()
      refresh()
      return
    }
    const context=JSON.stringify([fingerprint,assets,peakValue,[...cycles],[...watch],rules])
    if(state.context!==context)delete state.recap
    state.context=context
    msg.textContent='正在计算参考股数…'
    try{
      const plan=await wdFetchAdvice(ctx.api,inputs,rows,cycles,tools)
      if(disposed||current!==ticket||state!==session.account)return
      if(!tools.current()||!state.verified)throw Error()
      stopChart?.()
      chart.replaceChildren()
      msg.textContent=''
      stopAdvice=wdTradePanel(advice,plan,tools,symbol=>{
        if(cycles.has(symbol))cycles.delete(symbol)
        else cycles.add(symbol)
        session.selected=symbol
        calculate()
      })
      tools.onReview(plan)
      refresh(plan)
    }catch{
      if(disposed||current!==ticket||state!==session.account)return
      delete state.recap
      msg.textContent='暂时无法计算参考股数，请刷新行情和持仓后重试。'
      selectCurrent()
      refresh()
    }
  }
  dialog.querySelector('form').onsubmit=e=>{
    e.preventDefault()
    const money=s=>/^\d+(?:\.\d{1,2})?$/.test(s)&&Number(s)>0&&Number(s)<=Number.MAX_SAFE_INTEGER/100
    const high=peak.value.trim(),assets=nav?nav.value.trim():String(payload.total)
    const error=(!paper&&!money(assets)||!(Number(assets)>0)||Number(assets)<value)?'总资产必须为正数，且不能低于持仓市值。':
      high&&(!money(high)||Number(high)<Number(assets))?'最高金额不能低于总资产，请检查输入。':
      partial||!paperMatch?'有未计入的持仓或模拟盘价格与周收不一致，暂时不能计算。':''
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
    tabs?.dispose()
    stopMini?.()
    stopChart?.()
    stopAdvice?.()
    for(const node of [dialog,board,advice,chart,msg])node.replaceChildren()
  }
}
