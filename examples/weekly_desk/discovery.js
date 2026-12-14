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
