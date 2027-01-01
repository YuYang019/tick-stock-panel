// The public weekly board, personal readiness and the user's reading list
// have different denominators. These projections never write to any of them.
const scPrimary={early:'潜伏观察',launch:'主升启动',leaders:'强势龙头',risk:'风险预警'}
const scPurposes={...scPrimary,turn:'刚刚转强',pull:'回踩机会',ready:'本周达标',hot:'超限观察'}
const scBranches={early:['turn','pull'],launch:['ready'],leaders:['hot'],risk:[]}
function scRoot(purpose){
  return Object.hasOwn(scPrimary,purpose)?purpose:Object.keys(scBranches).find(k=>scBranches[k].includes(purpose))
}
const scPositions={held:'回踩守住',dip:'线上回调',below:'线下待修复',recover:'刚刚收复',
  touch:'贴着十周线',flat:'均线未上行',above:'守住上行线',unknown:'位置待补'}
const scLabels={first:'近五周首次达标',new:'本周新达标',cooled:'超限后达标',again:'重新达标',lost:'本周不再达标',paused:'大盘暂停趋势开仓'}
const scKinds={
  early:{'':'突破前',dual:'涨跌都强',impact:'上行更容易',both:'两项都满足'},
  launch:{'':'全部启动',breakout:'首次突破',trend:'趋势突破',base:'横盘再突破',pullback:'回踩确认',staged:'分段观察'},
  leaders:{'':'同行扩散',solo:'个股先行',all:'全部领先'},
  pull:{'':'线上机会',held:'回踩守住',dip:'线上回调',below:'线下待修复',recover:'刚刚收复'},
  ready:{'':'符合条件',pending:'资料待补'},
  risk:{'':'全部风险',repeat:'反复遇阻',broken:'跌破分歧下沿',lost:'本周不再达标'}
}
function scApply(ui,purpose){
  if(purpose==='parent')purpose=scRoot(ui.purpose)
  if(!Object.hasOwn(scPurposes,purpose))return
  if(ui.purpose===purpose&&!ui.scKind)purpose=scRoot(purpose)===purpose?'':scRoot(purpose)
  Object.assign(ui,{purpose,scKind:'',shortView:'market',
    waveFilter:'',shortPage:0,shortScore:'',shortKeyword:'',rdCap:false,sortBy:'',rdMode:'base'})
}
function scWave(s,k){
  const w=s.waves
  if(!w||w.ends?.at(-1)!==s.day||w.meta&&w.meta.source_id!==s.insights?.source_id)return null
  return w.rows?.[k]||null
}
function scPosition(s,k){
  const r=s.stocks[k],{close,m10,prev_close:prior,prev_m10:line}=r
  const valid=n=>Number.isFinite(n)&&n>0
  const facts=kind=>({kind,title:scPositions[kind],line})
  const wave=scWave(s,k)
  if(!valid(close)||!valid(m10)||wave?.active===false)return facts('unknown')
  if(close<m10*(1-1e-12))return facts('below')
  if(!valid(prior)||!valid(line))return facts('unknown')
  if(prior<line*(1-1e-12))return facts('recover')
  if(close<=m10*(1+1e-12))return facts('touch')
  if(m10<=line*(1+1e-12))return facts('flat')
  // Freeze support at the previous close. Proximity to a moving average
  // calculated after this week's move cannot prove an intraperiod touch.
  const [last,low]=wave?.trail?.at(-1)||[]
  const previous=wave?.trail?.at(-2)?.[0]
  // The trail is rounded to eight decimals. Check both adjacent closes
  // before using a low from a separate response.
  const confirmed=wave?.active&&valid(last)&&Math.abs(last-close)<=1e-8&&
    valid(previous)&&Math.abs(previous-prior)<=1e-8&&valid(low)&&low<=last
  if(confirmed&&low<=line*(1+1e-12))return {...facts('held'),low}
  return {...facts(close<prior?'dip':'above'),incomplete:!confirmed}
}
function scChange(s,k,v=pcView({},s)){
  const w=scWave(s,k),type=w?.trend_change
  if(!w?.active||!Object.hasOwn(scLabels,type)||!v.known||s.trendCheck.missing.includes(k))return ''
  const now=s.trendCheck.eligible.includes(k)
  if(type==='paused'?!v.paused:type==='lost'?v.paused||now:!now)return ''
  return scLabels[type]
}
function scAlerts(s){
  const v=pcView({},s)
  if(!v.known||!s.waves)return []
  return Object.keys(s.waves.rows).filter(k=>s.stocks[k]&&s.waves.rows[k].trend_change)
    .map(k=>({k,change:scChange(s,k,v)})).filter(x=>x.change)
}
function scEvent(r,day){
  return r.kind===1&&!r.revised&&r.event&&r.hit===day&&r.status==='触及后守住'?'回踩原位守住':r.status
}
function scTake(s,v=pcView({},s),ui={}){
  if(!v.known||!v.outside)return []
  return v.candidates.filter(x=>x.pcSeat===0&&
    (ui.original||!ui.preferences||!wdOmit(ui.preferences,x.symbol,s.stocks[x.symbol]))).slice(0,3)
}
function scBanner(ui,s){
  const v=pcView(ui,s)
  if(!v.known||!v.total||v.outside==null)return ''
  const preview=scTake(s,v,ui)
  const links=preview.map(r=>{
    const k=r.symbol
    return '<button class="sc-name" data-a="pcSpot:'+k+'" title="查看趋势候选第 '+r.pcRank+' 名 · '+k+'">'+esc(s.stocks[k].name||k)+'</button>'
  }).join('')
  const count=v.outside?'公开十只外还有 '+v.outside+' 只':'均在公开十只内'
  return '<div class="sc-brief" data-sc-banner>'+
    (links?'<details data-sc-preview><summary>'+count+'</summary><div class="flex wrap">'+links+'</div></details>':
      '<small>'+count+'</small>')+
    '<button class="link" data-a="pcEnter">趋势候选 '+v.total+' 只 '+weeklyUI.ic('next',14)+'</button></div>'
}
function scRegime(ui,s){
  if(!s.market?.state||s.market.state==='missing')return '指数资料待补，暂不判断达标情况。'
  const gate=wdMarketPolicy(s.market.state,ui.rules)
  if(gate.paused)return '大盘'+weeklyUI.marketNames[s.market.state][0]+'，暂停开仓和加仓。仍可跟踪强势龙头。'
  if(!s.planReady)return '交易条件资料待补，暂不能判断本周达标名单。'
  if(ui.canFollow&&ui.accountBlock)return ui.accountBlock
  if(gate.trial&&ui.canFollow&&ui.heldKeys?.length)return '已有持仓，仅空仓可复核试仓。'
  return ''
}
function scReadiness(ui,s,k,v){
  const [state,reason]=pcReadiness(ui,s,k)
  if(state==='资料待补')return {title:state,text:reason,pending:true}
  if(state!=='条件符合')return null
  const r=s.stocks[k],trial=wdMarketPolicy(s.market.state,ui.rules).trial
  const change=trial?'':scChange(s,k,v)
  const text=ui.canFollow&&ui.watches?.has(k)&&ui.pcChecks?.has(k)?reason:
    change?'默认趋势 · '+change:trial?'成交与资金待核对':'突破前四周高点 '+weeklyUI.num(r.h4)
  return {title:trial?'放量收复':'通过趋势初筛',text,order:trial?r.reversal_rank:r.trend_rank??Infinity}
}
function scPull(ui,s,k){
  const {num,pct}=weeklyUI
  const p=scPosition(s,k),r=s.stocks[k]
  if(p.kind==='unknown'||ui.scKind==='held'&&p.incomplete)return {pending:true}
  if(ui.scKind?p.kind!==ui.scKind:!['held','dip'].includes(p.kind))return null
  const text=p.kind==='held'?'周低 '+num(p.low)+' · 支撑 '+num(p.line):
    p.kind==='recover'?'上周线下，本周收回':p.kind==='below'?'收复参考 '+num(r.m10)+' 元':
    '上行线之上 · 本周 '+pct(weeklyUI.ratio(r.close,r.prev_close))
  return {title:p.title,text,order:Math.abs(rdGap(r))}
}
// Explain one independently sufficient reason for losing the public
// breakout. A rising price can exceed the cap without a trend reversal.
function scLostReason(s,k){
  const r=s.stocks[k],high=r.h4??s.insights?.rows[k]?.h4
  const {num}=weeklyUI
  if(r.danger)return '加速后跌回五周线下'
  if(r.r13>.5)return '涨幅超过默认 50% 上限'
  if(r.close>0){
    if(r.m10>0&&r.close<=r.m10*(1+1e-12))return '未站上十周线 '+num(r.m10)
    if(r.m30>0&&r.close<=r.m30*(1+1e-12))return '未站上三十周线 '+num(r.m30)
    if(high>0&&r.close<=high*(1+1e-12))return '周收未突破前四周高点 '+num(high)
  }
  if(Number.isFinite(r.rps)&&r.rps<90)return '13 周强度跌出市场前 10%'
  return '趋势突破条件未同时满足'
}
// Use the same validated weekly batches as the drawer. Missing batches must
// not turn a partial scan into either a negative signal or a zero result.
// dgSession owns the result and in-flight request. Only remember failures
// for this weekly session so typing or sorting never loops a failed query.
const scFailures=new WeakMap()
function scUnavailable(guide,topic){
  return scFailures.get(guide)?.has(topic)
}
async function scLoad(guide,topic,current,update,refresh=false){
  if(!current()||!refresh&&(guide.peek(topic)||scUnavailable(guide,topic)))return
  if(refresh)scFailures.get(guide)?.delete(topic)
  try{
    await guide.read(topic,{},refresh)
    scFailures.get(guide)?.delete(topic)
  }catch{
    if(!scFailures.has(guide))scFailures.set(guide,new Set())
    scFailures.get(guide).add(topic)
  }
  if(current())update()
}
function scBatch(ui,s,topic){
  const d=ui.dg?.peek?.(topic)
  return d?.ready&&d.day===s.day&&d.source_id===s.source_id?d:null
}
function scEvidence(ui,s,meta){
  const {purpose,scKind}=ui
  const watch=purpose==='launch'&&scKind!=='trend'
  const radar=purpose==='early'||purpose==='risk'&&scKind!=='lost'||purpose==='hot'
  if(!watch&&!radar)return {}
  const topic=watch?'watch':'radar',data=scBatch(ui,s,topic)
  if(!data){
    const loading=ui.dg?.read&&!ui.dg.peek(topic)&&!scUnavailable(ui.dg,topic)
    const label=watch?'突破形态':purpose==='risk'?'高位分歧':purpose==='hot'?'整理阶段':'突破前名单'
    const text=loading?'正在核对'+label+'…':label+'资料待补。'
    if(purpose==='early'||watch&&scKind||purpose==='risk'&&['repeat','broken'].includes(scKind))meta.block=text
    else meta.partial=text+(watch?'暂列趋势突破。':'')
    if(!loading&&ui.dg?.read)meta.retry=topic
    return {}
  }
  if(purpose==='early')return {pre:new Map(data.candidates.map(x=>[x.symbol,x]))}
  if(purpose==='hot')return {stages:new Map(data.over.map(x=>[x.symbol,x.phase]))}
  if(purpose==='risk')return {disputes:data.risks}
  return {entries:new Map(data.rows.map((x,i)=>[x.symbol,{...x,order:i-data.rows.length}]))}
}
function scEarly(x,kind){
  if(!x||(kind==='dual'||kind==='both')&&!x.dual||(kind==='impact'||kind==='both')&&!x.impact)return null
  const distance=Number.isFinite(x.gap)?'距前高 '+weeklyUI.pct(Math.abs(x.gap),1,false):'前高待补'
  const label=x.dual&&x.impact?'涨跌都强 · 上行更易':x.dual?'涨跌都强':x.impact?'上行更容易':x.thin?'缩量易波动':'接近前高'
  return {title:label,text:distance,order:-x.gain}
}
function scLaunch(kind,k,entry,trend){
  const path=kind&&kind!=='trend'?kind:entry?.paths[0]
  if(entry&&entry.paths.includes(path))return {title:dgRoutes[path],text:'首破 '+entry.anchor,order:entry.order}
  if((!kind||kind==='trend')&&trend.has(k))
    return {title:'趋势突破',text:'趋势榜 #'+(trend.get(k)+1),order:trend.get(k)}
  return null
}
function scReview(ui,s,k,held,risks,v,guide){
  const r=s.stocks[k],x=s.insights.rows[k],w=scWave(s,k)
  const {num}=weeklyUI
  switch(ui.purpose){
    case 'early':return scEarly(guide.pre.get(k),ui.scKind)
    case 'launch':return scLaunch(ui.scKind,k,guide.entries?.get(k),guide.trend)
    case 'ready':return held.has(k)?null:scReadiness(ui,s,k,v)
    case 'pull':return scPull(ui,s,k)
    case 'hot':{
      const over=rdLimit(ui,r)
      const phase=guide.stages?.get(k)
      const text='超出上限 '+num((r.r13-ui.rules.maxGain)*100,1)+' 个百分点'
      return over==null?{pending:true}:over?{title:'涨幅超限',text:phase?sqStages[phase]+' · '+text:text,order:-r.r13}:null
    }
    case 'leaders':{
      if(!x?.signals?.includes('leader'))return null
      const p=s.quality?.rows[k]?.reading
      const order=x.peer??Infinity
      if(!(Number.isInteger(p?.peers)&&p.peers>=5&&Number.isInteger(p.up)&&p.up>=0&&p.up<=p.peers))
        return ui.scKind==='all'?{title:'价格领先',text:'同行样本不足',order}:{pending:true}
      const spread=2*p.up>p.peers
      if(ui.scKind!=='all'&&(ui.scKind==='solo'?spread:!spread))return null
      return {title:spread?'领先且扩散':'个股先行',text:p.peers+' 家同行中 '+p.up+' 家周涨',order}
    }
    case 'turn':{
      if(w?.active&&w.shift?.signal===s.day)return {title:'股性转强',text:'本周转强，观察线 '+num(w.shift.floor)}
      if(w?.active&&w.events?.lifting?.includes(s.waves.ends.length-1))return {title:'强度提速',text:'13 周强度 '+num(r.rps,1)}
      if(r.alert_fresh&&weeklyAlert(s,r))return {title:'独立启动',text:'近五周首次启动预警'}
      return null
    }
    case 'risk':{
      const h=held.get(k)
      const lost=w?.trend_change==='lost'&&scChange(s,k,v)
      const z=guide.disputes?.[k],broken=z?.status==='broken',repeat=z?.status==='open'&&z.repeat
      if(ui.scKind==='lost'&&!lost||ui.scKind==='broken'&&!broken||ui.scKind==='repeat'&&!repeat)return null
      if(h&&(h.weak||['退出','减仓','待核对'].includes(h.action)))return {title:'持仓优先',text:h.reason||'先查退出线',order:0}
      if(broken||repeat)return {title:broken?'跌破分歧下沿':'反复遇阻',text:'原区间 '+num(z.low)+' 至 '+num(z.high)+' 元',order:broken?1:2}
      if(lost)return {title:lost,text:scLostReason(s,k),order:3}
      if(r.danger||r.twice)return {title:r.danger?'加速后走弱':'连续两周线下',text:'先核对持仓与退出条件',order:4}
      if(r.close>0&&r.m10>r.close&&r.prev_m10>0&&r.prev_close>=r.prev_m10)
        return {title:'跌破十周线',text:'本周收盘低于 '+num(r.m10)+' 元',order:4}
      if(risks.has(k))return {title:risks.get(k),text:x?.daily?.stage||'核对量价证据',order:5}
      return null
    }
  }
}
function scSelect(ui,s,rows,meta={}){
  if(ui.shortView!=='market'||!Object.hasOwn(scPurposes,ui.purpose))return rows
  meta.missing=0
  meta.block=meta.partial=meta.retry=''
  const guide=scEvidence(ui,s,meta)
  if(meta.block)return []
  if(ui.purpose==='launch')guide.trend=new Map((s.priority?.lists?.trend||[]).map((k,i)=>[k,i]))
  if(ui.purpose==='ready'){
    meta.block=scRegime(ui,s)
    if(meta.block)return []
  }
  const held=new Map(),risks=new Map()
  if(ui.canFollow){
    for(const k of ui.heldKeys||[])held.set(k,null)
    for(const h of [...(ui.summary?.held||[]),...(ui.recapHeld||[])])held.set(h.symbol,h)
  }
  if(ui.purpose==='risk'){
    for(const [id,label] of [['volume','量价警示'],['debate','高位分歧'],['weakness','结构失守']])
      for(const k of s.priority?.lists[id]||[])risks.set(k,label)
  }
  const v=['ready','risk'].includes(ui.purpose)?pcView(ui,s):null
  if(ui.purpose==='risk'&&ui.scKind==='lost'&&(!v.known||v.paused)){
    meta.block=v.known?'大盘暂停趋势开仓，暂不判断个股失效。':'趋势条件资料待补，暂不判断个股失效。'
    return []
  }
  const chosen=[]
  for(const row of rows){
    const fact=scReview(ui,s,row.symbol,held,risks,v,guide)
    if(!fact)continue
    if(fact.pending)meta.missing++
    if(!!fact.pending!==(ui.purpose==='ready'&&ui.scKind==='pending'))continue
    chosen.push({...row,screen:fact})
  }
  return chosen.sort((a,b)=>(a.screen.order??Infinity)-(b.screen.order??Infinity)||
    (ui.purpose==='ready'?(s.stocks[b.symbol].plan_rps??-1)-(s.stocks[a.symbol].plan_rps??-1):0))
}

