// Personal visibility never changes a frozen cohort or the exported facts.
function pdVisible(ui,s,k){
  return !!s.stocks[k]&&(!ui.preferences||typeof wdOmit!=='function'||!wdOmit(ui.preferences,k,s.stocks[k]))
}
// Keep every original bundle and its index. Reading filters never shrink wfPlan's input.
function pdHistory(p,bundle){
  if(!bundle.some(g=>g.kind==='概念'))return false
  const date=p.concept_day||p.coverage?.as_of
  return !!(date&&date!==p.day)||['partial','stale','missing'].includes(p.coverage?.status)
}
function pdDirections(ui,s){
  const p=s.lines?.pulse
  if(!p||p.day!==s.day||!Array.isArray(p.bundles))return []
  return p.bundles.flatMap((bundle,index)=>{
    const g=bundle[0]
    if(!g||g.stage==='仍弱'||!g.keys.some(k=>pdVisible(ui,s,k)))return []
    const leaders=g.leaders.filter(k=>pdVisible(ui,s,k))
    if(g.leaders.length&&!leaders.length&&!g.weak)return []
    const name=(bundle.length===1?bundle:bundle.slice(1)).map(v=>v.name).join(' · ')
    return [{bundle,index,g,name,leaders,history:pdHistory(p,bundle)}]
  })
}
function pdFeed(ui,s){
  const list=pdDirections(ui,s).filter(a=>!a.history)
  const groups=list.filter(a=>!a.g.weak),weak=list.filter(a=>a.g.weak)
  const used=new Set(),primary=[]
  const take=a=>{
    if(!a||primary.includes(a))return
    primary.push(a)
    a.leaders.forEach(k=>used.add(k))
  }
  for(const status of ['扩散','分化','观察']){
    take(groups.find(a=>a.leaders.length&&a.g.stage===status&&a.leaders.some(k=>!used.has(k))))
  }
  for(const a of groups)if(primary.length<4&&a.leaders.length&&a.leaders.every(k=>!used.has(k)))take(a)
  weak.sort((a,b)=>b.g.stats.up-a.g.stats.up)
  take(weak[0])
  return [...primary.map(a=>({...a,front:true})),...list.filter(a=>!primary.includes(a))]
}
// Reading groups only. Original phases, stock order and home membership stay intact.
const pdPhaseLabels={rising:'开始转强',wide:'持续扩散',fading:'高位分化',weak:'退潮反弹'}
function pdReadingPhase(g,follow){
  if(g.stage==='待补')return ''
  if(g.weak)return g.stage==='反弹'?'weak':''
  const total=g.stats?.total||g.keys?.length
  function width(n,d){
    return Number.isInteger(n)&&Number.isInteger(d)&&d>0&&n>=0&&n<=d&&
      total>0&&d>=total*.8?n/d:null
  }
  const widths=(g.trail||[]).map(([,n,d])=>width(n,d))
  const now=follow?width(g.stats?.live,g.stats?.priced):widths.at(-1)
  const prev=follow?widths.at(-1):widths.at(-2)
  if(!Number.isFinite(now))return ''
  if(g.stage==='扩散'&&now>.5&&prev>.5)return 'wide'
  const peak=Math.max(0,...widths.filter(Number.isFinite))
  if(g.stage==='分化'&&g.gain>0&&peak>=2/3&&peak-now>=.15-1e-12)return 'fading'
  if(prev!=null&&now>=prev&&(g.first_in_4w===true||
     g.gain>0&&now>.5&&widths[0]!=null&&now-widths[0]>=.15-1e-12))return 'rising'
  return ''
}
function pdPhaseGroups(rows,follow){
  const groups={wide:[],rising:[],fading:[],weak:[]}
  for(const item of rows){
    const phase=pdReadingPhase(item.g,follow)
    if(phase)groups[phase].push(item)
  }
  return groups
}
function pdSection(ui,s,mode){
  if(mode==='history')return pdDirections(ui,s).filter(a=>a.history)
  const all=pdFeed(ui,s)
  if(Object.hasOwn(pdPhaseLabels,mode))return pdPhaseGroups(all,!!s.lines?.pulse?.follow)[mode]
  if(mode==='first')return all.filter(({g})=>!g.weak&&g.kind==='三级行业'&&g.first_in_4w===true)
    .sort((a,b)=>b.g.gain-a.g.gain||pdScopeKey(a.g).localeCompare(pdScopeKey(b.g),'zh'))
  if(mode==='all'){
    const q=(ui.pdQuery||'').trim().toUpperCase()
    return q?all.filter(a=>a.name.toUpperCase().includes(q)||a.bundle.some(g=>
      g.keys.some(k=>pdVisible(ui,s,k)&&(k.includes(q)||s.stocks[k].name?.toUpperCase().includes(q))))):all
  }
  return all.filter(a=>a.front)
}
// The server can reorder bundles after each close. Store both parent identities
// and the actual branch independently so even flipped pairs can be reopened.
function pdScopeKey(g){
  return JSON.stringify([g.kind,g.scope_id||g.name,g.member_version??null])
}
function pdBundleKey(p,bundle){
  const groups=bundle.length===1?bundle:bundle.slice(1)
  return JSON.stringify([p.day,groups.some(v=>v.kind==='概念')?p.concept_day:null,groups.map(pdScopeKey).sort()])
}
function pdRef(p,bundle,part=0){
  return [pdBundleKey(p,bundle),part?pdScopeKey(bundle[part]):'']
}
function pdLookup(p,list,ref){
  if(!Array.isArray(ref))return null
  const matches=list.filter(x=>pdBundleKey(p,x.bundle)===ref[0])
  if(matches.length!==1)return null
  const selected=matches[0]
  const part=ref[1]?selected.bundle.findIndex((g,j)=>j>0&&pdScopeKey(g)===ref[1]):0
  return part<0?null:{selected,part,g:selected.bundle[part]}
}
function pdSelected(ui,s){
  const p=s.lines?.pulse,current=pdFeed(ui,s),history=pdSection(ui,s,'history')
  const list=[...current,...history]
  const section=ui.pdSection||(ui.pdMore?'all':'front')
  if(ui.pdAnchor){
    const found=pdLookup(p,list,ui.pdAnchor)
    if(!found)return {section,list,unavailable:true}
    return {list,...found,section:found.selected.history?'history':section==='history'?'front':section}
  }
  const selected=ui.pdIndex!=null?list.find(x=>x.index===ui.pdIndex):
    section==='front'?current[0]:pdSection(ui,s,section)[0]
  if(!selected||ui.pdPart&&!selected.bundle[ui.pdPart])return {list,section,unavailable:ui.pdIndex!=null}
  const part=ui.pdPart||0
  return {list,section,selected,part,g:selected.bundle[part]}
}
function pdLink(p,index,part,k){
  return encodeURIComponent(JSON.stringify([...pdRef(p,p.bundles[index],part),k]))
}
function pdResolve(ui,s,token){
  let ref
  try{ref=JSON.parse(decodeURIComponent(token))}catch{return false}
  if(!Array.isArray(ref)||ref.length!==3)return false
  const found=pdLookup(s.lines.pulse,pdDirections(ui,s),ref)
  const code=ref[2]
  if(!found||!found.g.leaders.includes(code)||!pdVisible(ui,s,code))return false
  const {selected,part}=found
  Object.assign(ui,{pdAnchor:ref.slice(0,2),pdIndex:selected.index,pdPart:part,pdQuery:'',
    pdSection:selected.history?'history':'front',pdMore:false,pdSearch:'',pdTarget:code,
    pdAll:!!part||!pdLeads(ui,s,found.g).slice(0,3).includes(code),pdTab:part?'all':''})
  return true
}

