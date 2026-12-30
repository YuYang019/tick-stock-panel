// A single reading list, with its provenance available on demand.
function wfLevel(s,row){
  const r=s.lines?.pulse?.stocks[row.symbol]
  if(row.focus?.name&&r?.level>0){
    if(r.average&&r.price!=null&&r.price<r.average)return '先看能否收回十周线 '+weeklyUI.num(r.average)+' 元'
    return (r.high?'守住 13 周前高 ':r.lost?'重新收回 13 周前高 ':'突破 13 周前高 ')+weeklyUI.num(r.level)+' 元'
  }
  return wdNextLevel(s,row.symbol)
}
function wfBanner(s,plan){
  const {btn}=weeklyUI,p=s.lines.pulse
  const name=k=>esc(s.stocks[k]?.name||k)
  const swap=plan.swap
  const status=s.linesError?'主线更新失败，保留上次名单':swap?`${esc(swap.day.slice(5))} 确认　<b>${name(swap.in)}</b> 替换 ${name(swap.out)}`:
    p.error?'盘后待补，保留周收名单':!plan.verified?'排重历史不足，保留可核对的原榜席位':
    p.follow?'截至 '+esc(p.follow.slice(5))+' · 周中未换位':'周收已定 · 周中最多换一只'
  return `<div class="row wrap wf-bar" data-wf-summary><span>${status}</span>${btn('wfInfo','入选与让位','','link')}</div>`
}
function wfExplain(ui,s,plan){
  const {num,btn}=weeklyUI,p=s.lines.pulse,swap=plan.swap
  const name=k=>esc(s.stocks[k]?.name||k)
  const old=wdLegacyPicks(ui,s),current=new Set(plan.rows.map(r=>r.symbol))
  const removed=old.filter(r=>!current.has(r.symbol))
  const roles=plan.fixed.reduce((all,r)=>{all[r.focus.role]=(all[r.focus.role]||0)+1;return all},{})
  const lanes=Object.entries(roles).map(([key,n])=>key+' '+n+' 只').join('　')
  const brief=swap?`<div class="hint mt"><b>${esc(swap.day)}　${name(swap.in)} 替换 ${name(swap.out)}</b>
    <p class="sm mt">${esc(swap.direction.bundle[swap.part].name)}跟涨扩散。收盘 ${num(swap.hit.price)} 元，超过周收时固定的 13 周前高 ${num(swap.hit.level)} 元，日均成交额为此前四周的 ${num(swap.hit.ratio)} 倍。本周不再自动换位。</p></div>`:
    '<p class="sm mt">周中只看已选方向。方向和原分组同步扩散、日均成交额放大且收盘突破前 13 周高点，才按原综合顺序替换末席一次。</p>'
  return `<div class="wf-info"><h3>${esc(p.day)} 周收 · ${p.saved?'方向已留存':'按历史行情重建'}</h3>
    <p class="sm mt">${lanes}。${plan.verified?'独立启动先排除前四周已进公开十只的股票。':'前四周未齐，不新增启动名额。'}综合与主线可以持续入选。</p>
    ${brief}
    <h3 class="gap">本周入选依据</h3>
    ${plan.rows.map(r=>{
      const f=r.focus,stock=s.stocks[r.symbol]
      const d=plan.directions.find(a=>a.index===f.index)
      const label=d?btn('pdOpen:'+pdLink(p,d.index,f.part,r.symbol),esc(f.name),'next','link'):esc(stock.l3_name||'行业待补')
      const limit=rdLimit(ui,stock)?' · 涨幅超限':''
      return `<div class="wf-pick"><div><b>${name(r.symbol)}</b> <small>${r.rank?'原榜 #'+r.rank:'综合榜外'}</small></div>
        <div>${esc(f.role)}${!swap&&f.flex?' · 机动':''}　${label}</div>
        <small>${esc(wfLevel(s,r))}${limit}</small></div>`
    }).join('')}
    <h3 class="gap">与原个人周选对照</h3>
    <p class="sm mt">${removed.length?'让位 · '+removed.map(r=>name(r.symbol)+'（#'+r.rank+'）').join('、'):'本周没有股票让位'}。保留在原榜和原跟踪记录中。</p>
    <details class="mt"><summary>方向和名额怎么选</summary>
      <p>每组至少两只可见领先股。按近四周有三周以上领先的家数排序，平局看四周涨幅中位数，重叠方向不重复占位。概念成分须与周收同日。</p>
      ${plan.directions.map(d=>`<p>${esc(d.name)} · ${d.count} 只持续领先，${d.g.stats.total} 只样本。</p>`).join('')}
      <p>先排除持仓和少看项。最多两个方向各取一只，综合取五只，独立启动最多三只。满十只时末席机动。每个三级行业最多三只。这里只调整阅读顺序，交易条件不变。</p></details></div>`
}
const wfStyle=`
.fc-home .wm-week-tools .wp-compare{min-height:34px}
.wf-bar{min-height:34px;display:flex;align-items:center;padding:6px var(--fc-pad);background:var(--tint);font-size:12px;gap:6px;color:var(--ink)}
.wf-bar b,.wf-pick .link{color:var(--blue)}
.wf-bar .link,.wf-pick .link{font-size:12px;white-space:normal}
.wf-info{line-height:1.65;overflow-wrap:anywhere}
.wf-info small{color:var(--mut)}
.wf-pick{display:grid;grid-template-columns:minmax(120px,1fr) minmax(0,1.6fr);gap:3px 10px;font-size:13px;border-bottom:var(--sep);padding:10px 0}
.wf-pick>small{grid-column:1/-1}
.fc-row[data-wf-role] .fc-name small{white-space:normal;line-height:1.4}
@container(max-width:610px){
 .fc-home .wm-card .recap-top:has(.wm-views) .lt-nav{width:auto}
 .fc-home .wm-card .recap-top:has(.wm-views) .wm-views{flex:1 1 auto}
 .wf-bar{font-size:12px;padding-inline:9px}
}
@media(max-width:540px){.wf-pick{grid-template-columns:1fr}}
`
