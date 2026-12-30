// Cohort totals use all frozen symbols. Apply research preferences only to the
// clickable names, including both sides of a comparison and the duplicate list.
function pdScopeStatus(p){
  const c=p.coverage,day=c?.as_of||p.concept_day
  if(!day||c?.status==='missing')return '概念成分待补，仅核对行业'
  if(c?.status==='stale'||day<p.day)return `概念成分截至 ${day}，已单列到历史概念`
  if(c?.status==='partial')return `概念 ${day} · 应有 ${c.expected} 组，缺 ${c.missing} 组。当前方向先看行业`
  if(c?.status==='complete')return '概念成分同日'
  return `概念成分 ${day} · 完整性未核对`
}
function pdHistoryNote(p,item){
  if(!item.history)return ''
  const day=p.coverage?.as_of||p.concept_day
  const why=p.coverage?.status==='partial'?'当日缺组':'成分早于周收'
  return `<small class="amber">历史概念 · ${day?esc(day)+' '+why:'成分日期待补'}，仅供查阅。</small>`
}
function pdStatus(p,g){
  const j=pdCohort(p,g),n=g.keys.length
  if(!p.follow||p.error)return [g.weak?'周线仍弱，等待盘后复核':g.leaders.length?'周收选出 '+g.leaders.length+' 只领先股':'同行转强，暂无价格领先股',
    `固定 ${n} 只样本。`+(p.error?'盘后资料待补，暂用周收。':'下次收盘再核对放量和突破。')]
  if(!j)return [pdExplain(g),`固定 ${n} 只样本，同股放量突破资料待补。`]
  const count=j.hits.length,others=j.outside.length
  let title=pdExplain(g)
  const both=!!j.previous&&j.paired?.length===n,previous=j.previous_hits?.length
  if(g.stage==='扩散'&&j.comparable.length===n){
    title=both&&Number.isInteger(previous)&&previous!==count?
      `放量突破从 ${previous} 只${previous<count?'增至':'降至'} ${count} 只`:
      count?`${count} 只同时放量并突破前高`:'有股票创新高，暂未同时放量'
  }
  let detail=`${j.comparable.length} 只可比，${count} 只放量突破。`
  if(count&&g.leaders.length&&!g.weak)
    detail=`周收领先的 ${g.leaders.length} 只中有 ${count-others} 只放量突破，另有 ${others} 只来自其他成员。`
  if(j.comparable.length<n)detail=`全组 ${n} 只，${j.comparable.length} 只可比，其中 ${count} 只放量突破。`
  if(j.previous&&j.paired?.length&&(count||j.exited.length)){
    const delta=`新增 ${j.added.length} 只`+(j.exited.length?`，退出 ${j.exited.length} 只`:'')
    detail+=` 与 ${j.previous.slice(5).replace('-','/')} 相比，${both?'':`两日均可比 ${j.paired.length} 只，`}${delta}。`
  }
  return [title,detail]
}
function pdReason(p,g){
  const j=pdCohort(p,g)
  const extra=j?.added?.filter(k=>j.outside.includes(k)).length
  const change=j?.added?.length?`<p>与 ${esc(j.previous)} 相比，新增的 ${j.added.length} 只中有 ${extra} 只来自周收领先名单之外。</p>`:''

  const r=g.past
  if(!r)return change
  const breadth=Number.isInteger(r.weeks_above)?`近四周有 ${r.weeks_above} 周，过半可比成员站上十周线。`:'近四周的参与情况待补。'
  const downside=Number.isInteger(r.beat_weeks)?
    `近 13 周全指有 ${r.down_weeks} 个可比下跌周，本组个股涨幅中位数有 ${r.beat_weeks} 周跑赢全指。`:'下跌周可比资料不足，暂不判断抗跌性。'
  return change+`<p>${esc(breadth+downside)}</p>`
}
function pdJointMark(j,k){
  if(!j)return ''
  if(!j.comparable.includes(k))return '价量待补'
  if(j.added?.includes(k))return '新增放量突破'
  if(j.hits.includes(k))return j.previous_hits?.includes(k)?'连续放量突破':'放量突破'
  if(j.exited?.includes(k))
    return {price:'未守住前高',volume:'不再放量',both:'未守前高且未放量'}[j.exit_reasons?.[k]]||'已退出'
  return ''
}

