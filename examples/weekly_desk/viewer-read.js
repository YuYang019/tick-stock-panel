// A view of the same completed-week verdict as the reading list. Never put
// account state (or the latest daily close) on the public stock snapshot.
function vwReading(ui,s,k){
  const r=s.stocks[k],x=s.insights.rows[k],q=s.quality?.rows[k],rules=ui.rules
  const held=ui.canFollow&&ui.recapHeld?.find(i=>i.symbol===k)
  const position=ui.canFollow&&ui.summary?.held?.find(i=>i.symbol===k)
  const h=held||position||(ui.canFollow&&ui.heldKeys?.includes(k)?{pending:true}:null)
  const policy=wdMarketPolicy(s.market.state,rules)
  const trend={id:'trend',weeks:rules.exitWeeks,price:s.planReady?r.plan_ma:rules.exitWeeks===10?r.m10:null}
  const cycle={id:'cycle',weeks:rules.cycleWeeks,price:s.planReady?r.plan_cycle:rules.cycleWeeks===24?r.m24:null}
  const exit=h&&typeof h.cycle==='boolean'&&Number.isSafeInteger(h.weeks)?{id:h.cycle?'cycle':'trend',weeks:h.weeks,price:h.line}:null
  const live=ui.live?wdTracking(ui.tape,s,k):null
  const supply=ui.dg?.peek?.('response',{symbol:k})
  const dispute=supply?.ready&&supply.day===s.day&&supply.symbol===k?supply.dispute:null
  const route=r.trend_rank?'趋势突破 #'+r.trend_rank:r.reversal_rank?'周期收复 #'+r.reversal_rank:
    weeklyAlert(s,r)?'启动预警':r.lead?'背离与轮动':'未入突破或收复榜'
  return {k,r,x,q,trend,cycle,exit,h,route,live,dispute,policy,state:s.market.state,day:s.day,
    locked:!!(ui.canFollow&&ui.accountBlock),over:rdLimit(ui,r),cap:rules.maxGain,
    decision:ui.canFollow?wdConclusion(ui,s,k):pcReadiness(ui,s,k),item:ui.moveGroup?.get(k)}
}
function vwValid(p){return Number.isFinite(p)&&p>0}
function vwBroken(view){
  return vwValid(view.exit?.price)&&vwValid(view.r.close)&&view.r.close<view.exit.price*(1-1e-12)
}
function vwLineName(z){
  return z.weeks===10?'十周线':z.weeks===24?'二十四周线':z.weeks+' 周线'
}
function vwSummary(view){
  const {pct,num,marketNames,ret}=weeklyUI
  const {h,x,r,policy,state,day,over,cap,locked,live,item,exit}=view
  const [action,reason,tone]=view.decision
  const market=marketNames[state]?.[0]
  const phase=x.weekly.stage==='主升推进'?'周线仍强':x.weekly.stage
  const short=x.daily.stage==='突破位失守'?'短线回落':x.daily.stage
  const breach=over?'13 周涨幅 '+pct(r.r13,1,false)+'，超过规则上限 '+pct(cap,0,false)+'。':''
  const paused=policy.paused&&market&&state!=='missing'
  const stage=action==='条件符合'&&!policy.trial?'强市 · 周线突破':[phase,short!==x.weekly.stage&&short].filter(Boolean).join(' · ')
  const label=h?(exit?(h.cycle?'持有 · 周期仓':'持有 · 趋势仓'):'持仓待核对'):stage
  let title=action,why=reason,warning=tone==='amber'
  if(h){
    // A verified account action takes precedence over a generic line.
    if(vwBroken(view)&&!['减仓','待核对'].includes(h.action)){
      title=(h.cycle?'周期仓':'趋势仓')+'跌破退出线'
      why=action==='考虑退出'?action+' · '+reason:'先核对退出条件，这笔仓位看'+vwLineName(exit)+'。'
      warning=true
    }
  }else if(action==='规则限制'&&paused&&(!locked||reason===policy.label||reason===market+'，暂停开仓和加仓')){
    title='大盘'+market+'，暂停开仓和加仓'
    why=breach||'已有持仓仍按各自的退出条件复核。'
  }else if(action==='规则限制'&&over&&reason.startsWith('13 周涨幅')){
    title='涨幅超限，暂不追高'
    why=breach
  }else if(action==='条件符合'){
    title=policy.trial?'仅限空仓试仓':'通过趋势初筛'
  }
  if(!h&&breach&&!why?.includes('13 周涨幅'))why=[why,breach].filter(Boolean).join(' · ')
  const follow=item?(item.level?(item.steady?'连续两日守住 ':'今日站上 ')+num(item.level)+' 元':item.reason):''
  return '<section class="vw-summary"><b class="vw-mobile-stock">'+esc(r.name||view.k)+' · '+esc(view.k)+'</b><div class="row"><span>'+esc(label)+'</span><time>'+esc(day)+'</time></div>'+
    '<h3 class="'+(warning?'amber':'')+'">'+esc(title)+'</h3><p>'+esc(why)+'</p>'+
    (follow?'<small>周五复核 · '+esc(follow)+(item.change>.15?'，周中涨幅较大，留意回踩':'')+'</small>':'')+
    (live?'<small>'+esc(live.day)+' '+(live.stale?'上次日收 · 待更新':esc(live.state))+'　周中 '+ret(weeklyUI.ratio(live.close,r.close),2)+'</small>':'')+'</section>'
}
function vwCarry(ui,s,k){
  if(!ui.cw)return null
  // Keep the exact selected origin even if a later, higher level exists.
  return cwCollect(ui,s).find(z=>z.k===k&&(ui.cwChart?cwChartKey(z)===ui.cwChart:!z.muted&&z.age>0))||null
}
function vwDistance(price,base){
  if(!vwValid(base)||!vwValid(price))return '资料不足'
  if(price===base)return '正好到达'
  const gap=price>base?price/base-1:base/price-1
  return gap<.00005?'相差不足 0.01%':(price>base?'还差 ':'已高出 ')+weeklyUI.pct(gap,2,false)
}
function vwDayLine(view,row){
  const {live,day,r}=view,q=row?.rounds?.at(-1)
  const base=live?.close??r.close
  if(!q||q.gap||live?.stale||row.day!==(live?.day||day)||!vwValid(row.close)||!vwValid(base)||
    Math.abs(row.close-base)>.005||!vwValid(q.high)||!swingValidDay(q.high_day)||q.high_day>row.day)return null
  return {id:'day',price:q.high,base:row.close,when:row.day,
    title:row.close<q.high?'短线待修复':'留意前高支撑',
    text:row.close<q.high?'日收盘需回到前高':'日收盘已收复前高'}
}
function vwLevels(view,row){
  const {r,x,policy,cycle,h,exit,trend}=view
  if(h){
    if(!vwValid(exit?.price)||!vwValid(r.close))return []
    return [{id:'exit',price:exit.price,base:r.close,title:(h.cycle?'周期仓':'趋势仓')+'退出线',
      text:'周收盘'+(vwBroken(view)?'已低于':'守住')+vwLineName(exit),warn:vwBroken(view)}]
  }
  const day=vwDayLine(view,row),p=x.h4??r.h4
  const week=vwValid(p)&&vwValid(r.close)?{id:'week',price:p,base:r.close,
    title:r.close>p?'回踩能否守住':'周线待突破',
    text:r.close>p?'周收盘在突破位上方':'周收盘需超过前四周高点'}:null
  // Surface a failed prerequisite before the breakout, as on the chart.
  const reclaim=policy.trial||r.reversal_rank&&!r.plan_trend
  const line=reclaim?cycle:vwValid(trend.price)&&r.close<trend.price?trend:
    vwValid(r.m30)&&r.close<=r.m30?{id:'base',price:r.m30,weeks:30}:null
  if(line){
    if(!vwValid(line.price)||!vwValid(r.close))return day?[day]:[]
    const above=line.id==='base'?r.close>line.price:r.close>=line.price
    return [{id:line.id,price:line.price,base:r.close,
      title:above?'留意周期线支撑':reclaim?'周期线待收复':'先看周线修复',
      text:'周收盘'+(above?'守住':line.id==='base'?'需高于':'需收回')+vwLineName(line)},day].filter(Boolean)
  }
  return (week&&r.close>p?[week,day]:[day,week]).filter(Boolean)
}
function vwLevelsTable(view,row,record,status=''){
  const {num}=weeklyUI,{r,x,live,day,exit,trend,cycle}=view
  const d=vwDayLine(view,row),h4=x.h4??r.h4
  const list=[]
  function add(price,label,note,tone=''){
    if(vwValid(price))list.push({price,label,note,tone})
  }
  add(r.close,'本周收盘',day.slice(5),'current')
  if(live)add(live.close,live.stale?'上次日收':'最近日收',live.day.slice(5))
  if(vwValid(r.close))add(h4,'周线突破',r.close>h4?'周收已突破':'周收未突破')
  if(vwValid(r.close)&&r.close<=r.m30)add(r.m30,'三十周线','周收需高于此线')
  if(d)add(d.price,'日线前高',d.base<d.price?'日收未收复':'日收已收复')
  const z=view.dispute
  if(z&&['open','broken','relief'].includes(z.status)){
    const from=z.day.slice(5)+' 首次分歧'
    add(z.high,'分歧上沿',from)
    add(z.low,'分歧下沿',from)
  }
  if(record&&!record.revised)add(record.level,record.custom?'个人提醒':'原观察位',record.day.slice(5)+' · '+record.status)
  for(const line of [trend,cycle]){
    const mine=exit?.id===line.id
    add(mine?exit.price:line.price,(line.id==='trend'?'趋势仓':'周期仓')+(mine?'退出线':'参考'),
      vwLineName(mine?exit:line),mine?'mine':'')
  }
  const rows=list.sort((a,b)=>b.price-a.price).map(z=>
    '<div class="vw-rung '+z.tone+'"><i></i><b>'+num(z.price)+'</b><span>'+esc(z.label)+'</span><small>'+esc(z.note)+'</small></div>').join('')
  const notes=[record?.revised?'原记录的价格口径已变，需重新核对。':record?'原观察位沿用当时的记录，与滚动前高分开跟踪。':'',
    !vwValid(h4)?'此前四周高点待补。':'',!d?(status?status+'，暂不显示日线前高。':'暂无可核对的日线前高。'):'',
    view.h?'这笔持仓只看对应仓位的退出线。':'观察位不自动解除开仓限制。']
  return '<div class="vw-levels" data-vw-table><div class="row"><b>'+esc(day)+' 周收</b><small>前复权 · 元 · 从高到低</small></div>'+
    (rows||'<p>本周缺少可核对的价格。</p>')+'<p>'+notes.filter(Boolean).map(esc).join('')+'</p></div>'
}

