function sqAlert(z){
  if(!z)return ''
  if(z.status==='broken')return '周收跌破原分歧下沿'
  if(z.status==='relief')return '周收站回原分歧上沿之上'
  if(z.status==='cancel')return '分歧跟踪中断'
  if(z.repeat)return '四周内多次冲高未站稳'
  return z.status==='open'?'高位冲高未站稳':''
}
function sqJourney(z){
  if(!z)return ''
  const {num}=weeklyUI
  const note={open:'仍在区间内。后续看周收能否站上原上沿，或跌破原下沿。',broken:'原低点失守，先核对退出条件。',relief:'本次分歧缓解，仍需核对持仓规则。',expired:'四周已满，本次跟踪结束。',cancel:'资料不全，停止本次区间判断。'}
  const name=sqAlert(z)||'分歧观察到期'
  const steps=z.timeline.map((t,i)=>`<div><small>${esc(t.day.slice(5))}</small>
    <b>${t.close==null?'待补':num(t.close)}</b><small>${!i?'首次分歧':t.close==null?'中断':t.close<z.low?'跌破下沿':t.close>z.high?'收复上沿':t.failed?'再冲未稳':'区间内'}</small></div>`)
  return `<section class="sq-range" data-sq-range>
    <div class="dg-flex dg-spaced"><b class="${z.status==='broken'||z.repeat?'amber':''}">${name}</b>
      <small>首次分歧 ${esc(z.day)} · 固定区间 ${num(z.low)} 至 ${num(z.high)} 元</small></div>
    <div class="sq-timeline">${steps.join('')}</div>
    <p>${note[z.status]}</p><details><summary>为什么固定这两个价位？</summary><p>最高价较此前 26 周最低周收上涨至少五成，盘中越过此前四周高点，周收却未站稳。记录当周高低点，后续四周不重画。含本周的四周内至少两次冲高未稳才提醒反复。量价无法证明谁在卖出。</p></details></section>`
}
function sqResponse(x,ui,tab){
  if(!x.ready)return dgBlank(x.reason)
  const v=x.response,p=x.previous,t=x.tracked.at(-1),a=x.retention
  const high=rdLimit(ui,{r13:x.gain})===true
  const focus=x.first?'本周首次突破':x.pre?'接近前高，尚未突破':high?'涨幅超限 · '+(sqStages[x.phase]||'形态待核'):'走势与同行'
  const repair=z=>z?.drops?z.repaired+' / '+z.drops+' 次':'样本不足'
  const prior=p?sqStrength(p)+' → '+sqStrength(v):sqStrength(v)
  const note=t?`<p>${t.day} · ${sqSources[t.source]}　${sqOutcomes[t.status]}${t.confirmed?'（'+t.confirmed+'）':''}</p>`:''
  const compare=a?`<p>从 ${a.day} 首破起，${a.retained<0?'周收已低于起点':a.retained===0?'周收回到起点':'仍保留期间最高涨幅的 '+dgSign(a.retained)}。当前相对起点 ${weeklyUI.ret(a.gain,1)}。</p>`:''
  return `${tab==='hold'?sqJourney(x.dispute):''}
    <section class="sq-summary">
      <div class="dg-flex dg-spaced"><b>${tab==='hold'?'回落后能修复吗？':focus}</b>
        <small>${tab==='hold'?'跌后三天内收回 · '+repair(x.repair):'此前 13 周高点 '+(x.barrier?weeklyUI.num(x.barrier)+' 元':'待补')}</small></div>
      ${tab==='hold'?compare:note}
      <div class="dg-flex sq-labels">${dgPill(sqStrength(v))}${dgPill(sqImpact(v),v.thin?'warn':'')}
        ${tab==='entry'&&high?dgPill('涨幅超限 · 只观察','warn'):''}</div>
      <details><summary>看量价变化与依据</summary>
        <p>四周前至今　${prior}。${p?sqImpact(p)+' → '+sqImpact(v)+'。':''}</p>
        <p>近 20 个交易日，同行上涨时跑赢 ${v.won_up} / ${v.up} 天，下跌时跑赢 ${v.won_down} / ${v.down} 天。用上一周的二级行业，剔除自身，至少十家。两类各满五天，且都过半才算涨跌都强。</p>
        <p>日均成交额不低于前 20 日，且每单位成交额对应的涨幅中位数大于跌幅，才写上行更容易。缩量且上下波动都变得更容易，单独提示。涨跌样本各需五天。</p>
        <p>前后两个 20 日，跌后三个交易日内收回原价　${repair(x.prior_repair)} → ${repair(x.repair)}。只看已满三天的下跌。${tab==='hold'?'保留涨幅按近 13 周最近一次首破后的最高周收计算。':''}</p>
        ${tab==='hold'?note:compare}
      </details>
    </section>`
}
function sqIndustry(r,s,ui){
  if(!r.weeks?.length)return ''
  const g=r.roles
  const split=g?.known&&g.front.n===3&&g.front.yes===3&&g.others.n>=5&&g.others.yes*2<g.others.n
  const headline=split?'原前三仍稳，但多数普通成员已在线下':r.high_risk?'前期涨幅较大，跟涨面已收窄':r.relay?'有新成员接力':r.narrow?'站稳十周线的成员减少':'近四周变化'
  const links=xs=>xs.filter(x=>s.stocks[x]&&s.insights?.rows?.[x]&&pdVisible(ui,s,x)).slice(0,6)
    .map(x=>dgLink('data-dg-open="'+esc(x)+'"',s.stocks[x].name||x)).join('　')
  const block=(label,x,what)=>`<div><small>${label}</small><b>${x.n?x.yes+' / '+x.n+' 家':'暂无样本'}</b><small>${what}</small></div>`
  return `<section class="sq-industry" data-sq-industry><b>${headline}</b>
    <div class="sq-timeline">${r.weeks.map(x=>`<div><small>${esc(x.day.slice(5))}</small><b>${esc(x.stage||'待补')}</b><small>线上 ${dgSign(x.width)}</small></div>`).join('')}</div>
    ${g?.known?`<div class="dg-keyline">${block('四周前的前排',g.front,'守住十周线')+block('新突破',g.new,'站稳且上涨')+block('其他成员',g.others,'守住十周线')}</div>
      <p>原前排　${links(g.original.map(x=>x.symbol))||'暂无可看标的'}</p>
       <p>新接力　${links(g.added)||'暂无可看标的'}</p>
       <details><summary>如何区分这三组？</summary><small>四周前，取站上十周线且近 13 周涨幅为正的前三家，固定 ${g.old_count} 家。新突破指其他成员近四周首次突破，站稳十周线且四周上涨才计入接力。线上比例按各周口径计算。仅列出可看的部分个股。</small></details>`:
       '<small>同一批成员资料不足，暂不判断谁在接力。</small>'}
    </section>`
}
function sqReaction(x){
  if(!x)return '<p class="dg-hint">公告日、历史行情或同行资料不齐，无法核对披露后的表现。</p>'
  const label=r=>r.step<0?'披露前 20 日':'第 '+r.step+' 日'
  const row=r=>`<div class="dg-grid3"><b>${label(r)}<small>${esc(r.day||'')}</small></b><span>${r.state==='pending'?'未到期':r.state==='ok'?weeklyUI.ret(r.gain,1):'缺行情'}</span><span>${r.state==='pending'?'—':dgPoints(r.relative,1)}</span></div>`
  return dgSection('披露后，市场怎么反应？',x.published+' 公告 · '+x.period+' 截止')+
    `<div class="dg-matrix" data-sq-report><div class="dg-grid3 dg-cols"><span>交易日</span><span>个股涨跌</span><span>比同行多涨</span></div>
     ${[x.pre,...x.rows].map(row).join('')}</div><details><summary>比较范围与时间</summary>
     <p>取 ${esc(x.pool)} 的${esc(x.industry)}成员，不含自身，至少十家完整行情取中位数。公告前截至前一个交易日，公告后以 ${x.base} 收盘价为起点，首日严格晚于公告日。缺中间交易日不补算。价格反应不能证明业绩是否超预期。</p></details>`
}

