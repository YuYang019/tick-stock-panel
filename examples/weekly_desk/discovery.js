// Candidate conditions are independent. Keep each industry's original denominator
// when a user adds a strategy or searches by stock name.
const discoveryRules = {
  trend: ['趋势突破','13 周 RPS ≥ 90，十周线高于上行的二十周线，周收高于十周线及前四周盘中最高价。'],
  reclaim: ['反转观察','此前十二周均收于当时的 24 周线下，本周日均量达到前十周均值 1.5 倍并收回该线。默认去掉十三周前已触发的重复形态。'],
  pull: ['强势回踩','13 周 RPS ≥ 95，十周线高于上行的二十周线，收在十周线上方 0–5%。可能同时有短期转弱风险。'],
  return_watch: ['破位后收复 · 观察','此前十三周内曾连续两周跌破各自十周线。现站上十周及三十周线，三十周线高于四周前，收复前四周最高周收，可能仍低于盘中高点。只复核形态，未核实个人卖出记录。'],
  retry: ['收复四周收盘高点','此前十三周曾跌破十周线，现重回线上，超过前四周最高周收盘，三十周线高于四周前。'],
}
function median(values) {
  const v=values.filter(Number.isFinite).sort((a,b)=>a-b)
  return v.length?(v[(v.length-1)>>1]+v[v.length>>1])/2:null
}
function industries(snapshot,level,route,allowRepeat=false,minCount=3,minRatio=.25) {
  const groups=new Map()
  for(const s of snapshot.stocks){
    const key=s[level]||'暂无分类'
    if(!groups.has(key))groups.set(key,{key,stocks:[],hits:[]})
    const g=groups.get(key)
    g.stocks.push(s)
    if(s[route]&&(route!=='reclaim'||allowRepeat||!s.repeated))g.hits.push(s)
  }
  const all=[]
  for (const g of groups.values()){
    if(!g.hits.length)continue
    g.n=g.stocks.length
    g.ratio=g.hits.length/g.n
    g.active=g.key!=='暂无分类'&&g.hits.length>=minCount&&g.ratio>=minRatio
    g.ret=median(g.stocks.map(s=>s.r13))
    g.short=median(g.stocks.map(s=>s.r4))
    const valid=g.stocks.filter(s=>Number.isFinite(s.m10)&&Number.isFinite(s.close))
    g.above=valid.length?valid.filter(s=>s.close>s.m10*(1+1e-12)).length/valid.length:null
    all.push(g)
  }
  return all
}
function phaseFilter(items,day,route,hideRun,hideVol){
  if(!hideRun&&!hideVol)return items
  return items.filter(item=>{
    const p=phaseForRoute(item.phase_v1,day,route)
    return !(hideRun&&p?.run===true || hideVol&&p?.high_vol===true)
  })
}

