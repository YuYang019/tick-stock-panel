// Public observations are shared. Only the browser remembers its own reading order.
const wmJournalKey='weekly-desk.midweek.v1'
function wmJournal(){
  try{
    const records=JSON.parse(localStorage.getItem(wmJournalKey)||'[]')
    return records.filter(r=>swingValidDay(r.day)&&[r.before,r.after].every(a=>Array.isArray(a)&&a.length<=10&&a.every(k=>typeof k==='string'&&swingCode(k))))
  }catch{return []}
}
function wmChoose(board,candidates,hot,recent){
  const original=board.picks.slice(),picks=original.slice()
  const add=candidates.find(v=>v&&v.score!=null&&!v.weekly&&!v.held)
  if(!add||picks.some(v=>v.k===add.k))return {picks,original}
  const legal=drop=>picks.filter(v=>v!==drop&&v.industry===add.industry).length<2
  let drop
  if(picks.length<10){
    if(!legal(null))return {picks,original}
  }else{
    if(hot.has(add.k))return {picks,original}
    const bursts=picks.filter(v=>v.slot==='异动').length
    for(const item of picks.slice(2)){
      if(!recent.has(item.k)||!legal(item)||item.slot==='修复'||candidates.includes(item)||
        item.slot==='异动'&&bursts<=1)continue
      if(!drop||hot.has(item.k)||!hot.has(drop.k))drop=item
    }
    if(!drop)return {picks,original}
    picks.splice(picks.indexOf(drop),1)
  }
  picks.push(add)
  return {picks,original,add,drop}
}
function wmPrior(frame){
  const pref={bank:true,insurance:true,exclude:['600900.SH']}
  const meta=k=>{
    const [l1_name,l2_name,l3_name]=frame.labels[k]||[]
    return {l1_name,l2_name,l3_name}
  }
  const week=new Set(frame.weekly.filter(k=>!wdOmit(pref,k,meta(k))).slice(0,10))
  const rows=[],extra=[]
  for(const [k,total,firm,strength,ratio5,change,kind,isOld] of frame.rows){
    const r=meta(k)
    if(wdOmit(pref,k,r))continue
    const item={k,...wmPoints(total,firm,strength*5,ratio5),d:{ratio5},change,kind,
      industry:r.l3_name||r.l2_name||r.l1_name||'未分类',weekly:week.has(k)}
    if(isOld)rows.push(item)
    else extra.push(item)
  }
  const board=wmSelect(rows,week,new Set())
  for(const x of extra)board.byKey.set(x.k,x)
  return board
}
function wmAdvance(active,frame,selected){
  const hot=new Set(frame.hot),leaders=new Map(frame.leaders.map(x=>[x.symbol,x]))
  const missing=new Set(frame.missing)
  for(const [k,item] of active){
    if(missing.has(k))continue
    if(leaders.has(k)){item.last=frame.day;item.age=0}
    else if(++item.age>=20){active.delete(k);continue}
    if(hot.has(k)&&!item.warning)item.warning=frame.day
  }
  for(const k of selected){
    if(leaders.has(k)&&!active.has(k))active.set(k,{day:frame.day,first:leaders.get(k),age:0,last:frame.day,warning:hot.has(k)?frame.day:null})
  }
}
function wmRecord(frame,selection){
  const keys=list=>list.map(x=>x.k)
  return {day:frame.day,source:frame.source,stamp:frame.stamp,before:keys(selection.original),after:keys(selection.picks)}
}
function wmFrames(ui,s){
  const t=ui.tape,frames=t?.momentum,f=frames?.at(-1)
  if(!ui.canFollow||!f||t.error||t.stale||t.tracking?.stale||t.day!==t.tracking?.day||
     f.day!==t.day||f.day<s.day||f.day>cutoff()||f.week&&f.week!==s.day||
     f.week&&s.source_id&&s.source_id!==f.source)return []
  return frames
}
function wmContext(ui,s){
  const frames=wmFrames(ui,s),current=frames.at(-1)
  if(!current)return null
  const pref=ui.preferences
  const standard=!ui.fresh&&!ui.original&&!ui.rules?.advanced&&!ui.heldKeys?.length&&!ui.recapHeld?.length&&
    pref?.bank&&pref.insurance&&pref.exclude.join()==='600900.SH'
  const cached=ui.midHistory
  if(cached?.frames===frames&&cached.standard===standard)return cached
  const local=wmJournal(),records=[],active=new Map(),byDay=new Map()
  let previous=[]
  for(const f of frames){
    const recent=new Set(f.previous.flatMap(day=>byDay.get(day)?.after||[]))
    if(f.day===current.day)break
    let record=local.find(v=>v.day===f.day&&v.source===f.source&&v.stamp===f.stamp)
    if(f.week&&!record&&standard){
      const base=wmPrior(f)
      const sorted=wmLeaders(f,previous,base)
      record={...wmRecord(f,wmChoose(base,sorted,new Set(f.hot),recent)),rebuilt:true}
    }
    if(record){records.push(record);byDay.set(f.day,record)}
    wmAdvance(active,f,record?.after||[])
    previous=f.leaders.map(r=>r.symbol)
  }
  const recent=new Set(current.previous.flatMap(day=>byDay.get(day)?.after||[]))
  return ui.midHistory={frames,current,previous,records,active,recent,standard}
}
function wmLeaders(frame,previous,board){
  const hot=new Set(frame.hot)
  return frame.leaders.map(x=>board.byKey.get(x.symbol)).filter(Boolean)
    .sort((a,b)=>Number(hot.has(a.k))-Number(hot.has(b.k))||Number(previous.includes(a.k))-Number(previous.includes(b.k)))
}
function wmFuse(ui,s,board,week,held){
  const ctx=wmContext(ui,s)
  if(!ctx)return board
  const {current:f,previous,records,recent}=ctx
  const active=new Map([...ctx.active].map(([k,v])=>[k,{...v}]))
  const picks=f.week&&board&&wmFresh(ui,s)
  if(picks){
    for(const x of f.leaders){
      const k=x.symbol
      if(!s.stocks[k]||!s.insights?.rows[k]||!wdTracking(ui.tape,s,k)||wdOmit(ui.preferences,k,s.stocks[k]))continue
      let row=board.byKey.get(k)
      if(!row){
        row={...wmScore(ui,s,{k,change:x.close/s.stocks[k].close-1,reason:'持续走强'}),held:held.has(k),weekly:week.has(k),rank:null,kind:'持续'}
        board.all.push(row);board.byKey.set(k,row)
      }
      row.leader=x
    }
    const chosen=wmChoose(board,wmLeaders(f,previous,board),new Set(f.hot),recent)
    Object.assign(board,chosen)
    if(board.add)board.add.slot='持续'
    if(board.drop)board.drop.slot=''
    const record=wmRecord(f,chosen)
    if(chosen.add)chosen.add.replaces=chosen.drop?.k
    ui.midRecords=[...records,record]
    if(!ui.stock&&!ui.replay&&!ui.midByScore&&!ui.midOriginal&&!ui.original&&ui.view===0&&ui.midScope==='pick'&&wmShowing(ui,s)){
      try{
        const all=wmJournal().filter(r=>r.day!==record.day)
        localStorage.setItem(wmJournalKey,JSON.stringify([...all,record].sort((a,b)=>a.day.localeCompare(b.day)).slice(-260)))
      }catch{board.unsaved=true}
    }
  }else ui.midRecords=records
  wmAdvance(active,f,picks?board.picks.map(v=>v.k):[])
  ui.midActive=active
  return board
}
function wmPublicFacts(frames){
  const facts=new Map(),end=frames.at(-1)
  for(const f of frames)for(const x of f.leaders){
    const {symbol,close,gain,market,spread,prior,percentile,amount,gap,changes,medians}=x
    facts.set(symbol,{symbol,close,gain,market,spread,prior,percentile,amount,gap,changes,medians,
      day:f.day,observed_through:end.day,high_deviation:end.hot.includes(symbol),version:f.version})
  }
  return facts
}
function wmRisk(tape,k){
  const f=tape?.momentum?.at(-1)
  if(!f||tape.error||tape.stale||tape.tracking?.stale||f.day!==tape.tracking?.day||!f.hot.includes(k))return ''
  const gap=f.leaders.find(x=>x.symbol===k)?.gap
  return '<small class="amber">高位波动风险 · 高于 50 日线 '+(Number.isFinite(gap)?weeklyUI.pct(gap,2,false):'至少 30%')+'</small>'
}
function wmTrackLink(ui,s){
  if(!wmContext(ui,s))return ''
  if(!ui.midActive||!wmFresh(ui,s))wmFuse(ui,s,null)
  const rows=[...(ui.midActive||[])].filter(([k])=>s.stocks[k]&&!wdOmit(ui.preferences,k,s.stocks[k]))
  if(!rows.length)return ''
  const n=rows.filter(([k])=>wmRisk(ui.tape,k)).length
  return weeklyUI.btn('wmFollow','近期跟踪 '+rows.length+(n?' · 高位 '+n:''),'','link')
}
function wmFollow(ui,s){
  const {num,ret}=weeklyUI
  return '<p>最近持续走强的股票，离开十只后继续跟踪。连续 20 个有效交易日未重回前二时归档。</p>'+
    [...ui.midActive].reverse().filter(([k])=>s.stocks[k]&&!wdOmit(ui.preferences,k,s.stocks[k])).map(([k,v])=>{
      const q=ui.tape.tracking.rows[k]
      return `<button class="wb-ping" data-a="wmOpen:${k}"><span><b>${esc(s.stocks[k].name)}</b><small>${esc(v.day)} 首次 · ${num(v.first.close)}</small></span><span>${v.age?'继续跟踪':'持续走强'}${wmRisk(ui.tape,k)}<small>最近前二 ${esc(v.last)}</small></span><span>${q?num(q.close):'待核'}<small>${q?'提示后 '+ret(q.close/v.first.close-1,2):''}</small></span></button>`
    }).join('')
}
function wmLog(ui,s){
  const today=wmContext(ui,s)
  if(today&&(!ui.midRecords||!wmFresh(ui,s)))wmFuse(ui,s,null)
  const records=new Map((today?ui.midRecords||[]:[]).map(r=>[r.day,r]))
  for(const row of wmJournal())if(row.day<=cutoff()&&!records.has(row.day))records.set(row.day,row)
  const label=k=>esc(s.stocks[k]?.name||k)
  return '<p>按当日阅读顺序保留原十只与动态十只。本机记录优先，未保存的日期仅按默认偏好回放。</p>'+
    ([...records.values()].sort((a,b)=>b.day.localeCompare(a.day)).map(r=>{
      const diff=r.after.filter(k=>!r.before.includes(k)),out=r.before.filter(k=>!r.after.includes(k))
      return `<details class="pad cut"><summary>${esc(r.day)} · ${r.rebuilt?'默认回放':'本机名单'} · ${diff.length?'换入 '+diff.map(label).join('、')+'，让出 '+out.map(label).join('、'):'沿用原名单'}</summary>${['before','after'].map((m,i)=>'<p class="sm mt">'+(i?'动态':'原始')+'　'+r[m].map(label).join('、')+'</p>').join('')}</details>`
    }).join('')||'<p class="quiet mt">尚无可核对的周中名单。</p>')
}
function wmProof(ui,s,k){
  if(!ui.canFollow||!wmFrames(ui,s).length)return ''
  const v=ui.midActive?.get(k),f=ui.tape.momentum.at(-1)
  const x=v?.first||f.leaders.find(x=>x.symbol===k)
  if(!x)return ''
  const {ret,num}=weeklyUI
  const replaced=ui.moveGroup?.get(k)?.replaces
  const daily=wdTracking(ui.tape,s,k)
  const level=s.insights.rows[k]?.h4,ten=s.stocks[k]?.m10
  function held(level){
    const days=ui.tape.tracking.days
    const n=days.length-days.indexOf(s.day)-1
    const stop=daily.recent.slice(-n).reverse().findIndex(close=>close<=level)
    return stop<0?n:stop
  }
  return `<section class="pad cut" data-wm-evidence><h3>持续走强 · ${v?'首次提示 '+esc(v.day):esc(f.day)+' 进入前二'}</h3>
  ${replaced?'<p class="sm mt">替换近四个交易日已展示的 '+esc(s.stocks[replaced]?.name||replaced)+' · 原异动分不变</p>':''}
  <p class="sm mt">收盘 ${num(x.close)} 元 · 五日 ${ret(x.gain,2)}，市场中位数 ${ret(x.market,2)}，领先 ${num(x.spread*100,2)} 个百分点。</p>
  <p class="sm">五日前强于 ${num(x.percentile*100,2)}% 的股票，随后五天逐日上涨并跑赢市场。日均成交 ${num(x.amount/1e8,2)} 亿元。</p>
  ${daily&&level>0&&ten>0?'<p class="sm">本周连续收于前高 '+num(level)+' 上方 '+held(level)+' 天 · 十周线 '+num(ten)+' 上方 '+held(ten)+' 天</p>':''}
  <details><summary>逐日对照与跟踪</summary><p>个股　${x.changes.map(n=>ret(n,2)).join('　')}</p><p>市场　${x.medians.map(n=>ret(n,2)).join('　')}</p>
  <p>最近进入前二 ${esc(v?.last||f.day)} · ${v?.age?'已离开前二，继续跟踪':'仍在前二'}</p></details>
  ${v?.warning?'<p class="amber">首次达到高偏离条件 '+esc(v.warning)+'</p>':''}${wmRisk(ui.tape,k)}</section>`
}
