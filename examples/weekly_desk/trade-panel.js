// Only the selected row has a large plot. Reuse the desk's weekly bars,
// bounded read queue and native mini charts, including their disposal.
function wdTradePanel(el,plan,tools,onCycle){
  const {ic,btn,ret}=weeklyUI
  const {items,assets,invested,reference,budget,blocked,cash,trial}=plan
  const {session,rules,data}=tools
  const fmt=n=>Number.isFinite(n)?n.toLocaleString('zh-CN',{maximumFractionDigits:2}):'—'
  const weight=value=>value===0?'0%':Number.isFinite(value)?(value/ assets*100).toFixed(1)+'%':'—'
  const pctInt=x=>Math.round(100*x)+'%'
  const tone=i=>i.delta<0?'cutback':i.delta>0?'increase':i.action==='持有'?'keep':'defer'
  const operation=i=>i.delta<0&&i.sellable!=null&&i.sellable<-i.delta?'拟卖 '+fmt(-i.delta)+' 股 · 可卖 '+fmt(i.sellable)+' 股':i.action==='待核对'?'核对资料':i.delta?
    (i.delta>0?'买入 ':'卖出 ')+fmt(Math.abs(i.delta))+' 股':i.qty?'持有 '+fmt(i.qty)+' 股':'暂不开仓'
  const transition=(v,t)=>'<span>'+weight(v)+'</span>'+ic('arrow',15)+'<b>'+weight(t)+'</b>'
  const count=items.filter(i=>i.qty).length
  const buys=items.filter(i=>i.delta>0).length
  const headline=blocked?blocked.replace(budget.marketLabel+'，',''):buys?
    buys+' 只符合'+(trial?'试仓':rules.allowAdd?'买入或追加':'开仓')+'条件':'本周暂无新增'
  const note=blocked?'先检查持仓风险，不预支卖出款。':'先检查持仓，再按加星顺序分配现有现金。'
  const row=(i,index)=>`<div class="tp-row ${tone(i)}" data-order="${index}">
    <span class="tp-stock" data-symbol="${esc(i.symbol)}"><strong>${tools.inspect&&data.stocks[i.symbol]?btn('stk:'+i.symbol,esc(i.name),'','link'):esc(i.name)}</strong><small>${esc(i.symbol.slice(0,6))} · ${i.qty?i.cycle?'周期持仓':'持仓':'关注'}</small></span>
    <span class="plot mini" data-mode="mini" data-plot="${esc(i.symbol)}"></span>
    <span class="tp-action">${i.action}</span>
    <span class="tp-weight">${transition(i.value,i.delta?i.target*i.price:i.value)}</span>
    <span class="tp-size">${operation(i)}</span>
    <span class="tp-why">${esc(data.day)} 周收 · ${esc(i.reason)}${tools.tape?wdDailyText(tools.tape,data,i.symbol):''}</span>
    <button type="button" data-select="${index}" aria-label="查看${esc(i.name)}的${i.action}依据">${ic('next')}</button>
  </div>`
  const overflow=invested>rules.totalCap*assets?'总仓已超上限，暂停开仓和加仓。':count>rules.slots?'持股数量超限，先检查已有持仓。':''
  el.innerHTML=`<div class="tp">
    <div class="tp-summary">
      <div class="tp-state ${blocked?'cutback':'increase'}"><span>${ic(blocked?'shield':'trend',21)}</span>
        <div><b>${budget.marketLabel}</b><span class="tp-headline">${esc(headline)}</span><small>${overflow||note}</small></div></div>
      <div><small>总仓位 · 当前 → 参考</small><div class="tp-weight">${transition(invested,reference)}</div></div>
      <div><small>可用现金 / 元</small><b>${fmt(cash)}</b></div>
      <div><small>持仓 / 上限</small><b>${count} / ${rules.slots} 只</b></div>
    </div>
    ${plan.exposure&&typeof wdExposure==='function'?wdExposure(plan,rules):''}
    ${items.length?`<section class="tp-table">
      <div class="tp-row tp-head"><span>标的</span><span>近 18 周</span><span>本周建议</span><span>当前仓位　→　参考仓位</span><span>参考操作</span><span>主要原因</span></div>
      ${items.map(row).join('')}</section><div class="tp-detail"></div>`:''}
    <div class="row wrap tp-foot"><small>仅检查持仓与本页星标 · 以未复权周收估算，仓位不计费用 · 不自动下单</small>
    ${btn('rt:0','去机会发现添加星标','star','link')}</div></div>`
  const table=el.querySelector('.tp-table')
  if(!table)return
  const release=tools.attachCharts(table,items.filter(i=>swingCode(i.symbol)).map(i=>({symbol:i.symbol})))
  const details=el.querySelector('.tp-detail')
  let stop,period=26
  function select(i){
    stop?.()
    const {q,price,name,symbol,qty,target,delta,reason,weeks,line,prev}=i
    session.selected=symbol
    for(const row of table.querySelectorAll('[data-order]')){
      const active=items[row.dataset.order]===i
      row.classList.toggle('chosen',active)
      row.querySelector('[data-select]').setAttribute('aria-pressed',String(active))
    }
    const above=q.close>=line*(1-1e-12)
    const ma=weeks+' 周线'
    const gap=q.close/line-1
    const level=qty?line:q.h4
    const guide=qty?'退出参考':'前四周高点'
    const amount=delta?Math.abs(delta)*price:qty*price
    const trigger=qty?
      '上周收 '+money(q.prev_close)+'，当周 '+ma+' '+money(prev)+'。本周收 '+money(q.close)+'，'+
      (above?'守住':'低于')+' '+ma+' '+money(line)+'。'+
      (i.action==='减仓'||above&&delta<0?'单股上限为总资产的 '+pctInt(rules.stockCap)+'。':'')+
      (delta>0?'持仓均价 '+money(i.cost/qty)+' 元，本周突破前四周高点 '+money(q.h4)+'。':''):
      '周收 '+money(q.close)+'，'+(q.reversal_rank?'放量收复 24 周线 '+money(q.m24)+'，周量比 '+money(q.vol)+' 倍。':
      '前四周高点 '+money(q.h4)+'，'+rules.trendWeeks+' 周强度百分位 '+money(q.plan_rps)+'。')+
      '13 周涨幅 '+pct(q.r13)+'，上限 '+pctInt(rules.maxGain)+'。'
    const when=delta>0?'下个交易日开盘检查价格。预算 '+fmt(i.limit)+' 元，按 '+fmt(delta)+' 股计算，价格高于 '+fmt(Math.floor(i.limit/delta*100)/100)+' 元时需下调股数。高开超过 3% 重新核算，不放大股数。':
      delta<0?'下个交易日开盘确认可成交后，'+operation(i)+'，保留 '+fmt(target)+' 股。停牌或跌停无法成交时保留提醒。':
      (qty?'维持 '+fmt(qty)+' 股。':'暂不开仓。')+(blocked?blocked+'。':reason+'。')
    const next=i.action==='退出'?'退出后等周收重新站上 '+ma+'，再看能否突破前四周高点。':
      qty||delta>0?'若下周收盘跌破届时的 '+ma+'，优先检查退出条件。'+(delta>0&&!trial?'若跌回前高下方，核对突破是否失效。':''):
      q.reversal_rank?'过渡期空仓时关注放量收复信号，强市等趋势突破。':
      '等强市且趋势突破，13 周涨幅在上限内，再核对现金和仓位。'
    const section=(icon,title,text)=>'<div class="tp-fact">'+ic(icon)+'<div><b>'+title+'</b><p>'+esc(text)+'</p></div></div>'
    const ok=swingCode(symbol)&&q.symbol===symbol
    details.innerHTML=`<div class="tp-plot">
      <div class="row wrap"><div class="flex wrap"><h3>${esc(name)}　${money(q.close)}</h3>
        ${ret(q.prev_close?q.close/q.prev_close-1:null)}<small>前复权</small></div>
        <div class="flex">${[18,26,40].map(n=>'<button data-span="'+n+'" aria-pressed="'+(period===n)+'">'+n+' 周</button>').join('')}</div></div>
      ${data.stocks[symbol]?.concepts?.length?'<div class="wd-tags">东财 '+esc(data.conceptDay)+' · '+esc(data.stocks[symbol].concepts.slice(0,3).join(' / '))+'</div>':''}
      <div class="tp-legend">— 10 周均线 ${money(q.m10)}　<span>┄ ${guide} ${money(level)}</span>　距 ${ma} ${pct(gap)}</div>
      ${ok?`<div data-mode="plan" data-bars="${period}"><slot name="native-chart"></slot></div>
      <div class="row"><small>${data.day} · 最近 ${period} 周</small>${btn('stk:'+symbol,'周线详情','stock','link')}</div>`:'<p>该周暂无同源行情。</p>'}
    </div>
    <section class="tp-evidence">
      ${qty&&typeof wdPortfolioDetail==='function'?`<div data-pf-detail="${esc(symbol)}">${wdPortfolioDetail(session.summary,symbol,tools.tape,data)}</div>`:tools.tape?wdDailyText(tools.tape,data,symbol,true):''}
      <div class="row wrap"><h3>周收 · ${esc(reason)}</h3>${ok?btn('edit:'+symbol,'备注','edit','link'):''}</div>
      ${i.action==='待核对'?'<p>行情或持仓有缺项，不推算买卖数量。</p>':
        section('stock','为什么这样判断',trigger)+section('date','什么时候看',when)+section('history','接下来关注',next)}
      ${i.pressure&&typeof wdTradeRisk==='function'?wdTradeRisk(i,plan,data):''}
      ${data.quality?.rows[symbol]?wdQualityNote(data.quality.rows[symbol],q):''}
      <div class="tp-math">
        <div class="row wrap"><small>未复权 ${money(price)} 元${amount?' · '+(delta?delta>0?'买入':'卖出':'持有')+'约 '+fmt(amount)+' 元':''}</small>
          ${qty?`<select data-cycle aria-label="持仓退出依据"><option value="trend">趋势 · ${rules.exitWeeks} 周</option><option value="cycle" ${i.cycle?'selected':''}>周期 · ${rules.cycleWeeks} 周</option></select>`:''}
        </div>
        <details><summary>仓位明细</summary>
          <small>含现金总资产 ${fmt(assets)} 元 · 单股上限 ${pctInt(rules.stockCap)} · 总仓上限 ${pctInt(rules.totalCap)}${rules.sectorCap?' · 一级行业上限 '+pctInt(rules.sectorCap):''}</small>
          <small>${delta>0?'本笔受'+i.cap+'限制，按百股向下取整，科创板买入至少 200 股。现金预留 0.05% 滑点及 0.02% 佣金（最低 5 元）。':'本周不增加投入。'+(qty?'可切换退出依据，仅在当前账户本页生效。':'')}</small>
        </details>
      </div>
    </section>`
    if(ok)stop=tools.mountPlan?.(symbol,period,q.close)
    const cycle=details.querySelector('[data-cycle]')
    if(cycle)cycle.onchange=()=>onCycle(symbol)
    for(const button of details.querySelectorAll('[data-span]'))button.onclick=()=>{
      period=Number(button.dataset.span)
      select(i)
      details.querySelector('[data-span="'+period+'"]').focus({preventScroll:true})
    }
  }
  table.onclick=e=>{
    if(e.target.closest('[data-a]'))return
    const row=e.target.closest('[data-order]')
    if(row)select(items[row.dataset.order])
  }
  select(items.find(i=>i.symbol===session.selected)||items[0])
  return ()=>{stop?.();release()}
}
