function pdSwitch(action,label,on){
  return `<button type="button" data-a="${action}" aria-pressed="${on}">${esc(label)}</button>`
}
function pdStage(g,p){
  const phase=p&&typeof pdReadingPhase==='function'?pdReadingPhase(g,!!p.follow):''
  return weeklyUI.tag(esc(phase?pdPhaseLabels[phase]:g.stage),g.weak||g.stage==='分化'?'amber':'blue')
}
function pdCardNote(p,g,first){
  const j=pdCohort(p,g),m=g.stats
  if(g.weak)return p.follow?`反弹复核 · ${m.up} / ${m.valid} 只上涨`:'周线仍弱'
  if(first&&!g.leaders.length)return '暂无周收领先股'
  if(first&&g.leaders.length===1)return '仅 1 只领先，等同行跟上'
  if(!p.follow)return `${g.keys.length} 只样本 · 周收领先 ${g.leaders.length} 只`
  if(!j)return g.joint?'同股价量待补':pdCounts(g)
  const n=j.hits.length
  if(j.comparable.length<g.keys.length)return `放量突破 ${n} / ${j.comparable.length} 只可比`
  return first?`周收领先 ${g.leaders.length} 只 · 放量突破 ${n} 只`:
    `${n} 只放量突破`+(n&&g.leaders.length?` · 其中 ${n-j.outside.length} 只原已领先`:'')
}
function pdRail(ui,s,state=pdSelected(ui,s)){
  const {list,section,selected}=state,p=s.lines.pulse
  const active=list.filter(x=>!x.history),first=pdSection(ui,s,'first')
  const old=list.length-active.length
  const unknown=active.filter(x=>x.g.kind==='三级行业'&&!x.g.weak&&x.g.first_in_4w==null).length
  const switches=[['front','重点方向'],['first','新入围 '+(first.length||!unknown?first.length:'待补')],['all','全部 '+active.length]]
  if(old||section==='history')switches.push(['history','历史概念 '+old])
  const buttons=switches.map(([id,label])=>pdSwitch('pdSection:'+id,label,section===id)).join('')
  const phases=pdPhaseGroups(active,!!p.follow)
  const byPhase=Object.hasOwn(pdPhaseLabels,section)
  const scope=`<select class="select pd-phase" data-pd-phase aria-label="按方向状态查看">
    <option value="front">按状态查看</option>
    ${Object.entries(pdPhaseLabels).map(([key,name])=>`<option value="${key}" ${section===key?'selected':''} ${phases[key].length?'':'disabled'}>${name} · ${phases[key].length}</option>`).join('')}
  </select>`
  const rows=pdSection(ui,s,section).slice()
  if(section==='front'&&selected&&!selected.history&&!rows.some(a=>a.index===selected.index))rows.push(selected)
  const find=section==='all'?`<input class="field" data-pd-direction type="search" aria-label="搜索方向或股票" placeholder="方向、股票名称或代码" value="${esc(ui.pdQuery)}">`:''
  const note=section==='first'?'前四周均未入围，按四周涨幅排列。'+(unknown?`另有 ${unknown} 个方向资料不足。`:''):
    section==='history'?'概念成分过期或缺组，留作查阅。':''
  const empty=section==='first'?(unknown?'暂不能判断是否有新入围方向':'本周没有新入围的三级行业'):
    section==='all'&&ui.pdQuery?'未找到相关方向':'暂无符合偏好的方向'
  const cardNote=a=>{
    const leaders=a.history?[]:pdLeads(ui,s,a.g).slice(0,2)
    return leaders.length?leaders.map(k=>s.stocks[k]?.name||k).join(' · '):pdCardNote(p,a.g,section==='first')
  }
  const cards=rows.map(a=>`<button data-a="pdGroup:${a.index}" aria-pressed="${selected?.index===a.index}">
    <span><b>${esc(a.name)}</b>${pdStage(a.g,a.history?null:p)}</span>
    <small>${esc(cardNote(a))}</small></button>`).join('')
  const open=ui.pdRailOpen||!state.g
  return `<div class="pd-rail${open?' pd-open':''}">
    ${state.g?`<button class="pd-toggle link" type="button" data-a="pdToggleRail" aria-expanded="${!!open}">${open?'收起方向':'切换方向'}${weeklyUI.ic('down',12)}</button>`:''}
    <div class="pd-filters" role="group" aria-label="方向范围">${buttons}</div>
    ${section==='front'||byPhase?scope:''}${find}${note?`<p class="pd-why">${esc(note)}</p>`:''}
    <div class="pd-left">${cards||`<p role="status" class="empty">${empty}</p>`}</div>
    ${section==='front'?pdDupeLink(ui,s):''}</div>`
}

