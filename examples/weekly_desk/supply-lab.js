// Same start, independent accounts. Never select a live rule from this view.
const sqTrials={reference:'同期基线',tight:'整理后放宽',repeat:'反复冲高减半',linked:'日周联动'}
function sqValid(d,n){
  if(!d.parallel?.length)return true
  const start=d.parallel_start
  return d.parallel_version==='supply-1'&&d.parallel.length===4&&swingValidDay(start)&&start>=d.head.start&&
    d.parallel.every((a,i)=>a.variant===Object.keys(sqTrials)[i]&&a.group===(i===3?'C':'A')&&a.slots===n&&
      a.cash>=-.01&&a.nav>=a.cash-.01&&[a.nav,a.cash,a.dd,a.fees].every(Number.isFinite)&&
      a.curve?.[0]?.[0]===start&&a.curve.at(-1)[0]===d.head.day&&a.curve.length===d.parallel[0].curve.length&&
      a.curve.every(([day,v,dd],j)=>swingValidDay(day)&&day===d.parallel[0].curve[j][0]&&
        (!j||day>a.curve[j-1][0])&&[v,dd].every(Number.isFinite)))
}
function sqLab(d,open){
  if(!d.parallel?.length)return '<div class="wv-note">本次记录没有同期试验。历史可重建，前瞻从升级后的有效交易日另起。</div>'
  const {num,pct,table}=weeklyUI
  const rate=x=>Number.isFinite(x)?pct(x,2,false):'—'
  return `<details data-sq-lab class="panel pad mt" ${open?'open':''}><summary><b>放宽涨幅限制，还是提前减半？</b>　${d.parallel[0].slots} 席独立模拟</summary>
   <p class="sm mt">${d.parallel_start} 至 ${d.head.day} · 四组同一天从 100 万元空仓开始，均已扣费。${d.kind==='forward'?'升级前的持仓不带入。':'历史结果不代表未来收益。'}</p>
   ${table(['方案','期末资产','年化收益','最大回撤','累计费用','减半次数'],d.parallel.map(a=>`<tr><td class="left">${sqTrials[a.variant]}</td><td>${num(a.nav/10000,2)} 万</td><td>${rate(a.cagr)}</td><td class="amber">${rate(a.dd)}</td><td>${num(a.fees,0)} 元</td><td>${a.halves}</td></tr>`).join(''))}
   <div class="wv-note">每组单独与基线比。整理后放宽只在符合整理条件并再突破时放宽涨幅。反复冲高组在四周内第二次高位冲高未稳时尝试减半，每笔最多一次，正式退出优先。日周联动沿用原方案。不会改变实际交易规则。</div>
   ${sqDifferences(d)}
   <div class="flex wrap mt"><b>核对模拟流水</b>${d.parallel.map(a=>`<button class="link" data-sq-book="${a.variant}">${sqTrials[a.variant]}</button>`).join('')}</div>
   <div data-sq-ledger aria-live="polite"></div></details>`
}
function sqLedger(node,d,api,params){
  const box=node.querySelector('[data-sq-lab]')
  if(!box)return
  const dest=box.querySelector('[data-sq-ledger]')
  let generation=0
  box.onclick=async e=>{
    const btn=e.target.closest('button[data-sq-book]')
    if(!btn)return
    const key=btn.dataset.sqBook
    const a=d.parallel.find(x=>x.variant===key),cursor=Number(btn.dataset.sqCursor||0)
    if(!a)return
    const id=++generation,rev=d.head.revision
    dest.textContent='核对流水中…'
    try{
      const r=await api(`validation/events?${params()}&revision=${rev}&group=${a.group}&variant=${key}&cursor=${cursor}`)
      if(!dest.isConnected||generation!==id)return
      if(r.revision!==rev||r.cursor!==cursor||r.items.some(t=>t.day>d.head.day||t.day<d.parallel_start||t.signal>t.day))throw Error()
      const label={buy:'买入',half:'减半',exit:'退出',review:'复核'}
      const status={watch:'观察',pending:'排队',superseded:'撤换',filled:'成交',deferred:'顺延',rejected:'未成',writeoff:'注销'}
      const page=(n,t)=>`<button class="link" data-sq-book="${key}" data-sq-cursor="${n}">${t}</button>`
      const num=x=>Number.isFinite(x)?weeklyUI.num(x,2):'—'
      dest.innerHTML=`<div class="row wrap mt"><b>${sqTrials[key]} · 共 ${r.total} 条</b><div class="flex">${cursor?page(cursor-20,'上一页'):''}${r.total>cursor+20?page(cursor+20,'下一页'):''}</div></div>`+
        (r.total?weeklyUI.table(['股票','确认日','记录日','动作','依据','成交价','费用'],r.items.map(t=>`<tr><td class="left">${esc(t.name||t.symbol)}</td><td>${esc(t.signal)}</td><td>${esc(t.day)}</td><td>${label[t.action]||'—'} · ${status[t.status]||'—'}</td><td>${esc(wdVReasons[t.reason]||'待核')}</td><td>${num(t.price)}</td><td>${num(t.fee)}</td></tr>`).join('')):'')
    }catch{if(dest.isConnected&&id===generation)dest.textContent='模拟记录已变化或暂时不可用，请刷新。'}
  }
}
function sqExplain(x){
  const label={held:'当时已有持仓',filled:'下一交易日成交',pending:'已排队，等待开盘',rejected:'开盘未成',
    market:'当时大盘条件未放行',paused:'模拟账户回撤触发暂停',over:'涨幅超过原上限',criteria:'未通过当周'+(x.trial?'试仓':'趋势')+'条件',
    full:'当时已经满仓',rank:'前面的候选占满可用名额',budget:'未能满足现金、流动性或整手条件'}
  const start=(label[x.reason]||'待核对')+(x.reason==='rejected'?' · '+(wdVReasons[x.problem]||'成交条件未满足'):'')
  const place=x.rank?'，候选第 '+x.rank+' 位':''
  const buy=x.bought?'。模拟买入 '+x.bought:''
  const sold=x.sold?'，退出 '+x.sold+'。退出后第 13 周周收较卖出价 '+(x.after==null?'待补':weeklyUI.pct(x.after,1)):''
  return x.slots+' 席　'+start+place+buy+sold+'。'
}
async function sqReview(el,ctx,day,origin){
  const symbol=el.dataset.sqReview
  try{
    const d=await ctx.api.extensionRequest('research.weekly-desk','validation/review?'+new URLSearchParams({symbol,origin,as_of:day}),{quiet:true,timeoutMs:120000})
    if(!el.isConnected)return
    if(!d.ready||d.day!==day||d.origin!==origin||d.symbol!==symbol||d.rows.length!==2||d.rows.some((a,i)=>a.slots!==i+2||a.bought>day||a.sold>day))throw Error()
    el.innerHTML=d.rows.map(a=>'<p>'+esc(sqExplain(a))+'</p>').join('')
  }catch{if(el.isConnected)el.textContent='缺少同日模拟记录，可在策略对照中重建历史。'}
}

function sqDifferences(d){
  if(!d.differences?.length)return ''
  const labels={extra:'试验新增',absent:'仅基线参与',changed:'两组都参与'}
  return `<details class="mt"><summary>哪些机会多赚了，哪些少赚了？</summary>
    <small>同股同信号日逐笔对照基线，差额包含费用与未平仓浮盈亏。缺席可能来自名额、资金或后续路径变化。</small>
    ${d.differences.map(g=>`<details class="mt"><summary>${sqTrials[g.variant]}　新增 ${g.rows.filter(x=>x.kind==='extra').length} 笔，缺席 ${g.rows.filter(x=>x.kind==='absent').length} 笔</summary>
      ${g.rows.length?weeklyUI.table(['股票','信号周','参与差别','盈亏差额（元）'],g.rows.map(x=>`<tr><td class="left">${esc(x.name||x.symbol)}</td><td>${esc(x.signal)}</td><td>${labels[x.kind]}</td><td>${weeklyUI.num(x.diff,2)}</td></tr>`).join('')):'<small>没有产生差异的交易。</small>'}</details>`).join('')}</details>`
}
