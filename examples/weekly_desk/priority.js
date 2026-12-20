// Public market observations only. No score changes the official arrays or the account queue.
const wdModels={
  general:['综合研究',[25,25,20,15,15]],
  push:['趋势延续',[25,30,20,15,10]],
  start:['突破启动',[25,10,30,20,15]],
  pull:['回踩质量',[15,30,25,15,15]],
  repair:['反转修复',[25,10,30,20,15]],
  risk:['风险复核',[30,25,20,15,10]]
}
function wdFactors(m){
  return m==='risk'?['结构破坏','均线失守','量价承压','高位回撤','相对弱势']:
    ['相对领先','趋势质量',m==='pull'?'回踩位置':m==='repair'?'修复程度':'当前结构',m==='pull'?'缩量承接':'量价表现','行业广度']
}
function wdOptions(rules){
  return rules.advanced?JSON.parse(JSON.stringify(rules.advanced)):{
    pressure:{enabled:false,budget:.01,gap:.05},volume:1.5,daily_move:.08,weekly_move:.1,
    weights:Object.fromEntries(Object.entries(wdModels).map(([k,v])=>[k,v[1].slice()]))
  }
}
function wdValidOptions(a){
  const keys=(x,y)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join('|')===Object.keys(y).sort().join('|')
  const range=(v,x)=>Number.isFinite(v)&&v>0&&v<=x
  if(!keys(a,wdOptions({}))||!keys(a.pressure,wdOptions({}).pressure)||!keys(a.weights,wdModels)||
     typeof a.pressure.enabled!=='boolean'||!range(a.pressure.budget,1)||!Number.isFinite(a.pressure.gap)||a.pressure.gap<0||a.pressure.gap>=1||
     !range(a.volume,100)||!range(a.daily_move,5)||!range(a.weekly_move,5))throw Error('请核对风险预算、额外跌幅和观察参数。')
  for(const [k,values] of Object.entries(a.weights)){
    if(!Array.isArray(values)||values.length!==5||values.some(x=>!Number.isInteger(x)||x<0||x>100)||values.reduce((a,b)=>a+b,0)!==100)
      throw Error(wdModels[k][0]+'的五项权重合计必须为 100，请在评分权重中调整。')
  }
}
function wdRuleExtra(){
  const input=(key,title,unit='%')=>'<label>'+title+'<span class="field"><input aria-label="'+title+'" name="'+key+'" type="number" step="any">'+unit+'</span></label>'
  return '<details><summary>压力限仓与分型观察参数</summary><label class="wr-toggle mt"><input type="checkbox" name="budgetEnabled">启用压力限仓</label><small>默认仅作对照。开启后按原仓和新增股数合计压力向下限仓，不承诺最大亏损。</small><div class="grid g2 mt">'+
    input('budget','单笔风险占净值')+input('gap','跌穿后额外下跌')+input('volume','分型放量倍数','倍')+input('daily_move','日线前十日涨跌')+input('weekly_move','周线前四周涨跌')+'</div><small>分型参数仅改变本页研究观察。盘后归档、公开 Agent 接口与历史结果沿用各自版本。</small></details>'+
    '<details><summary>分类评分权重</summary><small>每行合计 100。只改变研究排序，原始名次、交易条件不变。</small>'+
    Object.keys(wdModels).map(m=>'<h3 class="mt">'+wdModels[m][0]+'</h3><div class="wd-weights">'+wdFactors(m).map((x,i)=>input(m+i,x,'')).join('')+'</div>').join('')+'</details>'
}
function wdOptionFields(form,source){
  const get=k=>form.elements.namedItem(k),a=wdOptions(source||{})
  function field(k,obj,id,scale=1){
    if(source)get(k).value=Number((obj[id]*scale).toFixed(8))
    else obj[id]=get(k).valueAsNumber/scale
  }
  if(source)get('budgetEnabled').checked=a.pressure.enabled
  else a.pressure.enabled=get('budgetEnabled').checked
  for(const k of ['budget','gap'])field(k,a.pressure,k,100)
  for(const k of ['volume','daily_move','weekly_move'])field(k,a,k,k==='volume'?1:100)
  for(const m of Object.keys(wdModels))for(let i=0;i<5;i++)field(m+i,a.weights[m],i)
  return a
}
const wdRankGroups=[
 ['机会',[['first','本周先看'],['picks','精选三只'],['trend','趋势突破'],['alert','启动预警'],['quality','优质趋势'],['near','回踩观察'],['cycle','周期反转'],['leaders','价格领先'],['custom','自设突破'],['stars','星标'],['all','全市场']]],
 ['走势',[['emerge','启动与再突破'],['run','主升推进'],['surge','放量新高'],['rhythm','推进节奏'],['swing','峰谷变化'],['struct','回试与修复'],['early','提前观察'],['shocks','超跌反弹']]],
 ['复核',[['debate','高位分歧'],['weakness','区间失守'],['volume','量价风险'],['daily','日线预警']]]
]
const wdLabels=Object.fromEntries(wdRankGroups.flatMap(g=>g[1]))
function wdRankModel(k){
  if(['debate','weakness','volume','daily'].includes(k))return 'risk'
  if(['cycle','early','shocks','struct'].includes(k))return 'repair'
  if(k==='near')return 'pull'
  if(['alert','emerge','surge','custom'].includes(k))return 'start'
  return ['trend','quality','leaders','run','rhythm','picks'].includes(k)?'push':'general'
}
function wdRankSort(keys,metric){
  return keys.map((k,i)=>({k,i,v:metric(k)})).sort((x,y)=>
    Number(Number.isFinite(y.v))-Number(Number.isFinite(x.v))||
    (Number.isFinite(x.v)&&Number.isFinite(y.v)?y.v-x.v:0)||x.i-y.i).map(x=>x.k)
}
function wdPools(s){
  const lists=Object.fromEntries(Object.keys(wdLabels).map(k=>[k,[]]))
  lists.picks=s.top.slice()
  for(const [k,r] of Object.entries(s.stocks)){
    const x=s.insights.rows[k],q=s.quality?.rows[k]
    if(!x)continue
    const has=(...which)=>which.some(t=>x.signals.includes(t)),stage=x.daily.stage
    const matches={
      trend:r.trend_rank,alert:weeklyAlert(s,r),quality:q?.top&&q.intact,near:wdPullback(q,r),cycle:r.reversal_rank,
      leaders:has('leader'),custom:r.plan_trend,all:true,emerge:['突破启动','再突破','连续上攻','反弹上攻'].includes(stage),
      run:stage==='主升推进',surge:has('surge','high'),rhythm:has('impulse','wave','weak5'),swing:has('up','down','lowerhigh','dow','dowrisk'),
      struct:has('retest','c3','breakout','failure'),early:has('spring','c1','c2'),shocks:has('rebound','weeklow'),
      debate:stage==='高位分歧',weakness:stage.includes('失守'),volume:has('cSell','upthrust','stall','climax','wk','high','blade'),
      daily:has('surge','high','blade','rebound')
    }
    for(const [key,yes] of Object.entries(matches))if(yes)lists[key].push(k)
  }
  const order={trend:k=>-s.stocks[k].trend_rank,cycle:k=>-s.stocks[k].reversal_rank,quality:k=>-s.quality.rows[k].rank,
    near:k=>-s.quality.rows[k].gap,alert:k=>s.stocks[k].alert_rps,custom:k=>s.stocks[k].plan_rps}
  for(const k of Object.keys(lists))if(!['first','picks','all'].includes(k))lists[k]=wdRankSort(lists[k],order[k]|| (key=>s.stocks[key].rps))
  const source={},all=['picks','trend','alert','quality','near','cycle','leaders','custom','emerge','run','surge','rhythm','struct','early','shocks'].flatMap(k=>{
    for(const code of lists[k])(source[code]??=[]).push(k)
    return lists[k]
  })
  lists.first=[...new Set(all)]
  return {lists,source,count:all.length}
}
function wdRankSize(){
  try{const n=Number(localStorage.getItem('weekly-desk.rank-size'));if(Number.isSafeInteger(n)&&n>=1)return n}catch{}
  return 10
}
function wdBreadthText(r,x){
  const {pct}=weeklyUI
  const base=(r.l3_name||'细分行业')+' '+x.above+'/'+x.peers+' 家站上十周线'
  const fill=x.breadth_fill
  if(!fill)return base
  const scope=x.breadth_source==='l2'?r.l2_name||'二级行业':r.l1_name||'一级行业'
  const prior=fill.peers?scope+'其余 '+fill.above+'/'+fill.peers+' 家':'中性值 50%'
  return (x.peers?base:'细分行业无有效样本')+'，缺口 '+pct(fill.weight,0,false)+' 参考'+prior+'，计分广度 '+pct(x.industry_breadth,1,false)
}
function wdRankFacts(s,k,m){
  const {num,pct}=weeklyUI
  const x=s.insights.rows[k],r=s.stocks[k],q=s.quality.rows[k],d=x.daily,risk=m==='risk'
  const name=t=>s.insights.labels[t]
  return risk?[
    x.signals.filter(t=>['blade','failure','stall','dowrisk','climax','upthrust','high'].includes(t)).map(name).join('、')||d.stage,
    '十周 '+num(r.m10)+' · 二十四周 '+num(r.m24),
    '周收位置 '+pct(x.location,0,false)+' · 量比 '+num(r.vol),
    '距前 26 周高 '+pct(x.from_high),'13 周强度 '+num(r.rps,1)
  ]:[
    (['repair','start'].includes(m)?'4 周强度 '+num(x.rps4,1):'13 周强度 '+num(r.rps,1))+' · '+(x.peer==null?'同行不足':'行业前 '+pct(x.peer,1,false)),
    (q.reason==='direction'?'半年趋势未向上':'质量 '+num(q.score,1))+' · 强势 '+(x.power??'—')+'/13 周',
    m==='pull'?'距十周线 '+pct(q.gap,2):m==='repair'?'十周 '+num(r.m10)+' · 二十四周 '+num(r.m24):d.stage+' · 四周前高 '+num(x.h4),
    '量比 '+num(r.vol)+' · 周收位置 '+pct(x.location,0,false),
    wdBreadthText(r,x)]
}
function wdRankDetails(s,k,m){
  const x=s.insights?.rows[k]
  if(!x)return ''
  const z=x.scores[m],weights=s.insights.weights[m],facts=wdRankFacts(s,k,m),ratio=z.coverage>=80?100/z.coverage:1
  const tags=(s.priority.source[k]||[]).map(t=>wdLabels[t])
  return '<div class="wp-breakdown '+(m==='risk'?'wp-danger':'')+'"><div class="row wrap"><b>'+esc(s.stocks[k].name)+' · '+wdModels[m][0]+'　'+weeklyUI.num(z.total,1)+' / 100</b><small>有效权重 '+z.coverage+'%</small></div><div class="wp-factors">'+
    wdFactors(m).map((label,i)=>'<div><div class="row"><span>'+label+'</span><b>'+weeklyUI.num(z.parts[i],1)+' / '+(z.parts[i]==null?'—':weeklyUI.num(weights[i]*ratio,z.coverage===100?0:1))+'</b></div>'+weeklyUI.bar(weights[i]?Math.min(1,(z.parts[i]||0)/(weights[i]*ratio)):0,'var(--wp-color)')+'<small>'+esc(z.parts[i]==null?'数据不足':facts[i])+'</small></div>').join('')+'</div>'+
    '<small>'+(tags.length?'同时命中 '+tags.join('、')+'。':'')+'重复入榜不加分。'+(m==='risk'?'风险越高越需复核。':'仅供安排研究顺序，不代表胜率。')+'</small></div>'
}
function wdConclusion(ui,s,k){
  const r=s.stocks[k],x=s.insights?.rows[k],held=ui.recapHeld?.find(i=>i.symbol===k)
  const position=ui.summary?.held.find(i=>i.symbol===k)
  if(!held&&position)return [position.label,position.reason,position.weak?'amber':'blue']
  if(held&&['退出','减仓','待核对'].includes(held.action))return [{退出:'考虑退出',减仓:'考虑减仓',待核对:'补齐持仓资料'}[held.action],held.reason,'amber']
  if(held&&x?.signals.some(t=>['blade','failure','high','climax','stall','upthrust','weekhigh'].includes(t)))return ['留意回落','关注支撑与利润回吐','amber']
  if(held)return [held.action==='持有'?'继续持有':held.action==='加仓'?'考虑加仓':held.action,held.reason,'teal']
  if(s.market.state!=='up')return ['仅观察',s.market.state==='transition'?'仅空仓时考虑周期反转':'暂停趋势新增','quiet']
  if(r.r13>ui.rules.maxGain)return ['暂不追高','13 周涨幅超过 '+weeklyUI.pct(ui.rules.maxGain,0,false),'amber']
  if(!r.close||!r.plan_ma)return ['待核对','缺少有效价格或均线','quiet']
  if(r.close<r.plan_ma)return ['等待修复','未守住 '+ui.rules.exitWeeks+' 周线','quiet']
  if(r.danger||r.twice)return ['仅观察','已有转弱迹象','amber']
  if(!r.plan_trend)return ['继续跟踪','等待有效突破','quiet']
  if(ui.accountBlock)return ['暂不新增',ui.accountBlock,'quiet']
  return ['建仓候选','到持仓页核对额度','teal']
}