function pdWidths(p,g){
  const m=g.stats,points=g.trail.slice()
  if(p.follow)points.push([p.follow,m.live,m.priced])
  return `<section><div class="row wrap"><h3>站上十周线的家数</h3><small>${p.follow?'末列按周收均线':'完整交易周'}</small></div>
      <div class="pd-bars">${points.map(([d,x,n])=>`<div title="${x} / ${n}"><b>${n?x:'—'}</b><i><u style="height:${n?100*x/n:0}%"></u></i><small>${esc(d.slice(5).replace('-','/'))}</small></div>`).join('')}</div></section>`
}
function pdCharts(p,g){
  const m=g.stats
  const ratio=(name,n,d)=>`<div class="pd-ratio"><span>${name}</span><i><u style="width:${d?100*n/d:0}%"></u></i><b>${d?n+' / '+d:'待补'}</b></div>`
  return `<div class="pd-charts">${pdWidths(p,g)}
    <section><div class="row wrap"><h3>${p.follow?'盘后变化':'周收观察'}</h3><small>${esc(p.day.slice(5))}${p.follow?' 至 '+esc(p.follow.slice(5)):''}</small></div>
    ${p.follow?ratio('上涨',m.up,m.valid)+ratio('成交额放大',m.active,m.volumes)+ratio('突破前高',m.high,m.comparable):
      `<p>近四周涨跌中位数　${weeklyUI.ret(g.gain)}</p><small>${p.error?'盘后行情不完整，暂用周收。':'下个交易日收盘后再看放量和突破。'}</small>`}</section></div>`
}

function pdChartRow(ui,s,g,k){
  const p=s.lines.pulse,r=p.stocks[k],stock=s.stocks[k],{num,ret,ic}=weeklyUI
  const missing=!Number.isFinite(r.price)
  const j=pdCohort(p,g)
  const mark=missing?'资料待补':pdJointMark(j,k)||(r.lost?'跌回前高下方':r.high?(j?'突破未放量':'突破前高'):
    j&&r.ratio>1?'放量未突破':
    r.average&&r.price<r.average?'十周线下':r.level&&r.price>=r.level*.95?'接近前高':r.average?'十周线上':'资料待补')
  const y=r.series||[],top=Math.max(...y),low=Math.min(...y)
  const pts=y.map((n,i)=>(i*4)+','+(28-26*(n-low)/Math.max(.0001,top-low)).toFixed(2)).join(' ')
  const spark=pts?`<svg viewBox="-1 0 102 30" role="img" aria-label="26 周收盘走势"><polyline points="${pts}"/></svg>`:'—'
  const tone=r.lost||g.joint?.exited?.includes(k)?'amber':r.high?'blue':''
  return `<button type="button" class="pd-row" ${ui.pdTarget===k?'data-pd-target':''} data-a="pdStock:${esc(k)}"><span><b>${esc(stock.name||k)}</b><small>${esc(k.slice(0,6))}</small></span>
    <span class="pd-mini">${spark}</span><span>${missing?'—':num(r.price)}</span><span>${missing?'—':ret(p.follow?r.change:r.gain)}</span>
    <span class="${tone}">${mark}</span>${ic('next',13)}</button>`
}
function pdStocks(ui,s,g){
  const p=s.lines.pulse
  const keys=pdKeys(ui,s,g)
  const heading=`<div class="pd-row pd-head"><span>股票</span><span class="pd-mini">26 周走势</span><span>收盘价</span><span>${p.follow?'周中涨跌':'四周涨跌'}</span><span>当前变化</span></div>`
  return heading+(keys.map(k=>pdChartRow(ui,s,g,k)).join('')||'<p class="empty">没有匹配的股票</p>')
}