function pdExplain(g){
  if(g.stage==='待补')return '盘后资料不全，等待核对'
  if(g.stage==='反弹')return g.stats.high?'周线仍弱，观察修复能否延续':'普涨后仍未突破前高，先按反弹看'
  if(g.stage==='扩散')return '多数同行上涨，成交也在放大'
  if(g.stage==='分化')return g.stats.up*2<=g.stats.valid?'同行跟涨不足，等待方向确认':
    !g.stats.share?'成交份额未继续提高，留意分化':'周线转强，成交没有普遍跟上'
  return '周线转强，继续观察前排'
}
function pdCounts(g){
  const m=g.stats
  return `上涨 ${m.up}/${m.valid} · 放量 ${m.active}/${m.volumes}`
}
function pdLeads(ui,s,g){
  return g.weak?[]:g.leaders.filter(k=>pdVisible(ui,s,k))
}
function pdCohort(p,g){
  const j=g?.joint
  return p.follow&&!p.error&&j?.comparable?.length&&Array.isArray(j.hits)?j:null
}
function pdTabOptions(ui,s,g){
  const leaders=pdLeads(ui,s,g),j=pdCohort(s.lines.pulse,g)
  const tabs=leaders.length?[['leaders','周收领先']]:[]
  if(j){
    tabs.push(['hits','放量突破'])
    if(g.leaders.length&&!g.weak)tabs.push(['outside','其他突破'])
    if(j.previous&&j.paired?.length){
      tabs.push(['added','当日新增'])
      if(j.exited?.length)tabs.push(['exited','退出'])
    }
  }
  tabs.push(['all','全部成员'])
  return tabs
}
function pdTabName(ui,s,g){
  const tabs=pdTabOptions(ui,s,g)
  if(ui.pdAll&&!ui.pdTab)return 'all'
  if(tabs.some(([key])=>key===ui.pdTab))return ui.pdTab
  return tabs[0][0]==='leaders'?'leaders':'all'
}
function pdTabKeys(ui,s,g,tab){
  const original=pdLeads(ui,s,g)
  if(tab==='leaders')return original
  const p=s.lines.pulse
  const visible=g.keys.filter(k=>pdVisible(ui,s,k)).sort((a,b)=>
    (p.stocks[b]?.recent||0)-(p.stocks[a]?.recent||0)||a.localeCompare(b))
  const ranked=[...new Set([...original,...visible])]
  if(tab==='all')return ranked
  const keys=p.follow&&!p.error&&g.joint?.[tab]
  if(!Array.isArray(keys))return []
  const subset=new Set(keys)
  return ranked.filter(k=>subset.has(k))
}
function pdKeys(ui,s,g){
  const tab=pdTabName(ui,s,g)
  const keys=pdTabKeys(ui,s,g,tab)
  if(!ui.pdAll)return keys.slice(0,3)
  const q=(ui.pdSearch||'').trim().toUpperCase()
  return q?keys.filter(k=>k.includes(q)||s.stocks[k].name?.toUpperCase().includes(q)):keys
}

