// One account at a time. Never persist holdings or send orders from this view.
function mountHoldings(el, ctx, tools) {
  const demo = !!(ctx.demo || tools.demo)
  el.innerHTML = `
    <style>
      .wd-book {container-type:inline-size; font-variant-numeric:tabular-nums; overflow-wrap:anywhere}
      .wd-book a {color:var(--brand); text-underline-offset:3px}
      .wd-book .card {margin:12px 0}
      .wd-book .metrics {margin:10px 0}
      .wd-book .metrics div {min-width:0}
      .wd-book .metrics b {display:block}
      .wd-book .metrics small {font-size:12px}
      .wd-line {display:grid; grid-template-columns:1.4fr 1fr 1fr 1.25fr; gap:10px; align-items:center;
        text-align:right; padding:11px 0; border-top:1px solid var(--line)}
      .wd-line button {padding:0; border:none; text-align:left; justify-self:start; width:auto}
      .wd-line button:disabled {cursor:default; opacity:1}
      .wd-line > div {min-width:0}
      .wd-strip {height:6px; background:var(--line); border-radius:5px; margin:6px 0 0; overflow:hidden}
      .wd-strip i {display:block; height:100%; background:var(--brand)}
      .wd-book .row {border:none; padding:4px 0}
      .wd-book .wd-sector {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px 24px}
      @container(max-width:680px){
        .wd-line {grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:8px}
        .wd-line > :nth-child(odd) {text-align:left}
        .wd-book .wd-sector {grid-template-columns:1fr}
        .wd-book .metrics {grid-template-columns:repeat(2,minmax(0,1fr))}
        .wd-book .metrics b {font-size:16px}
      }
    </style>
    <section class="wd-book">
      <div class="head">
        <div class="bar"><label>来源 <select data-book><option value="">持仓提醒 · 登记批次</option></select></label>
          <button data-reload>刷新</button>${demo ? '<span class="tag hot">虚构持仓示例</span>' : '<a href="/lots">持仓提醒 ↗</a><a href="/paper">模拟盘 ↗</a>'}
        </div>
        <small>只读复盘 · 不会下单</small>
      </div>
      <small role="status" data-status></small>
      <div data-review></div>
    </section>`
  const $ = selector => el.querySelector(selector)
  const book = $('[data-book]')
  const review = $('[data-review]')
  const status = $('[data-status]')
  const positive = x => Number.isFinite(x) && x > 0
  const amount = x => Number.isFinite(x) ? x.toLocaleString('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2}) : '—'
  const share = x => Number.isFinite(x) ? (100*x).toFixed(1)+'%' : '—'
  const sum = rows => rows.reduce((v,r)=>v+r.value, 0)
  const metric = (label, value, note) => `<div><small>${label}</small><b>${value}</b><small>${note}</small></div>`
  const preview = ctx.ui?.openStockPreview
  let generation = 0, disposed = false, shock = 10

  function present(snapshot, payload, paper) {
    const data = paper ? payload.holdings ?? [] : payload.lots
    const market = new Map(snapshot.stocks.map(s=>[s.symbol,s]))
    const combined = new Map()
    let later=0, empty=0, undated=0
    for (const item of data) {
      if (!paper && item.buy_date && item.buy_date > snapshot.day) {later++; continue}
      if (!item.symbol || !positive(item.qty)) {empty++; continue}
      if (!paper && !item.buy_date) undated++
      const symbol=item.symbol.trim().toUpperCase()
      const row=combined.get(symbol) || {symbol,qty:0,cost:0,value:0,count:0}
      const quote=paper && item.asset_type && item.asset_type!=='stock' ? undefined : market.get(symbol)
      const unit=paper ? item.avg_cost : item.cost_price
      row.qty+=item.qty
      row.cost=positive(unit) ? row.cost+item.qty*unit : NaN
      // Ledger costs are raw. Adjusted closes are only compared with adjusted MAs.
      row.value+=paper ? (positive(item.market_value) ? item.market_value : NaN)
                       : (positive(quote?.raw_close) ? item.qty*quote.raw_close : NaN)
      row.count++
      row.quote=quote
      combined.set(symbol,row)
    }

    const rows=[...combined.values()]
    for (const r of rows) {
      const q=r.quote
      r.name=q?.name || r.symbol
      r.sector=q?.l1_name
      r.known=positive(q?.close) && positive(q.m10) && positive(q.m30)
      r.gap=r.known ? q.close/q.m10-1 : NaN
      r.risk=r.known && (q.close<q.m30 || q.close<q.m10 || !!q.danger)
      r.label=!r.known ? '周线缺失' : q.close<q.m30 ? '跌破三十周线' :
        q.danger ? '加速后转弱' : q.close<q.m10 ? '跌破十周线' : '两线之上或持平'
    }
    rows.sort((a,b)=>Number(b.risk)-Number(a.risk) || (b.value||0)-(a.value||0))
    const priced=rows.filter(r=>positive(r.value))
    const weak=priced.filter(r=>r.risk)
    const sectors=new Map()
    for (const r of priced) if (r.sector) sectors.set(r.sector,(sectors.get(r.sector)||0)+r.value)
    const groups=[...sectors].sort((a,b)=>b[1]-a[1])
    const total=paper ? payload.total : sum(priced)
    const weight=v=>positive(total) ? v/total : NaN
    const warnings=[]
    if (later) warnings.push(`晚于周线日的 ${later} 笔已排除`)
    if (undated) warnings.push(`${undated} 笔未填买入日，按现有登记计算`)
    if (empty) warnings.push(`${empty} 笔代码或数量无效，已排除`)
    if (priced.length<rows.length) warnings.push(`${rows.length-priced.length} 只缺市值，未计入汇总`)
    if (priced.some(r=>!r.sector)) warnings.push(`${share(weight(sum(priced.filter(r=>!r.sector))))} 未匹配一级行业`)
    if (priced.some(r=>!r.known)) warnings.push(`${share(weight(sum(priced.filter(r=>!r.known))))} 缺少周线，未归入转弱组`)
    if (!rows.length) {
      review.innerHTML=`<div class="card">${paper?'该账户暂无持仓。':'暂无有效批次。可在持仓提醒中登记股票、数量和成本。'}<small>${warnings.join(' · ')}</small></div>`
      return
    }
    const basis=paper?'账户总资产':'已定价持仓'
    const note=paper ? `当前模拟盘${payload.estimating?'盘中估值':'估值'}，权重包含现金。行情缺失时宿主可能按成本计价。仅技术状态采用周线日期。`
                     : '按登记股数和当周未复权收盘价估算，不含现金。请在持仓提醒中核对卖出、分红和送转后的数量与成本。'
    const weakValue=sum(weak)
    const weakLabel=priced.some(r=>r.known)?share(weight(weakValue)):'—'
    const max=priced.reduce((v,r)=>Math.max(v,r.value),0)
    review.innerHTML=`
      <div class="card">
        <h3>${snapshot.day ? '周线截至 '+esc(snapshot.day)+' · '+esc(snapshot.source) : '周线暂不可用，仅显示模拟盘估值'}</h3>
        <div class="metrics">
          ${metric(basis+' / 元',amount(paper||priced.length?total:NaN),paper?'现金 '+amount(payload.cash):'已定价 '+priced.length+' / '+rows.length+' 只')}
          ${metric('最大单股权重',share(weight(max)),esc(priced.find(r=>r.value===max)?.name || '—'))}
          ${metric('最大行业权重',share(weight(groups[0]?.[1])),esc(groups[0]?.[0] || '—'))}
          ${metric('已识别转弱权重',weakLabel,weak.length+' 只可估值')}
        </div>
        <small>${note}</small>
        ${warnings.length?'<p class="note">'+warnings.join(' · ')+'</p>':''}
        ${groups.length ? `<div class="wd-sector">${groups.slice(0,4).map(([name,v])=>`
          <div><div class="row"><span>${esc(name)}</span><b>${share(weight(v))}</b></div>
          <div class="wd-strip"><i style="width:${positive(total)?Math.min(weight(v)*100,100):0}%"></i></div></div>`).join('')}</div>` : ''}
        <div class="bar note"><label>若转弱持仓同时再跌 <select data-shock aria-label="转弱持仓跌幅">
          ${[5,10,20].map(x=>`<option value="${x}" ${x===shock?'selected':''}>${x}%</option>`).join('')}
        </select></label><b data-impact></b></div>
        <small>转弱指周收低于十周线或三十周线，或出现加速后转弱。每只只计一次，其他资产价格不变。情景估算不代表预测。</small>
      </div>
      <div class="card">
        <div class="head"><h3>持仓逐只核对 · 转弱优先</h3><select data-scope aria-label="持仓范围">
          <option value="all">全部持仓</option><option value="risk">仅看转弱</option><option value="unknown">数据不完整</option>
        </select></div>
        <div data-lines></div>
        <small>浮盈按当前市值与持有成本之差计算，批次成本按股数加权。距十周线用同一复权口径计算。</small>
      </div>`
    const impact=()=>{
      const loss=weakValue*shock/100
      $('[data-impact]').textContent=weak.length ? `估计减少 ${amount(loss)} 元，约占${basis} ${share(weight(loss))}` : '暂无可估值的转弱持仓'
    }
    $('[data-shock]').onchange=e=>{shock=Number(e.target.value);impact()}
    impact()
    const list=()=>{
      const scope=$('[data-scope]').value
      const selected=rows.filter(r=>scope==='all'||(scope==='risk'?r.risk:!r.known||!positive(r.value)||!r.sector))
      const navList=selected.map(({symbol,name})=>({symbol,name}))
      $('[data-lines]').innerHTML=selected.map((r,i)=>`
        <div class="wd-line">
          <button data-holding="${esc(r.symbol)}" data-i="${i}" ${preview?'':'disabled'}>
            <b>${esc(r.name)} ${preview?'↗':''}</b>
            <small>${esc(r.symbol)} · ${esc(r.sector||'行业未知')}</small>
          </button>
          <div><b>${share(weight(r.value))}</b><small>市值 ${amount(r.value)} 元</small></div>
          <div>浮盈 ${pct(r.value/r.cost-1)}<small>${r.count>1?r.count+' 批 · ':''}均价 ${money(r.cost/r.qty)}</small></div>
          <div><span class="tag ${r.risk?'risk':r.known?'up':'soft'}">${r.label}</span><small>距十周线 ${pct(r.gap)}</small></div>
        </div>`).join('')||'<p>没有符合条件的持仓。</p>'
      $('[data-lines]').onclick=e=>{
        const target=e.target.closest('[data-holding]')
        if (target && preview) ctx.ui.openStockPreview({...navList[Number(target.dataset.i)],navList})
      }
    }
    $('[data-scope]').onchange=list
    list()
  }

  async function load() {
    const id=book.value
    const ticket=++generation
    status.textContent='正在读取持仓与周线…'
    review.replaceChildren()
    try {
      const weekly=Promise.resolve().then(()=>tools.getSnapshot()).catch(()=>null)
      const [snapshot,payload]=await Promise.all([weekly,id ? ctx.api.paperOverview(id) : ctx.api.lotsList()])
      if (disposed || ticket!==generation) return
      if (id && payload.account_id && payload.account_id!==id) throw new Error('Account mismatch')
      if (id && payload.initialized===false) {
        status.textContent='模拟账户尚未初始化，请先在模拟盘检查。'
        return
      }
      if (!snapshot && !id) {
        status.textContent='周线暂不可用，无法核对批次日期和估值。可刷新重试，或切换至模拟盘。'
        return
      }
      present(snapshot||{stocks:[]},payload,!!id)
      status.textContent=''
    } catch {
      if (disposed || ticket!==generation) return
      review.replaceChildren()
      status.textContent='无法读取所选持仓或周线，请核对账户权限、行情和行业归档，或切换来源。'
    }
  }
  async function refresh() {
    const id=book.value
    const ticket=++generation
    book.disabled=true
    status.textContent='读取账户列表…'
    let accounts
    try {accounts=(await ctx.api.paperAccounts()).accounts} catch {accounts=null}
    if (disposed || ticket!==generation) return
    book.disabled=false
    book.options.length=1
    for (const a of accounts||[]) book.add(new Option('模拟盘 · '+(a.name||a.id),a.id))
    book.value=id
    if (id && book.value!==id) {
      review.replaceChildren()
      book.selectedIndex=-1
      status.textContent='该账户不可用，请重新选择持仓来源。'
      return
    }
    await load()
    if (!disposed && generation===ticket+1 && !accounts) status.textContent+=' 模拟盘账户列表不可用。'
  }
  $('[data-reload]').onclick=refresh
  book.onchange=load
  refresh()
  return ()=>{disposed=true; generation++;el.replaceChildren()}
}
