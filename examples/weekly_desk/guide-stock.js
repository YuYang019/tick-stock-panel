// Keep the original position rule ahead of the independent ten-week shape.
function dgPositionFlag(h,r){
  if(!h)return null
  const broken=r&&vwBroken({r,exit:{price:h.line}})
  const name=h.weeks>0?vwLineName(h):'个人退出线'
  const pending=h.pending||h.action==='待核对'||!r
  const trim=h.action==='减仓'
  if(!pending&&!trim&&!broken&&h.action!=='退出'&&!h.weak)return null
  const title=pending?'持仓待核对':trim?'先复核减仓条件':broken||h.action==='退出'?'先复核退出条件':'先复核持仓风险'
  const reason=pending?h.reason||'请补齐仓位与退出条件':
    broken?(h.cycle?'周期仓':'趋势仓')+'周收跌破'+name:h.reason||h.label||title
  return {title,reason}
}
function dgPathHead(ui,s,k,d,topic){
  const {num}=weeklyUI
  const view=vwReading(ui,s,k)
  const hard=view.h&&vwBroken(view)&&!['减仓','待核对'].includes(view.h.action)
  const [label,why,tone]=view.decision
  const message=hard?(view.h.cycle?'周期仓':'趋势仓')+'已跌破退出线':label
  const line=view.exit?.price>0?`${vwLineName(view.exit)} ${num(view.exit.price)} 元`:''
  const limit=!view.h&&view.over?'涨幅超限':null
  const policy=view.policy.paused&&!view.h?view.policy.label:null
  const details=[...new Set([line,policy,limit,why].filter(Boolean))].join(' · ')
  const fallback=`量价仅用于研究，${topic==='hold'?'已有持仓先看退出条件。':'不改变原有准入条件。'}`
  return `<div class="dg-rule"><span>${view.h?'持仓规则':'现行条件'}</span>
    <b class="${hard||tone==='amber'||limit||policy?'amber':''}">${esc(message)}</b><small>${esc(details||fallback)}</small></div>
    <small>周收 ${num(d.close??view.r.close)} 元 · 前复权 · ${esc(d.day)}${!ui.canFollow?' · 历史回看不读取当前持仓':''}</small>`
}
function dgEntry(d,s,ui){
  const {num,ret}=weeklyUI,e=d.entry,a=e?.anchor
  const rules=dgPathHead(ui,s,d.symbol,d,'entry')
  if(!d.ready)return rules+dgBlank(d.reason)
  const anchor=a?`<div class="dg-keyline">
    <div><small>起点 · ${a.day}</small><b>${num(a.close)} 元</b></div>
    <div><small>当前较起点</small><b>${ret(a.change)}</b></div>
    <div><small>从起点后高位回落</small><b>${ret(a.drawdown)}</b></div></div>
    ${a.drawdown<0&&a.change>0?'<p class="dg-point">虽然出现回撤，当前收盘仍高于突破起点。</p>':''}`:''
  return rules+dgHero('这只股票走到哪一步了？',e.stage,e.next)+anchor+
    dgSection('四种参与方式','同一起点 · 只核对形态')+
    `<div class="dg-routes">
     ${e.methods.map((m,i)=>`<div class="dg-route">
       <div class="dg-num">${i+1}</div>
       <div><div class="dg-flex"><b>${esc(m.label)}</b>${dgPill(m.state,m.state.includes('失守')?'warn':'')}
        ${m.day?'<small>'+esc(m.day)+'</small>':''}</div>
       <p>${esc(m.detail)}</p></div>
       <div class="dg-price">${m.level>0?'<small>当次参考</small><b>'+num(m.level)+' 元</b>':''}</div></div>`).join('')}
    </div>
    <details><summary>为什么和榜单里的突破不完全一样？</summary><p>${esc(e.summary)} 这张表关注单只股票的价格阶段。起点要求周收高于此前 13 周高点，且之前 8 周未发生同类突破。正式趋势名单另有同周强度、价格与账户等限制。形态出现不能代替成交。</p></details>
    <div class="dg-foot">${dgLink('data-dg-tab="similar"','过去类似的股票后来怎样？',weeklyUI.ic('next',14))}
    ${dgLink('data-dg-tab="hold"','如果已经持有',weeklyUI.ic('next',14))}
    ${dgLink('data-dg-tab="watch"','看本周全市场形态',weeklyUI.ic('next',14))}</div>`
}
function dgImpact(weight,move,remain){
  if(![weight,move,remain].every(v=>Number.isFinite(v)&&v>=0&&v<=1))return null
  const full=weight*move
  return {full,retained:full*remain,difference:full*(1-remain)}
}
function dgRiskWidget(el,s,ui,k){
  const account=ui.canFollow&&ui.summary?.rules===ui.rules?ui.summary.risk:null
  const record=account&&!account.partial&&account.items?.find(r=>r.symbol===k)
  const weight=record?.weight
  const actual=weight>0&&weight<=1
  const {pct}=weeklyUI
  el.innerHTML=`<div class="dg-flex dg-spaced">
      <label>原仓占账户 <select data-dg-weight class="select">
        ${actual?`<option value="${weight}">已核对 · ${pct(weight,1,false)}</option>`:''}
        ${[.1,.2,.3,.5].map(n=>`<option value="${n}" ${!actual&&n===.2?'selected':''}>假设 ${pct(n,0,false)}</option>`).join('')}</select></label>
      <label>保留原仓 <select data-dg-remain class="select"><option value="0.3333333333333333">三分之一</option><option value="0.5" selected>一半</option><option value="0.6666666666666666">三分之二</option></select></label>
      <label>再涨或跌 <select data-dg-move class="select"><option value="0.1">10%</option><option value="0.2" selected>20%</option><option value="0.3">30%</option></select></label>
    </div><div data-dg-impact></div>`
  function draw(){
    const [w,r,m]=Array.from(el.querySelectorAll('select'),n=>Number(n.value))
    const {full,retained,difference}=dgImpact(w,m,r)
    el.querySelector('[data-dg-impact]').innerHTML=`<p class="dg-point">如果股价再跌 ${pct(m,0,false)}，这笔持仓对账户的损失从 ${pct(full,2,false)} 降到 ${pct(retained,2,false)}。如果反而上涨相同幅度，账户也会少赚 ${dgPoints(difference).replace('+','')}。</p>`
  }
  el.onchange=draw;draw()
}
function dgHold(d,s,ui){
  const rules=dgPathHead(ui,s,d.symbol,d,'hold')
  if(!d.ready)return rules+dgBlank(d.reason)
  const k=d.symbol,h=d.hold,p=d.peers,v=vwReading(ui,s,k)
  const flag=dgPositionFlag(v.h,v.r)
  const supports=h.support.slice(),risks=h.risks.slice()
  if(v.policy.paused)risks.unshift('大盘暂停新增和追加')
  if(flag)risks.unshift(flag.reason)
  const block=(title,items,kind)=>`<div class="dg-checklist ${kind}"><b>${title}</b><ul>
     ${items.length?items.map(x=>`<li>${esc(x)}</li>`).join(''):'<li class="quiet">暂无足够证据</li>'}</ul></div>`
  const own=v.h&&v.exit?.price>0
  return rules+
    (flag?dgHero('按已知持仓规则复核',flag.title,flag.reason+'。下方十周线只描述走势。','dg-alert'):
     dgHero(d.drawdown<0?'这次回落，哪些证据变了？':'持有的依据还在吗？',h.stage,h.summary,risks.length?'dg-alert':''))+
    `<div class="dg-pair">${block('仍有支持',supports,'')}${block('需要警惕',risks,'dg-warn')}</div>
    <div class="dg-next"><b>${flag?'先核对持仓':'下次复核'}</b>　${esc(flag?'先核对原仓位与退出条件，再看价格变化。':h.next)}</div>
    <div class="dg-keyline">
      <div><small>距近 13 周收盘高点</small><b>${weeklyUI.ret(d.drawdown)}</b></div>
      <div><small>近四周相对同行</small><b>${p.excess4==null?'待补':dgPoints(p.excess4,1)}</b></div>
      <div><small>同行上涨</small><b>${p.n&&p.up!=null?p.up+' / '+p.n+' 家':'待补'}</b></div>
    </div>
    <p class="dg-hint">${esc(p.name||'细分行业待补')} · 同行统计扣除本股。负值表示跑输同行中位数。</p>
    <div data-dg-industry-now></div>
    ${dgSection('假如分成核心仓和机动仓','观察试算')}
    <div class="dg-pair dg-split">
      <div><small>核心仓 · 较慢</small><b>${esc(h.core||'资料待补')}</b></div>
      <div><small>机动仓 · 较快</small><b>${esc(h.tactical||'资料待补')}</b></div>
    </div>
    <p>两条线只作比较。${own?'已核对持仓仍按上面的个人退出线复核。':'实际退出按交易规则和持仓类型核实。'}</p>
    <div class="dg-stress" data-dg-stress></div>
    <small>只算这笔仓位对账户的影响。假设已按现价调好仓，其余资金不动，未计税费、跳空和无法成交。参数不保存。</small>
    <div class="dg-foot">${dgLink('data-dg-tab="thesis"','经营判断还成立吗？',weeklyUI.ic('next',14))}
      ${dgLink('data-dg-tab="similar"','查相似回撤',weeklyUI.ic('next',14))}</div>`
}
function dgIndustryLine(r,group){
  const row=r?.rows?.find(x=>x.name===group)
  if(!row)return '<p class="dg-hint">二级行业资料不足，暂时只核对个股。</p>'
  return `<div class="dg-industry-line"><div class="dg-flex dg-spaced"><b>${esc(row.name)} · ${esc(row.caution?'热后收窄':row.stage)}</b>
    ${dgLink('data-dg-industry="'+esc(row.name)+'"','查看行业证据',weeklyUI.ic('next',13))}</div>
    <p>${esc(row.reason)}${row.leaders?' 原前排 '+row.broken+'/'+row.leaders+' 家失守。':''}</p></div>`
}