function pdWatch(ui,s,g){
  const p=s.lines.pulse,j=pdCohort(p,g),leaders=pdLeads(ui,s,g)
  const current=pdTabName(ui,s,g),visible=k=>pdTabKeys(ui,s,g,k).length
  const hidden=g.keys.length-visible('all')
  const tabs=pdTabOptions(ui,s,g)
  if(hidden)tabs.at(-1)[1]='可见成员'
  const filter=tabs.map(([id,text])=>pdSwitch('pdTab:'+id,text+' '+visible(id),id===current)).join('')
  const hiddenHits=j?j.hits.length-visible('hits'):0
  const hint=hidden?`按偏好隐藏 ${hidden} 只`+(hiddenHits?`，含 ${hiddenHits} 只放量突破`:'')+'。上方统计仍含全组。':''
  const n=visible(current)
  const status=leaders.length?'周收固定':(g.weak?'周线仍弱':'暂无可见领先股')+' · 按成交额列同行'
  return `<div class="row wrap pd-watch"><div><b>${leaders.length?'自动跟踪':'成交活跃股'}</b> <small>${status}</small></div>
      ${weeklyUI.btn('pdAll',ui.pdAll?'收起名单':'查股票','','link')}</div>
    <div class="pd-filters" role="group" aria-label="组内名单">${filter}</div>
    ${hint?`<p>${hint}</p>`:''}
    ${ui.pdAll?`<input type="search" class="field mt" data-pd-find aria-label="搜索组内股票" placeholder="搜索当前名单的股票名称或代码" value="${esc(ui.pdSearch||'')}">`:''}
    <div data-pd-list>${pdStocks(ui,s,g)}</div>
    ${!ui.pdAll&&n>3?weeklyUI.btn('pdExpand','展开 '+n+' 只','down','link pd-expand'):''}`
}
function pdPanel(ui,s){
  const state=pdSelected(ui,s),{selected,part,g,unavailable}=state,p=s.lines.pulse
  const {btn}=weeklyUI
  const study=typeof mrAllowed==='function'&&g&&mrAllowed(p,g)&&!selected.history
  const stamp=p.follow?p.follow+' 盘后':'仅完整周'
  const wrap=content=>`<section data-pulse>
    <div class="row wrap pd-date"><small>${esc(p.day)} 周收 · ${p.saved?'当周留存':'行情重建'} · ${esc(stamp)} · ${esc(pdScopeStatus(p))}</small>
      <div class="flex wrap">${ui.dg?btn('dg:rotation','行业迁移','turn','link'):''}${typeof mrOpen==='function'?btn('mrArchive','主线档案','book','link'):''}${btn('pdArchive','原批轨迹','history','link')}${btn('prefs','研究偏好','filter','link')}</div></div>
    <div class="pd-layout">${pdRail(ui,s,state)}<section class="panel pd-content" tabindex="-1">${content}</section></div></section>`
  if(!g)return wrap(`<p class="empty">${unavailable?'原方向或分支已变化，请重新选择。':'请从列表中选择方向。'}</p>`+
    btn('pdSection:front','返回重点方向','back','link'))
  const title=g.kind==='交集'?selected.name:g.name,leaders=pdLeads(ui,s,g)
  const target=leaders.includes(ui.pdTarget)?ui.pdTarget:leaders[0]
  const pair=selected.bundle.length===3&&selected.bundle.slice(1).every(r=>pdCohort(p,r))
  const sub=selected.bundle.length===1?`<small>${esc(g.kind)} · 周收固定 ${g.keys.length} 只${g.first_in_4w?' · 新入围':''}</small>`:
    `<div class="pd-tabs flex wrap">${selected.bundle.map((v,i)=>pdSwitch('pdPart:'+i,v.name+' '+v.keys.length,i===part)).join('')}
      ${pair?btn('pdBranchCompare','对比两组','','link'):''}</div>`
  const [headline,detail]=pdStatus(p,g)
  return wrap(`<div class="row wrap"><div class="flex wrap"><h2>${esc(title)}</h2>${pdStage(g,selected.history?null:p)}</div>
    <div class="flex wrap">${study?btn('mrTask','深研方向','agent','btn primary'):''}${btn('pdCompare','同屏对照','','link')}${btn('pdExport','导出依据','','link')}</div></div>
    ${pdHistoryNote(p,selected)}${sub}<h3 class="pd-headline">${esc(headline)}</h3><p>${esc(detail)}</p>
    ${pdCharts(p,g)}${pdPeerLink(ui,s,selected,g)}
    ${pdWatch(ui,s,g)}
    <div class="hint mt"><b>下次看　</b>${target?esc(s.stocks[target].name||target)+esc(pdLevel(p.stocks[target]))+' ':''}${pdNext(p,g)}</div>
    <details class="mt sm"><summary>判断依据与原始样本</summary>
      <p>原判断为「${esc(g.stage)}」。按状态查看只分组，不改变推荐。持续扩散要求已在扩散且最近两次均过半站上十周线。高位分化指四周上涨、原判断分化，线上占比曾到三分之二又回落至少 15 个百分点。新入围或四周上涨且线上占比从起点增加至少 15 个百分点并过半，列为开始转强。季度走弱后的反弹单列。无法归类时保留原状态。</p>${pdPrior(ui,s,g)}${pdReason(p,g)}
      <div class="pd-width-detail">${pdWidths(p,g)}</div>
      <p>三级行业和概念独立筛查。周收时四周上涨和站上十周线的股票各过半，成交份额高于此前四周，才观察能否扩散。季度深跌的方向单列复核。</p>
      <p>周中相对周收。放量突破同时要求收盘超过截至周收的 13 周最高价，且本周日均成交额高于此前四周（${p.sessions} 个交易日）。新增和退出仅比较前后两个交易日都可核对的股票。</p>
      <p>取价格领先、站上十周线、四周和十三周上涨的股票。其他突破指周收领先名单之外的放量突破股。统计用全组，显示按偏好过滤。强弱只供观察。</p>
      ${p.coverage?.status==='complete'?`<p>概念原表 ${p.coverage.expected} 组，未发现整组缺失，仍可能漏收个别成分。</p>`:''}</details>`)
}