function vwPriceSource(v,row,id){
  const z=vwLevels(v,row).find(x=>x.id===id)
  if(!z)return '<p>当前价位待核对，请返回详情。</p>'
  const {num,kv}=weeklyUI,day=z.id==='day',q=day&&row.rounds.at(-1)
  const line=z.id==='exit'?v.exit:z.id==='cycle'?v.cycle:z.id==='trend'?v.trend:z.id==='base'?{weeks:30}:null
  const text=line?'按完整交易周的收盘核对'+vwLineName(line)+'。'+(v.h?'日线反弹不会撤销周收破位。':'周收和日线分别核对，守线后还要检查其他条件。'):
    day?'日收盘回到前高或更高，才算短线收复。盘中触及不能确认。':
    '周收盘要高于此前四个完整交易周的最高价。参考位会随周次滚动，盘中越过不能确认。'
  return '<div class="vw-levels"><p>'+text+'</p>'+
    kv(line?vwLineName(line):day?'日线收盘前高':'此前四周高点',num(z.price)+' 元')+
    kv(esc(z.when||v.day)+' '+(day?'日收':'周收'),num(z.base)+' 元')+
    (q?kv('前高形成',esc(q.high_day))+(q.back?kv('收回前高',esc(q.back)):'')+(q.below?kv('再次跌回下方',esc(q.below)):''):'')+
    '<p>价差按未取整的前复权价格计算。观察条件与账户限制分别核对。</p></div>'
}
function vwBlock(title,caption,content,cls=''){
  return '<section class="vw-block '+cls+'"><div class="vw-heading"><h3>'+title+'</h3><span>'+caption+'</span></div>'+content+'</section>'
}
function vwFold(name,label,content,attr=''){
  return '<details class="vw-disclosure" '+attr+'><summary><b>'+name+'</b><span>'+label+'</span>'+weeklyUI.ic('next',14)+'</summary><div class="vw-content">'+content+'</div></details>'
}
function vwAnchors(v){
  const {num,ic,btn}=weeklyUI
  return vwBlock(v.h?'先核对持仓':'接下来看什么','周收 '+num(v.r.close)+
    btn('vwPrices','价位表'+ic('next',12),'','link'),'<div data-vw-lines>'+vwWatchLines(v,null)+'</div>','vw-anchors')
}
function vwWatchLines(v,row){
  const {num,pct,ic}=weeklyUI
  const levels=vwLevels(v,row)
  const missing=v.h?'持仓类型或退出线待核对。':v.policy.trial||v.r.reversal_rank&&!v.r.plan_trend?'周期线或周收待补。':'前四周高点或周收待补。'
  const lines=levels.map(z=>{
    const day=z.id==='day'
    const distance=z.warn?'低于 '+pct(1-z.base/z.price,2,false):vwDistance(z.price,z.base)
    const note=day&&v.live?z.when.slice(5)+' 日收 '+num(z.base):z.text
    return '<button class="vw-watch" data-a="vwSource:'+z.id+'" title="查看价位依据">'+
      '<span class="vw-unit '+(z.warn?'amber':'blue')+'">'+(z.warn?ic('caution',17):day?'日':'周')+'</span>'+
      '<span><b>'+z.title+'</b><small>'+esc(note)+'</small></span>'+
      '<span><b>'+num(z.price)+'</b><small>'+distance+'</small></span></button>'
  }).join('')
  const skip=!v.h&&!levels.some(z=>z.id!=='day')
  return lines+(!lines||skip?'<small>'+missing+'</small>':'')
}
function vwFacts(v,peer){
  const {num,pct}=weeklyUI,{x,q,r,h,policy}=v
  const efficiency=q?.reading?rdEfficiency(q.reading):''
  const grade=efficiency==='净下行'?'近半年净下行':efficiency?'上涨效率 '+efficiency:''
  const name=h?'持仓风险':'强项与风险'
  const ranked=peer?.rank>0&&peer.count>=peer.rank
  const passed=v.decision[0]==='条件符合'
  const peers=q?.reading
  const breadth=passed&&peers?.peers>=5&&Number.isInteger(peers.up)
  const base=breadth?peers.peers+' 家同行中，'+peers.up+' 家本周上涨。':
    ranked?'13 周涨幅在 '+peer.count+' 家同行中排第 '+peer.rank+'。'+(peer.count<5?'样本少。':''):
    Number.isFinite(r.rps)?'13 周相对强度 '+num(r.rps,1)+' / 100。':x.weekly.stage
  const gain=q?.burst?.gain1
  const trading=h&&Number.isFinite(gain)?'本周'+(gain<0?'下跌 ':gain>0?'上涨 ':'持平 ')+pct(Math.abs(gain),1,false)+
    (r.vol>0?'，日均量比 '+num(r.vol)+' 倍。':'。'):null
  const other=x.counter?.find(line=>line!==v.decision[1]&&!line.includes('默认新增上限'))
  const gap=x.position?.gap
  const limit=h&&policy.paused&&weeklyUI.marketNames[v.state]&&v.state!=='missing'?'大盘'+weeklyUI.marketNames[v.state][0]+'，暂停开仓和加仓。':''
  const direction=gap===0?'周收在十周线上':(gap>0?'周收高出':'周收低于')+'十周线 '+pct(Math.abs(gap),1,false)
  const distance=Number.isFinite(gap)?direction+'，'+(x.position.upper?'放量长上影':x.position.zone||'留意周收变化')+'。':'十周线资料待补。'
  const cap=passed&&Number.isFinite(v.cap)&&Number.isFinite(r.r13)?'13 周涨幅 '+pct(r.r13,1,false)+'，上限 '+pct(v.cap,0,false)+'。':''
  const risk=limit||(!x.complete?'日线覆盖不全，风险待核对。':other||cap)
  const location=!risk&&Number.isFinite(gap)&&!wdPositionRisk(x.position)
  const point=(key,msg,tone='')=>'<div class="vw-point"><span class="'+tone+'">'+key+'</span><div>'+esc(msg)+'</div></div>'
  return vwBlock(name,esc(grade),point(trading?'量价':ranked||breadth?'同行':'强度',trading||base)+
    point(location?'位置':limit?'大盘':'风险',risk||distance,location?'':'amber'),'vw-evidence')
}
function vwRecord(z){
  if(!z)return ''
  const {num,kv}=weeklyUI
  const price=z.revised||!vwValid(z.level)?'':num(z.level)+' 元 · '
  return vwFold((z.custom?'个人提醒':'原观察位')+' · '+esc(z.day.slice(5)),price+esc(z.status),
    kv('记录日期',esc(z.day))+kv('跟踪条件',esc(cwKinds[z.kind]||'待核对'))+
    (z.hit?kv('首次'+(z.kind===1?'触及':'确认'),esc(z.hit)):'')+
    (vwValid(z.low)?kv('记录后最低',num(z.low)+' 元'):'')+
    (z.daily?kv(esc(z.daily.day)+' 日收',num(z.daily.close)+' 元'):'')+
    '<p>'+(z.revised?'原记录与当前行情口径不一致，暂不判断触及情况。':'按记录当周的价位跟踪，不随四周高点移动。')+'</p>',
    'data-origin="'+esc(z.id)+'"')
}
function vwHolding(ui,s,v){
  const {num,kv}=weeklyUI,{trend,cycle,h,k}=v
  const line=(title,z)=>kv(title+' · '+vwLineName(z),vwValid(z.price)?num(z.price)+' 元':'待补')
  const daily=h&&ui.summary?.rules===ui.rules?wdPortfolioDetail(ui.summary,k,ui.tape,s):
    ui.tape?wdDailyText(ui.tape,s,k,true):''
  if(h?.pending)return '<div class="pad sm">持仓记录正在核对，暂不判断退出线。</div>'
  if(h)return vwFold('持仓依据',v.exit?vwLineName(v.exit):'待核对',
    (v.exit?line(h.cycle?'周期仓':'趋势仓',v.exit):'<p>退出周期待核对。</p>')+
    (h.action?'<p>'+esc(h.action+' · '+h.reason)+'</p>':'')+daily)
  return vwFold('退出条件','按持仓类型查看',line('趋势仓',trend)+line('周期仓',cycle)+
    '<p>按仓位类型和完整周收盘复核。此处仅列参考线。</p>')+daily
}
function vwRecent(r,prevDay){
  if(!r)return '正在核对…'
  const q=r.rounds?.at(-1)
  if(q?.gap||!vwValid(r.close))return '行情不全，待核对'
  if(r.priority)return '深度回撤，优先复核'
  if(q?.back&&q.below===r.day&&q.back===prevDay)return '收复前高，次日失守'
  if(q?.back&&q.back===r.day)return '日收重回前高'
  return r.state||'查看历史节点'
}
function vwHistory(x,r){
  const {num,kv,ret}=weeklyUI
  const q=r.rounds?.at(-1),e=r.episode,days=new Map(x.days.map(bar=>[bar.day,bar.close]))
  const marks=[]
  function mark(day,title,price){
    if(!day||day>r.day)return
    const b=days.has(day)?'button':'div'
    marks.push([day,'<'+b+' class="vw-step"'+(b==='button'?' data-jump="'+esc(day)+'"':'')+'><time>'+esc(day.slice(5))+
      '</time><span>'+title+'</span><b>'+num(days.get(day)??price)+'</b></'+b+'>'])
  }
  if(q){
    mark(q.high_day,'形成前高',q.high)
    mark(q.dip,'开始回撤')
    mark(q.deep,'深度回撤')
    mark(q.back,'收复前高')
    mark(q.below,'再次跌回前高下方')
    mark(q.lost,'再次失守')
    if(!marks.some(([d])=>d===r.day))mark(r.day,esc(r.state),r.close)
  }
  const last=marks.length?vwBlock('最近一次回撤','日收盘 · 元',marks.sort(([a],[b])=>b.localeCompare(a)).map(m=>m[1]).join(''),'vw-steps'):''
  const base=journeyEpisodeValid(e,r.day)?vwBlock('本轮走势',esc(r.state),
    kv('首次转强',esc(e.start.slice(5))+' · '+num(e.entry)+' 元')+
    kv('最高收盘',esc(e.peak_day.slice(5))+' · '+num(e.peak)+' 元')+kv('距最高收盘',ret(r.draw,2))+
    (e.incomplete?'<small>期间有缺价，节点可能不完整。</small>':'')):''
  return last+base
}

