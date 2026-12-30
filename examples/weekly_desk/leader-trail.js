// A rank change never starts over an earlier weekly observation.
function leaderTrailSummary(value){
  const t=value?.tracking
  if(!t)return ''
  if(t.gap)return '周收待补 · 上次核对 '+t.last_day
  const {pct}=weeklyUI
  const rise=t.rise13===0?'峰前 13 周持平，':Number.isFinite(t.rise13)?
    '峰前 13 周'+(t.rise13<0?'跌 ':'涨 ')+pct(Math.abs(t.rise13),1,false)+'，':''
  if(t.drawdown>0)return rise+t.weeks+' 周回落 '+pct(t.drawdown,2,false)
  if(t.episodes?.at(-1)?.recovered===t.last_day)return '本周已收复原高'
  return t.origin===t.last_day?'本批首周，等待后续周收':'本周处于跟踪高点'
}

// The existing close-only chart is an interval comparison, never evidence
// that a historical cohort existed. Do not append a newer daily close.
function leaderRange(s,k){
  const y=s.lines.pulse.stocks?.[k]?.series
  if(!Array.isArray(y)||y.length<13||!y.slice(-13).every(n=>Number.isFinite(n)&&n>0))return ''
  const weeks=s.lines.history?.filter(h=>h.recent).slice(-13)||[]
  if(weeks.length!==13||weeks.at(-1).day!==s.day)return ''
  const top=Math.max(...y.slice(-13)),i=y.lastIndexOf(top)
  const elapsed=y.length-1-i,day=weeks[12-elapsed].day
  const gain=i>=13&&y[i-13]>0?top/y[i-13]-1:null
  const value={tracking:{weeks:elapsed,rise13:gain,drawdown:1-y.at(-1)/top}}
  const label=elapsed?leaderTrailSummary(value):'本周收在区间高点'
  const basis=Number.isFinite(gain)?'高点前 13 周涨跌 '+weeklyUI.pct(gain)+'。':'高点前 13 周涨幅资料待补。'
  return vwFold('近 13 周高点',esc(label),'<p>'+esc(day)+' 为区间最高周收。'+basis+
    '按完整周收比较，与入选后的跟踪高点分开计算。</p>','data-leader-range')
}
function leaderCohort(a,k){
  const v=a.values[k],t=v.tracking,{num,pct}=weeklyUI
  const groups=a.groups.filter(g=>g.leaders.includes(k))
    .map(g=>g.name+' 第 '+(g.leaders.indexOf(k)+1)+' 位')
  const head='<p><b>'+esc(a.day)+' 原批</b> · 入组周收 '+num(v.price)+' 元'+
    (groups.length?'<br>'+esc(groups.join('、')):'')+'</p>'
  if(!t)return head+'<p>后续周收轨迹待补。</p>'
  const scale=t.level&&num(t.level)!==num(t.peak_price)?' · 按 '+esc(t.last_day)+' 价格折算 '+num(t.level)+' 元':''
  const rise=Number.isFinite(t.rise13)?'峰前 13 周涨跌 '+pct(t.rise13):'峰前 13 周涨幅待补'
  const peak='<p>'+esc(t.peak_day)+' 跟踪高点'+(t.peak_price?' '+num(t.peak_price)+' 元':'')+scale+'，'+rise+'。</p>'
  const notes=[t.gap&&'周收不连续，保留截至 '+t.last_day+' 的记录，暂不判断此后的收复时间。',
    t.revised&&'行情有修订，保留当时记录。',t.reconstructed&&'部分周收按行情重建。'].filter(Boolean)
  const episodes=(t.episodes||[]).map(e=>'<p>'+esc(e.peak_day)+' 原高'+
    (e.peak_price?' '+num(e.peak_price)+' 元':'')+'，'+esc(e.low_day)+' 最深回落 '+pct(e.loss,2,false)+'，'+
    (e.recovered?esc(e.recovered)+' 首次收复。':t.gap?'后续待核对。':'尚未收复。')+'</p>').join('')
  return head+peak+(notes.length?'<p class="amber">'+esc(notes.join(''))+'</p>':'')+episodes
}
function leaderTrail(ui,s,k){
  const p=s.lines?.pulse,selected=ui.pdContext
  if(ui.replay||!p||s.lines.day!==s.day||p.day!==s.day||selected&&selected.day!==s.day)return ''
  const batches=(p.archive||[]).filter(a=>!a.rebuilt&&a.day<=s.day&&a.values?.[k])
  const match=selected?.origin?batches.find(a=>a.day===selected.origin):
    batches.findLast(a=>a.values[k].tracking&&!a.values[k].tracking.gap)||batches.at(-1)
  if(!match)return selected?.origin&&selected.origin!==s.day?
    '<p class="sm pad">所选周的原批资料待补。</p>':leaderRange(s,k)
  const label=leaderTrailSummary(match.values[k])||'周收轨迹待补'
  const others=batches.filter(a=>a!==match)
  let content=leaderCohort(match,k)
  if(others.length)content+='<details class="mt"><summary>其余 '+others.length+' 个留存批次</summary>'+
    others.map(a=>leaderCohort(a,k)).join('')+'</details>'
  content+='<p>截至 '+esc(s.day)+'。按复权周收比较，日期旁为当日原价。周中变化不改写收复周。</p>'
  return vwFold('跟踪回撤',esc(label),content,'data-leader-origin="'+esc(match.day)+'"')
}
function leaderTrailUpdate(root,s,ui){
  const node=root.querySelector('[data-leader-trail]')
  if(!node||node.dataset.leaderTrail!==ui.stock||ui.replay)return
  const current=node.querySelector('details'),open=current?.open
  const key=current?.dataset.leaderOrigin,more=current?.querySelector('details')?.open
  node.innerHTML=leaderTrail(ui,s,ui.stock)
  const next=node.querySelector('details')
  if(open&&next&&next.dataset.leaderOrigin===key){
    next.open=true
    const prior=next.querySelector('details')
    if(prior&&more)prior.open=true
  }
}
