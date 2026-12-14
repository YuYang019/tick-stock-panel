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
