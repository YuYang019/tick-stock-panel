// A parallel research view. The formal candidate array and trade decisions never read this order.
function wdQualitySnapshot(snapshot, stocks) {
  const q = snapshot.quality_v1
  if (!q?.watch_only || q.day !== snapshot.day || q.version !== 'quality-v2' ||
      !Array.isArray(q.industries) || !q.rows || !Number.isInteger(q.total)) return null
  const keys = Object.keys(stocks)
  if (keys.some(k => !q.rows[k])) return null
  const ranked = keys.filter(k => q.rows[k].rank).sort((a,b) => q.rows[a].rank - q.rows[b].rank)
  if (ranked.length !== q.total || ranked.some((k,i) => q.rows[k].rank !== i+1 ||
      q.rows[k].total !== q.total || !Number.isFinite(q.rows[k].score))) return null
  return {...q, ranked}
}

function wdCandleLabel(q) {
  const c = q?.candle
  if (!c) return ''
  const wick = c.long_upper && c.long_lower ? '双长影' : c.long_upper ? '长上影' : c.long_lower ? '长下影' : ''
  return (c.heavy ? '放量' : '') + wick
}

function wdQualityRules() {
  return `<div class="hint teal">质量分反映过去 26 周的上涨路径。分数不是胜率，也不触发交易。</div>
    <p>当周上市且非 ST，连续 36 周收盘有效，26 周涨幅与对数价格斜率均为正，才参与排名。三项在同一周取百分位，再等权平均。</p>
    <p>上涨流畅度取 27 个对数周收盘价与时间的回归拟合度。支撑周数要求周收高于十周线，且十周线向上。第三项取完整 26 周涨幅。旧版扣除最强三周的算法只保留为对照。</p><p>爆发力独立评分。连续五个周收有效时，分别计算本周和四周涨幅的全池百分位，取正涨幅中较高的分位。两期均未涨记 0，资料不足不评分。并列先看本周、再看四周涨幅和代码。</p>
    <p>并列取平均名次，原分相同按代码升序。结构完好指本周守住上行十周线。前 10% 按全榜原名次划分，默认同时要求结构完好。新进指上周不在前 10%。</p>
    <p>拟合周涨幅将对数价格回归斜率换算为每周涨幅。连续守线从本周向前数，统计近 26 周收盘连续高于十周线的周数，均线本身不必上行。这两项仅供观察。</p>
    <h3 class="gap">量价复核</h3><p>周内日均量达到此前十周日均量均值的 1.5 倍称为放量。周内高低差达到周开盘价的 5%，且影线至少占高低差一半，标为长影线。前高取此前 26 周最高价。</p>
    <p>长上影要看能否重新收复前高，长下影要看支撑是否延续。缺少开盘或高低价时不判断影线。量价只作辅助观察，不覆盖原退出规则。</p>`
}

function wdQualityNote(q, r) {
  if (!q) return ''
  const {num,pct} = weeklyUI
  const c = q.candle
  if (!c) return ''
  const text = c.rejection ? '盘中触及半年高点，周收未守住前高。下周观察能否收复。'
    : c.long_upper && c.long_lower ? '上下分歧较大，观察下周能否走出本周区间。'
    : c.long_upper ? '冲高后回落，观察上影区的抛压。'
    : c.long_lower ? (r.close > r.m10 ? '下探后周收仍在十周线上方，观察支撑。' : '下探后回升，仍需核对均线支撑。')
    : c.heavy ? '成交活跃，结合所在位置和周收盘判断。' : ''
  return `<div class="wq-volume"><b class="${c.rejection || c.heavy && c.long_upper ? 'amber' : ''}">${wdCandleLabel(q) || '周线量价'}</b>
    <div class="sm mt6">日均量比 ${Number.isFinite(r.vol)?num(r.vol)+'×':'—'}　上影 ${pct(c.upper,0,false)}　下影 ${pct(c.lower,0,false)}</div>
    <div class="sm mt6">对比此前十周日均量，主图量比按图表设置。</div>
    ${text?'<div class="md mt6">'+text+'</div>':''}</div>`
}

