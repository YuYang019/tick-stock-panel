function dgFeedback(d,s,ui){
  if(!d.ready)return dgBlank(d.headline||'不足以对照已完成的突破批次。')
  const {ret}=weeklyUI
  const x=d.recent,y=d.previous
  const rates=(q,key)=>q?.n?`<b>${dgSign(q[key+'_rate'])}</b><small>${q[key]} / ${q.n} 次</small>${dgMeter(q[key+'_rate'],key==='failed'?'risk':'')}`:'待补'
  const row=(label,key)=>`<div class="dg-grid3"><span>${label}</span><div>${rates(x,key)}</div><div>${rates(y,key)}</div></div>`
  const base=wdMarketPolicy(s.market.state,ui.rules)
  const gap=x.missing+(y?.missing||0)
  const caption=a=>a?.weeks?`${a.start.slice(5)} 至 ${a.end.slice(5)}`:'样本不足'
  return dgHero('最近做突破，隔周表现如何？',d.headline,
    x.n?`近 ${x.weeks} 批有 ${x.n} 次可比，${x.up} 次继续涨，${x.held} 次守住原突破位。${x.held>x.up?'守住不等于继续涨。':''}`:d.note)+
    `<div class="dg-rule"><span>当前规则</span><b class="${base.paused||base.trial?'amber':''}">${esc(base.label)}</b>
      <small>只看历史反馈，不改变开仓条件</small></div>`+
    dgSection('突破后一周','按信号周分组 · 不含本周新信号')+
    `<div class="dg-matrix">
      <div class="dg-grid3 dg-cols"><span>观察结果</span>
        <div>近四周<small>${caption(x)}</small></div><div>此前四周<small>${caption(y)}</small></div></div>
      ${row('继续上涨','up')}${row('守住突破位','held')}${row('跌回突破位下','failed')}
      <div class="dg-grid3"><span>涨跌中位数</span><b>${ret(x.median,2)}</b><b>${ret(y.median,2)}</b></div></div>
      <p class="dg-hint">${gap?'另有 '+gap+' 次缺价，不计入比例。':''}${d.comparable?'':'两段样本量或覆盖不足，不比较强弱。'}${esc(d.note)}</p>
      ${dgSection('每一批后来怎样了','信号周 → 下一周')}
      <div class="dg-matrix">
      <div class="dg-grid4 dg-cols"><span>日期</span><span>守住 / 可比</span><span>继续涨</span><span>涨跌中位</span></div>
      ${d.batches.map(p=>`<div class="dg-grid4"><span>${p.day.slice(5)} → ${p.end.slice(5)}</span>
        <span>${p.held} / ${p.n}${p.missing?' · 缺 '+p.missing:''}</span><span>${dgSign(p.up_rate)}</span><span>${ret(p.median,2)}</span></div>`).join('')}</div>
      <details><summary>突破、守住和上涨有什么区别？</summary><p>${esc(d.method)} “继续涨”指次周收盘高于信号周收盘。暂停周也会统计价格变化，不是账户盈亏。</p></details>
      <div class="dg-foot">${dgLink('data-dg-tab="rotation"','看看哪些行业在扩散',weeklyUI.ic('next',14))}</div>`
}

