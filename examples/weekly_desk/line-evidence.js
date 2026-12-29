// Evidence belongs to a completed week. No action here mutates a watch or order.
function lcFor(s,name){
  if(!s.lines||s.lines.day!==s.day||!name||!Object.hasOwn(s.lines.cycles||{},name))return null
  return s.lines.cycles[name]
}
function lcJudgment(g,v,thin=false){
  if(!v)return '周期资料待补'
  if(v.caution)return v.weak&&v.median4>0?'反弹仍有风险，保留观察':'多处走弱，先复核风险'
  if(v.weak)return '半年曾强，近一季走弱'
  if(v.collective)return '前期强股集体破位'
  if(v.market?.weak)return '大盘偏弱，留意反弹能否延续'
  if(thin)return '跟涨个股少，留意分化'
  if(!v.known)return '部分周期资料待补'
  if(g.lasting&&g.gain13<0)return '半年领先，近一季下跌'
  if(v.median4>0)return '短期转强，继续跟踪'
  return g.lasting?'半年领先，关注近期变化':'继续观察行业变化'
}
function lcPhase(g,v){
  if(v?.weak)return g.lasting?'半年领先 · 近期走弱':'近一季走弱'
  if(g.early&&g.lasting)return '提前观察 · 持续领先'
  return g.lasting?'半年领先':g.early?'提前观察':'仅作观察'
}
function lcRow(a,b,c,head=false){
  return '<div class="lc-row'+(head?' lc-label':'')+'"><span>'+a+'</span><span>'+b+'</span><span>'+c+'</span></div>'
}
function lcIndices(s){
  const c=s.cycle
  if(!c||c.day!==s.day||!Array.isArray(c.indices))
    return '<small>'+(s.cycleLoading?'正在核对三指…':'三指资料待补')+'</small>'
  const labels={up:'上行',mixed:'过渡',down:'下行'}
  const cue=c.thin?'指数上行，跟涨个股少':c.narrow?'多数板块站上线的股票不足一半':''
  return (cue?'<div class="amber sm">'+cue+'</div>':'')+
    lcRow('指数','40 周方向','站上 40 周线',true)+
    c.indices.map(r=>lcRow(esc(r.name),Object.hasOwn(labels,r.state)?labels[r.state]:'资料待补',
      Number.isFinite(r.width)?weeklyUI.pct(r.width,1,false):'待补')).join('')
}
function lcChart(s,v){
  const a=v.series,b=s.lines?.benchmark
  const valid=q=>Array.isArray(q)&&q.length===27&&q.every(Number.isFinite)
  if(!valid(a)||!valid(b))return '<small>行业或全指近半年曲线不完整</small>'
  const max=Math.max(...a,...b,.001),min=Math.min(...a,...b,-.001)
  const points=q=>q.map((y,i)=>(i*12)+','+(5+85*(max-y)/(max-min)).toFixed(2)).join(' ')
  return '<figure class="lc-chart"><figcaption>近半年累计涨幅　<b>行业 '+weeklyUI.pct(a[26])+'</b>　全指 '+weeklyUI.pct(b[26])+'</figcaption>'+
    '<svg viewBox="-2 0 316 96" role="img" aria-label="行业与中证全指从二十六周前至本周的累计涨幅">'+
    '<polyline points="'+points(b)+'"/><polyline points="'+points(a)+'"/></svg></figure>'
}
function lcLeaders(v){
  const {pct,ret}=weeklyUI
  if(!v?.anchor||!Array.isArray(v.leaders)||!v.leaders.length)return '<small>缺少当时的行业或连续周收，无法固定前排。</small>'
  const count=v.valid>=2?'回撤至少 20% 且跌破十周线 '+v.broken+' 只':'可核对的前排不足两只'
  return '<small>'+esc(v.anchor)+' 固定 · '+count+'</small>'+
    lcRow('当时前排','距半年高点','距十周线',true)+
    v.leaders.map(r=>lcRow('<b class="'+(r.weak?'amber':'')+'">'+esc(r.name||r.symbol)+'</b> <small>'+esc(r.symbol.slice(0,6))+'</small>',
      r.draw==null?'待补':pct(r.draw),r.gap==null?'待补':ret(r.gap))).join('')
}
function lcEvidence(s,g,origin){
  const v=lcFor(s,g?.name)
  if(!v)return '<div class="sm">当周行业或周期资料待补，原批次保留。</div>'
  const {ret,pct}=weeklyUI
  const market=v.market
  const title=lcJudgment(g,v,s.cycle?.thin)
  const rank=n=>swingRank(n)?'第 '+n+' 名':'待补'
  const old=origin?.cycles?.[g.name]
  const past=origin&&origin.day!==s.day
  const industry=v.weak?'近一季下跌并落后全指':v.weak==null?'资料待补':
    g.gain13<v.market13?'近一季落后全指':'近一季未落后全指'
  const next=v.weak?'看行业能否重新跑赢全指。':v.collective?'看原前排能否重新站回十周线。':'关注同业能否一起走强。'
  return `<section data-lc-evidence class="lc-evidence">
    <div class="lc-call ${v.caution?'warn':''}"><b>${esc(g.name)} · ${title}</b><small>${esc(s.day)} 周收 · ${next} 原交易条件不变。</small></div>
    <div class="lc-grid">
      <div class="lc-block"><h3>大盘 · ${!market?'资料待补':market.weak?'中期走弱':'全指未触发中期下行'}</h3>
      ${market?`<p>全指距 20 周线 ${ret(market.gap)}，均线近四周 ${ret(market.slope)}</p>`:''}
      <div data-lc-indices>${lcIndices(s)}</div></div>
      <div class="lc-block"><h3>行业 · ${industry}</h3>
      ${lcRow('近半年',ret(g.gain26),rank(g.rank26))}${lcRow('近一季',ret(g.gain13),rank(g.rank13))}
      <p>同期全指 ${ret(v.market13)} · 前周流通市值加权</p>
      <p>${Number.isFinite(v.median4)?'近四周 '+v.count+' 只股票涨幅中位数 '+ret(v.median4):'四周可比股票不足十只'}</p></div>
      <div class="lc-block"><h3>前期强股 · ${v.collective==null?'待核对':v.collective?'集体破位':'未集体破位'}</h3>
      ${lcLeaders(v)}</div>
      <div class="lc-block">${lcChart(s,v)}</div>
    </div>
    ${past?`<details class="lc-prior"><summary>对照 ${origin.day} 原批前排 · ${origin.cycle_rebuilt?'历史重建':'当周留存'}</summary>
     <p>以下数据截至原批周收，比较对象固定不换人。</p>${lcLeaders(old)}</details>`:''}
    <details class="lc-prior"><summary>怎样判断和复核</summary>
      <p>中证全指低于下行的 20 周线，提示大盘中期偏弱。指数方向与板内上涨参与面分开看，沪市 A 股包含科创板。</p>
      <p>过去 13 周曾有半年涨幅位于前两成、上涨并跑赢全指，最近一季却下跌并落后全指，提示行业走弱。</p>
      <p>固定 13 周前行业内半年涨幅前三，至少两只同时从近 26 周最高周收回撤两成并跌破十周线，才算集体破位。缺价不补人。</p>
      <p>两项同时触发的主线新批次，随后四个交易周自动复核。三项齐全、风险不足两项且原行业内股票站回十周线时提示恢复观察。不表示开仓，也不取消原有提醒。</p>
    </details></section>`
}
function lcReview(ui,s,k){
  if(!s.lines||ui.lineNow)return null
  return s.lines.history.find(r=>r.day===ui.lineDay)?.reviews?.[k]||null
}
function lcReviewText(r){
  if(!r)return ''
  if(r.state==='resumed')return r.day.slice(5)+' 恢复观察'
  if(r.state==='pending')return '复核资料待补'
  if(r.state==='expired')return '四周未恢复，原批保留'
  return r.age?'自动复核 '+r.age+' / 4 周':'已加入四周复核'
}
function lcStock(s,k){
  const name=s.stocks?.[k]?.l2_name
  const v=lcFor(s,name)
  if(!v)return ''
  const title=lcJudgment(s.lines.industries.find(g=>g.name===name)||{},v,s.cycle?.thin)
  const e=s.lines.events?.[k],back=e?.kind==='cycleBack'||e?.review?.kind==='cycleBack'
  return weeklyUI.btn('lineCycle:'+k,esc(name)+' · '+(back?'恢复观察 · ':'')+title,'cycle','lc-link link')
}
function lcUpdate(root,s,ui){
  const summary=root.querySelector('[data-lc-summary]')
  if(summary&&ui?.lineView){
    const group=ltGroup(ui,s),v=lcFor(s,ui.lineGroup)
    if(group&&v)summary.textContent=lcJudgment(group,v,s.cycle?.thin)
  }
  for(const node of root.querySelectorAll('[data-lc-stock]')){
    const k=node.dataset.lcStock
    if(swingCode(k))node.innerHTML=lcStock(s,k)
  }
  for(const node of root.querySelectorAll('[data-lc-indices]'))node.innerHTML=lcIndices(s)
}

function lcReviewInfo(ui,s,k){
  const r=lcReview(ui,s,k)
  if(!r)return ''
  const why={missing:'资料不全，暂不能确认恢复',changed:'已不在原行业',line:'尚未站回十周线',caution:'周期风险仍在',resume:'周期风险缓解，已站回十周线'}
  const reason=Object.hasOwn(why,r.reason)?why[r.reason]:'纳入后四个交易周自动复核'
  return '<div class="lc-call"><b>'+esc(lcReviewText(r))+'</b><p>'+reason+'。恢复仅指观察，保留原有交易条件。</p><small>'+
    esc(r.origin)+' 纳入 · '+esc(r.day)+' 核对 · '+(r.rebuilt?'历史重建':'周收留存')+'</small></div>'
}