function wdQualityDetail(q,r) {
  if (!q) return ''
  const {btn,kv,bar,pct,num,tag} = weeklyUI
  const missing = {direction:'半年涨幅或趋势斜率未转正',history:'连续有效周线不足 36 周',invalid:'价格异常'}
  const parts = q.rank ? [
    ['上涨流畅度',pct(q.fit,1,false),'对数周收盘价的拟合度','teal'],
    ['沿十周线上行',q.hold+' / 26 周','周收站上上行十周线','blue'],
    ['完整半年涨幅',pct(q.gain26),'保留全部 26 周涨跌','violet']
  ].map(([label,value,tip,color],i) => `<div class="wq-meter">
    ${kv(label,value)}${bar(q.percentiles[i]/100,'var(--'+color+')')}
    <div class="row sm"><span>${tip}</span><span>${num(q.percentiles[i],2)} 分</span></div></div>`).join('') : ''
  const risk = q.broken || r.close != null && r.m10 && r.close < r.m10
  const state = risk ? '周收跌破十周线' : q.intact ? r.trend_rank?'本周突破':'趋势延续' : '均线待确认'
  return `<section class="wq-detail">
    ${risk?'<div class="hint amber"><b>失守十周线 · 查看持仓退出条件</b><div>周收 '+num(r.close)+'，低于十周线 '+num(r.m10)+'。不同仓位类型使用各自的退出线。</div></div>':''}
    <div class="row"><h3>趋势质量 <small>近 26 周</small></h3>${btn('qhelp','怎么看','help','link')}</div>
    ${typeof rdDetail==='function'?rdDetail(q,r):''}
    ${q.burst?`<div class="hint mt" data-burst>
      ${typeof rdSurge==='function'?'<div class="row"><b>'+rdSurge(q.burst)+'</b><small>此前三周 '+pct(rdPrior(q.burst),2)+'</small></div>':''}
      <div class="row wrap"><b>原爆发力　${num(q.burst.score,1)} 分</b><small>${q.burst.rank?'第 '+q.burst.rank+' / '+q.burst.total:'两期均未上涨'}</small></div>
      ${kv('本周 '+pct(q.burst.gain1,2),'分位 '+num(q.burst.pct1,1))}
      ${kv('四周 '+pct(q.burst.gain4,2),'分位 '+num(q.burst.pct4,1))}
      <small>取正涨幅的较高分位，独立观察，不叠加到综合分。</small></div>`:'<p class="sm mt">爆发力待补 · 需要连续五个周收和同期可比样本。</p>'}
    ${q.gain26!=null?`<div data-gain-path class="mt">${kv('完整半年涨跌',pct(q.gain26,2))}${kv('最近四周涨跌',pct(r.r4,2))}
      ${q.best_weeks?.length?`<details><summary>涨幅最强的几周</summary>
       ${q.best_weeks.map(w=>kv(esc(w.day),pct(w.gain,2))).join('')}
       <small>这些涨幅全部计入。单周强势和后续表现分别核对。</small></details>`:''}</div>`:''}
    ${q.rank?`<div class="row mt"><div><strong class="${risk?'quiet':'teal'}">${num(q.score,1)}</strong> / 100</div>
    <div class="end"><small>新版质量名次</small><div><b>${q.rank}</b> / ${q.total.toLocaleString()}</div></div></div>
    <div class="flex wrap mt6">${tag(state,risk?'amber':'teal')}${!risk&&!r.trend_rank?'本周无新突破':''}</div>
    ${q.legacy_score!=null?'<details class="sm mt6"><summary>对照旧版质量分 '+num(q.legacy_score,1)+' · 原第 '+q.legacy_rank+' 名</summary>同一截面按旧算法复算，去掉最强三周后 '+pct(q.residual,2)+'，仅供对照。</details>':''}
    <div class="mt" data-quality-path>
      ${kv('拟合周涨幅',pct(q.weekly_rate,2))}
      ${kv('连续守住十周线',q.consecutive!=null?q.consecutive+' 周':'—')}
      ${kv('最大周收回撤',pct(q.drawdown,2))}
    </div>
    ${parts}
    ${(r.strong_weeks??q.strong_weeks)!=null?kv('13 周持续强度',(r.strong_weeks??q.strong_weeks)+' / 13 周'):''}`:
    `<div class="hint mt">暂不评分 · ${q.reason==='direction'&&q.gain26>0&&q.weekly_rate!=null?'半年收涨，但拟合周涨幅为 '+pct(q.weekly_rate,2)+'，近期走强单独跟踪':missing[q.reason] || '资料不足'}。单独保留本周启动及突破信号。</div>`}
    ${wdQualityNote(q,r)}
    ${btn('qtrail:'+r.symbol,'查看往期走势与排名','history','link mt')}
    </section>`
}

