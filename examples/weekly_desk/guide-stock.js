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
function dgIndustryLine(r,group){
  const row=r?.rows?.find(x=>x.name===group)
  if(!row)return '<p class="dg-hint">二级行业资料不足，暂时只核对个股。</p>'
  return `<div class="dg-industry-line"><div class="dg-flex dg-spaced"><b>${esc(row.name)} · ${esc(row.caution?'热后收窄':row.stage)}</b>
    ${dgLink('data-dg-industry="'+esc(row.name)+'"','查看行业证据',weeklyUI.ic('next',13))}</div>
    <p>${esc(row.reason)}${row.leaders?' 原前排 '+row.broken+'/'+row.leaders+' 家失守。':''}</p></div>`
}

// Use the same account rules as the full viewer even if optional path data is missing.
function dgPathHead(ui,s,k){
  const view=vwReading(ui,s,k)
  const [label,why,tone]=view.decision
  const rule=dgPositionFlag(view.h,view.r)
  const line=view.exit?.price>0?`${vwLineName(view.exit)} ${weeklyUI.num(view.exit.price)} 元`:''
  const limit=!view.h&&view.over&&!why?.includes('13 周涨幅')?'涨幅超限':''
  const details=[...new Set([line,limit,rule?.reason||why].filter(Boolean))].join(' · ')
  return `<div class="dg-rule"><span>${view.h?'持仓规则':'现行条件'}</span>
    <b class="${rule||tone==='amber'||limit?'amber':''}">${esc(rule?.title||label)}</b>
    <small>${esc(details)}</small></div>
    <small>周收 ${weeklyUI.num(view.r.close)} 元 · 前复权${ui.canFollow?'':' · 历史回看不读取当前持仓'}</small>`
}

// The same breakout path is available from the list and the native stock page.
function dgEntry(d,s,ui,inline=false){
  const {num,ret}=weeklyUI,e=d.entry,a=e?.anchor
  const rules=inline?'':dgPathHead(ui,s,d.symbol)
  if(!d.ready)return rules+dgBlank(d.reason)
  const anchor=a?`<div class="dg-keyline">
    <div><small>起点 · ${esc(a.day)}</small><b>${num(a.close)} 元</b></div>
    <div><small>当前较起点</small><b>${ret(a.change)}</b></div>
    <div><small>从高位回落</small><b>${ret(a.drawdown)}</b></div></div>
    ${a.drawdown<0&&a.change>0?'<p>已有回撤，周收仍高于突破起点。</p>':''}`:''
  const events=e.methods.map((m,i)=>`<div class="dg-route">
    <div class="dg-num">${i+1}</div>
    <div><div class="dg-flex"><b>${esc(m.label)}</b>${dgPill(m.state,m.state.includes('失守')?'warn':'')}
    ${m.day?'<small>'+esc(m.day)+'</small>':''}</div><p>${esc(m.detail)}</p></div>
    <div class="dg-price">${m.level>0?'<small>当次参考</small><b>'+num(m.level)+' 元</b>':''}</div></div>`).join('')
  const detail=`<div class="dg-routes">${events}</div>
    <p class="dg-hint">首破要求周收高于此前 13 周高点，前八周无同类突破。趋势名单另需核对相对强度、价格和账户限制。</p>`
  return rules+(inline?`<b>${esc(e.stage)}</b><p>${esc(e.next)}</p>`:dgHero('突破后发生了什么？',e.stage,e.next))+anchor+
    `<details ${!inline&&a?'open':''}><summary>看首破、整理和回踩经过</summary>${detail}</details>`
}
function dgHold(d,s,ui){
  const k=d.symbol,h=d.hold,p=d.peers,v=vwReading(ui,s,k)
  if(!d.ready)return dgPathHead(ui,s,k)+dgBlank(d.reason)
  const {num}=weeklyUI
  const flag=dgPositionFlag(v.h,v.r),[label,reason,tone]=v.decision
  const line=v.exit?.price>0?v.exit:null
  const holding=line?(line.id==='cycle'?'周期仓':'趋势仓')+'退出线 '+num(line.price)+' 元（'+vwLineName(line)+'）':''
  const clue=holding||flag?.reason||
    (d.ma10>0?'十周线 '+num(d.ma10)+' 元，周收'+(d.close>=d.ma10?'高出 ':'低于 ')+dgSign(Math.abs(d.close/d.ma10-1)):'十周线待补')
  const warning=flag||h.risks.length||tone==='amber'
  const scope='周收 '+num(d.close)+' 元 · 前复权'+(ui.canFollow?'':' · 历史回看')
  const next=flag?'先按持仓规则复核，日线反弹不改变周收结论。':h.next
  const rule=v.h?v.policy.paused?'大盘暂停新增和追加':'':[
    reason||label,v.over&&!reason?.includes('13 周涨幅')?'13 周涨幅超限':''
  ].filter(Boolean).join(' · ')
  const block=(title,items,kind)=>items.length?`<div class="dg-checklist ${kind}"><b>${title}</b><ul>
     ${items.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:''
  const supports=h.support.filter(t=>t!=='周收守住十周线'||line&&line.weeks!==10)
  const risks=h.risks.filter(t=>t!=='周收低于十周线'||line&&line.weeks!==10)
  const pair=supports.length&&risks.length?'dg-pair':''
  return `<section class="dg-hero dg-current ${warning?'dg-alert':''}"><span>${esc(scope)}</span>
     <h2>${esc(flag?.title||h.stage)}</h2>
     <div class="dg-rule ${flag?'dg-warn':''}"><b>${esc(clue)}</b></div>
     ${rule?'<p>'+esc(rule)+'</p>':''}
     <div class="dg-next">${esc(next)}</div>
    </section>
    <div class="${pair}">${block('仍有支持',supports,'')}${block('需要警惕',risks,'dg-warn')}</div>
    <div data-dg-industry-now></div>
    <details><summary>与近期高点和同行比较</summary>
      <div class="dg-keyline">
       <div><small>距 13 周最高周收</small><b>${weeklyUI.ret(d.drawdown)}</b></div>
       <div><small>近四周相对同行</small><b>${p.excess4==null?'待补':dgPoints(p.excess4,1)}</b></div>
       <div><small>同行上涨</small><b>${p.n&&p.up!=null?p.up+' / '+p.n+' 家':'待补'}</b></div>
      </div>
      <p class="dg-hint">${esc(p.name||'细分行业待补')} · 同行统计扣除本股。</p>
    </details>`
}
