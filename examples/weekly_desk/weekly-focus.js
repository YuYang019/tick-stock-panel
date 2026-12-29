// Personal reading order. Keep the archived priority-3 rows and order immutable.
// Qualification is weekly only. Never use a daily stage to order the two leaders.
function wfDirections(pulse,eligible){
  const candidates=[]
  for(const [index,bundle] of pulse.bundles.entries()){
    const g=bundle[0]
    if(!g?.focus||g.weak||bundle.some(r=>r.kind==='概念'&&pulse.concept_day!==pulse.day))continue
    const leaders=g.leaders.filter(eligible)
    const count=leaders.filter(k=>pulse.stocks[k]?.streak>=3).length
    if(leaders.length<2||!count)continue
    const name=(bundle.length===1?bundle:bundle.slice(1)).map(v=>v.name).join(' · ')
    candidates.push({name,index,leaders,count,g,bundle})
  }
  candidates.sort((a,b)=>b.count-a.count||b.g.gain-a.g.gain||a.name.localeCompare(b.name,'zh')||
    a.leaders[0].localeCompare(b.leaders[0]))
  const seen=new Set(),result=[]
  for(const d of candidates){
    if(seen.has(d.leaders[0])||2*d.leaders.filter(k=>seen.has(k)).length>=d.leaders.length)continue
    result.push(d)
    d.leaders.forEach(k=>seen.add(k))
    if(result.length===2)break
  }
  return result
}

// Replay the first qualifying session even if this browser did not open that day.
// A later stronger move may not replace an earlier occupant.
function wfConfirmation(directions,pulse,board,allowed){
  if(pulse.error||!pulse.follow||pulse.follow<=pulse.day)return null
  let first=null
  for(const d of directions){
    for(const {day,codes} of d.g.focus.checks){
      if(day<=pulse.day||day>pulse.follow||first&&day>first.day)continue
      for(const [k,hit] of Object.entries(codes)){
        const row=board.rows.get(k)
        if(!row||!allowed(k)||!d.bundle[hit.part]?.leaders.includes(k))continue
        if(!(hit.level>0&&hit.price>hit.level&&hit.ratio>1))continue
        if(!first||day<first.day||row.rank<first.rank){
          first={day,in:k,rank:row.rank,hit,direction:d,part:hit.part}
        }
      }
    }
  }
  return first
}

function wfPlan(ui,s){
  const board=s.shortlist,pulse=s.lines?.pulse
  if(!board||ui.original||ui.fresh&&board.rotation_ready||!pulse||
     pulse.day!==s.day||s.lines.day!==s.day)return null
  const held=new Set([...(ui.heldKeys||[]),...(ui.recapHeld||ui.summary?.held||[]).map(x=>x.symbol)])
  const eligible=k=>s.stocks[k]&&!held.has(k)&&!wdOmit(ui.preferences,k,s.stocks[k])
  const directions=wfDirections(pulse,eligible)
  if(!directions.length)return null
  const ranks=[...board.rows.values()].filter(r=>eligible(r.symbol)).sort((a,b)=>a.rank-b.rank)
  const rows=[],used=new Set(),counts=new Map()
  const industry=k=>s.stocks[k]?.l3_name
  const room=k=>!industry(k)||(counts.get(industry(k))||0)<3
  function add(k,role,direction=null,part=0){
    if(used.has(k)||rows.length===10||!room(k))return false
    // A price leader can be outside the composite candidate universe.
    const source=board.rows.get(k)||{symbol:k,rank:null,score:s.insights?.rows[k]?.scores?.general||{total:null}}
    rows.push({...source,focus:{role,name:direction?.name,index:direction?.index,part}})
    used.add(k)
    const key=industry(k)
    if(key)counts.set(key,(counts.get(key)||0)+1)
    return true
  }
  for(const d of directions)add(d.leaders[0],'主线代表',d)
  function take(role,n,match){
    for(const r of ranks){
      if(!n||rows.length===10)break
      if(match(r)&&add(r.symbol,role))n--
    }
  }
  take('综合领先',5,()=>true)
  const verified=board.history_complete||board.recent_picks?.length===4
  const seen=new Set((board.recent_picks||[]).flatMap(t=>t.selected||[]))
  const fresh=r=>!r.last_shown&&!seen.has(r.symbol)
  if(verified){
    take('独立启动',3,r=>r.alert&&fresh(r))
    take('综合递补',10,fresh)
  }else{
    // Do not infer no repeats from incomplete archives.
    take('原榜保留',10,r=>board.selected.includes(r.symbol)&&fresh(r))
  }
  const fixed=rows.slice()
  let swap=null
  const last=rows.at(-1)
  if(rows.length===10){
    const out=last.symbol
    last.focus.flex=true
    if(ui.canFollow&&verified){
      swap=wfConfirmation(directions,pulse,board,k=>eligible(k)&&!used.has(k)&&
        (industry(k)===industry(out)||room(k)))
      if(swap){
        swap.out=out
        rows.pop()
        counts.set(industry(out),counts.get(industry(out))-1)
        add(swap.in,'周中确认',swap.direction,swap.part)
      }
    }
  }
  return {rows,fixed,directions,swap,verified}
}