function pdRepeat(ui,s){
  const p=s.lines.pulse,groups=pdFeed(ui,s).filter(t=>t.front&&!t.g.weak)
  const codes=new Map()
  let mentions=0,incomplete=false
  for(const item of groups){
    const j=pdCohort(p,item.g)
    if(!j)return
    if(j.comparable.length!==item.g.keys.length)incomplete=true
    for(const k of j.hits){
      if(!codes.has(k))codes.set(k,[])
      codes.get(k).push(item.name)
      mentions++
    }
  }
  const shared=[...codes].filter(([,titles])=>titles.length>1)
  return {groups,mentions,total:codes.size,shared,incomplete}
}
function pdDupeLink(ui,s){
  const r=pdRepeat(ui,s)
  if(!r||r.groups.length<2)return ''
  const label=r.shared.length?`跨重点方向重复 ${r.shared.length} 只`:'查看去重依据'
  return `<div class="pd-total"><b>${r.groups.length} 个重点方向 · 不含反弹</b>
    <small>放量突破 ${r.total} 只 · ${r.incomplete?'仅计可比股':'已按股票去重'}</small>
    ${weeklyUI.btn('pdDupes',label,'','link')}</div>`
}
function pdDupeNote(r){
  return r.incomplete?'各组只计价量可比的成员，缺少资料的股票不参与计数。':'只核对当前重点方向，不含反弹。'
}
function pdDupes(ui,s){
  const r=pdRepeat(ui,s)
  if(!r)return '<p class="empty">放量突破资料待补。</p>'
  const visible=r.shared.filter(([k])=>pdVisible(ui,s,k))
  return `<div class="pd-proof"><p>${r.groups.length} 个方向共记录 ${r.mentions} 次放量突破，去重后合计 ${r.total} 只。</p>
    ${visible.map(([k,names])=>`<div class="pd-dupe">${pdProofStock(s,k)}<span>${esc(names.join('、'))}</span></div>`).join('')}
    ${pdHidden(r.shared.length-visible.length)}
    <h3>统计范围</h3>
    ${r.groups.map(x=>`<div class="row"><span>${esc(x.name)}</span><b>${x.g.joint.hits.length} 只</b></div>`).join('')}
    <p>${pdDupeNote(r)}</p></div>`
}
function pdProofStock(s,k){
  return weeklyUI.btn('pdEvidenceStock:'+esc(k),esc(s.stocks[k].name||k),'','pd-chip',esc((s.stocks[k].name||'')+' '+k))
}
function pdHidden(n){
  return n>0?`<small>按偏好隐藏 ${n} 只</small>`:''
}
function pdPeerLink(ui,s,selected,g){
  const p=s.lines.pulse,j=pdCohort(p,g)
  if(!j?.hits.length||selected.history||g.weak)return ''
  const ids=new Set(j.hits)
  let best=null,count=0
  for(const a of pdFeed(ui,s)){
    if(a.index===selected.index||a.g.weak)continue
    const shared=pdCohort(p,a.g)?.hits.filter(k=>ids.has(k)).length
    if(shared>count){best=a;count=shared}
  }
  if(!best)return ''
  return `<div class="pd-overlap">与「${esc(best.name)}」有 ${count} 只同时放量突破
    ${weeklyUI.link('pdOverlap:'+best.index,'对照名单')}</div>`
}
function pdPairList(ui,s,left,right,buttons){
  const p=s.lines.pulse,a=pdCohort(p,left.g),b=pdCohort(p,right.g)
  if(!a||!b)return '<p class="empty">两边可比资料未齐，暂不能核对重合名单。</p>'
  const y=new Set(b.hits),x=new Set(a.hits),both=a.hits.filter(k=>y.has(k))
  const unknown=[]
  // A missing price or high on the other side does not prove exclusivity.
  function only(keys,other,hits){
    const members=new Set(other.keys),comparable=new Set(other.joint.comparable)
    return keys.filter(k=>{
      if(hits.has(k))return false
      if(!members.has(k)||comparable.has(k))return true
      unknown.push(k)
      return false
    })
  }
  function part(label,keys,action=''){
    const visible=keys.filter(k=>pdVisible(ui,s,k))
    return `<div class="row wrap"><h3>${esc(label)} · ${keys.length}</h3>${action}</div>
      <div class="pd-chips">${visible.map(k=>pdProofStock(s,k)).join('')}${pdHidden(keys.length-visible.length)}</div>`
  }
  const sides=[[left,only(a.hits,right.g,y)],[right,only(b.hits,left.g,x)]]
  return `<div class="pd-proof"><small>${esc(p.follow)} 盘后 · 放量突破名单</small>
    <div class="hint"><b>共同 ${both.length} 只，去重后合计 ${new Set([...a.hits,...b.hits]).size} 只</b>
      <p>${esc(left.name)} ${a.hits.length} 只，${esc(right.name)} ${b.hits.length} 只。</p></div>
    ${part('两边都有',both)}
    ${sides.map(([entry,keys],i)=>part('仅见于'+entry.name,keys,buttons[i])).join('')}
    ${unknown.length?part('另一组资料待核对',unknown):''}
    <p>按证券代码去重，两个方向仍各自保留。只核对价量可比的股票。</p></div>`
}
function pdBranchCompare(ui,s){
  const {selected}=pdSelected(ui,s)
  if(selected?.bundle.length!==3)return '<p class="empty">原组资料待补。</p>'
  const sides=selected.bundle.slice(1).map(g=>({name:g.name,g}))
  return pdHistoryNote(s.lines.pulse,selected)+pdPairList(ui,s,sides[0],sides[1],[1,2].map(i=>weeklyUI.btn('pdJumpPart:'+i,'查看原组','','link')))
}
function pdOverlap(ui,s,index){
  const {selected,g}=pdSelected(ui,s)
  const other=pdFeed(ui,s).find(a=>a.index===index)
  if(!g||!other||selected.history||index===selected.index)return '<p class="empty">对照方向已变化，请重新选择。</p>'
  const name=g.kind==='交集'?selected.name:g.name
  return pdPairList(ui,s,{name,g},other,['',weeklyUI.btn('pdGroup:'+index,'查看方向','','link')])
}

