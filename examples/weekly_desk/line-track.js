
// Market evidence has its own clock. It never changes the public list or account.
async function ltLoad(ctx,day,source,field,follow=false){
  const path=field==='cycle'?'market-cycle':'mainline-tracking'
  const result=await ctx.api.extensionRequest('research.weekly-desk',
    path+'?as_of='+(follow?cutoff():day)+'&source_id='+encodeURIComponent(source)+(follow?'&live=true':''),{timeoutMs:120000,quiet:true})
  const payload=result?.[field],meta=result?.meta
  const bad=()=>{throw Error('周收资料已变化，请重新扫描')}
  if(meta?.source_id!==source||payload?.day!==meta.day||!swingValidDay(meta.day)||meta.as_of&&meta.as_of!==day)bad()
  if(field==='cycle'){
    if(!Array.isArray(payload.indices)||payload.indices.length!==3)bad()
    return payload
  }
  const group=g=>swingString(g?.name)&&Array.isArray(g.candidates)&&g.candidates.every(swingCode)&&
    new Set(g.candidates).size===g.candidates.length
  if(payload.version!=='line-log-1'||!payload.facts||!Array.isArray(payload.industries)||
    !payload.industries.every(group)||!Array.isArray(payload.history)||payload.history.at(-1)?.day!==payload.day)bad()
  let last=''
  for(const r of payload.history){
    if(!swingValidDay(r?.day)||r.day<=last||r.day>payload.day||!r.facts||!Array.isArray(r.groups)||!r.groups.every(group))bad()
    last=r.day
  }
  return payload
}

function ltBest(s,ui={}){
  const groups=(s.lines?.industries||[]).filter(g=>!ui.preferences||ui.original||g.candidates.some(k=>pdVisible(ui,s,k)))
  const first=(key,rank)=>groups.filter(g=>g[key]).sort((a,b)=>a[rank]-b[rank])
  const early=first('early','rank13'),steady=first('lasting','rank26')
  return early.find(g=>g.candidates.length)||steady.find(g=>g.candidates.length)||early[0]||steady[0]
}
function ltGroup(ui,s){
  return s.lines?.industries.find(r=>r.name===ui.lineGroup)||null
}
function ltOrigins(s,name){
  const rows=[]
  for(const h of s.lines?.history||[]){
    const g=h.groups.find(v=>v.name===name)
    if(g?.candidates.length)rows.push({day:h.day,source:h.source,group:g})
  }
  return rows
}
function ltAnchor(ui,s){
  return ltOrigins(s,ui.lineGroup).find(v=>v.day===ui.lineDay)
}
function ltSelect(ui,s,index,k){
  const g=s.lines?.industries[index]
  if(!g||!g.candidates.length||k&&!g.candidates.includes(k))return false
  k=k||g.candidates.find(v=>!ui.preferences||ui.original||pdVisible(ui,s,v))
  if(!k)return false
  const same=ui.lineGroup===g.name&&ltAnchor(ui,s)?.group.candidates.includes(k)
  const day=same?ui.lineDay:s.day
  const hasOrigin=ltOrigins(s,g.name).some(o=>o.day===day&&o.group.candidates.includes(k))
  if(!ui.lineView)ui.lineBack=ltBookmark(ui)
  Object.assign(ui,{lineView:true,pcMode:false,fcPanel:'',lineNow:!hasOrigin,
    lineDay:day,lineGroup:g.name,lineCap:false,linePage:0,lineSort:'',jrFilter:null,fcSymbol:k,lineFocus:null,lineBeforeCap:null})
  return true
}

function ltRestore(ui,s){
  if(!s.lines||!ui.lineView)return
  ui.lineNotice=''
  const priorDay=ui.lineDay
  const selected=ltGroup(ui,s)
  let choices=ltOrigins(s,ui.lineGroup)
  if(!selected&&!choices.length){
    const g=ltBest(s,ui)
    const prior=s.lines.history.slice().reverse().find(h=>h.groups.length)
    ui.lineGroup=g?.name||prior?.groups[0]?.name||''
    choices=ltOrigins(s,ui.lineGroup)
  }
  if(!ltAnchor(ui,s)){
    if(priorDay&&priorDay!==s.day)ui.lineNotice=priorDay>s.day?'所选跟踪起点晚于当前周，未带入后续名单。':'原起点不在近期重建窗口且缺少留存，已切换到可核对的批次。'
    const recent=choices.at(-1)
    ui.lineDay=recent?.day||s.day
    ui.lineNow=!recent
    ui.lineFocus=ui.lineBeforeCap=null
  }
  const {keys}=ltList(ui,s)
  if(!keys.includes(ui.fcSymbol))ui.fcSymbol=keys.find(k=>s.stocks[k])||''
  ui.linePage=Math.max(0,Math.floor(keys.indexOf(ui.fcSymbol)/10))
}