function pdNext(p,g){
  const m=g.stats
  if(g.stage==='待补')return '补齐报价后再看同行变化，缺价不推断转弱。'
  if(g.weak)return '先看原前排能否收回十周线，再看是否有更多同行放量突破。'
  if(g.stage==='扩散')return '若前排跌回突破位下方，且过半同行跌回十周线下，降低关注。'
  if(!p.follow)return '等下一次收盘核对成交额和突破，周中不重排原批。'
  return m.high?'看突破股能否守住前高，同行成交能否跟上。':'等待更多同行创新高，单日普涨仍需确认。'
}
function pdExport(s,g,selection){
  const p=s.lines.pulse
  const publicRow=k=>{
    const r=p.stocks[k]
    return {symbol:k,name:s.stocks[k]?.name,close:r.price,ma10:r.average,priorHigh:r.level,
      return4:r.gain,change:r.change,amountRatio:r.ratio}
  }
  // Explicit public fields only. The initial cohort is never a personal subset.
  const fields=(obj,keys)=>obj?Object.fromEntries(keys.split(' ').map(k=>[k,obj[k]??null])):null
  const j=p.follow&&!p.error?g.joint:null
  const joint=fields(j,'comparable hits outside previous paired previous_hits added exited')
  if(joint)joint.exit_reasons=joint.exited?Object.fromEntries(joint.exited.map(k=>[k,j.exit_reasons?.[k]??null])):null
  const stats='total valid week live priced up active volumes high comparable share'
  return {day:p.day,through:p.follow||p.day,conceptDay:p.concept_day,
    coverage:fields(p.coverage,'as_of status expected covered missing source_id'),
    direction:selection.name,scope:g.name,scopeId:g.scope_id??null,memberVersion:g.member_version??null,
    sources:selection.bundle.map(v=>fields(v,'kind name scope_id member_version')),
    firstIn4w:g.first_in_4w??null,past:fields(g.past,'weeks_above down_weeks beat_weeks'),joint,
    prior:Array.isArray(g.prior)?{day:g.trail?.at(-2)?.[0]??null,leaders:g.prior,unknown:g.prior_unknown??null}:null,
    sample:g.keys.map(publicRow),leaders:g.leaders,
    evidence:fields(g.stats,stats),conclusion:pdExplain(g),next:pdNext(p,g),
    basis:'完整周固定样本。周中相对周收，放量按日均成交额与前四周（'+p.sessions+' 个交易日）比较。前高取截至周收的 13 个完整周最高价。新增与退出只核对两个交易日均可比的股票。涨跌幅为小数，价格为元。仅公开行情。'}
}
function pdChanges(ui,s){
  const p=s.lines?.pulse
  if(!p)return []
  const seen=new Set(),out=[]
  for(const a of pdFeed(ui,s)){
    if(a.g.weak||!a.leaders.length)continue
    if(!a.g.change)continue
    const k=a.leaders[0]
    if(!seen.has(k)){seen.add(k);out.push({index:a.index,k,label:a.name,reason:a.g.change})}
  }
  return out
}
function pdAdd(ui,s,items,held,add){
  const p=s.lines?.pulse
  if(!p)return
  const put=(k,reason,next,action,day)=>{
    if(held.has(k)||!pdVisible(ui,s,k)||items.some(x=>x.k===k))return
    add('auto',k,'主线变化',s.stocks[k].name||k,reason,next,action,day)
  }
  for(const batch of p.archive||[]){
    for(const [k,v] of Object.entries(batch.values)){
      if(v.review?.state==='resumed'&&v.review.day===s.day)
        put(k,'恢复观察',batch.day+' 原批 · 核对交易条件','pdArchive:'+batch.day,s.day)
    }
  }
  for(const [k,f]of Object.entries(p.stocks))if(f.lost)
    put(k,'跌回突破位下方','核对原前高 '+weeklyUI.num(f.level),'stk:'+k,p.follow)
  for(const row of pdChanges(ui,s).slice(0,3))
    put(row.k,row.reason,row.label,'pdOpen:'+pdLink(p,row.index,0,row.k),p.follow||p.day)
}