// These sets compare two completed weekly rosters, irrespective of the
// follower's price today. A gap does not prove that a leader weakened.
function pdPrior(ui,s,g){
  if(!Array.isArray(g.prior)){
    const reason=g.kind==='交集'?'上周交集资料不足，可切换到原组核对。':'上周同组资料不足，无法判断领先股变动。'
    return `<p data-pd-prior>${reason}</p>`
  }
  const p=s.lines.pulse,last=new Set(g.prior),now=new Set(g.leaders)
  const unknown=new Set(g.prior_unknown??g.prior.filter(k=>!g.keys.includes(k)||!p.stocks[k]?.average))
  const stayed=g.leaders.filter(k=>last.has(k)),joined=g.leaders.filter(k=>!last.has(k))
  const out=g.prior.filter(k=>!now.has(k)),pending=out.filter(k=>unknown.has(k))
  const left=out.filter(k=>!unknown.has(k))
  function line(title,keys){
    const visible=keys.filter(k=>pdVisible(ui,s,k))
    const names=visible.map(k=>s.stocks[k].name||k).join('、')
    return `<p><b>${title} ${keys.length} 只</b>　${esc(names)} ${pdHidden(keys.length-visible.length)}</p>`
  }
  const day=g.trail?.at(-2)?.[0]
  const archive=day&&p.archive?.find(a=>!a.rebuilt&&a.day===day)
  return `<div data-pd-prior>
    ${line('上周领先中仍在',stayed)}${line('本周新进',joined)}${line('离开领先名单',left)}
    ${pending.length?line('资料待核',pending):''}
    ${archive?weeklyUI.btn('pdArchive:'+esc(day),'查看 '+esc(day)+' 原批轨迹','history','link mt6'):''}</div>`
}