function ltTrail(ui,s,k){
  const history=s.lines?.history||[]
  const first=history.findIndex(r=>r.day===ui.lineDay&&r.groups.some(g=>g.name===ui.lineGroup&&g.candidates.includes(k)))
  if(first<0)return []
  return history.slice(first).filter((r,j)=>r.recent||!j).map(r=>({
    day:r.day,source:r.source,ready:r.queue_ready,known:r.recent,
    review:history[first].reviews?.[k]?.day===r.day?history[first].reviews[k]:null,
    fact:r.day===s.day?s.lines.facts[k]:r.recent===false?r.origin_facts?.[k]:r.facts[k],initial:r.origin_facts?.[k]
  }))
}
function ltStage(f,prior,initial,ready=true){
  const status=(kind,text,priority,tone='')=>({kind,text,priority,tone})
  if(!f||f.above10==null)return status('missing','资料待补',1,'amber')
  if(!f.above10)return status('risk','跌破十周线',0,'amber')
  if(prior?.above10===false)return status('recover','收复十周线',2,'blue')
  if(prior?.leader===true&&f.leader===false)return status('lost','退出领先',2,'amber')
  if(f.leader){
    if(prior?.leader===false)return status('leader','进入领先',3,'blue')
    return status('leading',prior?.leader?'保持领先':'价格领先',5,'blue')
  }
  if(f.leader==null||!ready)return status('missing','资料待补',1,'amber')
  if(initial)return status('new','新进观察',4)
  if(f.rank&&prior?.above10!=null&&!prior.rank)return status('again','再次突破',4,'blue')
  return f.rank?status('still','继续突破',6):status('wait','继续跟踪',7)
}
function ltState(ui,s,k){
  const history=ltTrail(ui,s,k),p=history.at(-2)
  const f=s.lines?.facts[k]
  if(!s.stocks[k])return ltStage(null)
  if(ui.lineNow&&!history.length&&f?.rank&&f.leader===false&&f.above10===true)return {kind:'candidate',text:'突破候选',priority:5,tone:''}
  return ltStage(f,p?.known&&p.ready?p.fact:null,history.length===1,s.lines.queue_ready)
}
function ltList(ui,s){
  const anchor=ltAnchor(ui,s),group=ltGroup(ui,s),lines=s.lines
  const ids=(ui.lineNow||!anchor?group:anchor.group)?.candidates||[]
  // This is the complete public cohort, never renumber it by a personal filter.
  const keys=ids.filter(k=>!ui.lineCap||lines.facts[k]?.over===false)
  const score=k=>s.insights?.rows[k]?.scores?.general?.total??-1
  const move=k=>s.stocks[k]?.prev_close>0?s.stocks[k].close/s.stocks[k].prev_close:-Infinity
  const sort={
    move:(a,b)=>ltState(ui,s,a).priority-ltState(ui,s,b).priority,
    strength:(a,b)=>Number(!!lines.facts[b]?.leader)-Number(!!lines.facts[a]?.leader),
    week:(a,b)=>move(b)-move(a),score:(a,b)=>score(b)-score(a)
  }[ui.lineSort]
  if(sort)keys.sort(sort)
  const pages=Math.max(1,Math.ceil(keys.length/10))
  const page=Math.min(pages-1,Math.max(0,ui.linePage||0))
  return {keys,anchor,group,total:ids.length,page,pages,visible:keys.slice(page*10,page*10+10)}
}
function ltToggle(ui,s,choice){
  if(choice==='cap'){
    if(!ui.lineCap)ui.lineBeforeCap=ui.fcSymbol
    else ui.fcSymbol=ui.lineBeforeCap
    ui.lineCap=!ui.lineCap
  }else{
    const now=choice==='current'
    if(now===!!ui.lineNow)return
    if(now)ui.lineFocus=ui.fcSymbol
    else ui.fcSymbol=ui.lineFocus
    ui.lineNow=now;ui.lineCap=false
  }
  const {keys}=ltList(ui,s)
  if(!keys.includes(ui.fcSymbol))ui.fcSymbol=keys.find(k=>s.stocks[k])||''
  ui.linePage=Math.max(0,Math.floor(keys.indexOf(ui.fcSymbol)/10))
}
const ltWords={risk:'跌破十周线',missing:'资料待补',cycleRisk:'周期风险复核',cycleBack:'恢复观察',lost:'退出领先',recovered:'收复十周线',leader:'进入领先',again:'再次突破',new:'新进观察'}
function ltEvents(s){
  return Object.entries(s.lines?.events||{}).filter(([k,e])=>swingCode(k)&&s.stocks[k]&&
    s.lines.facts[k]&&Object.hasOwn(ltWords,e.kind)).sort((a,b)=>Object.keys(ltWords).indexOf(a[1].kind)-Object.keys(ltWords).indexOf(b[1].kind))
}

function ltBookmark(ui){
  return {
    fcSymbol:ui.fcSymbol,jrFilter:ui.jrFilter,fcBars:ui.fcBars,
    pcMode:ui.pcMode,pcPage:ui.pcPage,pcOnly:ui.pcOnly,pcFrom:ui.pcFrom
  }
}
