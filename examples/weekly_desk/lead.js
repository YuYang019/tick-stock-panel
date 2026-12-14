// Only completed weeks enter this observation queue. A missing board is not an empty list.
const leadModes={stocks:'个股交集',both:'行业交集',divergence:'行业背离',rotation:'行业轮动',strength:'行业强度对照'}
const turnoverText=x=>Number.isFinite(x)?(x>=1e8?(x/1e8).toFixed(2)+' 亿元':(x/1e4).toFixed(1)+' 万元'):'—'
const leadShare=x=>Number.isFinite(x)?(x*100).toFixed(3)+'%':'—'
const leadPoints=x=>Number.isFinite(x)?(x>0?'+':'')+(100*x).toFixed(2)+' 个百分点':'—'
function leadList(board,mode){
  if(mode==='stocks')return board.stocks?.items||[]
  if(mode==='strength')return board.strength
  return board.items.filter(x=>x.route===mode||x.route==='both').slice(0,3)
}
function leadTask(report,item,mode){
  const b=report.lead,stock=mode==='stocks'
  if(b.day!==report.day||(stock&&b.stocks.day!==b.day)||item.low2_day>=b.day||
    (item.low1_day&&item.low1_day>=item.low2_day))throw Error('观察日期冲突')
  return {
    schema:'weekly-desk.lead.v1',mode,
    ...pickFacts(report,'day available_at review_after revision price_basis source'),
    rule:stock?b.stocks.rule:b.rule,
    benchmark:stock?'中证全指 000985':'当周股票池归一价格中位数',
    observation:pickFacts(item,'name symbol industry code n close m10 m24 rps high gap avg_amount4 r13 prior_excess13 excess4 prior_share4 share4 low1_day low2_day price_change rs_change rs_divergence rotation'),
    definitions:'仅看周收未突破前四周最高周收的对象。背离用信号周之前相邻两段各六周的最低周收，两低点间隔至少两周，后低不高于前低且价格与基准之比抬升。轮动要求四周前行业十三周未跑赢市场、本期四周跑赢、四周平均成交额占比提升。收益和占比用小数，gap 为回到原前高所需涨幅，avg_amount4 为近四周周均成交额，单位元。',
    review:'四周内分别核查是否超过原前高和滚动前高，保留失败及缺失。检查十三周相对表现与下行。',
    questions:['仅用观察日或更早的公开资料，列出原始出处和发布日期。','找出最强反证，比较同涨幅或同前高距离的对象，区分市场反弹与独立走强。','成交占比不等于净买入。仅供研究，不下单。']
  }
}
function leadText(t){
  const x=t.observation
  return [
    `# 突破前观察 · ${x.name} ${x.symbol||x.code} · ${t.day}`,
    `${leadModes[t.mode]} · ${x.industry||t.source} · ${t.rule} · ${t.price_basis} · ${t.benchmark}`,
    `13 周涨幅 ${pct(x.r13)}，回到原前高需 ${pct(x.gap)}。`+(x.symbol?`周收 ${money(x.close)}，前高 ${money(x.high)}。近四周周均成交额 ${turnoverText(x.avg_amount4)}。`:''),
    `比较 ${x.low1_day||'—'} 和 ${x.low2_day||'—'}，低点变化 ${pct(x.price_change)}，相对强度变化 ${pct(x.rs_change)}。`,
    `四周前行业 13 周超额 ${leadPoints(x.prior_excess13)}，最近四周超额 ${leadPoints(x.excess4)}，行业成交占比 ${leadShare(x.prior_share4)} → ${leadShare(x.share4)}。`,
    t.definitions,t.review,...t.questions,`记录摘要 SHA-256　${t.revision}`
  ].join('\n')
}
function mountLead(el,ctx,report){
  const board=report.lead
  if(!board||board.day!==report.day){
    el.textContent='该截面缺少连续 13 周的行业观察，暂不列出名单。'
    return
  }
  const find=id=>el.querySelector('#'+id)
  let mode='stocks',selected=0,release,quarter=false
  function render(){
    release?.();release=null
    const list=leadList(board,mode), stock=mode==='stocks', x=list[selected]
    const s=board.stocks, old=quarter?board.quarter:board.review
    const previous=stock?old?.stocks?.items:old?.[mode]
    const n=stock?s?.counts.both:mode==='strength'?board.eligible:board.counts.both+(mode==='both'?0:board.counts[mode])
    const caption=stock?(s?`${s.counts.strength} 只未突破 · ${s.counts.divergence} 只背离 · ${s.counts.rotation} 只行业轮动 · 交集 ${n} 只，按 13 周涨幅取前十`:'中证全指或 14 周价格不完整，个股交集暂停。'):`${board.eligible} 个未突破行业 · ${mode==='strength'?'按 13 周涨幅':n+' 个符合，按四周超额'}取前三`
    const fact=(title,val,hint)=>`<div><small>${title}</small><b>${val}</b><small>${hint}</small></div>`
    const status=r=>r.crossed?esc(r.crossed):r.result==='miss'?'未突破':'缺数'
    el.innerHTML=`<div class="fields" style="margin:14px 0 8px">${Object.entries(leadModes).map(([k,v])=>`<button data-lead="${k}" class="${mode===k?'on':''}" aria-pressed="${mode===k}">${v}</button>`).join('')}</div>
      <small>${caption}。观察名单不触发交易。${report.archived?'':'本次没有写入本地存档。'}</small>
      <div class="body" style="margin:10px 0">
      <div style="max-height:290px;overflow:auto">${list.map((r,i)=>`<button data-pick="${i}" class="item ${selected===i?'on':''}" aria-pressed="${selected===i}">
      <b>${i+1}　${esc(r.name||r.symbol||r.code)}</b><span>${pct(r.r13)}</span>
      <small>${esc(stock?r.industry:r.n+' 只成分')}</small><small style="text-align:right">距前高 ${pct(r.gap)}</small></button>`).join('')}</div>
      <section class="card">${!x?(stock&&!s?'请核对 000985 的周末收盘。':'本周没有满足条件的对象，保留空名单。'):`
      <div class="heading"><b>${esc(x.name)}　${esc(x.symbol||x.code)} · ${esc(x.industry||'申万三级')}</b>
      <div class="fields"><button id="leadExport">交给金融 Agent</button>
      ${stock?'<button id="leadRisk">退出复核</button>':''}
      ${stock&&ctx.ui?.openStockPreview?'<button id="leadChart">当前行情 ↗</button>':''}</div></div>
      <div class="change-market compact-stats">
        ${fact('回到原前高还需',pct(x.gap),stock?'周收 '+money(x.close)+' / 高 '+money(x.high):'13 周涨幅 '+pct(x.r13))}
        ${fact('价格低点变化',pct(x.price_change),esc(x.low1_day||'—')+' → '+esc(x.low2_day||'—'))}
        ${fact('低点相对强度变化',pct(x.rs_change),stock?'相对中证全指':'相对市场中位路径')}
        ${fact('行业成交占比',leadShare(x.share4),'前四周 '+leadShare(x.prior_share4))}
      </div>
      <p class="terms">行业四周前的 13 周超额为 ${leadPoints(x.prior_excess13)}，最近四周超额为 ${leadPoints(x.excess4)}。</p>
      ${stock?`<p class="terms">近四周周均成交额 ${turnoverText(x.avg_amount4)}。开盘可成交数量仍需核实。</p>`:''}
      <small>${stock?'个股背离叠加行业轮动，行业本身可以已突破。按相似涨幅比较，未验证稳定的 13 周超额。':'匹配距前高相近的行业后，交集的突破优势不明确。'} 成交占比上升不能确认资金净流入。</small>
      <div id="leadPath"></div><div id="leadHandoff"></div>`}</section></div>
      <div class="heading"><div class="fields">
        <button data-history="4" class="${quarter?'':'on'}" aria-pressed="${!quarter}">四周突破</button>
        <button data-history="13" class="${quarter?'on':''}" aria-pressed="${quarter}">十三周结果</button>
        <b>原名单 · ${esc(old?.day||'—')}</b></div>
        <small>${quarter?'同期市场中位涨幅 '+pct(old?.market)+' · 最差周收相对起点，含起点':'分别检查首次超过原前高和滚动前高的日期'}</small></div>
      ${!previous?'<small>历史数据不足，暂不能复核。</small>':!previous.length?'<small>当周无匹配对象。</small>':`
      <div class="lead-result columns"><span>原名单</span>${quarter?'<span>期末涨幅</span><span>相对市场</span><span>最差周收</span>':'<span>原前高</span><span>滚动前高</span><span>四周变化</span>'}</div>
      <div style="max-height:185px;overflow:auto">${previous.map(r=>`<div class="lead-result"><b>${esc(r.name||r.symbol||r.code)}</b>${quarter?`<span>${pct(r.move)}</span><span>${pct(r.excess)}</span><span>${pct(r.worst)}</span>`:`<span>${r.fixed?esc(r.fixed):r.fixed_known?'未突破':'缺数'}</span><span>${status(r)}</span><span>${pct(r.move)}</span>`}</div>`).join('')}</div>`}
      <details><summary>筛选方法和复核限制</summary>
      <p>个股以中证全指为基准。行业价格用当周成分各自归一到观察周的周收中位数，和市场同口径比较。比较本周之前相邻两个六周区间的最低周收，间隔至少两周，后低不高于前低且相对强度抬升，记为背离。轮动要求四周前行业十三周未胜市场、近四周跑赢且成交占比四周均值升高。单条件包含交集。每周使用当时上市的非 ST 股票。</p>
      <p>复核按本地当前归档重建四周或十三周前的截面，固定当时成分，随后不换股。原前高固定，滚动前高每周更新。突破前出现缺数则不确认。相对市场为期末涨幅减去同期起始股票池涨幅中位数。变化从观察周收盘起算，未计交易费用。实际当时数据可能有修订。${esc(report.revision)}</p></details>`
    for(const b of el.querySelectorAll('[data-lead]'))b.onclick=()=>{mode=b.dataset.lead;selected=0;render()}
    for(const b of el.querySelectorAll('[data-pick]'))b.onclick=()=>{selected=+b.dataset.pick;render();el.querySelector('[data-pick="'+selected+'"]').focus({preventScroll:true});el.querySelector('[data-pick="'+selected+'"]').scrollIntoView({block:'nearest'})}
    for(const b of el.querySelectorAll('[data-history]'))b.onclick=()=>{
      quarter=b.dataset.history==='13';render()
      el.querySelector('[data-history="'+b.dataset.history+'"]').focus({preventScroll:true})
    }
    if(!x)return
    find('leadExport').onclick=()=>{
      const slot=find('leadHandoff')
      try{
        const t=leadTask(report,x,mode)
        showHandoff(slot,t,leadText(t),x.name,(x.symbol||x.code)+'-'+mode)
      }catch{slot.textContent='观察日期冲突，请重新扫描。'}
    }
    if(find('leadRisk'))find('leadRisk').onclick=()=>{
      if(release){release();release=null}
      else release=mountRiskReview(find('leadPath'),ctx,{symbol:x.symbol,name:x.name,weekDay:board.day,asOf:friday(board.day)})
    }
    if(find('leadChart'))find('leadChart').onclick=()=>ctx.ui.openStockPreview({symbol:x.symbol,name:x.name,navList:list.map(({symbol,name})=>({symbol,name}))})
  }
  render()
  return ()=>release?.()
}