function wdQualityView(ui,s,tools) {
  const {btn,link,tag,pct,num,bar,search,block,options,ret,ic} = weeklyUI
  const {spark,star,pager,st,matches,strategy,results}=tools
  const data=s.quality
  const of=k=>data.rows[k]
  const filters=[['intact','结构完好'],['top','质量前 10%'],['new','新进前 10%'],['near','回踩观察'],['off','前10% 未突破'],['broken','跌破十周线'],['all','全部']]
  function match(k,filter) {
    const q=of(k)
    if (filter==='intact') return q.intact
    if (filter==='top') return q.intact && q.top
    if (filter==='new') return q.intact && q.new
    if (filter==='near') return wdPullback(q,st(k))
    if (filter==='off') return q.intact && q.top && !st(k).trend_rank
    if (filter==='broken') return q.broken
    return true
  }
  function keys() {
    if (!data) return []
    const rows=data.ranked.filter(k=>{
      const r=st(k), c=of(k).candle
      return matches(k) && match(k,ui.filter) && (!ui.industry || r.l3_name===ui.industry) &&
        (!ui.wick || (ui.wick==='heavy_upper'?c.heavy && c.long_upper: c[ui.wick])) &&
        (!ui.qWatch || ui.watches.has(k))
    })
    if (ui.ord==='gap') rows.sort((a,b)=>Math.abs(of(a).gap)-Math.abs(of(b).gap))
    else if (ui.ord!=='rank') rows.sort((a,b)=>(st(b)[ui.ord]??-Infinity)-(st(a)[ui.ord]??-Infinity))
    return rows
  }
  function rows(visible) {
    if (!visible.length) return '<div class="empty">该范围没有匹配标的。'+btn('quality:all','重置筛选','','link')+'</div>'
    const footer=pager(visible.length)
    return `<div class="wq-row wq-head"><span>排名</span><span>标的 / 行业</span><span>近 26 周</span><span>质量分${ui.ord==='rank'?'↓':''}</span>
      <span>RPS13</span><span>周收盘</span><span>距十周线</span><span>本周状态</span><span></span></div>`+
      visible.slice(ui.page*10,ui.page*10+10).map(k=>{
        const q=of(k),r=st(k),wick=wdCandleLabel(q)
        const status=q.broken?'失守十周线':!q.intact?'均线待确认':r.trend_rank?'本周突破':q.new?'新进前 10%':'趋势延续'
        return `<div class="wq-row" data-a="stk:${k}" role="button" tabindex="0"><span class="${q.rank<4?'rank':'quiet'}">${q.rank}</span>
          <div class="clip"><b>${esc(r.name||k)}</b><small class="wq-hide">　${k.slice(0,6)}</small>
          <div class="clip sm mt6">${esc(r.l3_name||'—')}${r.concepts?.length?' · '+esc(r.concepts[0]):''}</div></div>
          <div>${spark(q.path,q.broken?'var(--amber)':'var(--teal)',155,38)}</div>
          <b class="${q.broken?'quiet':'teal'}">${num(q.score,1)}</b><span>${num(r.rps,1)}</span>
          <div>${num(r.close)}<div class="sm">${ret(weeklyUI.ratio(r.close,r.prev_close),2)}</div></div>
          <span class="${q.broken?'amber':''}">${pct(q.gap,2)}</span><div>${tag(status,q.broken?'amber':q.intact?'teal':'blue')}
          ${wick?'<div class="sm mt6">'+wick+'</div>':''}</div>${star(k)}</div>`
      }).join('')+footer
  }
  function select(id,entries,current,label) {
    return '<select class="select" id="'+id+'" aria-label="'+label+'">'+entries.map(([k,t])=>'<option value="'+k+'" '+(k===current?'selected':'')+'>'+t+'</option>').join('')+'</select>'
  }
  function list() {
    if (!data) return '<div class="hint amber">趋势质量需要当周历史股票池和完整周线。可先查看原有路线。</div>'
    return `${ui.filter==='near'?'<div class="hint gap">试用筛选 · 质量前 10% 且结构完好，周收回落至上行十周线上方 3% 以内，当周未突破。仅观察，不触发交易。</div>':''}<div class="panel found gap"><div class="row wrap control">
      ${search(ui.keyword,'名称、代码、行业或概念')}
      <div class="flex wrap">${btn('qhelp','评分规则','help','link')}
      ${select('wick',[['','全部量价'],['heavy','放量'],['long_upper','长上影'],['long_lower','长下影'],['heavy_upper','放量长上影'],['rejection','冲高未守前高']],ui.wick,'量价筛选')}
      ${select('sort',[['rank','质量排名'],['rps','相对强度'],['gap','靠近十周线'],['vol','周量比']],ui.ord,'排列顺序')}</div></div>
      <div class="row control wrap wq-filter">${options(filters,'filter',ui.filter)}
      <div class="flex wrap">${ui.industry?btn('qclear',esc(ui.industry),'close','ch on'):''}${btn('qwatch','已星标','star',ui.qWatch?'ch on':'ch')}</div></div>
      <div class="wd-source">保留原始名次 · 共 ${data.total.toLocaleString()} 只参与评分。${data.days.length<2?'上周资料不足，无法判断新进。':''}${s.conceptDay?'概念快照 '+esc(s.conceptDay):'当时无可用概念快照'}。</div>
      ${strategy()}<div id="results">${results()}</div></div>`
  }
  function peers(){
    const groups=data.industries
    if (!groups.length) return '<div class="hint">尚无符合条件且有效样本至少 5 家的行业。</div>'
    const current=groups[ui.group]||groups[0]
    const change=g=>g.counts.length===5&&g.counts[0]!=null?g.count-g.counts[0]:null
    return `<div class="wq-peers grid">
      <section class="panel">${block('行业共振',tag('申万三级'))}
      <div class="wq-sector sm"><span>行业</span><span>高质量 / 有效</span><span>行业占比</span><span>4 周增减</span></div>
      <div class="wq-industries">${groups.map((g,i)=>{
        const delta=change(g)
        return `<button data-a="qgroup:${i}" class="wq-sector ${g===current?'active':''}">
          <b>${esc(g.name)}</b><span>${g.count} / ${g.valid}</span><div>${pct(g.count/g.valid,1,false)}${bar(g.count/g.valid)}</div>
          <b class="${delta>0?'teal':delta<0?'amber':''}">${delta==null?'—':(delta>0?'+':'')+delta}</b></button>`
      }).join('')}</div></section>
      ${groupDetail(current)}</div>`
  }
  function groupDetail(current,preview=false){
    const {name,count,valid,counts}=current
    const leaders=members(current).filter(k=>!preview||ui.original||!wdOmit(ui.preferences,k,st(k)))
    return `<section><div class="panel pad"><div class="row"><h2>${esc(name)}</h2><b>${pct(count/valid,1,false)}</b></div>
      <div class="mt"><b class="big teal">${count}</b> / ${valid} 家　前 10% 且结构完好</div>
      <div class="wq-bars">${counts.map((x,i)=>`<div><b>${x??'—'}</b><i style="height:${(x||0)/Math.max(...counts,1)*85}px"></i>${data.days[i].slice(5)}</div>`).join('')}</div></div>
      <div class="panel gap">${block('领先标的',preview?link('qsHome','全部行业'):link('qindustry','查看行业质量榜'))}
      ${leaders.map(k=>`<button class="wq-peer" data-a="${preview?'peek':'stk'}:${k}"><b>${esc(st(k).name||k)}</b>${spark(of(k).path)}<b class="teal">${num(of(k).score,1)}<small class="quiet" style="display:block">第 ${of(k).rank} 名</small></b><span>${pct(of(k).gap)}</span>${ic('next')}</button>`).join('')}</div>
      <p class="sm mt">依次为近 26 周走势、质量分、距十周线。按各周有效成分统计，至少 5 家有完整周线，缺档显示为 —。</p></section>`
  }
  function members(g=data?.industries[ui.group] || data?.industries[0]){
    return g?data.ranked.filter(k=>st(k).l3_name===g.name && match(k,'top')):[]
  }
  return {list, rows, keys, peers, members, groupDetail}
}