function dgCaseBody(data,step){
  const c=data.cases||[],n=Math.min(Math.max(0,step),data.horizon)
  if(!c.length)return dgBlank('没有可核对的完整价格路径。')
  const path=c.map(x=>x.path.slice(0,n+1).map(q=>(1+q.gain)*100))
  const rows=c.map((x,i)=>{
    const at=x.path[n]
    const max=Math.max(...path[i])
    return `<div class="dg-case"><b><i class="dg-swatch-${i}"></i>${esc(x.name||x.symbol)} <small>${esc(x.symbol)}</small></b>
      <small>${esc(x.day)} → ${esc(at.day)}</small><span>较起点 ${weeklyUI.ret(at.gain,1)}</span><span>距高点 ${weeklyUI.ret(path[i].at(-1)/max-1,1)}</span></div>`
  }).join('')
  return `<div class="dg-example">${rows}${dgGraph(path,data.horizon+1,n)}<div class="dg-ax"><span>起点</span><span>第 ${data.horizon} 周</span></div></div>`
}
function dgSimilar(dest,d){
  const {ret}=weeklyUI,x=d.sample,y=d.baseline
  const intro=`<div class="dg-tags">${d.tags.map((t,i)=>dgPill(i?t:'大盘 · '+t)).join('')}</div>`
  if(!d.ready){
    dest.innerHTML=intro+dgHero('当前能找到多少相似样本？',d.headline,d.note)+
      (x?.total?`<p>相似的有效路径 ${x.n} 条，对照 ${y.n} 条。${x.weeks} 个起始周。</p>`:'<p>可以先看参与路径和持有复核，不从少量样本推算比例。</p>')
    return
  }
  const rate=(key,name)=>`<div class="dg-grid3"><span>${name}</span><div><b>${dgSign(x[key])}</b>${dgMeter(x[key])}</div><div><b>${dgSign(y[key])}</b>${dgMeter(y[key],'muted')}</div></div>`
  const change=x.median-y.median
  dest.innerHTML=dgHero('相似处境，13 周后如何？',
      `一半样本的涨跌在 ${weeklyUI.pct(x.p25)} 至 ${weeklyUI.pct(x.p75)} 之间`,
      `涨跌中位数 ${weeklyUI.pct(x.median,2)}，比对照${change>=0?'高':'低'} ${weeklyUI.num(Math.abs(change)*100,2)} 个百分点。仅作历史对照，不能据此预测本次涨跌。`)+intro+
    dgSection('相似组和同周对照','按起始周等权')+
    `<div class="dg-matrix">
      <div class="dg-grid3 dg-cols"><span>13 周后</span><span>相似 ${x.n} 次</span><span>对照 ${y.n} 次</span></div>
      ${rate('up_rate','上涨占比')+rate('big_up_rate','涨至少三成')+rate('big_down_rate','跌至少两成')}
      <div class="dg-grid3"><span>涨跌中位数</span><b>${ret(x.median,2)}</b><b>${ret(y.median,2)}</b></div>
      <div class="dg-grid3"><span>途中最大回撤中位数</span><b>${ret(x.drawdown,2)}</b><b>${ret(y.drawdown,2)}</b></div></div>
    <p class="dg-hint">起点 ${d.start} 至 ${d.end} · 相似组 ${x.symbols} 只股票、${x.weeks} 个起始周，可取 ${x.periods} 段互不重叠的窗口。仅比较走完 13 周的样本。</p>
    <details><summary>怎么匹配？样本会重复吗？</summary><p>${esc(d.method)} ${esc(d.note)}</p>
      <p>相似组和对照组分别有 ${x.missing}、${y.missing} 条缺价或无法配对。上涨包含涨幅至少三成的样本。回撤使用每周收盘，无法覆盖周中最低价。</p></details>
    ${dgSection('放在一起看，哪一周开始不同？','同起点 100 · 路径示例')}
    <div data-dg-cases></div>
    <div class="dg-scrub"><time data-dg-offset>第 13 周</time><input type="range" aria-label="案例回放周数" min="0" max="${d.horizon}" value="${d.horizon}" step="1"></div>
    <small>按最终涨跌两侧取代表样本，演示后续路径，不是事前盲测。两条线可对应不同日期。</small>`
  const slider=dest.querySelector('input[type=range]')
  slider.oninput=()=>{
    const n=Number(slider.value)
    dest.querySelector('[data-dg-offset]').textContent=n?'第 '+n+' 周':'起点'
    dest.querySelector('[data-dg-cases]').innerHTML=dgCaseBody(d,n)
  }
  slider.oninput()
}