// Lists have already been calculated independently of private account data.
function wdRankView(ui,s,{spark,star,strategy,mini}){
  if(typeof wdShortView==='function'&&ui.shortView!=='all')return wdShortView(ui,s,mini)
  const {tag,btn,search,num,ret,pct,ratio}=weeklyUI
  const cat=ui.category||'first',m=wdRankModel(cat),risk=m==='risk'
  const {lists,count}=s.priority
  const universe=id=>id==='stars'?[...ui.watches].filter(k=>s.stocks[k]):lists[id]
  function listed(){
    const keys=universe(cat).filter(k=>{
      const r=s.stocks[k]
      return (!ui.sector||ui.sector===r.l1_name)&&(!ui.allow||ui.allow.has(k))&&(!ui.skipHot||risk||!(r.r13>ui.rules.maxGain))&&
        (!ui.keyword||[k,r.name,r.l1_name,r.l3_name,...(r.concepts||[])].join(' ').toLowerCase().includes(ui.keyword.toLowerCase()))
    })
    if(ui.ord==='original')return keys
    return wdRankSort(keys,k=>ui.ord==='burst'?(s.quality.rows[k].burst?-1*(s.quality.rows[k].burst.rank??s.quality.rows[k].burst.total+1):null):ui.ord==='quality'?s.quality.rows[k].score:
      ['r4','vol','rps'].includes(ui.ord)?s.stocks[k][ui.ord]:s.insights.rows[k].scores[m].total)
  }
  function row(k,i){
    const r=s.stocks[k],x=s.insights.rows[k],d=x.daily,q=s.quality.rows[k],z=x.scores[m]
    const [conclusion,reason,color]=wdConclusion(ui,s,k)
    const origin=cat==='cycle'&&r.reversal_rank?'收复原榜 #'+r.reversal_rank:
      ['quality','near'].includes(cat)&&q.rank?'质量原榜 #'+q.rank:
      r.trend_rank?'突破原榜 #'+r.trend_rank:r.reversal_rank?'收复原榜 #'+r.reversal_rank:
      q.rank?'质量原榜 #'+q.rank:'强势 '+(x.power??'—')+' / 13 周'
    const phase=risk?(x.signals.filter(a=>['blade','failure','stall','upthrust','climax','high'].includes(a)).map(a=>s.insights.labels[a])[0]||d.stage):d.stage
    const measure={burst:'爆发力 '+num(q.burst?.score,1),r4:'4 周 '+pct(r.r4),quality:'质量 '+num(q.score,1),rps:'强度 '+num(r.rps,1),vol:'量比 '+num(r.vol)}[ui.ord]||
      (x.signals.includes('leader')?'价格领先 · 前 '+pct(x.peer,1,false):'同行守线 '+x.above+'/'+x.peers)
    const reasons=['trend','quality','near','alert','cycle','leaders']
    const via=reasons.includes(cat)?cat:reasons.find(id=>s.priority.source[k]?.includes(id))
    const badge=via&&!risk?wdPickTag(via,wdLabels[via]):tag(esc(phase),risk?'amber':'blue')
    const open=ui.scoreKey===k
    return '<article class="wp-row" role="button" tabindex="0" data-a="stk:'+k+'">'+
      '<button class="wp-score" aria-label="'+esc(r.name)+'评分明细" aria-expanded="'+open+'" data-a="parts:'+k+'"><span class="row"><small>'+String(i).padStart(2,'0')+'</small><b>'+num(z.total,1)+'</b></span>'+weeklyUI.bar((z.total||0)/100,'var(--wp-color)')+'<small>'+(z.total==null?'资料不足':z.coverage<100?'部分数据':open?'收起 ↑':risk?'风险分 ⌄':'研究分 ⌄')+'</small></button>'+
      '<span><b>'+esc(r.name||k)+'</b><small>'+k.slice(0,6)+' · '+esc(r.l3_name||r.l1_name||'暂无行业')+'</small></span>'+
      '<span>'+spark(x.path,risk?'var(--amber)':'var(--teal)')+'</span><span><b>'+num(r.close)+'</b><small>'+ret(ratio(r.close,r.prev_close),2)+'</small></span>'+
      '<span class="pick-cell">'+badge+'<small>'+origin+'</small>'+(via&&!risk?'<small>'+esc(phase)+'</small>':'')+'</span>'+
      '<span>'+measure+'<small>13 周 '+pct(r.r13)+' · '+esc(r.concepts?.[0]||r.l1_name||'—')+'</small></span>'+
      '<span><b class="'+color+'">'+conclusion+'</b><small>'+esc(reason)+'</small></span>'+
      '<span>'+num(r.vol)+' ×<small>强度 '+num(r.rps,1)+'</small></span>'+star(k)+'</article>'+(open?wdRankDetails(s,k,m):'')
  }
  function results(){
    const keys=listed(),n=keys.length,pages=Math.max(1,Math.ceil(n/ui.size))
    ui.page=Math.max(0,Math.min(pages-1,ui.page))
    const from=ui.size*ui.page,view=keys.slice(from,from+ui.size),hot=view.filter(k=>s.stocks[k].r13>ui.rules.maxGain).length
    const nav=(ui.page?btn('pg:'+(ui.page-1),'上一批','prev','link'):'')+'<span class="quiet">'+(1+ui.page)+' / '+pages+'</span>'+(ui.page+1<pages?btn('pg:'+(ui.page+1),'下一批','next','link'):'')
    const match=ui.keyword&&Object.keys(s.stocks).find(k=>k===ui.keyword.toUpperCase()||k.slice(0,6)===ui.keyword||s.stocks[k].name===ui.keyword)
    const locate=match?'<div class="flex wrap mt">'+esc(s.stocks[match].name||match)+btn('stk:'+match,'查看本周证据','stock','link')+btn('past:'+match,'查往期趋势','history','link')+'</div>':''
    return locate+'<div class="row wrap mt"><div class="sm"><b class="teal">'+wdLabels[cat]+(ui.sector?' · '+esc(ui.sector):'')+' · 第 '+(ui.page+1)+' 页</b>　当前 '+n.toLocaleString('zh-CN')+' 只'+(n?'　第 '+(from+1)+'–'+(from+view.length)+' 名':'')+
      (!risk&&hot?'<span class="amber">　这批有 '+hot+' 只涨幅超限</span>':'')+'</div><div class="flex sm">'+nav+'</div></div>'+
      (n?'<div class="wp-row wp-head"><span>名次 / '+(risk?'风险分':'评分')+'</span><span>标的 / 行业</span><span>近 26 周</span><span>周收 / 涨跌</span><span>入选原因 / 原榜</span><span>相对位置 / 概念</span><span>本周结论 / 限制</span><span>量比 / 强度</span></div>'+
        view.map((k,i)=>row(k,from+i+1)).join('')+'<div class="row wrap mt"><small>点分数看依据　·　星标仅留在本页</small><div class="flex">'+nav+'</div></div>':
        '<div class="empty">未找到匹配标的。'+btn('clearRank','清空筛选','','link')+'</div>')
  }
  function find(){
    const source=universe(cat).length
    const groups=new Map()
    for(const k of universe(cat)){
      const sector=s.stocks[k].l1_name
      if(sector)groups.set(sector,(groups.get(sector)||0)+1)
    }
    if(ui.sector&&!groups.has(ui.sector))groups.set(ui.sector,0)
    const sectors=[['',source],...[...groups].sort((a,b)=>b[1]-a[1])]
    const sidebar=ui.sectors?'<aside class="wp-sectors"><b>行业筛选</b><small>当前分类入选数</small>'+
      sectors.map(([name,n])=>btn('sector:'+encodeURIComponent(name),esc(name||'不限行业')+' <span>'+n+'</span>','','wp-cat '+(name===(ui.sector||'')?'on':''))).join('')+'</aside>':''
    return (typeof wdShortSwitch==='function'?wdShortSwitch(ui,s):'')+'<section class="panel pad wp-board '+(risk?'wp-danger':'')+'">'+(ui.fromHome?btn('v:0','返回本周观察','back','link mb'):'')+'<div class="row wrap"><div class="flex wrap"><h2>'+(typeof wdShortSwitch==='function'?'全部分类':'机会发现')+'</h2>'+tag(s.day)+tag(weeklyUI.marketNames[s.market.state][0],'amber')+
      (ui.accountBlock?tag(esc(ui.accountBlock)):'')+'</div><div class="flex wrap">'+btn('sectors','行业筛选'+(ui.sector?' · '+esc(ui.sector):''),'filter',ui.sectors?'btn teal':'btn')+btn('boards','更多榜单','','link')+btn('export','交给金融 Agent','agent','link')+search(ui.keyword,'名称、代码、行业或概念')+'</div></div>'+
      '<div class="wp-cats '+(ui.moreCats?'wp-show':'')+'">'+wdRankGroups.map(([label,pairs])=>'<div><small>'+label+'</small>'+pairs.map(([k,name])=>btn('category:'+k,name+' <span>'+universe(k).length+'</span>','','wp-cat '+(k===cat?'on':''))).join('')+'</div>').join('')+btn('moreCats',ui.moreCats?'收起分类 ↑':'全部分类 ↓','','wp-more link')+'</div>'+
      '<div class="wp-board-grid">'+sidebar+'<div class="wp-main"><div class="wp-breakdown"><div class="row wrap"><div class="flex wrap"><b>'+wdModels[m][0]+'</b>'+(cat==='first'?'合并 '+count+' 次入选，去重后 '+source+' 只':wdLabels[cat]+' · '+source+' 只')+'</div>'+
      '<div class="flex wrap"><select class="select" id="sort" aria-label="排序方式">'+[['score',risk?'风险分 ↓':'分类评分 ↓'],['original',cat==='first'?'合并原序':'原始顺序'],['quality','质量分 ↓'],['burst','爆发力 ↓'],['rps','13 周强度 ↓'],['r4','近 4 周涨幅 ↓'],['vol','量比 ↓']].map(([k,v])=>'<option value="'+k+'" '+(ui.ord===k?'selected':'')+'>'+v+'</option>').join('')+'</select>'+
      '<label>每页 <input type="number" class="select" aria-label="每页只数" min="1" step="1" id="wp-size" value="'+ui.size+'"> 只</label>'+
      (risk?'<b>分高代表更需复核风险</b>':'<label><input type="checkbox" id="wp-skip" '+(ui.skipHot?'checked':'')+'> 隐藏 13 周涨幅超 '+pct(ui.rules.maxGain,0,false)+'</label>')+'</div></div>'+
      '<details><summary>'+wdFactors(m).map((x,i)=>x+' '+s.insights.weights[m][i]).join('　')+'　评分说明</summary><div class="sm mt">按全池数据计算，再对当前筛选结果完整排序。相同分数保留原序。缺项按有效权重折算，不足 80% 不评分。点击分数看分项。不同组只在同一口径内比较。交易规则中可调整权重。研究分不代表预期收益，不影响原榜或仓位。</div></details></div>'+
      '<div id="results">'+results()+'</div>'+strategy()+'</div></div></section>'
  }
  return {listed,results,find}
}