function pdLevel(r){
  const num=weeklyUI.num
  if(!r?.price)return '最新报价待补，保留周收记录。'
  if(r.average&&r.price<r.average)return '能否收回十周线 '+num(r.average)+' 元。'
  if(!r.level)return '前高资料不足，暂不判断突破。'
  if(r.lost)return '跌回前高 '+num(r.level)+' 元下方，留意能否重新收回。'
  return (r.high?'周收能否守住 ':'能否突破 ')+num(r.level)+' 元。'
}
function pdStockNote(ui,s,k){
  if(ui.replay||!ui.pdContext||ui.pdContext.day!==s.day||!s.lines?.pulse)return ''
  const p=s.lines.pulse,r=p.stocks[k]
  if(!r)return ''
  const batch=p.archive?.find(a=>ui.pdContext.origin?a.day===ui.pdContext.origin:a.values[k]?.review)
  const review=batch?.values[k]?.review
  const amount=Number.isFinite(r.ratio)?' · 日均成交额 '+weeklyUI.num(r.ratio)+' 倍':''
  return `<div class="hint mt" data-pd-note><b>主线跟踪　</b>${esc(pdLevel(r))}<p class="sm">${esc(p.follow||p.day)}${amount}${review?' · '+esc(lcReviewText(review)):''}</p></div>`
}