// Only the anonymous blind test uses relative prices without dates or symbols.
function wdCandles(bars,lo,hi) {
  const width=474,height=258,size=(width-6)/bars.length
  const y=v=>12+(hi-v)*232/(hi-lo||1),x=i=>4+size*(i+.5)
  const grid=Array.from({length:5},(_,i)=>
    `<path d="M0 ${y(hi-(hi-lo)*i/4)}h${width}" stroke="var(--bd)"/>`).join('')
  const series=bars.map(([o,h,l,c],i)=>{
    const color=c>=o?'var(--red)':'var(--green)'
    return `<path d="M${x(i)} ${y(h)}V${y(l)}" stroke="${color}"/>
      <rect x="${x(i)-size*.29}" width="${size*.58}" y="${y(Math.max(c,o))}" height="${Math.max(Math.abs(y(o)-y(c)),1)}" fill="${color}"/>`
  }).join('')
  function average(index,color) {
    const path=bars.map((b,i)=>b[index]==null?'':(bars[i-1]?.[index]==null?'M':'L')+x(i)+' '+y(b[index])).join(' ')
    return `<path d="${path}" fill="none" stroke="var(--${color})" stroke-width="1.7"/>`
  }
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="匿名相对价格和十周线">${grid}${series}${average(4,'amber')}</svg>`
}

async function wdQualityReview(node,ctx,asOf,day,symbol,onDay) {
  const {num,pct,tag,table} = weeklyUI
  const query='quality-review?as_of='+asOf+(symbol?'&symbol='+encodeURIComponent(symbol):'')
  const read=async reveal=>{
    const reply=await ctx.api.extensionRequest('research.weekly-desk',query+(reveal?'&reveal=true':''),{timeoutMs:120000})
    if(reply.day!==day)throw Error('观察日期不一致，请刷新。')
    return reply
  }
  function fail(e){
    node.innerHTML='<div class="hint amber">'+esc(e.message||'历史数据不可用')+'</div><button class="btn mt" data-retry-study>重试</button>'
    node.querySelector('[data-retry-study]').onclick=()=>wdQualityReview(node,ctx,asOf,day,symbol,onDay)
  }
  node.innerHTML='<div class="hint" role="status">正在按各周的历史股票池重建对照…</div>'
  try {
    const study=await read(false)
    if(!node.isConnected)return
    if(symbol){
      if(study.symbol!==symbol)throw Error('标的不一致，请重试。')
      const rows=study.records.filter(r=>swingValidDay(r.day)&&r.day<=day).reverse()
      if(!rows.length)throw Error('所选区间暂无可用记录。')
      node.innerHTML=`<div class="hint mb">近 65 个交易周 · 仅列当时在池周。点击日期查阅截至当周的证据。未评分不影响原突破信号。</div>`+
        table(['观察周','当周状态','周收盘','质量分','质量名次','突破名次','距十周线'],rows.map((r,i)=>{
          const state=r.broken?tag('失守十周线','amber'):r.trend?tag('趋势突破','blue'):r.intact?tag('趋势延续','teal'):r.rank?'均线待确认':'暂不评分'
          return `<tr data-index="${i}"><td class="left"><button class="link">${r.day}</button></td><td>${state}</td>
            <td>${num(r.close)}</td><td>${num(r.score,1)}</td><td>${r.rank?r.rank+' / '+r.total:'—'}</td>
            <td>${r.trend?r.trend+' / '+r.trend_total:r.trend_total==null?'—':'未入池'}</td><td>${pct(r.gap)}</td></tr>`
        }).join(''))
      node.querySelectorAll('tr[data-index]').forEach(tr=>{tr.onclick=()=>onDay(rows[tr.dataset.index].day,symbol)})
      return
    }
    const {observation,pairs}=study
    if(!pairs?.length || !swingValidDay(observation) || observation>=day)throw Error('该周没有涨幅相近且周线完整的对照组。')
    let group=0,revealed=null
    function show(vote='',after=false){
      const pair=vote?revealed.pairs[group]:pairs[group]
      const values=pair.flatMap(r=>r.bars.flat())
      const lo=Math.min(...values),hi=Math.max(...values)
      node.innerHTML=`<div class="row wrap mb"><h3>如果只看周线，你更愿意持有哪一只？</h3>${tag((group+1)+' / '+pairs.length)}</div>
        <p>观察日 ${observation} · 近 26 周涨幅相近，按期初价格归一化，同一纵轴。金线为十周线。</p>
        <div class="grid wq-pair">${pair.map((r,i)=>{
          const id=i?'B':'A'
          return `<div class="panel pad ${vote===id?'chosen':''}"><div class="row">
            <h3>${id}　${vote?esc(r.name):'匿名标的'}</h3>${vote?tag('质量 '+num(r.score,1),'teal'):''}</div>
            ${wdCandles(r.bars,lo,hi)}${vote?
              `<div class="row"><span>观察期涨幅</span><b>${pct(r.gain)}</b></div>
              ${after?'<div class="row mt"><span>随后 13 周涨幅</span><b>'+pct(r.after)+'</b></div>':''}
              <button class="link mt" data-observe="${i}">查看当时依据</button>`:
              `<button class="btn field" data-vote="${id}">选择 ${id}</button>`}</div>`
        }).join('')}</div><div class="row wrap gap">${vote?
          `<b>你的选择　${vote}</b>${after?'截至 '+day+'，仅展示区间涨幅，不模拟成交。':'<button class="btn" data-after>揭示随后 13 周</button>'}
          <button class="btn primary" data-next-pair>下一组</button>`:
          '<button class="btn" data-vote="都不选">都不选</button><small>选择后显示名称与评分，不保存个人判断。</small>'}</div>`
      node.querySelectorAll('[data-vote]').forEach(b=>b.onclick=async()=>{
        node.querySelectorAll('[data-vote]').forEach(t=>{t.disabled=true})
        try{
          revealed=await read(true)
          if(!node.isConnected)return
          if(revealed.observation!==observation || JSON.stringify(revealed.pairs[group]?.map(r=>r.bars))!==JSON.stringify(pair.map(r=>r.bars)))
            throw Error('对照行情已更新，请重试。')
          show(b.dataset.vote)
        }catch(e){fail(e)}
      })
      node.querySelectorAll('[data-observe]').forEach(b=>b.onclick=()=>onDay(observation,pair[b.dataset.observe].symbol))
      const next=node.querySelector('[data-next-pair]'),reveal=node.querySelector('[data-after]')
      if(next)next.onclick=()=>{group=(group+1)%pairs.length;show()}
      if(reveal)reveal.onclick=()=>show(vote,true)
    }
    show()
  }catch(e){fail(e)}
}