// The groups deliberately overlap. An industry can be hot and still expand.
function dgSectorSets(rows){
  const all=rows.slice().sort((a,b)=>b.delta-a.delta||a.name.localeCompare(b.name,'zh-CN'))
  return {growing:all.filter(r=>r.stage==='扩散'&&!r.caution),
    caution:all.filter(r=>r.caution).sort((a,b)=>a.width-a.old_width-(b.width-b.old_width)),
    relay:all.filter(r=>r.relay),mature:all.filter(r=>r.high_risk),
    crowded:all.filter(r=>r.crowded).sort((a,b)=>b.heat-a.heat),
    fading:all.filter(r=>r.stage==='收缩').reverse(),all}
}
function dgDeltaBar(v,max){
  const a=Math.abs(v)/max*48
  return `<span class="dg-axis"><i style="width:${a}%;left:${v<0?50-a:50}%;background:var(--${v>0?'blue':'dim'})"></i></span>`
}
function dgSectorDetail(r,s,ui){
  const {ret,num}=weeklyUI
  const hot=r.crowded==null?'历史待补':r.crowded?'居历史前一成':'未到前一成'
  const cell=(label,v,more)=>`<div><small>${label}</small><b>${v}</b><small>${more}</small></div>`
  const visible=r.symbols.filter(x=>s.stocks[x.symbol]&&(ui.original||typeof pdVisible!=='function'||pdVisible(ui,s,x.symbol)))
  const stocks=visible.map(x=>dgLink('data-dg-open="'+x.symbol+'"',x.name)).join('')
  const flow=r.flow
  return `<div class="dg-sector" data-dg-detail>
    <div class="dg-flex dg-spaced"><h3>${esc(r.name)}　${dgPill(r.line)} ${r.caution?dgPill('热后收窄','warn'):''}</h3>
      <small>${r.valid} / ${r.total} 家可比</small></div>
    <p class="dg-point">${esc(r.reason)}</p>
    ${sqIndustry(r,s,ui)}
    <div class="dg-facts">
      ${cell('成交占全市场',num(r.old_share*100,2)+'% → '+num(r.share*100,2)+'%',dgPoints(r.delta))}
      ${cell('日均成交额',ret(r.amount_change,1),'近四周相对前四周')}
      ${cell('站上十周线',dgSign(r.old_width)+' → '+dgSign(r.width),'同一批可比成员')}
      ${cell('处在 13 周高位',r.old_peak+' → '+r.peak+' 家','最高周收，含持平')}
      ${cell('原前排跌破十周线',r.leaders?r.broken+' / '+r.leaders+' 家':'待补','四周前固定 '+r.leaders_total+' 家')}
      ${cell('成交热度',hot,r.old_heat>=.90?'四周前居前一成':r.heat!=null?'与自身过去 '+r.heat_weeks+' 周比':'不推定是否拥挤')}
    </div>
    <p>成交前三家占行业 ${dgSign(r.concentration)}，行业近四周涨跌中位数相对全市场 ${dgPoints(r.relative,1)}。</p>
    <p class="dg-counter"><b>换个角度</b>　${esc(r.counter)}</p><p><b>下次看</b>　${esc(r.next_check)}</p>
    ${flow?`<p>资金流旁证 · ${esc(flow.day)} 净额为正 ${flow.positive}/${flow.valid} 家，覆盖 ${flow.valid}/${flow.total} 家。无法识别资金主体。</p>`:''}
    ${stocks?`<div class="dg-flex dg-stocklinks"><small>看行业前排</small>${stocks}</div>`:r.symbols.length?'<small>前排受研究偏好过滤，行业统计保留全样本。</small>':''}
  </div>`
}
function dgRotation(dest,d,v,s,ui){
  if(!d.covered||!d.rows?.length){dest.innerHTML=dgBlank(d.reason||'需要时点行业、成交额和完整行情，暂不能比较。');return}
  const groups=dgSectorSets(d.rows)
  const tabs={growing:'扩散',relay:'新接力',mature:'高位收窄',caution:'热后收窄',crowded:'成交偏热',fading:'收缩',all:'全部'}
  const units=groups.growing.filter(x=>x.line==='未入主线').length
  const overall=d.liquidity==='收缩'?'全市场成交和参与面同时收缩。':''
  const max=Math.max(.000001,...d.rows.map(x=>Math.abs(x.delta)))
  const top=(label,ranked)=>{
    const links=ranked.filter(r=>ui.original||!ui.preferences||typeof pdVisible!=='function'||
      r.symbols.some(a=>pdVisible(ui,s,a.symbol))).slice(0,2)
    return '<div><small>'+label+'</small>'+links.map(x=>dgLink('data-dg-locate="'+esc(x.name)+'"',x.name)).join('')+'</div>'
  }
  const advances=top('份额上升',groups.all.filter(x=>x.delta>1e-12))
  const declines=top('份额回落',groups.all.filter(x=>x.delta< -1e-12).reverse())
  v.section=v.section||(v.name?'all':groups.growing.length?'growing':groups.caution.length?'caution':'all')
  v.page=v.page||0
  if(v.name&&!v.filter&&!v.opened){
    const i=groups.all.findIndex(x=>x.name===v.name)
    if(i>=0)v.page=Math.floor(i/7)
    v.opened=true
  }
  dest.innerHTML=dgHero('哪些行业在升温，哪里开始掉队？',
    `${groups.growing.length} 个行业扩散，${groups.caution.length} 个热后收窄`,
    overall+`全市场日均成交额 ${weeklyUI.pct(d.market_change)}，站上十周线的比例 ${dgSign(d.market_old_width)} → ${dgSign(d.market_width)}。${units?'扩散中有 '+units+' 个尚未进入主线。':''}`)+
    `<p class="dg-hint">近四周与前四周相比 · 截至 ${d.day}，可核 ${d.covered}/${d.total} 个二级行业。成交占比变化不能证明同一笔资金的去向。</p>
    <div class="dg-flows">${advances}${declines}</div>
    <div class="dg-flex dg-spaced dg-filter">
      <input type="search" class="field" data-dg-find placeholder="搜索行业或前排股票" aria-label="搜索行业或前排股票" value="${esc(v.filter||'')}" maxlength="52">
      <label class="dg-check"><input type="checkbox" data-dg-new ${v.onlyNew?'checked':''}> 只看未入主线</label></div>
    <div data-dg-list></div>
    <details><summary>怎样判断扩散、拥挤和退潮？</summary>
      <p>近四周与此前四周（截至 ${d.previous_end}）相比。行业成交占比提高、至少三周高于基准、日均额增加，且多数同行上涨、多数站上十周线、涨跌中位数跑赢市场，才算扩散。份额回落且上涨未过半算收缩。</p>
      <p>至少两家新成员接力，线上比例提升至少 15 个百分点且行业跑赢市场，列入新接力。近 26 周上涨至少 25% 且跑赢基准，线上比例下降至少 15 个百分点，并伴随新高减少、原前排至少两家失守或相对市场不占优，列入高位收窄。它不要求成交偏热。</p>
      <p>逐周用成交占比除以流通市值占比，取最近四周平均，与此前最多 52 个四周窗口比较。进入自身历史前一成，提示成交偏热。当前或四周前偏热，站上十周线的比例下降至少 15 个百分点，还要有新高减少、原前排至少两家失守或相对市场不占优，才列入热后收窄。这是复核提醒，不能断定见顶。</p>
      <p>同一行业可在多个标签下出现，一只股票每周只归一个二级行业。缺热度历史不当作低风险。${esc(d.reason||'')}${esc(d.hub?.note||'')}</p></details>`
  const list=dest.querySelector('[data-dg-list]'),input=dest.querySelector('[data-dg-find]')
  const key=x=>x.code||x.name
  function paint(){
    const term=(v.filter||'').trim().toLowerCase()
    const fits=x=>(!v.onlyNew||x.line==='未入主线')&&(!term||[x.name,x.code,...x.symbols.flatMap(v=>[v.symbol,v.name])].join(' ').toLowerCase().includes(term))
    const rows=groups[v.section].filter(fits),pages=Math.ceil(rows.length/7)
    const label=Object.keys(tabs).map(k=>`<button data-dg-filter="${k}" aria-pressed="${k===v.section}">${tabs[k]} <b>${groups[k].filter(fits).length}</b></button>`).join('')
    v.page=Math.min(v.page,Math.max(0,pages-1))
    const shown=rows.slice(7*v.page,7*v.page+7)
    const selected=shown.find(x=>x.name===v.name)||shown[0]
    const row=x=>`<button class="dg-row-sector" data-dg-sector="${esc(key(x))}" aria-pressed="${x===selected}">
      <b>${esc(x.name)}<small>${esc(x.line)}</small></b>
      <span class="dg-delta">${dgDeltaBar(x.delta,max)}<b>${x.delta>0?'+':''}${weeklyUI.num(x.delta*100,2)}</b></span>
      <span>${x.up} / ${x.valid}</span>
      <span>${dgPill(x.caution?'需复核':x.stage,x.caution?'warn':'')}</span></button>`
    const notice=v.name&&!d.rows.some(x=>x.name===v.name)?'<p class="amber">所选行业可比资料不足，以下为其他可比行业。</p>':''
    list.innerHTML=`<div class="dg-switch" role="group" aria-label="行业筛选">${label}</div>${notice}
      ${rows.length?`<div class="dg-matrix">
      <div class="dg-row-sector dg-cols"><span>行业</span><span>份额变化 · 百分点</span><span>上涨家数</span><span>状态</span></div>
      ${shown.map(row).join('')}</div>
      ${pages>1?`<div class="dg-flex dg-pager"><button data-dg-page="-1" ${v.page?'':'disabled'}>上一页</button><small>${v.page+1} / ${pages} 页</small><button data-dg-page="1" ${v.page+1<pages?'':'disabled'}>下一页</button></div>`:''}
      ${dgSectorDetail(selected,s,ui)}`:dgBlank('这个范围没有匹配的行业。可在“全部”中搜索，或取消筛选。')}
      <p class="dg-hint">${esc(d.hub?.note||'仅使用量价资料。')}</p>`
  }
  input.oninput=()=>{v.filter=input.value;v.section='all';v.name='';v.page=0;paint()}
  for(const button of dest.querySelectorAll('[data-dg-locate]'))button.onclick=()=>{
    v.onlyNew=false
    dest.querySelector('[data-dg-new]').checked=false
    input.value=button.dataset.dgLocate
    input.oninput()
  }
  dest.querySelector('[data-dg-new]').onchange=e=>{v.onlyNew=e.target.checked;v.name='';v.page=0;paint()}
  list.onclick=e=>{
    const el=e.target.closest('button')
    if(!el)return
    const {dgFilter:f,dgSector:g,dgPage:n}=el.dataset
    if(f){v.section=f;v.page=0;v.name=''}
    else if(g)v.name=d.rows.find(x=>key(x)===g)?.name
    else if(n){v.page+=+n;v.name=''}
    else return
    paint()
    const next=list.querySelector(g?'[data-dg-sector][aria-pressed=true]':f?'[data-dg-filter][aria-pressed=true]':'[data-dg-page]:not([disabled])')
    next?.focus({preventScroll:true})
    if(g)list.querySelector('[data-dg-detail]')?.scrollIntoView({block:'nearest'})
  }
  paint()
}