function scDetail(ui,s,k,fact,conclusion){
  if(fact.pending)return ''
  if(ui.purpose==='hot')return '回到上限内再核对'
  if(ui.purpose==='ready')return '下周看 '+wdNextLevel(s,k)
  if(ui.purpose==='risk'||wdMarketPolicy(s.market.state,ui.rules).paused&&conclusion?.endsWith('规则限制'))return ''
  return conclusion
}
function scFilters(ui){
  const root=scRoot(ui.purpose)
  const buttons=Object.entries(scPrimary).map(([key,label])=>
    '<button type="button" data-a="scPick:'+key+'" aria-pressed="'+(key===root)+'">'+label+'</button>').join('')
  return '<div class="sc-line"><div class="sc-buttons" role="group" aria-label="按目的筛选全市场">'+buttons+'</div></div>'
}
function scOptions(ui){
  const active=ui.purpose,root=scRoot(active)
  if(!root)return ''
  const child=root!==active
  const button=(action,label,on)=>'<button type="button" data-a="'+action+'" aria-pressed="'+on+'">'+label+'</button>'
  const options=Object.entries(scKinds[active]||{}).map(([key,label])=>button('scKind:'+key,label,key===(ui.scKind||''))).join('')
  const primary=child?button('scPick:parent',scKinds[root][''],false):options
  const branches=scBranches[root].map(key=>button('scPick:'+key,scPurposes[key],key===active)).join('')
  const [section,label]=root==='launch'?['paths','看突破起点']:root==='leaders'?['late','超限跟踪']:['tracked','四周跟踪']
  return '<div class="sc-filter"><div class="sc-buttons sc-options" role="group" aria-label="筛选范围">'+primary+branches+
    (child&&options?'<span class="sc-divider"></span>'+options:'')+
    (ui.dg?weeklyUI.btn('dg:watch:'+section,label,'next','link sc-drill'):'')+'</div></div>'
}
function scNotes(ui,s,meta){
  const goal=ui.purpose
  if(!goal)return ''
  const kind=ui.scKind
  const text={
    early:'近 13 周涨幅居市场前两成，站上十周线且距此前 13 周高点不超过一成。各组去重后最多十只自动跟踪四周。',
    launch:'按周收看突破和回踩确认，同股只列一次。价格形态不能解除大盘或账户限制。',
    leaders:'13 周涨幅在一级行业前 10%，至少 8 周进入市场前 20%。'+
      (kind==='all'?'包含同行样本不足的价格龙头。':kind==='solo'?'至少 5 家细分同行可比，本周上涨家数未过半。':'至少 5 家细分同行可比，本周过半上涨。'),
    ready:kind==='pending'?'以下股票还缺核对条件，暂不视为达标。':
      (wdMarketPolicy(s.market.state,ui.rules).trial?'仅核对空仓时的放量收复。':'按当前参数复核全市场趋势条件。')+
      (ui.canFollow?'已有持仓单独复核，资金与次日成交仍需检查。':'历史周只核对行情，不读当前账户。'),
    turn:'本周触发股性转强、强度提速或近五周首次独立启动预警。后续是否守住另行跟踪。',
    hot:'近 13 周涨幅超过当前上限 '+weeklyUI.pct(ui.rules.maxGain,0,false)+'。保留研究机会，不放宽参与条件。',
    risk:kind==='repeat'?'四周内至少两次冲高未稳，本周仍在首次分歧区间内。':
      kind==='broken'?'周收已跌破首次分歧周的最低价，先核对持仓退出条件。':kind==='lost'?'上周符合默认趋势条件，本周仍为强市。涨幅超限也会离开名单，持仓另查退出条件。':'先看持仓风险，再看不再达标、破位和量价警示。未列入也不能排除其他风险。',
    pull:({held:'上周收在线上，本周最低触及上周十周线，周收仍高于本周上行十周线。',
      dip:'周收回落，仍在上行十周线上方，尚未确认回踩守住。',
      recover:'上周在线下，本周收盘回到十周线或以上。',below:'本周收在十周线下方，等收复后再核对。'})[kind]||
      '只看守住上行十周线的回调与回踩。点「线下待修复」或「刚刚收复」单独对照。'
  }[goal]
  const missing=meta.missing&&kind!=='pending'?(' 另有 '+meta.missing+' 只'+(goal==='leaders'?'同行样本不足':'资料待补')+'。'):''
  const waiting=!meta.block&&['pull','turn','risk'].includes(goal)&&!s.waves?
    (s.waveError?'跟踪数据不可用，部分结果待补。':'正在核对历史数据，部分结果待补。'):''
  if(!(meta.block||missing||meta.partial||waiting||meta.retry))
    return '<details class="sc-help"><summary>筛选依据</summary><div data-sc-note>'+esc(text)+'</div></details>'
  return '<div class="sc-note" role="status" data-sc-note>'+esc(meta.block||text)+esc(missing)+
    (meta.partial?' <span class="amber">'+esc(meta.partial)+'</span>':'')+
    (waiting?' <span class="amber">'+waiting+'</span>':'')+
    (meta.retry?weeklyUI.btn('shortSignals:'+meta.retry,'重新核对','','link'):'')+'</div>'
}
function scSpot(ui,s,k){
  const row=scTake(s,pcView(ui,s),ui).find(r=>r.symbol===k)
  if(!row)return false
  pcNavigate(ui,'pcEnter')
  ui.pcPage=Math.floor((row.pcRank-1)/10)
  ui.fcSymbol=k
  return true
}
function scNotice(ui,s,result,held,add,tracks){
  const mine=ui.canFollow?new Set(wdFollowKeys(ui,s)):new Set()
  const watched=new Set(tracks.filter(t=>!t.muted&&t.age>0).map(t=>t.k))
  const muted=new Set(tracks.filter(t=>t.muted&&!watched.has(t.k)).map(t=>t.k))
  for(const {k,change} of scAlerts(s)){
    if(held.has(k)||muted.has(k)&&!mine.has(k))continue
    const item=result.find(x=>x.k===k)
    const personal=mine.has(k)
    if(!item&&!personal&&!watched.has(k)&&
       (change===scLabels.paused||wdOmit(ui.preferences,k,s.stocks[k])))continue
    const reason='默认趋势 · '+change+(change===scLabels.lost?'（'+scLostReason(s,k)+'）':'')
    if(item){
      const rest=item.reason.split(' · ').map(part=>part.split('、').filter(r=>r!=='个股达标').join('、')).filter(Boolean).join(' · ')
      item.reason=reason+(rest?' · '+rest:'')
      if(!item.cross)item.next='下周看 '+wdNextLevel(s,k)
      item.id+='|'+change
      item.read=ui.fcRead?.has(item.id)
      continue
    }
    const group=personal?'watch':watched.has(k)?'auto':'market'
    add(group,k,personal?'我的关注':watched.has(k)?'跨周跟踪':'趋势变化',s.stocks[k].name||k,
        reason,'下周看 '+wdNextLevel(s,k),'stk:'+k)
  }
}
function scDistance(s,k){
  return scPosition(s,k).title+' · '+weeklyUI.pct(rdGap(s.stocks[k]))
}
function scSync(body,s){
  for(const node of body.querySelectorAll('[data-sc-position]'))node.textContent=scDistance(s,node.dataset.scPosition)
  const nodes=body.querySelectorAll('[data-sc-change]')
  if(!nodes.length)return
  const v=pcView({},s)
  for(const node of nodes)node.textContent=scChange(s,node.dataset.scChange,v)
}
