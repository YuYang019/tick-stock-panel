// Personal visibility never changes a frozen cohort or the exported facts.
function pdVisible(ui,s,k){
  return !!s.stocks[k]&&(!ui.preferences||typeof wdOmit!=='function'||!wdOmit(ui.preferences,k,s.stocks[k]))
}
function pdFeed(ui,s){
  const p=s.lines?.pulse
  if(!p||p.day!==s.day||!Array.isArray(p.bundles))return []
  const list=p.bundles.flatMap((bundle,index)=>{
    const g=bundle[0]
    if(!g||g.stage==='仍弱'||!g.keys.some(k=>pdVisible(ui,s,k)))return []
    const leaders=g.leaders.filter(k=>pdVisible(ui,s,k))
    if(g.leaders.length&&!leaders.length&&!g.weak)return []
    const name=bundle.length===1?g.name:bundle.slice(1).map(v=>v.name).join(' · ')
    return [{bundle,index,g,name,leaders}]
  })
  // Use the full union for browsing. De-duplicate scarce attention on the rail.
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

function pdSelected(ui,s){
  const list=pdFeed(ui,s)
  const selected=list.find(x=>x.index===ui.pdIndex)||list[0]
  if(!selected)return {list}
  const part=selected.bundle[ui.pdPart]?ui.pdPart:0
  return {list,selected,part,g:selected.bundle[part]}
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
function pdKeys(ui,s,g){
  const facts=s.lines.pulse.stocks
  const leaders=pdLeads(ui,s,g)
  const visible=g.keys.filter(k=>pdVisible(ui,s,k)).sort((a,b)=>(facts[b].recent||0)-(facts[a].recent||0)||a.localeCompare(b))
  if(!ui.pdAll)return (leaders.length?leaders:visible).slice(0,3)
  const q=(ui.pdSearch||'').trim().toUpperCase()
  return [...new Set([...leaders,...visible])].filter(k=>!q||k.includes(q)||s.stocks[k].name?.toUpperCase().includes(q))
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
  return {day:p.day,through:p.follow||p.day,conceptDay:p.concept_day,
    direction:selection.name,scope:g.name,sample:g.keys.map(publicRow),leaders:g.leaders,
    evidence:g.stats,conclusion:pdExplain(g),next:pdNext(p,g),
    basis:'完整周固定样本。周中相对周收，放量按日均成交额与前 '+p.sessions+' 个交易日比较。前高取此前 13 个完整周最高价。仅公开行情。'}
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
  for(const batch of p.archive){
    for(const [k,v] of Object.entries(batch.values)){
      if(v.review?.state==='resumed'&&v.review.day===s.day)
        put(k,'恢复观察',batch.day+' 原批 · 核对交易条件','pdArchive:'+batch.day,s.day)
    }
  }
  for(const [k,f]of Object.entries(p.stocks))if(f.lost)
    put(k,'跌回突破位下方','核对原前高 '+weeklyUI.num(f.level),'stk:'+k,p.follow)
  for(const row of pdChanges(ui,s).slice(0,3))
    put(row.k,row.reason,row.label,'pdGroup:'+row.index,p.follow||p.day)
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
  const review=p.archive.find(a=>a.values[k]?.review)?.values[k].review
  const amount=Number.isFinite(r.ratio)?' · 日均成交额 '+weeklyUI.num(r.ratio)+' 倍':''
  return `<div class="hint mt" data-pd-note><b>主线跟踪　</b>${esc(pdLevel(r))}<p class="sm">${esc(p.follow||p.day)}${amount}${review?' · '+esc(lcReviewText(review)):''}</p></div>`
}
