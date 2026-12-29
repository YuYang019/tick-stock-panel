// Keep browser records separate from public evidence, the score and the ledger.
const cwKey='weekly-desk.follow-through.v1'
const cwKinds=['','回踩前高','突破前高','收复十周线','收复三十周线','周收达到或高于','周收达到或低于']
const cwPositive=n=>Number.isFinite(n)&&n>0
const cwEmpty=()=>({shots:[],opened:[],read:[],muted:[],long:{}})
const cwCodes=xs=>Array.isArray(xs)&&xs.length<=10&&new Set(xs).size===xs.length&&xs.every(swingCode)
const cwValidTarget=t=>swingValidDay(t?.day)&&cwPositive(t.price)&&cwPositive(t.close)&&t.price!==t.close
const cwChartKey=r=>r.custom?'personal':r.day
function cwValidDayRecord(r){
  return r&&['read','muted','opened'].every(n=>Array.isArray(r[n])&&r[n].every(x=>typeof x==='string'))&&
    Array.isArray(r.shots)&&r.shots.every(s=>s&&cwCodes(s.codes)&&cwCodes(s.picks)&&s.ranks&&s.levels&&s.causes&&
      s.codes.every(k=>Number.isSafeInteger(s.ranks[k])&&s.ranks[k]>0||s.ranks[k]===null&&s.reasons?.[k]==='主线代表')&&Number.isSafeInteger(s.at)&&Math.abs(s.at)<8e15)&&
    r.long&&typeof r.long==='object'&&Object.keys(r.long).every(swingCode)
}
function cwStore(win){
  let db={weeks:{}},failed=false,corrupt=false,stored=null
  // Refresh on other-tab writes and before persisting. In particular a stale
  // tab must never restore records after the user disabled local retention.
  function refresh(){
    try{
      const raw=win.localStorage.getItem(cwKey)
      if(raw===stored&&!corrupt)return false
      const loaded=raw?JSON.parse(raw):{weeks:{}}
      if(!loaded?.weeks||typeof loaded.weeks!=='object'||Array.isArray(loaded.weeks)||
         !Object.entries(loaded.weeks).every(([day,r])=>swingValidDay(day)&&cwValidDayRecord(r))||
         loaded.targets&&(!Object.entries(loaded.targets).every(([k,t])=>swingCode(k)&&cwValidTarget(t))))throw Error()
      db=loaded.off?{off:true,weeks:{}}:loaded
      stored=raw
      failed=corrupt=false
      return true
    }catch{
      failed=corrupt=true
      db={weeks:{}}
      return false
    }
  }
  refresh()
  function write(next){
    if(corrupt)return false
    try{
      const raw=JSON.stringify(next)
      win.localStorage.setItem(cwKey,raw)
      stored=raw
      failed=false
    }catch{failed=true}
    if(!failed)db=next
    return !failed
  }
  function change(day,fn){
    refresh()
    if(!swingValidDay(day)||db.off||corrupt)return false
    const r=db.weeks[day]||cwEmpty(),next=fn(r)
    if(!next)return true
    const weeks={...db.weeks,[day]:next}
    const days=Object.keys(weeks).sort()
    // Long-term membership stays in the host. Keep only the active price
    // windows in this browser; older snapshots still support review.
    for(const old of days.slice(0,-5))if(Object.keys(weeks[old].long).length)weeks[old]={...weeks[old],long:{}}
    for(const old of days.slice(0,-60))delete weeks[old]
    return write({...db,weeks})
  }
  return {
    get failed(){return failed},get off(){return !!db.off},
    week:day=>db.weeks[day]||cwEmpty(),
    change,refresh,
    get targets(){return db.targets||{}},
    target(k,point){
      refresh()
      if(db.off||corrupt||!swingCode(k)||point&&!cwValidTarget(point))return false
      const targets={...db.targets}
      if(point)targets[k]=point
      else delete targets[k]
      return write({...db,targets})
    },
    expire(first){
      refresh()
      if(db.off||corrupt||!swingValidDay(first)||!db.targets)return
      const entries=Object.entries(db.targets)
      const active=entries.filter(([,t])=>t.day>=first)
      if(entries.length!==active.length)write({...db,targets:Object.fromEntries(active)})
    },
    switch(on){
      const next={off:!on,weeks:{}}
      const raw=JSON.stringify(next)
      try{win.localStorage.setItem(cwKey,raw);stored=raw}
      catch{failed=true;return false}
      db=next
      failed=corrupt=false
      return true
    }
  }
}
function cwStamp(s,k){
  const r=s.stocks[k],h=s.insights?.rows[k]?.h4
  if(!r||!cwPositive(r.close)||!cwPositive(r.m10))return null
  if(r.close<r.m10)return [r.close,r.m10,3]
  if(!cwPositive(r.m30))return null
  if(r.close<r.m30)return [r.close,r.m30,4]
  return cwPositive(h)?[r.close,h,r.close>h?1:2]:null
}
function cwCapture(ui,s,codes,reviewOnly=false){
  const board=s.shortlist
  if(!ui.cw||!ui.canFollow||ui.original||!board||!cwCodes(codes)||!cwCodes(board.selected))return
  const picks=board.selected,causes={},levels={},ranks={},limits={}
  const policy=wdMarketPolicy(s.market.state,ui.rules)
  const plan=typeof wfPlan==='function'&&!ui.pcMode?wfPlan(ui,s):null
  const reasons={}
  for(const k of new Set([...picks,...codes])){
    const personal=plan?.rows.find(r=>r.symbol===k)
    const stock=s.stocks[k],row=personal||board.rows.get(k)
    if(!stock||!row)return
    if(personal&&codes.includes(k))reasons[k]=personal.focus.role
    ranks[k]=row.rank
    if(codes.includes(k)){
      const stamp=cwStamp(s,k)
      if(stamp)levels[k]=stamp
    }else{
      causes[k]=ui.heldKeys?.includes(k)?'持仓让位':wdOmit(ui.preferences,k,stock)?'偏好过滤':
        plan?.swap?.out===k?'周中确认让位':plan&&!personal?'本周重点让位':
        ui.fresh&&board.rotation_ready&&!board.rotation.selected.includes(k)?'少看重复':ui.rdCap&&rdLimit(ui,stock)!==false?'涨幅筛选':reviewOnly?'只看待复核':'未在本次名单'
    }
    const why=[]
    if(policy.paused||policy.trial)why.push(policy.label)
    if(stock.r13>ui.rules.maxGain+1e-12)why.push('13 周涨幅超限')
    if(ui.accountBlock)why.push('账户有约束')
    if(why.length)limits[k]=why.join(' · ')
  }
  const entry={codes,picks,causes,ranks,levels,limits,revision:board.revision,
    ...(plan?{reasons,switched:plan.swap?{day:plan.swap.day,in:plan.swap.in,out:plan.swap.out}:null}:{}),
    source:s.insights?.source_id||'',order:typeof rdOrder==='function'?rdOrder(ui):'',capped:!!ui.rdCap,reviewOnly}
  ui.cw.change(s.day,r=>{
    const prev=r.shots.at(-1)
    if(prev&&JSON.stringify({...prev,at:undefined})===JSON.stringify(entry))return
    const shots=r.shots.length<8?r.shots.slice():[r.shots[0],...r.shots.slice(-6)]
    shots.push({...entry,at:Date.now()})
    return {...r,shots}
  })
}
function cwRememberLong(ui,s){
  if(!ui.canFollow||!ui.observed?.size||!s?.insights||!ui.cw)return
  ui.cw.change(s.day,r=>{
    const long={...r.long}
    let changed=false
    for(const k of ui.observed){
      const stamp=cwStamp(s,k)
      if(!long[k]&&stamp){long[k]=stamp;changed=true}
    }
    if(changed)return {...r,long}
  })
}
function cwOpened(ui,s,k){
  if(!ui.canFollow||!swingCode(k)||!s||!ui.cw)return
  ui.cw.change(s.day,r=>r.opened.includes(k)?null:{...r,opened:[...r.opened,k]})
}
function cwCaptureVisible(body,ui,s){
  if(ui.lineView||!ui.canFollow||ui.cwLots||ui.stock||ui.replay||ui.view!==0||!ui.cw||!s.shortlist||!body.isConnected)return
  const list=body.querySelector('[data-fc-split]:not([data-fc-mid]):not([data-pc-list])')
  if(!list||body.ownerDocument.hidden||!list.getClientRects().length)return
  const codes=Array.from(list.querySelectorAll('[data-source="priority"]:not(.jr-away)'),el=>el.dataset.fcStock)
  cwCapture(ui,s,codes,!!list.querySelector('[data-source="priority"].jr-away'))
}
// One origin, one observation. A later retest cannot change an earlier reading.
// The latest high and the account's live exit line never replace this anchor.
function cwAssess(days,bars,daily){
  const first=bars[0],level=first?.[2],kind=first?.[3]
  const row={day:days[0],level,kind,age:days.length-1,hit:null,low:null,status:'资料待补',event:false}
  if(!Number.isInteger(kind)||kind<1||kind>4||!cwPositive(level)||!cwPositive(first[0])||bars.length!==days.length)return row
  let good=null,hit=null,lastChange=null,low=null,hitClose=null
  for(let i=1;i<days.length;i++){
    const bar=bars[i],price=bar?.[0],floor=bar?.[1]
    if(!cwPositive(price)||!cwPositive(floor)||floor>price)return row
    low=low==null?floor:Math.min(low,floor)
    const above=kind===2?price>level:price>=level
    if(!hit&&(kind===1?floor<=level:above)){
      hit=days[i];hitClose=price
    }
    if(hit){
      if(above!==good)lastChange=days[i]
      good=above
    }
  }
  const touched=kind===1?'触及后守住':kind===2?'周收突破':'周收收复'
  const status=!hit?kind===1?'未触及':kind===2?'待突破':'待收复':
    !good?'周收失守':lastChange===hit?touched:'重新收复'
  Object.assign(row,{hit,low,hitClose,status,changed:lastChange,event:lastChange===days.at(-1)})
  if(daily&&row.age<4&&daily.day>days.at(-1)&&cwPositive(daily.low)&&cwPositive(daily.close)){
    // Key a provisional alert by its first crossing (or an actual reversal),
    // not by every refreshed close in the same direction.
    let seen=!!hit,above=good,changed=null
    for(const bar of daily.bars||[daily]){
      const next=kind===2?bar.close>level:bar.close>=level
      if(!seen&&(kind===1?bar.low<=level:next))seen=true
      if(!seen)continue
      if(above!==next)changed=bar.day
      above=next
    }
    if(changed){
      row.daily={...daily,changed}
      row.weekStatus=status
      row.status=!hit&&kind===1&&above?'日内触及，待周收':above?'日收站上，待周收':'日收跌破，待周收'
      row.event=true
    }
  }
  return row
}
function cwDaily(ui,s,k){
  if(!ui.canFollow||!ui.tape||!s.stocks[k]||!wmFresh(ui,s))return null
  const d=wdTracking(ui.tape,s,k),days=ui.tape.tracking.days
  if(!d||d.stale||d.lows?.length!==days.length||d.recent?.length!==days.length)return null
  const i=days.indexOf(s.day)+1
  if(!i||!days.slice(i).every((day,j)=>swingValidDay(day)&&day>days[i+j-1]&&cwPositive(d.lows[i+j])&&d.lows[i+j]<=d.recent[i+j]))return null
  const bars=days.slice(i).map((day,j)=>({day,low:d.lows[i+j],close:d.recent[i+j]}))
  if(!bars.length||bars.some(b=>!cwPositive(b.close))||Math.abs(bars.at(-1).close-d.close)>.005)return null
  return {day:d.day,low:Math.min(...d.lows.slice(i)),close:d.close,bars}
}
function cwCollect(ui,s){
  const board=s.shortlist
  const dates=s.waves?.ends?.at(-1)===s.day?s.waves.ends.slice(-5):s.quality?.days?.slice(-5)||[s.day]
  if(!dates.length||dates.at(-1)!==s.day||dates.some((v,i)=>!swingValidDay(v)||i&&v<=dates[i-1]))return []
  const results=[]
  for(const [i,day] of dates.entries()){
    const batch=day===s.day?board:board?.recent_picks?.find(b=>b.day===day&&b.version==='priority-3')
    const saved=ui.canFollow?ui.cw?.week(day):null
    const list=new Map()
    function add(k,origin,stamp){
      if(!swingCode(k))return
      if(!list.has(k))list.set(k,{k,sources:[],stamp:null})
      const e=list.get(k)
      if(!e.sources.includes(origin))e.sources.push(origin)
      e.stamp||=stamp
    }
    if(cwCodes(batch?.selected))for(const k of batch.selected)add(k,batch.reconstructed?'公开补算':'公开')
    if(saved){
      for(const shot of saved.shots)for(const k of shot.codes)add(k,'首页',shot.levels[k])
      for(const [k,stamp] of Object.entries(saved.long))if(ui.observed?.has(k))add(k,'长期观察',stamp)
    }
    for(const {k,sources,stamp} of list.values()){
      const values=s.waves?.rows?.[k]?.trail
      const bars=values?.length===dates.length?values.slice(i):[]
      const now=day===s.day&&cwStamp(s,k)
      if(!bars.length&&now)bars.push([now[0],null,now[1],now[2]])
      const r=cwAssess(dates.slice(i),bars,cwDaily(ui,s,k))
      const id=day+'|'+k
      const mine=sources.includes('长期观察')||ui.canFollow&&!!(ui.observed?.has(k)||ui.watches.has(k)||ui.judgments?.has(k))
      if(stamp&&cwPositive(r.level)){
        const consistent=stamp[2]===r.kind&&cwPositive(stamp[0])&&cwPositive(stamp[1])&&Math.abs(stamp[1]/stamp[0]-r.level/bars[0][0])<1e-6
        if(!consistent)Object.assign(r,{status:'旧价已修订，待核对',event:false,revised:true,original:stamp[1]})
        else if(Math.abs(stamp[1]-r.level)>.005)r.rebased=true
      }
      // A personal record or risk cannot be hidden by an industry preference.
      if(!mine&&!stamp&&!ui.original&&!ui.heldKeys?.includes(k)&&s.stocks[k]&&
         ui.preferences&&typeof wdOmit==='function'&&wdOmit(ui.preferences,k,s.stocks[k]))continue
      const muted=!!saved?.muted.includes(id)
      results.push({...r,k,id,mine,muted,sources,rank:batch?.items?.find(x=>x.symbol===k)?.rank,
        listed:board?board.selected.includes(k):null})
    }
  }
  if(ui.canFollow&&ui.cw&&!ui.cw.off){
    for(const [k,t] of Object.entries(ui.cw.targets||{})){
      const i=dates.indexOf(t.day)
      if(i<0)continue
      const bars=s.waves?.rows?.[k]?.trail
      const row=cwTargetResult(t,dates.slice(i),bars?.length===dates.length?bars.slice(i):[])
      results.push({...row,k,id:t.day+'|'+k+'|personal',mine:true,muted:false,sources:['自定提醒']})
    }
  }
  return results.sort((a,b)=>Number(a.muted)-Number(b.muted)||Number(b.event)-Number(a.event)||
    Number(b.status==='周收失守')-Number(a.status==='周收失守')||Number(b.mine)-Number(a.mine)||Number(!!b.custom)-Number(!!a.custom)||b.age-a.age)
}
function cwGroup(items){
  const groups=new Map()
  for(const item of items){
    if(!groups.has(item.k))groups.set(item.k,[])
    groups.get(item.k).push(item)
  }
  return [...groups.values()]
}
function cwLine(r){
  const {num}=weeklyUI
  const level=cwPositive(r.level)?num(r.level):'待补'
  const extra=r.revised?'原记录 '+num(r.original):r.daily?r.daily.day.slice(5)+' 日收 '+num(r.daily.close):
    r.hit?'首次 '+r.hit.slice(5)+' 周收 '+num(r.hitClose):r.low?'期间最低 '+num(r.low):''
  return r.day.slice(5)+' '+(cwKinds[r.kind]||'观察价')+' '+level+(extra?' · '+extra:'')
}
function cwHint(ui,s,k,entries=null){
  if(!ui.cw||!s.waves)return ''
  const r=(entries||cwCollect(ui,s)).find(x=>x.k===k&&!x.muted&&x.age>0)
  if(!r)return ''
  return '<button class="cw-hint" data-a="cwOpen:'+k+'"><b class="'+(r.status==='周收失守'?'amber':'blue')+'">'+esc(r.status)+'</b> '+esc(cwLine(r))+' '+weeklyUI.ic('next',12)+'</button>'
}
function cwCount(ui,s,personal=0){
  if(!ui.cw)return ''
  const rows=cwCollect(ui,s).filter(r=>!r.muted)
  const n=cwGroup(rows.filter(r=>r.event)).length
  return `<button class="link" data-a="cwOpen">${weeklyUI.ic('history',14)}跨周跟踪<span class="cw-totals">${n?'· '+n+' 只变化'+(personal?'（含个人 '+personal+' 只）':''):s.shortlist?.cwBusy?'· 补齐中':s.waves&&s.shortlist?'· '+cwGroup(rows).length+' 只':'· 待核对'}</span></button>`
}
function cwSummary(rows){
  const values=rows.map(r=>r.gain).filter(Number.isFinite).sort((a,b)=>a-b),n=values.length
  return {mean:n?values.reduce((a,x)=>a+x,0)/n:null,median:n?(values[(n-1)>>1]+values[n>>1])/2:null,
    up:values.filter(x=>x>0).length,down:values.filter(x=>x<0).length,flat:values.filter(x=>x===0).length,missing:rows.length-n}
}
function cwWatchBanner(ui,s){
  if(!ui.cw)return ''
  const active=cwGroup(cwCollect(ui,s).filter(x=>!x.muted)),changes=active.filter(list=>list.some(x=>x.event))
  const state=s.shortlist?.cwBusy?'正在补齐此前四周的公开记录':!s.waves?'行情待核对':!s.shortlist?'公开名单待核对':`${active.length} 只跟踪中 · 本周 ${changes.length} 只变化`
  return `<section class="panel cw-banner row wrap mb">
    <div><h2>跨周自动跟踪　<span class="blue">${state}</span></h2>
    <small>自动核对最近四周的推荐，离榜仍跟。${ui.canFollow?ui.cw.off?'已关闭本机记录。':'本机首页和长期观察同步纳入。':'历史只看当时的公开名单。'}</small></div>
    ${weeklyUI.btn('cwOpen','查看原观察位','history','btn')}</section>`
}
function cwWatchPanel(ui,s,key=''){
  const {num,btn}=weeklyUI
  const all=cwCollect(ui,s)
  const filter=ui.cwFilter||'all'
  const term=(ui.cwQuery||'').trim().toLowerCase()
  const scope=key?all.filter(a=>a.k===key):all.filter(a=>
    (!ui.cwDay||a.day===ui.cwDay)&&(!term||[a.k,s.stocks[a.k]?.name].some(v=>v?.toLowerCase().includes(term))))
  const visible=scope.filter(a=>!a.muted)
  const counts={change:cwGroup(visible.filter(a=>a.event)).length,all:cwGroup(visible).length,muted:cwGroup(scope.filter(a=>a.muted)).length}
  const shown=key?scope:scope.filter(a=>filter==='muted'?a.muted:!a.muted&&(filter==='all'||a.event))
  const startDays=s.waves?.ends?.slice(-5,-1)||[]
  const archives=s.shortlist?.recent_picks||[]
  const count=startDays.filter(d=>archives.some(f=>f.day===d)).length
  const message=s.shortlist?.cwBusy?'正在补齐此前四周的公开名单，完成后自动更新。现有记录可先查看。':!s.shortlist?'周榜待核对。':!s.waves?'近期周线未取得，请重新扫描。':
    count<4?`前四周有 ${count} 期同版公开归档，缺少的周次不推断入选历史。`:''
  const row=r=>{
    const name=esc(s.stocks[r.k]?.name||r.k)
    const fact=r.revised?'原价 '+num(r.original)+'，现有行情与记录不一致。':r.status==='资料待补'?'价格或观察条件缺失，不判断触及。':
      [r.low?'期间最低 '+num(r.low):'',r.hit?'首次 '+r.hit.slice(5)+' 周收 '+num(r.hitClose):'',r.daily?r.daily.day.slice(5)+' 日收 '+num(r.daily.close):'',
       r.hit===s.day?'':'最新周收 '+num(s.stocks[r.k]?.close),r.rebased?'已按同一复权口径换算':''].filter(Boolean).join(' · ')
    return `<article class="cw-item" data-cw-id="${r.id}">
      <div class="row wrap"><div class="flex wrap"><b>${name}</b><small>${r.k.slice(0,6)}</small>
      ${weeklyUI.tag(esc(r.status),r.status==='周收失守'||r.revised?'amber':r.event?'blue':'quiet')}</div>
      <small>${r.day}　${r.age?'第 '+r.age+' / 4 周':'本周记录'}</small></div>
      <div class="cw-level">${cwKinds[r.kind]||'观察价'} <b>${num(r.level)}</b>　<small>${r.sources.join('、')}${r.listed===false&&r.sources.some(x=>x.startsWith('公开'))?' · 本周已离榜':r.listed&&r.age?' · 本周在公开十只':''}</small></div>
      <p>${esc(fact)}</p>
      <div class="row wrap"><small>${s.stocks[r.k]?'本周参考 · '+esc(wdNextLevel(s,r.k)):'本周股票池外'}</small><div class="flex wrap">
        ${s.stocks[r.k]?btn('cwStock:'+r.k+':'+cwChartKey(r),'看图','stock','link'):''}
        ${r.age?btn('cwAt:'+r.k+':'+r.day,'看当时','','link'):''}
        ${r.custom?btn('cwEdit:'+r.k,'调整提醒','','link'):ui.canFollow&&!ui.cw.off?btn('cwMute:'+r.k+':'+r.day,r.muted?'恢复本次':'静默本次','','link'):''}</div></div>
      </article>`
  }
  function renderGroup(group){
    if(key||term)return group.map(row).join('')
    // Keep a personal target accessible even when this stock also has a
    // higher-priority alert or several weekly anchors.
    const automatic=group.filter(r=>!r.custom)
    const expanded=group.filter(r=>r.custom||r===automatic[0])
    const other=automatic.slice(1)
    return expanded.map(row).join('')+(other.length?
      '<details><summary>同股其他 '+other.length+' 条</summary>'+other.map(row).join('')+'</details>':'')
  }
  return `<section class="cw-panel" data-cw-key="${key}">
    <div class="row wrap"><div class="flex wrap">${key?btn('cwOpen','全部跟踪','prev','link'):
      [['change','有变化'],['all','全部'],...(ui.canFollow?[['muted','已静默']]:[])].map(([id,label])=>btn('cwFilter:'+id,label+' '+counts[id],'',filter===id?'ch on':'ch')).join('')}</div>
      <small>${s.day} 周收 · 前复权</small></div>
    ${!key?`<form class="cw-find" data-cw-find>
      <select class="select" aria-label="选择观察起点" data-cw-origin><option value="">所有记录周</option>${[...new Set(all.map(a=>a.day))].sort().reverse().map(d=>'<option value="'+d+'" '+(d===ui.cwDay?'selected':'')+'>'+d+'</option>').join('')}</select>
      <input type="search" aria-label="查跨周股票" class="select" maxlength="40" placeholder="名称或代码" value="${esc(ui.cwQuery||'')}"><button class="btn">查找</button>
      ${ui.cwDay||term?weeklyUI.btn('cwOpen','清除','','link'):''}</form>`:''}
    <p class="sm">记录后跟踪 4 个完整交易周。同股提醒合并，静默本次不影响持仓风险。</p>
    ${message?'<p class="hint amber">'+esc(message)+'</p>':''}
    ${ui.canFollow&&ui.cw.failed?'<p class="hint amber">本机存储不可用或记录损坏，不能确认已保存。仍可查看公开跟踪。</p>':''}
    <div class="cw-methods"><details class="cw-method"><summary>计算和本机记录</summary>
    <p>回踩看记录周此前四周的最高价，后续最低价触及后再看周收。突破看周收高于原前高，收复看周收重新达到记录时的均线。周中仅作提示。缺价不前推，持仓使用独立的动态退出线。</p>
    ${ui.canFollow?cwStorage(ui):'<p>历史周不读取本机首页、已看或交易记录。</p>'}</details>
      ${ui.canFollow&&!ui.cw.off?cwTargetForm(s,key,scope):''}</div>
    ${cwGroup(shown).map(renderGroup).join('')||
      '<div class="fc-quiet">'+(term||ui.cwDay?'当前筛选没有匹配，请清除筛选。':filter==='change'?'暂无新变化，四周内继续自动复核。':'当前范围暂无记录。')+'</div>'}
    </section>`
}
function cwStorage(ui){
  return `<div class="cw-storage"><p>${ui.cw.off?'已关闭本机留存，仍可核对公开十只。':
    '仅此浏览器留存最近 60 个有记录的交易周，包含实际展示顺序、排除原因、点开过的股票、长期观察的价位、自定周收提醒和已看状态。每周保留首次和最近七次不同的名单。共享设备可关闭。'}</p>
    ${weeklyUI.btn('cwPrivacy',ui.cw.off?'开启本机留存':'清除跨周记录并关闭留存','','link')}
    <p>不保存成交流水。判断记录、研究档案、系统自选与持仓均独立保留。</p></div>`
}
function cwChartEntry(ui,s,k){
  if(!ui.cwChart||!ui.cw)return null
  return cwCollect(ui,s).find(x=>x.k===k&&cwChartKey(x)===ui.cwChart)
}
function cwChartNote(ui,s,k){
  const r=cwChartEntry(ui,s,k)
  if(!r)return ''
  const {num}=weeklyUI
  const stat=(name,value)=>`<span><small>${name}</small><b>${value}</b></span>`
  const stamp=r.hit?(r.kind===1?'首次触及 ':'首次确认 ')+r.hit:r.age?'记录后 '+r.age+' 周':'记录当周'
  return `<section class="cw-chart-note" data-cw-chart="${r.id}">
   <div class="row wrap"><b class="${r.status==='周收失守'||r.revised?'amber':'blue'}">${esc(r.status)}</b>
     <small>${r.day} 记录　·　${stamp}</small></div>
   <div class="cw-facts">${stat((r.custom?'个人 · ':'原参考 · ')+(cwKinds[r.kind]||'待补'),r.revised?'待核对':num(r.level))}
     ${stat('记录后最低',num(r.low))}${stat('滚动四周前高',num(s.insights?.rows?.[k]?.h4))}${stat('当前十周线',num(s.stocks[k].m10))}</div>
   ${r.daily?'<small>'+r.daily.day+' 日收 '+num(r.daily.close)+' · 尚未更新周收判断</small>':''}
   </section>`
}
// Optional price reminders are separate from the system's immutable levels.
// Only subsequent completed closes can qualify, even when set midweek.
function cwTargetResult(t,days,bars){
  const up=t.price>t.close
  const r={custom:true,day:t.day,age:days.length-1,level:t.price,kind:up?5:6,
    status:'资料待补',event:false,low:null,hit:null}
  if(days[0]!==t.day||bars.length!==days.length||!cwPositive(bars[0]?.[0]))return r
  if(Math.abs(bars[0][0]-t.close)>.005){
    return {...r,status:'价格口径有变，待重设',revised:true,original:t.price}
  }
  const crossed=x=>up?x[0]>=t.price-1e-8:x[0]<=t.price+1e-8
  let gap=false
  for(let i=1;i<days.length;i++){
    if(!cwPositive(bars[i]?.[0])){gap=true;break}
    if(!r.hit&&crossed(bars[i])){
      r.hit=r.changed=days[i];r.hitClose=bars[i][0]
    }
  }
  if(!r.hit&&gap)return r
  const lows=bars.slice(1).map(b=>b?.[1])
  if(lows.length&&lows.every(cwPositive))r.low=Math.min(...lows)
  r.event=r.hit===days.at(-1)
  r.status=r.hit?(up?'周收已达到':'周收已回落到目标'):'等待周收'
  return r
}
function cwTargetForm(s,key,rows){
  const keys=[...new Set(rows.filter(r=>r.custom||cwPositive(s.stocks[r.k]?.close)).map(r=>r.k))]
  if(!keys.length)return ''
  const list=keys.map(k=>`<option value="${k}" ${k===key?'selected':''}>${esc(s.stocks[k]?.name||k)} · ${k.slice(0,6)}</option>`).join('')
  return `<details class="cw-target"><summary>另设周收提醒${rows.some(r=>r.custom)?' · 已设 '+rows.filter(r=>r.custom).length+' 只':''}</summary>
    <p>原位继续自动跟踪。每股可另设一个价格，修改后从下一个周收起再看四周，首次达到时提醒。</p>
    <form class="cw-target-form" data-cw-target>
      <select class="select" aria-label="自定提醒股票">${list}</select>
      <input class="select" aria-label="自定周收价" inputmode="decimal" type="text" maxlength="15" placeholder="前复权价 / 元" required>
      <button class="btn" type="submit">保存提醒</button>
      <button type="button" class="link" data-cw-remove hidden>取消提醒</button>
    </form>
    <p role="status" data-cw-note></p></details>`
}
function cwBindTarget(panel,ui,s,saved){
  const form=panel.querySelector('[data-cw-target]')
  if(!form)return
  const select=form.querySelector('select'),input=form.querySelector('input')
  const cancel=form.querySelector('[data-cw-remove]'),hint=panel.querySelector('[data-cw-note]')
  const reference=()=>s.stocks[select.value]?.close
  const current=()=>ui.cw.targets[select.value]
  const valid=()=>/^\d{1,11}(?:\.\d{1,2})?$/.test(input.value.trim())&&Number(input.value)>0&&
    cwPositive(reference())&&Number(input.value)!==Number(reference().toFixed(2))
  function preview(){
    cancel.textContent='取消提醒'
    delete cancel.dataset.confirm
    const base=reference(),value=Number(input.value)
    hint.textContent='当前周收 '+weeklyUI.num(base)+' 元。'+(valid()?
      '周收'+(value>base?'达到或高于':'达到或低于')+weeklyUI.num(value)+' 元时提醒。':
      '请填与当前周收不同的正数，最多两位小数。')
  }
  function change(){
    const target=current()
    input.value=target?target.price.toFixed(2):''
    cancel.hidden=!target
    preview()
  }
  change()
  select.onchange=change
  input.oninput=preview
  form.onsubmit=e=>{
    e.preventDefault()
    if(!valid()){preview();input.focus();return}
    if(!ui.cw.target(select.value,{day:s.day,close:reference(),price:Number(input.value)})){
      hint.textContent='未能保存，请核对本机存储。'
      return
    }
    saved(select.value,true)
  }
  cancel.onclick=()=>{
    if(!current())return
    if(!cancel.hasAttribute('data-confirm')){
      cancel.dataset.confirm=''
      cancel.textContent='确认取消'
      return
    }
    if(!ui.cw.target(select.value,null)){hint.textContent='未能取消，请核对本机存储。';return}
    saved(select.value,false)
  }
}
// The home screen must not block on a cold archive. One request per view
// supplies the extra lookback weeks needed to verify all four prior lists.
async function cwWarm(ctx,s,current,refresh){
  const board=s.shortlist
  if(!board||board.cwChecked||board.recent_picks?.length>=4)return
  board.cwChecked=board.cwBusy=true
  try{
    const reply=await ctx.api.extensionRequest('research.weekly-desk','recent-picks?as_of='+friday(s.day),
      {quiet:true,timeoutMs:600000})
    if(!current()||s.shortlist!==board)return
    const rows=reply?.recent_picks
    if(reply?.meta?.day!==s.day||reply.meta.source_id!==s.insights.source_id||!Array.isArray(rows)||rows.length>4||
       rows.some((r,i)=>!swingValidDay(r?.day)||i>0&&r.day<=rows[i-1].day))return
    for(const r of rows)rdPriorRows(s,r.day,r)
    if((board.recent_picks||[]).some(x=>!rows.some(r=>r.day===x.day&&r.revision===x.revision)))return
    board.recent_picks=rows
    board.previous_picks=rows.find(r=>r.day===board.previous_day)||board.previous_picks
  }catch{/* Keep the available membership. Missing public weeks stay labelled. */}
  finally{
    board.cwBusy=false
    if(current()&&s.shortlist===board)refresh?.(true)
  }
}
