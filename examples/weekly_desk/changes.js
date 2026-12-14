// Research tasks contain public market observations only, even if the host adds fields.
function pickFacts(source,fields) {
  if(!source)return null
  return Object.fromEntries(fields.split(' ').map(key=>[key,source[key]??null]))
}
function checkReport(data,day){
  if(!data || data.day!==day || data.market?.day!==day || !Array.isArray(data.events)
    || data.events.some(e=>e.day>day || !e.stocks?.length ||
      e.stocks.some(s=>s.failed>day || s.repaired>day))){
    throw Error('跟踪记录与行情日期不一致，请重新扫描。')
  }
}
function focusEvents(items,all){
  if(all)return items
  const seen=new Set()
  return items.filter(item=>!seen.has(item.code)&&seen.add(item.code)).slice(0,3)
}
function phaseFacts(s,day,route){
  const evidence=s?.phase_v1&&phaseForRoute(s.phase_v1,day,route)
  return evidence?{phase_v1:evidence}:{}
}
function taskData(data,e,stock){
  checkReport(data,data.day)
  const values='symbol name close m10 m24 rps vol r13 danger twice'
  const industry='name n median relative rps above valid amount_valid share share_without_leader trend reclaim'
  const market='day above valid total classified amount_valid median highs lows highs_valid lows_valid'
  const trigger=discoveryRules[e.route]
  return {
    schema:'weekly-desk.task.v1',
    ...pickFacts(data,'day rule price_basis source available_at revision review_after'),
    market:pickFacts(data.market,market),previous_market:pickFacts(data.previous_market,market),
    index:pickFacts(data.index,'symbol month monthly close m20'),
    event:{...pickFacts(e,'id industry code day age route above ahead missing lost'),
      count:e.stocks.length,then:pickFacts(e.then,industry),now:pickFacts(e.now,industry),
      previous:pickFacts(e.previous,industry),before:pickFacts(e.before,industry)},
    scope:stock?'stock':'industry',
    stocks:(stock?[stock]:e.stocks).map(s=>({
      ...pickFacts(s,values+' above ahead missing outside suspended changed_industry failed failed_line repaired lost rps_change rps_week'),
      ...phaseFacts(s,e.day,e.route),
      latest:s.latest?{...pickFacts(s.latest,values),...phaseFacts(s.latest,data.day,e.route)}:null
    })),
    added:stock?[]:e.added.map(s=>({...pickFacts(s,values+' rps_week'),...phaseFacts(s,data.day,e.route)})),
    criteria:trigger[0]+'。'+trigger[1]+' 申万三级行业至少 3 只且占比不低于 25%，此前四周同路线未集中。',
    review:e.route==='reclaim'?'下个完整周检查是否重新收于 24 周线下。':'下个完整周核对是否连续两周收于 10 周线下。',
    definitions:'股票首层为触发周，latest 为观察周。收益、占比用小数，RPS 为 0–100。above 为原名单在跟踪均线上方家数，ahead 为高于信号周收盘家数。时间为规则确认下限。缺项未知。成交额占比不代表净流入。',
    questions:['只引用观察截止日或更早发布的材料，列原始出处和发布日期。','比较行业共振、市场普涨和个股带动，标出无法证实的解释。','找出最强反证、下个验证节点和推翻条件。不得代替本人下单。']
  }
}
function taskText(t){
  const e=t.event,line=e.route==='trend'?'m10':'m24'
  return [
    `# 深研 · ${e.industry} ${t.scope==='stock'?t.stocks[0].name:'行业'}　截至 ${t.day}`,
    `来源为 ${t.source}，价格口径 ${t.price_basis}。信号确认下限 ${t.available_at}。规则 ${t.rule}，记录 ${e.id}。`,
    t.criteria,
    `${e.day} 触发 ${e.count}/${e.then.n}。行业 13 周中位涨幅 ${pct(e.now?.median)}，同期市场 ${pct(t.market.median)}。`,
    e.age?`原名单中 ${e.above} 只在跟踪均线上方，${e.ahead} 只超过信号周收盘，${e.lost} 只失守，${e.missing} 只缺少复核依据。`:'首次集中，尚无后续周线验证。',
    ...t.stocks.map(s=>`- ${s.name||''} ${s.symbol}　前复权收盘 ${money(s.close)} → ${money(s.latest?.close)}，跟踪线 ${money(s.latest?.[line])}，RPS ${money(s.rps)} → ${money(s.latest?.rps)}，触发周量比 ${money(s.vol)}。${s.missing?'数据不全。':''}${s.failed?'失守 '+s.failed:''}${s.repaired?'，修复 '+s.repaired:''}`),
    ...t.stocks.filter(s=>s.phase_v1).map(s=>`${s.symbol} 触发周 · 前期涨幅 ${pct(s.phase_v1.prior_runup)}，周波动 ${pct(s.phase_v1.sigma13)}，四周最高周收 ${money(s.phase_v1.c4)}，四周盘中高 ${money(s.phase_v1.h4)}。`),
    t.added.length?'原名单外本周另触发 '+t.added.map(s=>s.symbol).join('、'):'',
    '## 核查与反证',...t.questions,t.review,
    `记录摘要 SHA-256　${t.revision}`
  ].filter(Boolean).join('\n')
}
function closePath(prices){
  const valid=prices?.filter(Number.isFinite)
  if(!valid || valid.length<2)return ''
  const low=Math.min(...valid),span=Math.max(...valid)-low||1
  let path=''
  prices.forEach((v,i)=>{
    if(Number.isFinite(v))path+=(Number.isFinite(prices[i-1])?'L':'M')+(2+110*i/(prices.length-1))+','+(31-28*(v-low)/span)
  })
  return '<svg class="change-path" viewBox="0 0 115 34" role="img" aria-label="最近 '+prices.length+' 个交易周的前复权周收盘走势，缺失不连线"><path d="'+path+'" stroke="currentColor" stroke-width="1.8" fill="none"/></svg>'
}
function showHandoff(slot,task,text,title,file){
  const find=id=>slot.querySelector('#'+id)
  slot.innerHTML=`<div class="note"><div class="heading"><b>交给金融 Agent · ${esc(title)}</b><button id="closeTask">收起</button></div>
    <textarea aria-label="深度研究任务" readonly></textarea>
    <div class="fields"><button id="copyTask">复制 Markdown</button><button id="saveTask">下载 JSON</button><small role="status" id="copied">仅含公开行情，不自动发送。</small></div></div>`
  const area=slot.querySelector('textarea')
  area.value=text
  find('closeTask').onclick=()=>slot.replaceChildren()
  find('copyTask').onclick=async()=>{
    const msg=find('copied')
    try{await navigator.clipboard.writeText(text);msg.textContent='已复制，可交给金融 Agent。'}
    catch{area.focus();area.select();msg.textContent='请手动复制选中的任务。'}
  }
  find('saveTask').onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(task,null,2)],{type:'application/json'}))
    const a=document.createElement('a')
    a.href=url;a.download='weekly-'+task.day+'-'+file+'.json'
    a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  slot.scrollIntoView({block:'nearest'})
}
function mountChanges(el,ctx,tools,onCycle,onLead) {
  const find=id=>el.querySelector('#'+id)
  const percent=(x,k=1)=>Number.isFinite(x)?(100*x).toFixed(k)+'%':'—'
  const tag=(s)=>s.outside?'已出池':s.suspended?'停牌':s.missing?'缺数据':s.lost?'已失守':s.above?(s.repaired?'已收回':'线上'):'待确认'
  let stopLead,token=0,report,mode,selected,expand,showAll,tab,code,task
  const meter=(label,value,hint)=>`<div><small>${label}</small><b>${value}</b><small>${hint}</small></div>`
  function comparison(x){
    if(x.age)return `<div class="track"><i style="width:${percent(x.above/x.stocks.length)}"></i></div>
      <small>原名单站上均线 · ${x.lost} 失守 · ${x.missing} 缺数</small>`
    const line=(name,n,total)=>{
      const known=Number.isFinite(n)&&total>0
      return `<small class="weekly-compare">${name}
        <span class="track"><i style="width:${known?percent(n/total):'0%'}"></i></span>
        <span>${known?n+' / '+total:'未知'}</span></small>`
    }
    return line('上周',x.before?.[x.route],x.before?.n)+line('本周',x.stocks.length,x.then.n)+
      (x.then.n<10?'<small>小样本</small>':'')
  }
  function render(){
    if(!report)return
    stopLead?.();stopLead=null
    const {events,market:m,previous_market:p,index:idx}=report
    const parts={
      fresh:['本周新方向',events.filter(e=>!e.age)],
      follow:['跟踪中',events.filter(e=>e.age)],
      risk:['失守复核',events.filter(e=>e.lost)]
    }
    const list=parts[mode]?.[1]||[]
    const shown=focusEvents(list,expand)
    const e=shown.find(event=>event.id===selected)||shown[0]
    selected=e?.id
    const ix=idx?.m20&&idx?.close?idx.close/idx.m20-1:null
    el.innerHTML=`<div class="change-market">
      ${meter('全市场站上十周线',percent(m.above),'上周 '+percent(p.above)+' · 有效 '+m.valid+' 只')}
      ${meter('26 周新高 / 新低',(m.highs??'—')+' / '+(m.lows??'—'),'上周 '+(p.highs??'—')+' / '+(p.lows??'—'))}
      ${meter('上证距二十周线',pct(ix),'收盘 '+money(idx?.close))}
      ${meter('上一完整月 · 上证',pct(idx?.monthly),esc(idx?.month||'指数数据不足'))}
    </div><div class="heading change-title"><h2>本周变化</h2>
    <div class="fields">
    <button data-list="lead" aria-pressed="${mode==='lead'}" class="${mode==='lead'?'on':''}">突破前观察</button>
    ${Object.entries(parts).map(([id,[label,data]])=>`<button data-list="${id}" class="${mode===id?'on':''}" aria-pressed="${mode===id}">${label} <b>${data.length}</b></button>`).join('')}</div></div>
    ${mode==='lead'?'<section id="leadBoard"></section>':`
    <small>点行业查看触发的股票，加入研究清单后可在「检查我的自选」跟踪。申万三级 · 近 ${report.window.length} 个交易周。</small>
    ${!report.archived?'<p class="note">本地存档不可写，展示本次计算。请下载需要保留的证据。</p>':''}
    <div class="change-grid">${shown.map((x,i)=>`<button class="direction ${x===e?'on':''}" data-event="${i}" aria-pressed="${x===e}">
      <small>${x.day}　${discoveryRules[x.route][0]}</small>
      <div class="heading"><b>${esc(x.industry)}</b><strong>${x.age?x.above:x.stocks.length} / ${x.age?x.stocks.length:x.then.n}</strong></div>
      ${comparison(x)}</button>`).join('')}</div>
    ${shown.length<list.length||expand?`<button id="moreEvents">${expand?'收起至三个方向':'查看全部 '+list.length+' 个事件'}</button>`:''}
    <div id="eventPanel" class="card">${e?'':mode==='fresh'?'本周没有首次集中触发。可以切换到跟踪中，复核此前的名单。':'该范围内暂无事件。'}</div>
    <details><summary>判断条件与数据版本</summary>
      <p>同一行业、同一路线连续四周没有集中触发后，再次满足才记为新方向。</p>
      <p>每组至少 3 只且达到 25%。反转观察剔除重复触发。首屏按比例、家数排序，每个行业只展开一条，其余可查看全部。新高新低按周收与此前 26 周周收比较，有效 ${m.highs_valid} 只。本周归类 ${m.classified}/${m.total} 只，成交额有效 ${m.amount_valid} 只。成交额占比按当周股票池可得数据计算，不能推断净流入。RPS 为全市场 13 周涨幅百分位。</p>
      <p>反转收盘跌破 24 周线，趋势连续两周收盘跌破 10 周线，标记失守。重新站上才记录修复。缺数据、退出股票池不判失败。确认时间下限 ${esc(report.available_at)}，复权 ${esc(report.price_basis)} · ${esc(report.rule)} · ${esc(report.revision)}</p></details>`}`
    for(const b of el.querySelectorAll('[data-list]'))b.onclick=()=>{
      mode=b.dataset.list;expand=false;reset();render()
    }
    for(const b of el.querySelectorAll('[data-event]'))b.onclick=()=>{
      reset();selected=shown[+b.dataset.event].id;render()
    }
    if(find('moreEvents'))find('moreEvents').onclick=()=>{expand=!expand;reset();render()}
    if(mode==='lead')stopLead=mountLead(find('leadBoard'),ctx,report)
    if(e)detail(e)
  }
  function reset(){
    selected=code=task=null
    showAll=false
    tab=mode==='risk'?'lost':'stocks'
  }

  function syncEnrollment(){
    const b=find('enroll')
    if(!b)return
    b.disabled=tools.research.has(selected)
    b.textContent=b.disabled?'已收录 · 自选复盘':'加入研究清单'
  }
  function detail(e){
    const {now:n,previous:prev,route,stocks}=e
    const line=route==='trend'?'10':'24'
    const tabs={stocks:['原名单',stocks],added:['本周另触发',e.added],lost:['已失守',stocks.filter(s=>s.lost)]}
    const quote=s=>tab==='added'?s:s.latest
    const rows=[...tabs[tab][1]].sort((a,b)=>(quote(b)?.rps??-1)-(quote(a)?.rps??-1)||a.symbol.localeCompare(b.symbol))
    const visible=showAll?rows:rows.slice(0,5)
    const focus=visible.find(s=>s.symbol===code)||visible[0]
    code=focus?.symbol
    const current=focus&&quote(focus)
    const originalPhase=tab!=='added'&&focus?.phase_v1?phaseForRoute(focus.phase_v1,e.day,route):null
    const nowPhase=current?.phase_v1?phaseForRoute(current.phase_v1,report.day,route):null
    find('eventPanel').innerHTML=`<div class="heading"><b>${esc(e.industry)} · ${discoveryRules[route][0]}　${e.day} 首次集中</b><div class="fields">
      <button id="enroll"></button><button data-task="industry">研究行业</button></div></div>
      <div class="change-market compact-stats">
      ${meter('13 周行业中位涨幅',pct(n?.median),'相对市场 '+(Number.isFinite(n?.relative)?(n.relative*100).toFixed(1)+' 个百分点':'—'))}
      ${meter('十周线上占比',percent(n?.above),'上周 '+percent(prev?.above))}
      ${meter('成交额占全市场',percent(n?.share,3),'上周 '+percent(prev?.share,3))}
      ${meter('其余成分占全市场',percent(n?.share_without_leader,3),'剔除成交额最大股 · 有效 '+(n?n.amount_valid+' / '+n.n:'—'))}
      </div>
      <p class="terms">${e.age?`原来 ${stocks.length} 只中，${e.above} 只仍在 ${line} 周线上，${e.ahead} 只超过信号周收盘，${e.lost} 只失守，${e.missing} 只缺数据。`:`首次触发，等下一周验证。${e.then.n<10?'行业样本少，一家公司占 '+percent(1/e.then.n)+'。':''}`}
      ${n&&prev?'行业 RPS 中位数 '+money(prev.rps)+' → '+money(n.rps)+'。':''}
      ${!n?'本周行业归类缺失，按原名单跟踪。':''}</p>
      <div class="fields">${Object.entries(tabs).map(([k,[title,items]])=>`<button data-cohort="${k}" class="${tab===k?'on':''}">${title} ${items.length}</button>`).join('')}</div>
      ${rows.length?`<div class="change-rows"><div class="change-stock muted"><span>标的</span><span>RPS ↓</span><span class="wide">RPS 周变化</span><span>${e.age&&tab!=='added'?'较信号周':'周量比'}</span><span>复核</span></div>
      ${visible.map((s,i)=>{
        const q=quote(s)
        const diff=q?.close&&s.close?q.close/s.close-1:null
        return `<button data-member="${i}" class="change-stock ${focus===s?'on':''}"><span>${esc(s.name||s.symbol)}<small>${esc(s.symbol)}</small></span>
        <span>${money(q?.rps)}</span><span class="wide">${money(s.rps_week)}</span><span>${e.age&&tab!=='added'?pct(diff):money(q?.vol)+'×'}</span><span class="tag ${s.lost?'risk':s.above?'up':'soft'}">${tab==='added'?'另触发':tag(s)}</span></button>`
      }).join('')}</div>`:'<small>本组暂无标的。</small>'}
      ${rows.length>5?`<button id="moreStocks">${showAll?'只看前五只':'查看全部 '+rows.length+' 只'}</button>`:''}
      ${focus?`<div class="note"><div class="heading"><b>${esc(focus.name||focus.symbol)}　前复权周收 ${money(current?.close)} · ${line} 周线 ${money(current?.['m'+line])}</b>
      <div class="fields">${ctx.ui?.openStockPreview?'<button id="openChart">当前行情 ↗</button>':''}
      ${tab==='added'?'':'<button data-task="stock">研究个股</button>'}</div></div>
      ${tab==='added'?'本周另触发，未计入原名单。':`${closePath(focus.closes)}信号周收盘 ${money(focus.close)} · 量比 ${money(focus.vol)} · RPS ${money(focus.rps)}${e.age?' → '+money(current?.rps):''}。
      ${focus.failed?'最近失守 '+focus.failed+'，当时均线 '+money(focus.failed_line)+'。':''}${focus.repaired?'已于 '+focus.repaired+' 修复。':''}${focus.changed_industry?'行业归属发生变化。':''}${current?.danger?'近期加速后转弱。':''}`}
      ${originalPhase&&e.age?'<small>原信号周 · '+esc(e.day)+'</small>'+phaseSummary(originalPhase)+phaseDetail(originalPhase):''}
      ${nowPhase?'<small>观察周 · '+esc(report.day)+'</small>'+phaseSummary(nowPhase)+phaseDetail(nowPhase):''}
      </div>`:''}
      <small>下次复核 · ${report.review_after} 收盘后，${route==='trend'?'检查是否连续两周收于十周线下。':'检查是否重新收于 24 周线下。'}休市则顺延。</small>
      <div id="handoff"></div>`
    for(const b of el.querySelectorAll('[data-cohort]'))b.onclick=()=>{
      tab=b.dataset.cohort;showAll=false;code=task=null;detail(e)
    }
    for(const b of el.querySelectorAll('[data-member]'))b.onclick=()=>{
      code=visible[+b.dataset.member].symbol;task=null;detail(e)
    }
    if(find('moreStocks'))find('moreStocks').onclick=()=>{showAll=!showAll;task=null;detail(e)}
    if(find('openChart'))find('openChart').onclick=()=>ctx.ui.openStockPreview({
      symbol:focus.symbol,name:focus.name,navList:rows.map(({symbol,name})=>({symbol,name}))
    })
    syncEnrollment()
    find('enroll').onclick=()=>{
      try{tools.research.add(e)}
      catch(err){find('handoff').textContent='收录失败。'+err.message}
    }
    for(const b of el.querySelectorAll('[data-task]'))b.onclick=()=>{
      task=taskData(report,e,b.dataset.task==='stock'?focus:null)
      const text=taskText(task)
      const target=task.scope==='stock'?focus.symbol:e.code
      showHandoff(find('handoff'),task,text,task.scope==='stock'?focus.name:e.industry,target+'-'+e.route)
    }
  }
  const off=tools.research.subscribe(syncEnrollment)
  return {
    clear(){stopLead?.();token++;report=task=null;el.replaceChildren()},
    async load(asOf,day){
      const here=++token
      el.textContent='正在核对原始名单与行业变化…'
      try{
        const data=await ctx.api.extensionRequest('research.weekly-desk','changes'+(asOf?'?as_of='+encodeURIComponent(asOf):''),{timeoutMs:60000})
        if(token!==here)return
        checkReport(data,day)
        report=data;mode='fresh';expand=false;reset();render()
        onCycle?.(data.cycle_v1?.quarter)
        const stocks=data.lead?.stocks
        onLead?.(day,stocks?.day===day&&Array.isArray(stocks.items)?stocks.items.map(({symbol,name},i)=>({symbol,name,rank:i+1})):null)
      }catch(err){
        if(token===here){onLead?.(day,null);report=null;el.textContent='跟踪暂不可用。'+err.message+' 可继续查看全市场榜单。'}
      }
    },
    dispose(){stopLead?.();token++;off();report=task=null}
  }
}
