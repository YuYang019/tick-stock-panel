function pdChart(p,g){
  const m=g.stats,points=g.trail.slice()
  if(p.follow)points.push([p.follow,m.live,m.priced])
  const ratio=(name,n,d)=>`<div class="pd-ratio"><span>${name}</span><i><u style="width:${d?100*n/d:0}%"></u></i><b>${d?n+' / '+d:'待补'}</b></div>`
  return `<div class="pd-charts">
    <section><div class="row wrap"><h3>站上十周线的家数</h3><small>${p.follow?'末列按上周均线':'完整交易周'}</small></div>
      <div class="pd-bars">${points.map(([d,x,n])=>`<div title="${x} / ${n}"><b>${n?x:'—'}</b><i><u style="height:${n?100*x/n:0}%"></u></i><small>${esc(d.slice(5).replace('-','/'))}</small></div>`).join('')}</div></section>
    <section><div class="row wrap"><h3>${p.follow?'盘后变化':'周收观察'}</h3><small>${esc(p.day.slice(5))}${p.follow?' 至 '+esc(p.follow.slice(5)):''}</small></div>
    ${p.follow?ratio('上涨',m.up,m.valid)+ratio('成交额放大',m.active,m.volumes)+ratio('突破前高',m.high,m.comparable):
      `<p>近四周涨跌中位数　${weeklyUI.ret(g.gain)}</p><small>${p.error?'盘后行情不完整，暂用周收。':'下个交易日收盘后再看放量和突破。'}</small>`}</section></div>`
}

