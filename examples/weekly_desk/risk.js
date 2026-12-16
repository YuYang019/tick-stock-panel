// Keep the first follow-up independent of later recovery or a second loss.
function lineReview(bars,key) {
  const known=b=>Number.isFinite(b?.close)&&Number.isFinite(b?.[key])
  const below=b=>known(b)&&b.close<b[key]*(1-1e-12)
  const i=bars.findIndex(below)
  const first=bars[i], next=first?bars[i+1]:null, last=bars.at(-1)
  const outcome=!first?'none':!next?'pending':!known(next)?'unknown':below(next)?'twice':'back'
  const current=!known(last)?'unknown':below(last)?(below(bars.at(-2))?'twice':'below'):first?'back':'above'
  return {first,next,last,outcome,current,key}
}
function lineCard(r,title){
  const {first,next,last,outcome,current,key}=r
  const state={unknown:'数据不足',below:'本周线下',twice:'连续线下',back:'已收回',above:'线上或持平'}
  const status={none:'未见失守',pending:'等下一完整周',unknown:'次周缺数',twice:'次周仍在线下',back:'次周收回'}
  const evidence=b=>esc(b.day)+' · 周收 '+money(b.close)+' / 线 '+money(b[key])
  return `<div><small>${title} · ${last?evidence(last):'观察期内暂无完整周'}</small>
    <b style="font-size:15px">${state[current]}　${weeklyLineMove(last?.close,last?.[key])}</b>
    ${first?'<small>首次失守 '+evidence(first)+'</small>':''}
    <small>${!first && current==='unknown'?'无法核对':status[outcome]}${next?' '+evidence(next):''}</small></div>`
}
// The request contains public market identifiers only. Lot dates stay in this view.
function riskWindow(history, start) {
  const {sessions, weeks:bars, missing}=history
  const i=sessions.indexOf(start)
  if(i<0 || missing.includes(start))return {error:'该日没有有效收盘，请选取有行情的交易日。'}
  // A prior close can arm protection only if it was a completed market week.
  const prior=sessions[i-1]||start
  const after=bars.filter(b=>b.day>=start)
  const trend=lineReview(after,'ma10'), cycle=lineReview(after,'ma24')
  const weak=trend.first
  const confirmation=after.find((b,k)=>k>0 && b.confirmed)
  const hot=bars.find(b=>b.day>=prior && b.guard)
  const setup=after.find((b,k)=>b.setup && after.slice(Math.max(0,k-13),k).some(p=>p.confirmed))
  const trigger=hot?.guard.trigger
  const hit=trigger && (!confirmation||trigger<confirmation.day)
  const anchor=bars.findIndex(b=>b.day>=prior)
  const warm=anchor<26 || missing.some(d=>d>=(bars[anchor-26]?.day||prior))
  return {weak,confirmation,hot,setup,hit,warm,trend,cycle}
}
function mountRiskReview(el,ctx,{symbol,name,buyDate,weekDay,asOf,peakDrop=.2}) {
  let closed=false
  el.innerHTML='<small role="status">正在核对收盘路径…</small>'
  async function load(){
    const path='risk?symbol='+encodeURIComponent(symbol)+(asOf?'&as_of='+encodeURIComponent(asOf):'')+
      (peakDrop===.2?'':'&peak_drop='+encodeURIComponent(peakDrop))
    const h=await ctx.api.extensionRequest('research.weekly-desk',path,{timeoutMs:60000})
    if(closed)return
    if(h.symbol!==symbol||(weekDay&&h.week!==weekDay)||!h.sessions.length||(asOf&&h.last>asOf)){
      el.textContent='周线截面和价格路径不一致，请刷新后重试。'
      return
    }
    const from=h.weeks[26]?.day||h.sessions[0]
    const known=buyDate && buyDate>=from && buyDate<=h.last
    const value=known?buyDate:h.weeks.at(-26)?.day||from
    const lastWeek=h.weeks.at(-1)
    const phase=lastWeek?.day===h.week && weeklyPublicPhase(h.phase_v1,h.week,lastWeek?.close)
    el.innerHTML=`<div class="card" style="background:var(--wash);margin:6px 0 14px;overflow-wrap:anywhere">
      <div class="head"><h3>${esc(name||symbol)} · 查看退出条件</h3><label>观察起点 <input data-risk-date aria-label="观察起点" type="date" min="${esc(from)}" max="${esc(h.last)}" value="${esc(value)}"></label></div>
      <small>周线截至 ${esc(h.week)} · 日收截至 ${esc(h.last)} · 前复权，含起点前一交易日的周末加速信号</small>
      <div data-risk-body role="status"></div>
      ${phase?'<h3 style="margin-top:12px">最新完整周 · 公开形态</h3>'+phaseSummary(phase)+phaseDetail(phase):''}
      <details><summary>触发规则与限制</summary><small>加速要求周收创前 26 周新高，26 周涨幅至少 30%，4 周至少 25%，且复合周涨速高于此前 8 周。首次加速开启观察，之后创日收新高就上调峰值。日收回撤达到 ${Math.round(peakDrop*100)}% 时提示复核，同日确认破位时以周线为先。“破位后收复 · 观察”要求此前 13 周出现过连续两周低于十周线的确认，现收于十周线和上行的三十周线上，并超过前四周最高周收。公开形态不代表本人已卖出或回补。</small></details>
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
      const state=confirmation?'曾连续两周破十周线':hit?'回撤曾触发':weak?'曾跌破十周线':v.cycle.first?'曾跌破二十四周线':hot?'曾进入加速观察':!v.trend.last?'观察期内暂无完整周':'未见十周破位或加速'
      const point=(label,val,detail)=>`<div><small>${label}</small><b style="font-size:15px">${esc(val||'—')}</b><small>${esc(detail)}</small></div>`
      body.innerHTML=`<p><span class="tag ${confirmation||hit?'risk':weak||v.cycle.first||hot?'hot':'soft'}">${state}</span>　${note}</p>
        ${warm||!h.verified?'<small class="note">部分历史或交易日历不完整，以下仅列可核对的事件，空白不代表没有风险。</small>':''}
        <div class="metrics" style="grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))">
        ${lineCard(v.trend,'趋势 · 十周线')}
        ${lineCard(v.cycle,'周期反转 · 二十四周线')}
        </div>
        <small>从周收算到本周均线的涨跌幅。首次失守后核对紧接的一周，收平也计收回。收回不取消此前的风险记录。下列历史事件沿用十周线口径。</small>
        <div class="metrics">
        ${point('首次周收破十周线',weak?.day,weak?'周收 '+money(weak.close)+' / 线 '+money(weak.ma10):'观察期内')}
        ${point('首次连续两周线下',confirmation?.day,confirmation?'周收 '+money(confirmation.close)+' / 线 '+money(confirmation.ma10):'按每周各自均线')}
        ${point('首次加速',hot?.day,hot?(prior?'开启回撤观察':'在首次连续破位后'):'未确认加速')}
        ${point('先于连续破位的回撤提醒',hit?g.trigger:null,'按日收盘回撤 '+Math.round(peakDrop*100)+'%')}
        </div>
        ${g?`<small>假设继续持有，首次加速以来最高日收 ${money(g.peak)}（${esc(g.high)}），最新 ${money(h.price)}，距高点 ${g.drawdown==null?'—':pct(g.drawdown)}。</small>`:''}
        ${setup?`<p><span class="tag soft">破位后收复 · 观察</span>　${esc(setup.day)} 首次满足。仅记录公开形态，仍需复核此前的破位。</p>`:''}`
    }
    input.onchange=render
    render()
  }
  load().catch(()=>{if(!closed)el.textContent='风险路径暂不可用，请核对日线、交易日历和扩展版本。'})
  return ()=>{closed=true;el.replaceChildren()}
}