// Tie the verified projection to this particular render. A stale request,
// another symbol, or a replay cannot supply prices to the open stock's sheet.
const vwDailyRows=new WeakMap()
function vwPriceSheet(root,ui,s,id,drawer){
  const node=root.querySelector('[data-vw-diagnosis]')
  if(!node||node.dataset.vwDiagnosis!==ui.stock)return
  const v=vwReading(ui,s,ui.stock),info=vwDailyRows.get(node)||{}
  const title=(v.r.name||v.k)+(id?' · 价位依据':' · 价位表')
  if(id)return drawer(title,vwPriceSource(v,info.row,id))
  drawer(title,vwLevelsTable(v,info.row,vwCarry(ui,s,v.k),info.message))
}
function vwRefreshTable(node,ui,s){
  const table=node.getRootNode().querySelector('#sheet-content [data-vw-table]')
  if(!table||node.dataset.vwDiagnosis!==ui.stock)return
  const info=vwDailyRows.get(node)||{}
  table.outerHTML=vwLevelsTable(vwReading(ui,s,ui.stock),info.row,vwCarry(ui,s,ui.stock),info.message)
}
function vwJourney(root,ui,s,k,x,message){
  const node=root.querySelector('[data-vw-diagnosis]')
  if(!node||node.dataset.vwDiagnosis!==k)return
  const r=x?.days.at(-1),recent=node.querySelector('[data-vw-recent]')
  recent.textContent=message||vwRecent(r,x?.days.at(-2)?.day)
  vwDailyRows.set(node,{row:r,message})
  vwRefreshTable(node,ui,s)
  const peers=root.querySelector('[data-vw-peers]')
  if(!r){
    peers.textContent=''
    root.querySelector('[data-journey-facts]').textContent=message
    return
  }
  const view=vwReading(ui,s,k),week=x.weeks[s.day]
  // Keep the week and table buttons mounted while the optional daily line arrives.
  const lines=node.querySelector('[data-vw-lines]')
  const order=vwLevels(view,r)
  const ix=order.findIndex(z=>z.id==='day')
  if(ix>=0&&!lines.querySelector('[data-a="vwSource:day"]')){
    const next=lines.ownerDocument.createElement('div')
    next.innerHTML=vwWatchLines(view,r)
    const daily=next.querySelector('[data-a="vwSource:day"]')
    lines.insertBefore(daily,lines.children[ix]||null)
  }
  node.querySelector('[data-vw-signals]').innerHTML=vwFacts(view,week)
  const label=week?.rank?'第 '+week.rank+' 名 · 共 '+week.count+' 家':'资料不足'
  peers.innerHTML=vwFold('13 周同行排名',label,journeyPeers(week,s.day,k,s),'data-vw-peer-list')
}
function vwRefreshRecord(root,ui,s){
  const target=root.querySelector('[data-vw-record]')
  if(!target||!ui.stock||!s.stocks[ui.stock])return
  vwRefreshTable(target.closest('[data-vw-diagnosis]'),ui,s)
  const old=target.querySelector('details')
  const record=vwCarry(ui,s,ui.stock)
  const active=old?.open&&old.dataset.origin===record?.id
  const focused=!!old?.querySelector(':focus')
  target.innerHTML=vwRecord(record)
  const next=target.querySelector('details')
  if(!next)return
  if(active)next.open=true
  if(focused)next.querySelector('summary').focus({preventScroll:true})
}
function vwFitFolds(root){
  const reader=root.querySelector('.vw-reader')
  if(!reader)return ()=>{}
  function reveal(e){
    const detail=e.target
    if(!detail.matches('details[open]'))return
    const pane=detail.closest('.vw-pane')
    if(!pane||pane.hidden||pane.scrollHeight<=pane.clientHeight)return
    const bounds=detail.getBoundingClientRect(),parent=pane.getBoundingClientRect()
    // Keep the heading reachable even when a proof is taller than the pane.
    if(bounds.bottom>parent.bottom)pane.scrollTop+=Math.max(0,Math.min(bounds.bottom-parent.bottom+4,bounds.top-parent.top))
  }
  reader.addEventListener('toggle',reveal,true)
  return ()=>reader.removeEventListener('toggle',reveal,true)
}