function pdChartRow(ui,s,g,k){
  const p=s.lines.pulse,r=p.stocks[k],stock=s.stocks[k],{num,ret,ic}=weeklyUI
  const missing=!Number.isFinite(r.price)
  const mark=missing?'资料待补':r.lost?'跌回前高下方':r.high?'突破前高':
    r.average&&r.price<r.average?'十周线下':r.level&&r.price>=r.level*.95?'接近前高':r.average?'十周线上':'资料待补'
  const y=r.series||[],top=Math.max(...y),low=Math.min(...y)
  const pts=y.map((n,i)=>(i*4)+','+(28-26*(n-low)/Math.max(.0001,top-low)).toFixed(2)).join(' ')
  const spark=pts?`<svg viewBox="-1 0 102 30" role="img" aria-label="26 周收盘走势"><polyline points="${pts}"/></svg>`:'—'
  return `<button type="button" class="pd-row" data-a="pdStock:${k}"><span><b>${esc(stock.name||k)}</b><small>${k.slice(0,6)}</small></span>
    <span class="pd-mini">${spark}</span><span>${missing?'—':num(r.price)}</span><span>${missing?'—':ret(p.follow?r.change:r.gain)}</span>
    <span class="${r.lost?'amber':r.high?'blue':''}">${mark}</span>${ic('next',13)}</button>`
}
function pdStocks(ui,s,g){
  const p=s.lines.pulse
  const keys=pdKeys(ui,s,g)
  const heading=`<div class="pd-row pd-head"><span>股票</span><span class="pd-mini">26 周走势</span><span>收盘价</span><span>${p.follow?'周中涨跌':'四周涨跌'}</span><span>当前变化</span></div>`
  return heading+(keys.map(k=>pdChartRow(ui,s,g,k)).join('')||'<p class="empty">没有匹配的股票</p>')
}
function pdPanel(ui,s){
  const {list,selected,part,g}=pdSelected(ui,s),p=s.lines.pulse
  if(!g)return '<p class="empty">暂无符合偏好的方向</p>'+weeklyUI.btn('pdArchive','原批轨迹','history','link')
  const {btn,tag}=weeklyUI,leaders=pdLeads(ui,s,g)
  const m=g.stats,n=g.keys.filter(k=>pdVisible(ui,s,k)).length
  const head=a=>`<button data-a="pdGroup:${a.index}" aria-pressed="${selected.index===a.index}"><span><b>${esc(a.name)}</b>${tag(a.g.stage,a.g.weak||a.g.stage==='分化'?'amber':'blue')}</span>
    <small>${a.g.weak?'反弹复核 · ':''}${p.follow?pdCounts(a.g):a.g.stats.total+' 只样本'}</small></button>`
  const title=g.kind==='交集'?selected.name:g.name
  const sub=selected.bundle.length===1?'':`<div class="pd-tabs flex wrap">${selected.bundle.map((v,i)=>`<button data-a="pdPart:${i}" aria-pressed="${i===part}">${esc(v.name)} ${v.stats.total}</button>`).join('')}</div>`
  const stamp=p.follow?p.follow+' 盘后':'仅完整周'
  return `<section data-pulse>
    <div class="row wrap pd-date"><small>${esc(p.day)} 周收 · ${p.saved?'当周留存':'行情重建'} · ${esc(stamp)} · ${p.concept_day?'概念成分 '+esc(p.concept_day):'概念待补，仅看行业'}</small>
    <div class="flex wrap">${btn('pdArchive','原批轨迹','history','link')}${btn('prefs','研究偏好','filter','link')}</div></div>
    <div class="pd-layout">
    <div><div class="pd-left">${list.filter(a=>ui.pdMore||a.front||a.index===selected.index).map(head).join('')}</div>
    ${list.some(a=>!a.front)?btn('pdMore',ui.pdMore?'只看重点':'更多方向 · '+list.length,'','link mt'):''}</div>
    <section class="panel pd-content" tabindex="-1"><div class="row wrap"><h2>${esc(title)}</h2>
      <div class="flex wrap">${btn('pdCompare','同屏对照','','link')}${btn('pdExport','导出依据','','link')}</div></div>
      ${sub}<h3 class="gap">${pdExplain(g)}</h3>
      <p class="sm">${g.kind==='交集'?'两个概念重叠的 ':esc(g.kind)+' · '}${m.total} 只样本。${p.follow&&m.comparable?m.high+' 只收盘超过前 13 个完整周的高点。':''}${p.error?'盘后资料待补。':''}</p>
      ${pdChart(p,g)}
      <div class="row wrap"><div><b>${leaders.length?'自动跟踪':'成交活跃股'}</b> <small>${leaders.length?'周收固定 · '+leaders.length+' 只领先':'暂无优先跟踪股'}</small></div>
      ${btn('pdAll',ui.pdAll?'收起名单':'全部 '+n+' 只','','link')}</div>
      ${ui.pdAll?`<input type="search" class="field mt" data-pd-find aria-label="搜索组内股票" placeholder="股票名称或代码" value="${esc(ui.pdSearch||'')}">`:''}
      <div data-pd-list>${pdStocks(ui,s,g)}</div>
      <div class="hint mt"><b>下次看　</b>${leaders.length?esc(s.stocks[leaders[0]].name||leaders[0])+esc(pdLevel(p.stocks[leaders[0]]))+' ':''}${pdNext(p,g)}</div>
      <details class="mt sm"><summary>判断依据与原始样本</summary><p>三级行业和概念独立筛查。周收时四周上涨和站上十周线的股票各过半，成交份额高于此前四周，才观察能否扩散。季度深跌的方向单列复核。</p>
        <p>周中相对周收。放量按周中日均成交额高于此前 ${p.sessions} 个交易日。各列独立计算，缺失不补。共同成分按股票代码取交集。统计含原样本，研究名单按个人偏好显示。</p>
        <p>取价格领先、站上十周线、四周和十三周上涨的股票。先看收于近期高位和持续领先者。强弱只供观察，不改变原交易条件。</p></details>
    </section></div></section>`
}
function pdCompare(ui,s,choice){
  const {list,selected,g}=pdSelected(ui,s),p=s.lines.pulse
  const options=list.filter(x=>x.index!==selected.index)
  const partner=options.find(x=>x.index===choice)||list.find(x=>x.g.weak!==g.weak)||list.find(x=>x.index!==selected.index)
  if(!partner)return '<p class="empty">没有足够的方向可供对照。</p>'
  const side=partner.g
  const rows=[['近四周涨跌中位数',v=>weeklyUI.ret(v.gain)],
    ['周收站上十周线',v=>v.stats.week+' / '+v.trail.at(-1)[2]]]
  if(p.follow)rows.push(['周中上涨',v=>v.stats.up+' / '+v.stats.valid],['成交额放大',v=>v.stats.active+' / '+v.stats.volumes],['突破前高',v=>v.stats.high+' / '+v.stats.comparable])
  const label=(a,v)=>esc(v.kind==='交集'?a.name+'（共同）':v.name)
  return `<p class="sm">${esc(p.follow||p.day)} · 同一时期，按各项可比家数核对</p>
    <label class="flex wrap mt">对照方向<select data-pd-peer class="select" aria-label="对照方向">${options.map(a=>'<option value="'+a.index+'" '+(partner.index===a.index?'selected':'')+'>'+esc(a.name)+'</option>').join('')}</select></label>
    <div class="pd-compare mt"><div><b>方向</b><b>${label(selected,g)}</b><b>${label(partner,side)}</b></div>
    ${rows.map(([title,fn])=>`<div><span>${title}</span><span>${fn(g)}</span><span>${fn(side)}</span></div>`).join('')}</div>
    <p class="hint mt">若普涨后仍很少有股票放量或突破，先保留观察。三个数量分别统计。</p>`
}
function pdArchive(ui,s,day){
  const p=s.lines.pulse,a=p.archive.find(r=>r.day===day)||p.archive[0]
  if(!a)return '<p class="empty">暂无可核对的领先股批次。</p>'
  const keys=Object.keys(a.values).filter(k=>pdVisible(ui,s,k))
  return `<div data-pd-archive="${esc(a.day)}"><select aria-label="选择原批周收" class="select" data-pd-week>${p.archive.map(t=>`<option ${a.day===t.day?'selected':''} value="${esc(t.day)}">${esc(t.day)} · ${t.rebuilt?'行情重建':'当周留存'}</option>`).join('')}</select>
    <p class="sm mt">按纳入时的未复权价格保留前高。离榜仍在原位，同股合并。${keys.length} 只可查。</p>
    ${keys.map(k=>{
      const v=a.values[k],labels=a.groups.filter(g=>g.leaders.includes(k)).map(g=>g.name)
      return `<button class="lt-group row" data-a="pdOrigin:${k}"><span><b>${esc(s.stocks[k].name||k)}</b>　${esc(labels.join('、'))}</span>
      <small>原前高 ${v.level?weeklyUI.num(v.level):'待补'} · ${v.review?esc(lcReviewText(v.review)):'保留观察'}</small></button>`
    }).join('')}</div>`
}