function pdCompare(ui,s,choice){
  const {list,selected,g}=pdSelected(ui,s),p=s.lines.pulse
  if(!g)return '<p class="empty">原方向已变化，请重新选择。</p>'
  const options=list.filter(x=>x.index!==selected.index&&x.history===selected.history)
  const partner=options.find(x=>x.index===choice)||options.find(x=>x.g.weak!==g.weak)||options[0]
  if(!partner)return '<p class="empty">没有足够的方向可供对照。</p>'
  const side=partner.g
  const ratio=(n,d)=>d?n+' / '+d:'待补'
  const rows=[['近四周涨跌中位数',v=>weeklyUI.ret(v.gain)],
    ['周收站上十周线',v=>ratio(v.stats.week,v.trail.at(-1)?.[2])]]
  if(p.follow)rows.push(['周中上涨',v=>ratio(v.stats.up,v.stats.valid)],['成交额放大',v=>ratio(v.stats.active,v.stats.volumes)],['突破前高',v=>ratio(v.stats.high,v.stats.comparable)],
    ['同股放量突破',v=>ratio(v.joint?.hits?.length,v.joint?.comparable?.length)])
  const label=(a,v)=>esc(v.kind==='交集'?a.name+'（共同）':v.name)
  const names=pdCohort(p,g)&&pdCohort(p,side)&&!selected.history?
    weeklyUI.btn('pdOverlap:'+partner.index,'对照放量突破名单','','link mt'):''
  return `${pdHistoryNote(p,selected)}<p class="sm">${esc(p.follow||p.day)} · 同一时期，按各项可比家数核对</p>
    <label class="flex wrap mt">对照方向<select data-pd-peer class="select" aria-label="对照方向">${options.map(a=>'<option value="'+a.index+'" '+(partner.index===a.index?'selected':'')+'>'+esc(a.name)+'</option>').join('')}</select></label>
    <div class="pd-compare mt"><div><b>方向</b><b>${label(selected,g)}</b><b>${label(partner,side)}</b></div>
    ${rows.map(([title,fn])=>`<div><span>${title}</span><span>${fn(g)}</span><span>${fn(side)}</span></div>`).join('')}</div>
    ${names}<p class="hint mt">上涨、放量、突破分别统计。同时放量并突破前高的股票只计一次。</p>`
}
function pdArchive(ui,s,day){
  const p=s.lines.pulse,a=day?p.archive.find(r=>r.day===day):p.archive[0]
  if(!a)return '<p class="empty">暂无可核对的领先股批次。</p>'
  const all=Object.keys(a.values),keys=all.filter(k=>pdVisible(ui,s,k))
  const absent=all.filter(k=>!s.stocks[k]&&!ui.preferences?.exclude?.includes(k))
  // The weekly archive can outlive the current listing. No live chart is available.
  const unavailable=absent.length?`<details class="sm mt"><summary>${absent.length} 只不在当前股票池，查看上次记录</summary>
    ${absent.map(k=>{
      const v=a.values[k],last=v.tracking?.last_day||a.day
      return '<p>'+esc(k)+' · 入组 '+weeklyUI.num(v.price)+' 元 · 上次核对 '+esc(last)+'</p>'
    }).join('')}</details>`:''
  return `<div data-pd-archive="${esc(a.day)}"><select aria-label="选择原批周收" class="select" data-pd-week>${p.archive.map(t=>`<option ${a.day===t.day?'selected':''} value="${esc(t.day)}">${esc(t.day)} · ${t.rebuilt?'行情重建':'当周留存'}</option>`).join('')}</select>
    <p class="sm mt">纳入时的前高按当时原价保留。离榜仍在原位，同股合并。${keys.length} 只可查。</p>${unavailable}
    ${keys.map(k=>{
      const v=a.values[k],labels=a.groups.filter(g=>g.leaders.includes(k)).map(g=>g.name)
      const tracking=typeof leaderTrailSummary==='function'?leaderTrailSummary(v):''
      return `<button class="lt-group pd-origin" data-a="pdOrigin:${esc(k)}"><span class="row wrap"><span><b>${esc(s.stocks[k].name||k)}</b>　${esc(labels.join('、'))}</span>
        <small>原前高 ${v.level?weeklyUI.num(v.level):'待补'} · ${v.review?esc(lcReviewText(v.review)):'保留观察'}</small></span>
        ${tracking?`<small>${esc(tracking)}</small>`:''}</button>`
    }).join('')}</div>`
}
