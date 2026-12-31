// The public weekly board, personal readiness and the user's reading list
// have different denominators. These projections never write to any of them.
const scPurposes={leaders:'寻找龙头',ready:'本周达标',pull:'回踩机会',turn:'刚刚转强',hot:'超限观察',risk:'风险复核'}
const scPositions={held:'回踩守住',dip:'线上回调',below:'线下待修复',recover:'刚刚收复',
  touch:'贴着十周线',flat:'均线未上行',above:'守住上行线',unknown:'位置待补'}
const scLabels={first:'近五周首次达标',new:'本周新达标',cooled:'超限后达标',again:'重新达标',lost:'本周不再达标',paused:'大盘暂停趋势开仓'}
const scKinds={
  leaders:{'':'同行扩散',solo:'个股先行',all:'全部领先'},
  pull:{'':'线上机会',held:'回踩守住',dip:'线上回调',below:'线下待修复',recover:'刚刚收复'},
  ready:{'':'符合条件',pending:'资料待补'},
  risk:{'':'全部风险',lost:'本周不再达标'}
}
function scApply(ui,purpose){
  if(!Object.hasOwn(scPurposes,purpose))return
  Object.assign(ui,{purpose:ui.purpose===purpose?'':purpose,scKind:'',shortView:'market',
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
  return '<div class="sc-brief" data-sc-banner>'+
    '<div class="flex wrap"><b>默认趋势 · '+(v.outside?'公开十只外 '+v.outside+' 只':'均在公开十只内')+'</b>'+
    (links?'<small>先看</small>'+links:'')+'</div>'+
    '<button class="link" data-a="pcEnter">查看全部趋势候选 '+v.total+' 只 '+weeklyUI.ic('next',14)+'</button></div>'
}
function scRegime(ui,s){
  if(!s.market?.state||s.market.state==='missing')return '指数资料待补，暂不判断达标情况。'
  const gate=wdMarketPolicy(s.market.state,ui.rules)
  if(gate.paused)return '大盘'+weeklyUI.marketNames[s.market.state][0]+'，暂停开仓和加仓。仍可看龙头和超限观察。'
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
function scReview(ui,s,k,held,risks,v){
  const r=s.stocks[k],x=s.insights.rows[k],w=scWave(s,k)
  const {num}=weeklyUI
  switch(ui.purpose){
    case 'ready':return held.has(k)?null:scReadiness(ui,s,k,v)
    case 'pull':return scPull(ui,s,k)
    case 'hot':{
      const over=rdLimit(ui,r)
      return over==null?{pending:true}:over?{title:'涨幅超限',text:'超出上限 '+num((r.r13-ui.rules.maxGain)*100,1)+' 个百分点',order:-r.r13}:null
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
      if(ui.scKind==='lost'&&!lost)return null
      if(h&&(h.weak||['退出','减仓','待核对'].includes(h.action)))return {title:'持仓优先',text:h.reason||'先查退出线',order:0}
      if(lost)return {title:lost,text:scLostReason(s,k),order:1}
      if(r.danger||r.twice)return {title:r.danger?'加速后走弱':'连续两周线下',text:'先核对持仓与退出条件',order:2}
      if(r.close>0&&r.m10>r.close&&r.prev_m10>0&&r.prev_close>=r.prev_m10)
        return {title:'跌破十周线',text:'本周收盘低于 '+num(r.m10)+' 元',order:2}
      if(risks.has(k))return {title:risks.get(k),text:x?.daily?.stage||'核对量价证据',order:3}
      return null
    }
  }
}
function scSelect(ui,s,rows,meta={}){
  if(ui.shortView!=='market'||!Object.hasOwn(scPurposes,ui.purpose))return rows
  meta.missing=0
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
    const fact=scReview(ui,s,row.symbol,held,risks,v)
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
  const active=ui.purpose||''
  const options=(choices,selected,action)=>Object.entries(choices).map(([key,label])=>
    '<button type="button" data-a="'+action+':'+key+'" aria-pressed="'+(key===selected)+'">'+label+'</button>').join('')
  return '<div class="sc-filter"><div class="row wrap"><div class="sc-line"><span>全市场筛选</span><div class="sc-buttons" role="group" aria-label="全市场按目的筛选">'+
    options(scPurposes,active,'scPick')+'</div></div>'+(ui.dg?weeklyUI.btn('dg:watch','参与观察','next','link'):'')+'</div>'+
    (scKinds[active]?'<div class="sc-buttons sc-options" role="group" aria-label="筛选范围">'+options(scKinds[active],ui.scKind||'','scKind')+'</div>':'')+'</div>'
}
function scNotes(ui,s,meta){
  const goal=ui.purpose
  if(!goal)return ''
  const kind=ui.scKind
  const text={
    leaders:'13 周涨幅在一级行业前 10%，至少 8 周进入市场前 20%。'+
      (kind==='all'?'包含同行样本不足的价格龙头。':kind==='solo'?'至少 5 家细分同行可比，本周上涨家数未过半。':'至少 5 家细分同行可比，本周过半上涨。'),
    ready:kind==='pending'?'以下股票还缺核对条件，暂不视为达标。':
      (wdMarketPolicy(s.market.state,ui.rules).trial?'仅核对空仓时的放量收复。':'按当前参数复核全市场趋势条件。')+
      (ui.canFollow?'已有持仓单独复核，资金与次日成交仍需检查。':'历史周只核对行情，不读当前账户。'),
    turn:'本周触发股性转强、强度提速或近五周首次独立启动预警。后续是否守住另行跟踪。',
    hot:'近 13 周涨幅超过当前上限 '+weeklyUI.pct(ui.rules.maxGain,0,false)+'。保留研究机会，不放宽参与条件。',
    risk:kind==='lost'?'上周符合默认趋势条件，本周仍为强市。涨幅超限也会离开名单，持仓另查退出条件。':'先看持仓风险，再看不再达标、破位和量价警示。未列入也不能排除其他风险。',
    pull:({held:'上周收在线上，本周最低触及上周十周线，周收仍高于本周上行十周线。',
      dip:'周收回落，仍在上行十周线上方，尚未确认回踩守住。',
      recover:'上周在线下，本周收盘回到十周线或以上。',below:'本周收在十周线下方，等收复后再核对。'})[kind]||
      '只看守住上行十周线的回调与回踩。点「线下待修复」或「刚刚收复」单独对照。'
  }[goal]
  const missing=meta.missing&&kind!=='pending'?(' 另有 '+meta.missing+' 只'+(goal==='leaders'?'同行样本不足':'资料待补')+'。'):''
  const waiting=!meta.block&&['pull','turn','risk'].includes(goal)&&!s.waves?
    (s.waveError?'跟踪数据不可用，部分结果待补。':'正在核对历史数据，部分结果待补。'):''
  return '<div class="sc-note" role="status" data-sc-note>'+esc(meta.block||text)+esc(missing)+
    (waiting?' <span class="amber">'+waiting+'</span>':'')+'</div>'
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