function cycleReview(c,day){
  if(!wdPhaseDay(day) || !wdPhaseDay(c?.day) || c.day>=day)return ''
  const count=x=>Number.isSafeInteger(x)&&x>=0
  if(!count(c.unknown)||![c.all,c.kept,c.high].every(r=>r&&[r.n,r.valid,r.downs,r.paths,r.winners].every(count)))return ''
  const stats=(name,r)=>`<div><small>${name} · ${r.n} 只</small><b>${pct(r.median)}</b>
    <small>期末有价 ${r.valid} 只 · 曾跌 ≥20% ${r.downs} / ${r.paths}</small></div>`
  return `<details><summary>反转观察 · ${esc(c.day)} 原名单的 13 周表现</summary>
    <p>按入选时的周波动分组，比较期末涨幅中位数和下行风险。</p>
    <div class="wd-cycle">${stats('原名单',c.all)}${stats('当时高波动',c.high)}${stats('跳过高波动',c.kept)}</div>
    <small>波动分位未知 ${c.unknown} 只保留。跳过高波动会漏掉 ${c.high.winners} 只期末涨幅至少 20% 的股票。
    下行分母只计周收完整的路径。全市场反转观察去重后固定名单，不受当前搜索、筛选和行业影响。未模拟成交。</small></details>`
}
// The date input is an upper bound. Week navigation always crosses a Friday,
// even when the user picked a weekday or the exchange closed for a holiday.
function reviewFriday(day,offset=0) {
  const date=new Date(day+'T00:00:00Z')
  date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+2)%7+offset*7)
  return date.toISOString().slice(0,10)
}
function mountDiscovery(el,ctx,tools) {
  const {root,box,wrap}=container(el)
  const $=id=>root.getElementById(id)
  const demo=!!ctx.demo
  wrap.innerHTML=`<style>
    .wrap{padding:10px 0;max-width:none}
    .fields{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
    .fields input{max-width:175px}
    .fields label{font-size:13px}
    .thresholds{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap}
    .thresholds select{font-size:13px;padding:7px 5px}
    .date-row,.week-control,.week-control label,.week-step{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .date-row{justify-content:space-between;font-size:13px;margin-bottom:10px}
    .week-control label,.week-step,#status{color:var(--muted)}
    #status b{color:light-dark(#242535,#ececf5);font-size:14px;margin-right:9px}
    #warning{color:var(--caution);margin-bottom:12px}
    .week-control button,.week-control input{padding:5px 9px}
    .week-step{gap:0;background:var(--wash);border:1px solid var(--line);border-radius:8px}
    .week-step input{border:0;border-inline:1px solid var(--line);border-radius:0;color:light-dark(#252535,#f0f1fa)}
    .week-step button{border:0;padding:0;width:30px;font-size:20px;line-height:31px}
    #scan{display:inline-flex;align-items:center;gap:6px}
    #weekInfo{margin:12px 0 14px}
    #weekInfo summary{font-weight:400;font-size:13px;color:var(--muted)}
    .board-head small{margin-top:3px}
    #moreFilters{margin-top:10px}
    #moreFilters summary{font-size:13px;color:var(--brand)}
    #moreFilters[open]{padding-bottom:10px}
    #resetFilters{font-size:13px;color:var(--brand)}
    #inspect{padding-top:12px;scroll-margin-top:112px}
    .stock:focus-visible,.sector:focus-visible{outline-offset:-2px}
    .stock.on,.change-stock.on{box-shadow:inset 3px 0 var(--brand)}
    #status.error{color:var(--caution);max-width:100%;overflow-wrap:anywhere}
    @container(max-width:740px){
      .date-row{gap:10px}.week-control{width:100%;gap:6px}
      .week-control label{gap:4px}.week-control input{padding-inline:3px}
      .week-step button{width:26px}
      #scan span,.week-control .caption{display:none}
      #scan{padding:8px}
    }
    .wd-cycle{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,225px),1fr));gap:8px;margin-block:10px}
    .wd-cycle div{padding:10px 12px;background:var(--wash);border:1px solid var(--line);border-radius:8px}
    .wd-cycle b{display:block;font-size:18px}
    .wd-controls{margin-top:10px;font-size:13px}
    .wd-controls input{vertical-align:middle}
    #inspect{overflow-wrap:anywhere}
    .stock .wd-cue{grid-column:1/-1;text-align:left;font-size:12px;color:var(--brand);white-space:normal}
    #jumpBoard{font-size:13px}
    .change-grid{max-height:360px;overflow:auto}
    .change-path{width:115px;height:34px;vertical-align:middle;margin-right:8px}
    .lead-result{display:grid;grid-template-columns:1.3fr 1fr 1fr .8fr;gap:5px;align-items:center;text-align:right;border-bottom:1px solid var(--line);padding:7px 0;font-size:13px;font-variant-numeric:tabular-nums}.lead-result :first-child{text-align:left}@container(max-width:480px){.lead-result{font-size:11px;grid-template-columns:1fr 1.2fr 1.2fr .8fr;gap:2px}}
    #changes{margin-bottom:18px;overflow-wrap:anywhere}
    .change-market{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;border-block:1px solid var(--line);padding:12px 0;margin:12px 0;font-variant-numeric:tabular-nums}
    #changes>.change-market{background:var(--wash);border:1px solid var(--line);border-radius:12px;padding:16px}
    .direction,.sector,.routes button{background:var(--wash)}
    .direction.on,.sector.on,.routes button.on{background:var(--tint)}
    .change-market b{font-size:21px;display:block}.compact-stats b{font-size:17px}
    .change-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin:10px 0}
    .weekly-compare{display:grid;grid-template-columns:32px 1fr 62px;gap:6px;align-items:center;text-align:right;margin-top:6px}
    .weekly-compare .track{margin:0}.heading+.weekly-compare .track i{background:var(--muted)}
    .direction{text-align:left;padding:12px}.direction b{font-size:16px}
    #eventPanel{margin:10px 0}.change-title{margin:18px 0 6px}
    .change-stock{display:grid;width:100%;grid-template-columns:2fr 1fr 1fr 1fr 1fr;gap:7px;text-align:right;align-items:center;padding:6px 10px;font-variant-numeric:tabular-nums;border:none;border-bottom:1px solid var(--line);border-radius:0}
    .change-stock span:first-child{text-align:left}.change-stock .tag{justify-self:end}
    .change-rows{max-height:330px;overflow:auto}.change-rows .muted{padding-top:12px}
    #changes textarea{width:100%;height:150px;font:inherit;color:inherit;background:transparent;margin:10px 0;border:1px solid var(--line)}
    #enroll:disabled{cursor:default}.change-title .fields{gap:5px}
    @container(max-width:720px){.change-market{grid-template-columns:1fr 1fr}.change-grid{grid-template-columns:1fr}.direction{padding:7px 11px}.change-market b{font-size:17px}.change-stock{font-size:13px;grid-template-columns:1.55fr 1fr 1fr 1fr;padding:6px 0;gap:3px}.change-stock .wide{display:none}#changes button:not(.direction){font-size:12px;padding:5px}.change-stock .tag{padding:3px}}
    .routes{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}
    .routes button{text-align:left;padding:9px 16px;flex:1;min-width:108px}
    .routes b{display:block;font-size:22px;line-height:1.4}
    .body{display:grid;grid-template-columns:minmax(235px,29%) minmax(0,1fr);gap:14px;margin:15px 0}
    #bands{overflow:auto;max-height:635px;padding:0 4px}
    .sector{width:100%;text-align:left;padding:10px;margin:0 0 7px 0;display:block}
    .track{height:4px;background:var(--line);margin-top:8px;border-radius:4px;overflow:hidden}
    .track i{background:var(--brand);display:block;height:100%}
    .heading{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:wrap}
    .native{margin-top:14px;padding:10px;background:var(--wash);border:1px solid var(--line);border-radius:10px}
    .native select{max-width:min(310px,100%)}
    #notice{padding:4px 0;font-size:13px}
    #matches{max-height:525px;overflow:auto}
    .stock{display:grid;grid-template-columns:minmax(138px,1.8fr) repeat(3,minmax(65px,1fr)) minmax(95px,1.15fr);gap:8px;align-items:center;text-align:right;border:0;border-radius:0;border-bottom:1px solid var(--line);width:100%;padding:12px 4px;font-variant-numeric:tabular-nums}
    .stock{padding-inline:10px}
    .stock :first-child{text-align:left}.columns{font-size:12px;color:var(--muted)}
    .terms{font-size:13px;margin-bottom:8px}
    @container(max-width:890px){.body{grid-template-columns:1fr}#bands{max-height:214px}.stock{font-size:13px}}
    @container(max-width:570px){.stock{grid-template-columns:1.7fr 1fr 1fr;gap:5px}.stock .option{display:none}.card{padding:10px}.routes button{padding:7px;min-width:38%}.native select{max-width:100%}}
  </style>
  <div class="date-row">
    <div id="status" role="status"></div>
    <div class="week-control">
      ${demo?'<select id="when" aria-label="历史截面">'+ctx.dates.map(d=>'<option>'+esc(d)+'</option>').join('')+'</select>':`
      <span class="caption">回看至</span>
      <div class="week-step">
        <button id="prevWeek" aria-label="上一周" title="上一周">‹</button>
        <input id="when" type="date" aria-label="回看至" max="${cutoff()}" value="${cutoff()}">
        <button id="nextWeek" aria-label="下一周" title="下一周">›</button>
      </div>
      <button id="latest" hidden>最新</button>`}
      <button id="scan" aria-label="重新扫描" title="重新扫描"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3v5h-5M17 8a7.2 7.2 0 1 0 0 5"/></svg><span>重新扫描</span></button>
    </div>
  </div>
  <div id="warning" role="alert" hidden></div>
  <div id="content" hidden>
    <section id="swing" aria-label="本周重点"></section>
    <section id="changes" aria-label="行业变化" hidden></section>
    <section id="board" aria-label="全市场榜单" hidden>
    <div class="heading board-head"><div><h2>全市场榜单</h2>
      <small>选一个形态，再点行业查看触发的股票。各形态可能重叠。</small></div>
      <button id="resetFilters">重置筛选</button></div>
    <div class="routes" id="routes"></div>
    <div id="definition" class="terms"></div>
    <div class="fields">
      <input type="search" id="search" placeholder="行业、股票或代码" aria-label="查找行业或候选股">
      <select id="level" aria-label="行业层级"></select>
      <select id="order" aria-label="行业排序"><option value="ratio">集中触发优先</option><option value="ret">行业 13 周强度</option><option value="short">行业 4 周强度</option><option value="above">十周线上占比</option></select>
      <label><input type="checkbox" id="cluster">仅看集中触发</label>
      <label id="dedup" hidden><input type="checkbox" id="repeat">包含重复反转</label>
    </div>
    <details id="moreFilters"><summary>调整集中条件、风险筛选和策略交集 <span id="filterNote"></span></summary>
    <div class="fields">
      <span class="thresholds">
        集中触发
        <select id="minimum" aria-label="集中触发最少家数"><option value="2">≥ 2 只</option><option value="3" selected>≥ 3 只</option><option value="5">≥ 5 只</option><option value="10">≥ 10 只</option></select>
        <select id="percentage" aria-label="集中触发最低比例"><option value="10">≥ 10%</option><option value="20">≥ 20%</option><option value="25" selected>≥ 25%</option><option value="33">≥ 33%</option><option value="50">≥ 50%</option></select>
      </span>
    </div>
    <div id="phaseFilter" hidden><div class="fields wd-controls">
      <b>阶段筛选</b>
      <label><input type="checkbox" id="skipRun"> 隐藏前期已翻倍</label>
      <label id="volFilter"><input type="checkbox" id="skipVol"> 隐藏本组高波动</label>
      <small id="phaseCount" role="status"></small>
    </div></div>
    <div class="native"><div class="fields"><b>策略交集</b>
      <select id="strategy" aria-label="选择策略"><option value="">不叠加策略</option></select>
      <button id="run" disabled>按同日运行</button><button id="clear" hidden>清除交集</button>
    </div><div id="notice" role="status"></div></div>
    </details>
    <div id="cycleReview" hidden></div>
    <div class="body"><div><div id="counter" class="muted"></div><div id="bands"></div></div><section class="card" id="names"></section></div>
    <details><summary>筛选口径与数据限制</summary><p>各行业以当日股票池内全部成分为分母，集中触发须同时满足所选家数和占比，默认至少 3 只且占比至少 25%。一级到三级为不同分组，未分类不参加集中判断。行业涨幅为有效成分的中位数，十周线上占比仅计有完整均线者。RPS 是全市场 13 周涨幅百分位，数值不代表上涨概率。搜索和策略交集只缩小候选名单，不重算行业比例。各路线可能重叠。前期涨幅从此前 26 周内最高盘中价之前的最低周收算起。高波动指当周同一信号池中近 13 周周收益标准差分位高于 75%，按前期位置可判者计算，至少 4 只。阶段筛选保留未知项，不改变行业分母和原始名单。日线运行使用宿主保存的参数及返回条数上限。周线信号仅供复盘。</p></details>
    </section>
    <details id="weekInfo"><summary>行情来源与日期说明</summary><small id="source"></small></details>
  </div>`
  function show(id){
    $('swing').hidden=id!=='focus'
    $('changes').hidden=id!=='events'
    $('board').hidden=id!=='board'
  }
  const pane=mountSwing($('swing'),ctx,tools)
  let leadItems
  const changes=demo?null:mountChanges($('changes'),ctx,tools,c=>{
    $('cycleReview').innerHTML=cycleReview(c,snapshot?.day)
  },(day,items)=>{
    if(snapshot?.day!==day)return
    leadItems=items
    pane.lead(day,items)
  })
  async function loadSwing(data,asOf,token){
    const base=data.swing
    if(demo||!base?.ready){
      pane.load(data)
      if(demo)pane.lead(data.day,null)
      return
    }
    const market=base.market?.day===data.day?base.market:null
    $('swing').innerHTML=swingStyle+(market?swingMarket(market):'')+
      '<p class="note" role="status">正在核对历史名单，首次扫描需要一点时间。可以先看「全市场榜单」。</p>'
    try{
      const result=await ctx.api.extensionRequest('research.weekly-desk',
        'swing'+(asOf?'?as_of='+encodeURIComponent(asOf):''),{timeoutMs:90000})
      if(token!==generation)return
      if(result.day!==data.day||!base.source_id||result.source_id!==base.source_id)throw Error('观察数据已更新，请重新扫描。')
      pane.load({...data,swing:result})
      if(leadItems!==undefined)pane.lead(data.day,leadItems)
    }catch(err){
      if(token===generation){
        pane.load({...data,swing:{...base,ready:false,reason:'历史精选暂不可用。'+err.message}})
      }
    }
  }
  let generation=0,revision=0,snapshot=null,route='trend',chosen='',match=null,plans=[],stockOrder='rps'
  let releaseRisk=null,scanDay
  function passed(s) {return !match||match.has(s.symbol)}
  function render() {
    if(!snapshot)return
    releaseRisk?.();releaseRisk=null
    const term=$('search').value.trim().toLowerCase()
    $('dedup').hidden=route!=='reclaim'
    $('cycleReview').hidden=route!=='reclaim'
    const allow=$('repeat').checked
    $('routes').innerHTML=Object.entries(discoveryRules).filter(([k])=>k!=="return_watch"||snapshot.stocks.some(s=>k in s)).map(([k,[title]])=>{
      const n=snapshot.stocks.filter(s=>s[k]&&(k!=='reclaim'||allow||!s.repeated)).length
      return '<button data-route="'+k+'" aria-pressed="'+(route===k)+'" class="'+(route===k?'on':'')+'">'+title+'<b>'+n+'</b></button>'
    }).join('')
    $('definition').textContent=discoveryRules[route][1]
    const list=industries(snapshot,$('level').value,route,allow,Number($('minimum').value),Number($('percentage').value)/100)
    const hasPhase=snapshot.stocks.some(s=>s.phase_v1)
    $('phaseFilter').hidden=!hasPhase
    $('volFilter').hidden=route==='pull'
    const hideRun=hasPhase&&$('skipRun').checked
    const hideVol=hasPhase&&route!=='pull'&&$('skipVol').checked
    $('filterNote').textContent=[
      $('minimum').value!=='3'||$('percentage').value!=='25'?'自定义集中条件':'',
      hideRun?'隐藏已翻倍':'',hideVol?'隐藏高波动':'',match?'已叠加策略':''
    ].filter(Boolean).map(s=>' · '+s).join('')
    let hidden=0,total=0
    const groups=list.filter(g=>g.active||!$('cluster').checked).map(g=>{
      const matched=g.hits.filter(s=>passed(s)&&(g.key+(s.name||'')+s.symbol).toLowerCase().includes(term))
      g.filtered=phaseFilter(matched,snapshot.day,route,hideRun,hideVol)
      total+=matched.length
      hidden+=matched.length-g.filtered.length
      return g
    }).filter(g=>g.filtered.length)
    $('phaseCount').textContent='已隐藏 '+hidden+' / '+total+' 只 · 未知保留，行业统计不变'
    const order=$('order').value
    groups.sort((a,b)=>Number(a.key==='暂无分类')-Number(b.key==='暂无分类')||
      (order==='ratio'?Number(b.active)-Number(a.active):0)||
      (b[order]??-Infinity)-(a[order]??-Infinity)||b.hits.length-a.hits.length||a.key.localeCompare(b.key,'zh-CN'))
    const group=groups.find(g=>g.key===chosen)||groups[0]
    chosen=group?.key||''
    $('counter').textContent=groups.length+' 个分组 · '+groups.reduce((sum,g)=>sum+g.filtered.length,0)+' 只候选 · '+groups.filter(g=>g.active).length+' 组集中'
    $('bands').innerHTML=groups.map((g,i)=>`<button data-band="${i}" aria-pressed="${g===group}" class="sector ${g===group?'on':''}">
       <div class="heading"><b>${esc(g.key)}</b><span>${g.hits.length} / ${g.n}</span></div>
       <div class="track"><i style="width:${g.ratio*100}%"></i></div>
       <small>${g.active?'集中触发 · ':''}${(100*g.ratio).toFixed(1)}%　${match||term?'可见 '+g.filtered.length+' 只':'13 周 '+pct(g.ret)}</small></button>`).join('')
    $('bands').onclick=e=>{
      const b=e.target.closest('[data-band]')
      if(!b)return
      chosen=groups[+b.dataset.band].key
      render()
    }
    if(!group){
      $('names').textContent=hidden?'阶段筛选已隐藏全部匹配项，取消勾选即可查看。':match?'本路线与策略结果没有交集，可切换路线或清除交集。':'没有匹配的候选，请更换路线或放宽筛选条件。'
      return
    }
    const rows=group.filtered.sort((a,b)=>(b[stockOrder]??-Infinity)-(a[stockOrder]??-Infinity)||a.symbol.localeCompare(b.symbol))
    const phases=rows.map(s=>s.phase_v1?phaseForRoute(s.phase_v1,snapshot.day,route):null)
    const relative=group.ret==null?'—':((group.ret-snapshot.median)*100).toFixed(1)+' 个百分点'
    const stat=(k,v)=>'<div><small>'+k+'</small><b>'+v+'</b></div>'
    $('names').innerHTML=`<div class="heading"><h2>${esc(group.key)}</h2><span class="tag ${group.active?'up':'soft'}">${group.active?'集中触发':'分散触发'} · ${group.hits.length} / ${group.n}</span></div>
      <div class="metrics">${stat('4 周中位涨幅',pct(group.short))}${stat('13 周中位涨幅',pct(group.ret))}${stat('较市场中位',relative)}${stat('十周线上',group.above==null?'—':(100*group.above).toFixed(1)+'%')}</div>
      <div class="heading"><h3>${discoveryRules[route][0]} · ${rows.length} 只${match?'通过交集':''}</h3><select aria-label="股票排序" id="sortStock"><option value="rps">按 13 周 RPS</option><option value="r4">按 4 周涨幅</option><option value="vol">按周量比</option></select></div>
      <div class="stock columns"><span>股票</span><span>RPS</span><span>4 周</span><span class="option">13 周</span><span class="option">周量比</span></div>
      <div id="matches">${rows.map((s,i)=>`<button class="stock" data-stock="${i}" title="查看 ${esc(s.name||s.symbol)}">
        <span><b>${esc(s.name||s.symbol)}</b><small>${esc(s.symbol)}</small>${s.danger?'<small class="tag risk">加速后转弱</small>':''}${route==='reclaim'&&s.repeated?'<small>重复反转</small>':''}</span>
        <span>${money(s.rps)}</span><span class="${changeTone(s.r4)}">${pct(s.r4)}</span><span class="option ${changeTone(s.r13)}">${pct(s.r13)}</span><span class="option">${money(s.vol)} ×</span>
        ${phases[i]?'<span class="wd-cue">'+phaseSummary(phases[i])+'</span>':''}</button>`).join('')}</div>
      <div id="inspect" class="muted" aria-live="polite">点击候选查看价格位置、峰谷变化与同业排名。</div>`
    $('sortStock').value=stockOrder
    $('sortStock').onchange=()=>{stockOrder=$('sortStock').value;render()}
    $('matches').onclick=e=>{
      const button=e.target.closest('[data-stock]')
      if(!button)return
      const s=rows[+button.dataset.stock]
      const peers=group.stocks.filter(p=>Number.isFinite(p.r13))
      const pos=s.r13==null?'—':(1+peers.filter(p=>p.r13>s.r13).length)+' / '+peers.length
      for(const el of $('matches').children)el.classList.toggle('on',el===button)
      $('inspect').innerHTML=`<div class="note"><b>${esc(s.name||s.symbol)}</b>　周收 ${money(s.close)}　十周线 ${money(s.m10)}　三十周线 ${money(s.m30)}　同行 13 周排名 ${pos}　周量比 ${money(s.vol)}　13 周 ${pct(s.r13)}</div>`+(ctx.ui?.openStockPreview?'<button id="open">个股详情与自选 ↗</button><small>详情默认展示宿主当前行情，回看请核对主图日期。</small>':'')
      const phase=phases[+button.dataset.stock]
      if(phase)$('inspect').insertAdjacentHTML('beforeend',phaseDetail(phase))
      releaseRisk?.();releaseRisk=null
      if(!demo && 'twice' in s){
        $('inspect').insertAdjacentHTML('beforeend','<button id="openRisk" aria-expanded="false">退出复核</button><div id="riskPath"></div>')
        $('openRisk').onclick=()=>{
          if(releaseRisk){releaseRisk();releaseRisk=null}
          else releaseRisk=mountRiskReview($('riskPath'),ctx,{symbol:s.symbol,name:s.name,weekDay:snapshot.day,asOf:scanDay})
          $('openRisk').setAttribute('aria-expanded',String(!!releaseRisk))
        }
      }
      if($('open'))$('open').onclick=()=>ctx.ui.openStockPreview({symbol:s.symbol,name:s.name,navList:rows.map(({symbol,name})=>({symbol,name}))})
      $('inspect').scrollIntoView({block:'nearest'})
    }
  }
  function resetMatch(){
    revision++
    match=null
    $('clear').hidden=true
    const p=plans.find(p=>p.id===$('strategy').value)
    $('run').disabled=!p
    $('notice').textContent=p?('尚未叠加 · '+p.name+'　信号 '+(p.entry_signals||[]).join('、')+'　评分 '+Object.keys(p.scoring||{}).join('、')):plans.length?'选择已发布的日线策略后按当前截面运行。交集不会改变行业统计。':'没有可用日线策略。可在宿主导入资源或发布自己的策略。'
    render()
  }
  async function load(){
    if(!demo){
      const today=cutoff(),latest=reviewFriday(today)
      $('when').max=today
      // Keep the daily cutoff for exit checks even before this week's close.
      if(!$('when').value||$('when').value>today)$('when').value=today
      const current=reviewFriday($('when').value)===latest
      $('latest').hidden=$('when').value===today
      $('nextWeek').disabled=current
    }
    const token=++generation
    revision++
    releaseRisk?.();releaseRisk=null
    snapshot=null
    leadItems=undefined
    pane.clear()
    changes?.clear()
    $('cycleReview').replaceChildren()
    plans=[]
    $('strategy').replaceChildren(new Option('不叠加策略',''))
    chosen=''
    $('content').hidden=true
    $('warning').hidden=true
    $('status').classList.remove('error')
    $('scan').disabled=true
    $('status').textContent='正在按交易周核对行业成分与行情…'
    try{
      const requestDay=$('when').value
      const data=await tools.getSnapshot(requestDay)
      if(token!==generation)return
      scanDay=requestDay
      snapshot=data
      const ths=data.source.includes('同花顺')
      const level=$('level').value
      $('level').innerHTML=ths?'<option value="l2_name">同花顺细分</option><option value="l1_name">同花顺大类</option>':'<option value="l3_name">申万三级</option><option value="l2_name">申万二级</option><option value="l1_name">申万一级</option>'
      if([...$('level').options].some(o=>o.value===level))$('level').value=level
      $('status').innerHTML='<b>'+esc(data.day)+' 收盘</b>覆盖 '+esc(data.total)+' 只股票'
      $('source').textContent=data.source+' · 13 周有效 '+data.valid+' / '+data.total+' 只 · 市场 13 周中位涨幅 '+pct(data.median)+'。回看日期是上限，只使用已结束的交易周，周五北京时间 16 点后确认。'
      $('warning').textContent=(data.lag>=7?'数据滞后，请核对同步状态。':'')+(data.weeks<49?'历史不足，无法排除重复反转。':'')
      $('warning').hidden=!$('warning').textContent
      $('content').hidden=false
      loadSwing(data,requestDay,token)
      changes?.load(requestDay,data.day)
      $('strategy').value=''
      resetMatch()
      $('notice').textContent='正在读取策略库…'
      try{
        const result=await ctx.api.screenerStrategies('stock','1d')
        if(token!==generation)return
        plans=result.presets.filter(p=>!p.research_only&&!p.library?.archived&&p.asset_types?.includes('stock')&&p.timeframes?.includes('1d'))
        $('strategy').replaceChildren(new Option('不叠加策略',''),...plans.map(p=>new Option(p.name,p.id)))
        resetMatch()
      }catch{if(token===generation)$('notice').textContent='未能读取策略库，可继续按周线筛选。'}
    }catch(error){
      if(token===generation){
        $('status').classList.add('error')
        $('status').textContent='扫描未完成。'+(error.message||'请核对本地行情和 P0。')+' 可更换日期或重新扫描。'
      }
    }finally{if(token===generation)$('scan').disabled=false}
  }
  $('run').onclick=async()=>{
    const id=$('strategy').value
    if(!id||!snapshot)return
    const token=++revision
    const day=snapshot.day
    match=null
    render()
    $('clear').hidden=true
    $('run').disabled=true
    $('notice').textContent='正在调用宿主策略引擎 · '+day
    try{
      const result=await ctx.api.screenerRunPreset(id,undefined,day,undefined,'stock','1d',true)
      if(token!==revision)return
      if(result.as_of!==day||(result.strategy&&result.strategy!==id)||!Array.isArray(result.rows)||result.rows.some(r=>!r.symbol||r.date&&r.date!==day))throw Error('日期或结果格式不一致。')
      match=new Set(result.rows.map(row=>row.symbol))
      $('notice').textContent=(demo?'离线实测 · ':'')+day+' 策略返回 '+match.size+' 只，当前仅展示与周线同时满足者。'+(result.total>result.rows.length?'策略结果有数量上限，可能遗漏候选。':'')+(result.warnings||[]).join(' ')
      $('clear').hidden=false
      chosen=''
      render()
    }catch(error){if(token===revision)$('notice').textContent='未叠加策略，显示周线原始候选。'+error.message}
    finally{if(token===revision)$('run').disabled=false}
  }
  $('clear').onclick=()=>{$('strategy').value='';resetMatch()}
  $('strategy').onchange=resetMatch
  if(!demo){
    function go(day){$('when').value=day;load()}
    $('prevWeek').onclick=()=>go(reviewFriday($('when').value,-1))
    $('nextWeek').onclick=()=>go(reviewFriday($('when').value,1))
    $('latest').onclick=()=>go(cutoff())
  }
  $('resetFilters').onclick=()=>{
    chosen='';route='trend';stockOrder='rps'
    for(const id of ['repeat','cluster','skipRun','skipVol'])$(id).checked=false
    for(const id of ['search','strategy'])$(id).value=''
    for(const id of ['order','level'])$(id).selectedIndex=0
    $('minimum').value='3'
    $('percentage').value='25'
    $('moreFilters').open=false
    resetMatch()
  }
  $('scan').onclick=load
  $('when').onchange=load
  $('routes').onclick=e=>{
    const b=e.target.closest('[data-route]')
    if(b){route=b.dataset.route;chosen='';render()}
  }
  for(const key of ['level','order','repeat','skipRun','skipVol','cluster','minimum','percentage'])$(key).onchange=()=>{chosen='';render()}
  $('search').oninput=()=>{chosen='';render()}
  load()
  return {show,journal:()=>pane.journal(),dispose(){generation++;revision++;pane.dispose();changes?.dispose();releaseRisk?.();box.remove()}}
}
