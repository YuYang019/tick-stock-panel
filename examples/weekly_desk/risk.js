// The request contains public market identifiers only. Lot dates stay in this view.
function riskWindow(history, start) {
  const {sessions, weeks:bars, missing}=history
  const i=sessions.indexOf(start)
  if(i<0 || missing.includes(start))return {error:'该日没有有效收盘，请选取有行情的交易日。'}
  // A prior close can arm protection only if it was a completed market week.
  const prior=sessions[i-1]||start
  const after=bars.filter(b=>b.day>=start)
  const weak=after.find(b=>b.below)
  const confirmation=after.find(b=>b.confirmed)
  const hot=bars.find(b=>b.day>=prior && b.guard)
  const setup=after.find((b,k)=>b.setup && after.slice(Math.max(0,k-13),k).some(p=>p.confirmed))
  const trigger=hot?.guard.trigger
  const hit=trigger && (!confirmation||trigger<confirmation.day)
  const anchor=bars.findIndex(b=>b.day>=prior)
  const warm=anchor<26 || missing.some(d=>d>=(bars[anchor-26]?.day||prior))
  return {weak,confirmation,hot,setup,hit,warm}
}
function mountRiskReview(el,ctx,{symbol,name,buyDate,weekDay,asOf}) {
  let closed=false
  el.innerHTML='<small role="status">正在核对收盘路径…</small>'
  async function load(){
    const path='risk?symbol='+encodeURIComponent(symbol)+(asOf?'&as_of='+encodeURIComponent(asOf):'')
    const h=await ctx.api.extensionRequest('research.weekly-desk',path,{timeoutMs:60000})
    if(closed)return
    if(h.symbol!==symbol||(weekDay&&h.week!==weekDay)||!h.sessions.length||(asOf&&h.last>asOf)){
      el.textContent='周线截面和价格路径不一致，请刷新后重试。'
      return
    }
    const from=h.weeks[26]?.day||h.sessions[0]
    const known=buyDate && buyDate>=from && buyDate<=h.last
    const value=known?buyDate:h.weeks.at(-26)?.day||from
    el.innerHTML=`<div class="card" style="background:var(--wash);margin:6px 0 14px;overflow-wrap:anywhere">
      <div class="head"><h3>${esc(name||symbol)} · 退出复核</h3><label>观察起点 <input data-risk-date aria-label="观察起点" type="date" min="${esc(from)}" max="${esc(h.last)}" value="${esc(value)}"></label></div>
      <small>周线截至 ${esc(h.week)} · 日收截至 ${esc(h.last)} · 前复权，含起点前一交易日的周末加速信号</small>
      <div data-risk-body role="status"></div>
      <details><summary>触发规则与限制</summary><small>加速要求周收创前 26 周新高，26 周涨幅至少 30%，4 周至少 25%，且复合周涨速高于此前 8 周。首次加速开启观察，之后创日收新高就上调峰值。日收回撤达到 20% 时提示复核，同日确认破位时以周线为先。重回观察需在此前 13 周出现过连续破位，现重新收于十周线和上行的三十周线上，并超过前四周最高周收。图形事件不代表实际成交，未核实是否卖出或回补。</small></details>
      </div>`
    const input=el.querySelector('[data-risk-date]')
    const body=el.querySelector('[data-risk-body]')
    function render(){
      const start=input.value
      if(!start||start<from||start>h.last){body.textContent='请选择 '+from+' 至 '+h.last+' 之间的交易日。';return}
      const v=riskWindow(h,start)
      if(v.error){body.textContent=v.error;return}
      const {hot,weak,confirmation,setup,hit,warm}=v
      const note=known && start===buyDate?'按最早登记批次复核':buyDate&&start===value&&!known?'批次日超出窗口，按近 26 周复核':'按所选日期复核，非持仓盈亏'
      const g=hot?.guard
      const prior=hot&&(!confirmation||hot.day<confirmation.day)
      const state=confirmation?'已连续两周破位':hit?'回撤已触发':weak?'曾跌破十周线':hot?'已进入加速观察':'未观察到破位或加速'
      const point=(label,val,detail)=>`<div><small>${label}</small><b style="font-size:15px">${esc(val||'—')}</b><small>${esc(detail)}</small></div>`
      body.innerHTML=`<p><span class="tag ${confirmation||hit?'risk':hot?'hot':'soft'}">${state}</span>　${note}</p>
        ${warm||!h.verified?'<small class="note">部分历史或交易日历不完整，以下仅列可核对的事件，空白不代表没有风险。</small>':''}
        <div class="metrics">
        ${point('首次周收破十周线',weak?.day,weak?'周收 '+money(weak.close)+' / 线 '+money(weak.ma10):'观察期内')}
        ${point('首次连续两周线下',confirmation?.day,confirmation?'周收 '+money(confirmation.close)+' / 线 '+money(confirmation.ma10):'按每周各自均线')}
        ${point('首次加速',hot?.day,hot?(prior?'开启回撤观察':'在首次连续破位后'):'未确认加速')}
        ${point('先于连续破位的回撤提醒',hit?g.trigger:null,'按日收盘回撤 20%')}
        </div>
        ${g?`<small>假设继续持有，首次加速以来最高日收 ${money(g.peak)}（${esc(g.high)}），最新 ${money(h.price)}，距高点 ${g.drawdown==null?'—':pct(g.drawdown)}。</small>`:''}
        ${setup?`<p><span class="tag up">重回观察</span>　${esc(setup.day)} 首次满足，需独立复核。</p>`:''}`
    }
    input.onchange=render
    render()
  }
  load().catch(()=>{if(!closed)el.textContent='风险路径暂不可用，请核对日线、交易日历和扩展版本。'})
  return ()=>{closed=true;el.replaceChildren()}
}