function sqChanges(ui,s,result,held,add){
  const r=ui.dg?.peek('radar')
  if(!r?.ready||r.day!==s.day)return
  const merge=(k,label,reason,hint,group,action)=>{
    if(!s.stocks[k]||!s.insights?.rows?.[k])return
    const item=result.find(x=>x.k===k)
    if(!item){add(group,k,label,s.stocks[k].name||k,reason,hint,action);return}
    // Never replace a regular exit or detach another workflow's link.
    if(group==='held'&&item.group!=='held'){
      item.group=group;item.label=label
      item.next=hint+' · '+item.reason
      item.reason=reason;item.action=action
    }else item.next+=' · '+reason
    item.id+='|'+reason
    item.read=ui.fcRead?.has(item.id)
  }
  if(ui.canFollow){
    const followed=new Set([...held,...(ui.observed||[]),...(ui.dgBook?.latest(s.day)||[]).map(x=>x.symbol)])
    for(const k of followed){
      const z=r.risks[k]
      if(!z||z.status!=='broken'&&z.status!=='relief'&&!(z.repeat&&z.status==='open'))continue
      const title=z.status==='relief'?'分歧缓解':'持有复核'
      const hint=z.day.slice(5)+' 的分歧区间 '+weeklyUI.num(z.low)+' 至 '+weeklyUI.num(z.high)+' 元'
      merge(k,title,sqAlert(z),hint,held.has(k)&&z.status!=='relief'?'held':'watch','dg:hold:'+k)
    }
  }
  for(const x of r.tracked){
    if(x.confirmed!==s.day||!x.views.includes('pre')||held.has(x.symbol))continue
    const from=x.source==='rebuilt'?'重建观察':'当周观察'
    merge(x.symbol,'首破确认',x.day.slice(5)+' '+from+'后首破','第 '+x.age+' 周确认，先核对参与条件','auto','dg:entry:'+x.symbol)
  }
}
function sqAnnotate(service,symbol,slot,update){
  let stopped=false
  service.read('response',{symbol}).then(x=>{
    const z=x.dispute
    if(stopped||!slot.isConnected||!service.active()||!z||['cancel','expired'].includes(z.status))return
    const {num}=weeklyUI
    slot.hidden=false
    slot.innerHTML=`<button class="link" data-a="dg:hold:${symbol}">${esc(sqAlert(z)||'首次分歧')} · ${z.day.slice(5)} 区间 ${num(z.low)} 至 ${num(z.high)} 元</button>`
    update(z)
  }).catch(()=>{/* Optional evidence cannot remove the chart. */})
  return ()=>{stopped=true}
}
