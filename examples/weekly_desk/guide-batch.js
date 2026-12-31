// Gaps before the first crossing make that date unknowable. No substituting names.
function dgWait(values,i,method,depth){
  const xs=values.slice(0,i+1),levels=[]
  let high=100,first=null,complete=true,peakDay=0
  for(let j=0;j<xs.length;j++){
    const v=xs[j],valid=Number.isFinite(v)&&v>0
    if(!valid)complete=false
    if(v>high){high=v;peakDay=j}
    const level=method==='base'?100-depth:complete?high*(1-depth/100):null
    levels.push(level)
    if(j>0&&complete&&v<=level+1e-9&&first==null)first=j
  }
  return {known:first!=null||complete,first,xs,levels,high:complete?high:null,peakDay}
}
// Relative paths only. Actual stock prices continue to use the existing host chart.
function dgGraph(series,total,at,marker=null){
  const valid=series.flatMap(a=>a).filter(Number.isFinite)
  if(!valid.length||!total)return dgBlank('价格路径待补')
  const high=Math.max(105,...valid),low=Math.min(95,...valid),pad=(high-low)*.1
  const x=i=>Math.round(1000*i/Math.max(1,total-1))
  const y=v=>((high+pad-v)/(high-low+2*pad)*178+5).toFixed(2)
  const base=y(100)
  const lines=series.map((rows,n)=>{
    let path=''
    rows.forEach((v,j)=>{if(j<=at&&Number.isFinite(v))path+=(Number.isFinite(rows[j-1])?'L':'M')+x(j)+' '+y(v)})
    return `<path class="dg-path-${n}" d="${path}" fill="none" stroke-width="2.2" vector-effect="non-scaling-stroke"/>`
  }).join('')
  const dot=(v,i,c)=>Number.isFinite(v)?`<i class="dg-pt ${c}" style="left:${x(i)/10}%;top:${100*Number(y(v))/188}%"></i>`:''
  return `<div class="dg-graph" role="img" aria-label="以起点为 100 的收盘相对变化，空缺处断开">
    <span class="dg-y" style="top:${100*Number(base)/188}%">100</span>
    <svg viewBox="0 0 1000 188" preserveAspectRatio="none">
    <path d="M0 ${base}H1000" stroke="var(--dim)" vector-effect="non-scaling-stroke" stroke-width=".8" stroke-dasharray="3,3"/>
    <path d="M${x(at)} 0V188" stroke="var(--bd)" vector-effect="non-scaling-stroke"/>
    ${lines}</svg>
    ${series.map((row,n)=>dot(row[at],at,'dg-dot-'+n)).join('')}
    ${marker!=null&&marker<=at?dot(series[0][marker],marker,'dg-cross'):''}</div>`
}
function dgPlay(dest,d,v){
  const {ret,num}=weeklyUI
  const count=d.days.length
  v.i=Math.min(v.i??count-1,count-1)
  v.pick=d.members.some(r=>r.symbol===v.pick)?v.pick:d.members[0].symbol
  v.method=v.method||'base';v.depth=v.depth||10
  const action=(attr,text,label)=>`<button type="button" class="btn" ${attr} aria-label="${label}">${text}</button>`
  dest.innerHTML=`<div class="dg-flex dg-spaced">
    <div class="dg-switch" data-dg-switch role="group" aria-label="选择等待方式">
      <button data-dg-method="base">比起点便宜</button><button data-dg-method="peak">从高点回撤</button></div>
    <div class="dg-flex"><label>幅度 <select class="select" data-dg-depth>${[5,10,15,20].map(n=>`<option value="${n}" ${v.depth===n?'selected':''}>${n}%</option>`).join('')}</select></label><b data-dg-hits></b></div></div>
    <div data-dg-explain></div><div data-dg-trace></div>
    <div class="dg-scrub"><time data-dg-on></time><input type="range" min="0" step="1" max="${count-1}" value="${v.i}" aria-label="回放截止日" ${count===1?'disabled':''}></div>
    <div class="dg-steps">
      ${action('data-dg-step="first"','回到起点','回到起点')}${action('data-dg-step="-1"','前一天','上一交易日')}
      ${action('data-dg-step="1"','后一天','下一交易日')}${action('data-dg-step="week"','下一周','下一个周收')}
      ${action('data-dg-step="end"','看到最后','看到最后')}</div>
    <div data-dg-table></div>`
  const el=q=>dest.querySelector(q)
  function paint(){
    const i=v.i,base=v.method==='base'
    const entries=d.members.map(m=>({...m,...dgWait(m.values,i,v.method,v.depth)}))
    const r=entries.find(x=>x.symbol===v.pick)
    const n=entries.filter(x=>x.known).length
    const hits=entries.filter(x=>x.first!=null)
    const higher=hits.filter(x=>x.xs[x.first]>100).length
    const retAt=q=>Number.isFinite(q)?ret(q/100-1):'待补'
    const msg=!n?'原批行情有缺口，无法确定首次触发日。':i===0?'今天只固定名单，从下一交易日开始核对。':
      base?`起点收盘记作 100，之后首次收在 ${100-v.depth} 或更低才算等到。`:
      `股价越涨，等待线也越高。${hits.length?'其中 '+higher+' 只等到回撤时仍比起点贵。':'回撤不一定比起点便宜。'}`
    const note=r.first!=null?`${d.days[r.first]} 首次等到，当天比起点 ${retAt(r.xs[r.first])}。`:
      r.known?'尚未等到。':'有缺价，无法确认第一次。'
    for(const button of dest.querySelectorAll('[data-dg-method]'))button.setAttribute('aria-pressed',String(button.dataset.dgMethod===v.method))
    el('[data-dg-hits]').textContent='等到 '+hits.length+' / '+n+' 只'
    el('[data-dg-explain]').innerHTML=`<div class="dg-say">${esc(msg)}${n<entries.length?'　另有 '+(entries.length-n)+' 只有缺价。':''}</div>`
    el('[data-dg-trace]').innerHTML=`<div class="dg-flex dg-spaced"><h3>${esc(r.name)} <small>${esc(r.symbol)}</small></h3>
      <div class="dg-legend"><small>起点 = 100</small><b>相对收盘 ${num(r.xs[i],1)}</b><span>等待线 ${num(r.levels[i],1)}</span></div></div>
      ${dgGraph([r.xs,r.levels],count,i,r.first)}
      <div class="dg-ax"><span>${d.origin}</span><span>${d.through}</span></div>
      <p class="dg-point">${note} 截至所选日比起点 ${retAt(r.xs[i])}。</p>`
    el('[data-dg-on]').textContent=d.days[i]
    el('input[type=range]').value=i
    el('input[type=range]').setAttribute('aria-valuetext',d.days[i])
    for(const button of dest.querySelectorAll('[data-dg-step]')){
      button.disabled=(['first','-1'].includes(button.dataset.dgStep)?i===0:i===count-1)
    }
    el('[data-dg-table]').innerHTML=dgSection('原来这批 · '+entries.length+' 只','点股票切换走势')+
      `<div class="dg-matrix"><div class="dg-grid4 dg-cols"><span>原批股票</span><span>首次等到</span><span>当时比起点</span><span>所选日比起点</span></div>
      ${entries.map(m=>`<button type="button" class="dg-grid4" data-dg-row="${m.symbol}" aria-pressed="${v.pick===m.symbol}">
        <b>${esc(m.name)}</b><span>${m.first==null?m.known?'未等到':'待补':d.days[m.first].slice(5)}</span>
        <span>${m.first==null?'—':retAt(m.xs[m.first])}</span><span>${retAt(m.xs[i])}</span></button>`).join('')}</div>`
  }
  dest.oninput=e=>{if(e.target.matches('input[type=range]')){v.i=+e.target.value;paint()}}
  dest.onchange=e=>{if(e.target.matches('[data-dg-depth]')){v.depth=+e.target.value;paint()}}
  dest.onclick=e=>{
    const {dgStep:step,dgMethod:mode,dgRow:key}=e.target.closest('button')?.dataset||{}
    if(mode)v.method=mode
    else if(key)v.pick=key
    else if(step)v.i=step==='first'?0:step==='end'?count-1:step==='week'?
      d.days.indexOf(d.week_ends.find(day=>day>d.days[v.i])||d.through):
      Math.max(0,Math.min(count-1,v.i+Number(step)))
    else return
    paint()
    if(key)el('[data-dg-row][aria-pressed=true]')?.focus({preventScroll:true})
  }
  paint()
}
function dgBatch(dest,d,v,load){
  const from={rebuilt:'按当周行情重建',observed:'当周留存',revised:'原周留存 · 来源版本有变化'}
  const day=v.origin||d.origin
  const stamp=d.captured?' · '+esc(d.captured)+' 保存':''
  dest.innerHTML=dgSection('等回调，能等到更便宜的价格吗？','先固定一批，再看后来')+
    `<div class="dg-formrow">
      <label>起始周<input class="field" type="date" required min="1990-01-01" max="${d.day}" value="${day}" data-dg-start></label>
      <label>当时的行业<select class="select" data-dg-group ${!d.groups.length?'disabled':''}>
      ${d.groups.map((g,j)=>`<option value="${j}" ${g.name===d.industry?'selected':''}>${esc(g.name)} · ${g.size} 只</option>`).join('')||'<option>无原批</option>'}</select></label>
      <button class="btn primary" data-dg-apply>查看这批</button></div>
      <p class="dg-hint">${d.origin} 周收 · ${from[d.origin_type]}${stamp} · 最多跟踪 13 周，已走完 ${d.periods} 周。${d.origin!==day?'已采用所选日及之前最近的完整周收。':''}</p>
      ${d.captured>d.origin?'<p class="dg-hint">名单在起点周收之后保存，保存前的行情仅供回看。</p>':''}
    <div data-dg-play></div>
      <details><summary>怎样读这个对照？</summary><p>按原批顺序保留行业候选，不因后续强弱增删。默认先看当时人数最多的原批。起始周换了，行业也可能变化。仅计算至本页所选周收或满 13 周，取较早者。</p>
      <p>用前复权日收盘比较。比起点便宜看入选日以来的价格差，从高点回撤看入选后最高收盘。幅度只是练习条件。停牌无量、缺价和重号留空。缺价前已经等到的保留首次日期。未模拟成交或费用。</p></details>`
  const start=dest.querySelector('[data-dg-start]'),groups=dest.querySelector('[data-dg-group]')
  start.onchange=()=>{groups.disabled=start.value!==day||!d.groups.length}
  groups.onchange=()=>{if(!groups.disabled)load(d.origin,d.groups[+groups.value]?.name)}
  dest.querySelector('[data-dg-apply]').onclick=()=>{
    if(!start.value||!start.checkValidity())return start.reportValidity()
    load(start.value,start.value===day?d.groups[+groups.value]?.name:'')
  }
  const target=dest.querySelector('[data-dg-play]')
  if(d.ready)dgPlay(target,d,v)
  else target.innerHTML=dgBlank(d.reason)
}
