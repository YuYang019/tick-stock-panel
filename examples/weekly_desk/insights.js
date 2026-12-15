// The public snapshot and the later after-close tape have distinct clocks.
function wdCheckInsights(x,s){
  if(!x||x.version!=='structure-1'||x.day!==s.day||x.source_id!==s.swing.source_id||
    !x.rows||!x.labels||x.breadth?.days?.at(-1)?.day!==s.day||
    s.stocks.some(r=>{
      const v=x.rows[r.symbol]
      return !v||v.daily?.as_of!==s.day||v.weekly?.as_of!==s.day||v.month>s.day||
        !Array.isArray(v.signals)||!Array.isArray(v.path)||!Array.isArray(v.events)||
        v.events.some(e=>e.confirmed_on>s.day||e.observed_on>e.confirmed_on)||
        Object.keys(wdModels).some(key=>!Array.isArray(v.scores?.[key]?.parts)||v.scores[key].parts.length!==5)
    }))throw Error('结构证据与周线截面不一致')
  return x
}
function wdExportEvidence(s,k){
  const x=s.insights,v=x.rows[k]
  const keep=pickFacts(v,'daily weekly month monthly ma_month anchors h4 peer above peers power defensive declining location from_high complete scores signals events')
  return {...keep,version:x.version,revision:x.revision,day:x.day,price_basis:x.price_basis,
    thresholds:x.thresholds,weights:x.weights,breadth:x.breadth,role:'research_only',
    labels:Object.fromEntries(v.signals.map(id=>[id,x.labels[id]])),
    support:[v.signals.includes('leader')?'价格持续领先':null,s.stocks[k].trend_rank?'进入原趋势榜':null].filter(Boolean),
    counter:[s.stocks[k].close<s.stocks[k].m10?'十周线失守':null,...v.signals.filter(t=>['failure','dowrisk','blade','lowerhigh','stall','climax','high'].includes(t)).map(t=>x.labels[t])].filter(Boolean),
    review_next:'核实支撑、压力与量价，检查行业地位和业绩的支持、反证及披露时间。'}
}
function wdExposure(plan,rules){
  if(!plan?.exposure)return ''
  const {pct,btn}=weeklyUI
  const top=plan.exposure.sectors[0]
  return '<div class="wp-exposure"><b>组合风险</b><span>可用现金 '+Math.round(plan.cash).toLocaleString('zh-CN')+' 元</span><span>'+
    (top?'最大行业 '+esc(top.name)+' '+pct(top.weight,1,false):'当前空仓')+'</span><span>同步跌 10%　<b class="amber">−'+Math.round(plan.exposure.shock).toLocaleString('zh-CN')+' 元</b></span><span>占净值 '+pct(plan.exposure.shock/plan.assets,2,false)+'</span>'+
    (plan.held?btn('v:2','看持仓与保护','next','link'):'总仓上限 '+pct(rules.totalCap,0,false))+'</div>'
}
function wdTradeRisk(i,plan,s){
  const {num,pct,table}=weeklyUI
  const x=s.insights?.rows[i.symbol],p=i.pressure
  const guard=x?.signals.filter(t=>['climax','stall','high','weekhigh','blade','failure','upthrust','dowrisk','wk'].includes(t))||[]
  const reasons=guard.map(id=>esc(s.insights.labels[id])).join('、')
  return '<section class="wp-protection">'+(guard.length?'<div class="hint amber">'+(i.action==='退出'?'周线退出优先':'合并为一次利润保护复核')+' · '+reasons+'。研究提醒不自动减仓。</div>':'')+
    '<div class="row wrap mt"><b>试错成本与仓位</b><span class="sm">'+(plan.pressure.enabled?'压力限仓已启用':'仅作压力对照')+'</span></div>'+
    '<p class="sm mt">压力上限可新增 '+p.shares.toLocaleString('zh-CN')+' 股 · 参考操作后压力损失 '+num(p.after_loss)+' 元</p>'+
    '<details class="mt"><summary>测算依据与减仓情景</summary><p class="sm mt">'+i.weeks+' 周线折合原价 '+num(p.raw_line)+' 元，再跌 '+pct(plan.pressure.gap,2,false)+' 至 '+num(p.stress_price)+' 元。风险预算 '+num(p.budget)+' 元，原仓压力 '+num(p.existing_loss)+' 元。股数仍受全部账户门槛限制，跳空或停牌可能使损失更大。</p>'+
    (i.scenarios?table(['情景','卖出股数','剩余仓位','再跌 10% 损失','模拟现金'],i.scenarios.map(z=>'<tr><td class="left">'+esc(z.label)+'</td>'+(z.available?'<td>'+z.sell+'</td><td>'+pct(z.weight,1,false)+'</td><td>'+num(z.loss,0)+'</td><td>'+num(z.after_cash,0)+'</td>':'<td colspan="4">可卖数或交易单位不足</td>')+'</tr>').join(''))+
    '<small>'+(i.sellable==null?'可卖数量未知，仅作等价情景。':'已核对可卖 '+i.sellable+' 股。')+'按周收估算，卖出前不释放现金、名额。</small>':'')+'</details></section>'
}
function wdLines(x){
  const n=weeklyUI.num,d=x.daily
  if(d.lower!=null)return '分歧区 '+n(d.lower)+' – '+n(d.upper)+' 元'
  if(d.lost)return '失守参考 '+n(d.level)+' 元'
  if(d.level)return '原突破位 '+n(d.level)+' 元'
  return '前四周压力 '+n(x.h4)+' 元'
}
function wdEvidenceStrip(ui,s,account){
  const {btn,tag,pct,num}=weeklyUI
  const b=s.insights.breadth,day=b.days.at(-1),wk=b.weeks.at(-1)
  const held=account?.held.map(i=>i.symbol)||[]
  const ranked=s.priority.lists.first
  const candidates=wdRankSort(ranked,k=>s.insights.rows[k].scores.general.total)
  const keys=[...new Set([...held,...ui.watches,...candidates])].filter(k=>s.insights.rows[k]).slice(0,3)
  const status=ui.tape
  const active=status?.events?.filter(e=>e.confirmed_on===status.day)||[]
  const notices=active.filter(t=>held.includes(t.symbol)||ui.watches.has(t.symbol))
  const selected=new Set(notices.map(e=>e.symbol))
  return '<section class="panel pad"><div class="row wrap"><div class="flex wrap"><h2>本周判断依据</h2><small>全市场急跌放量低点　日线 '+day.count+' / '+day.total+'　周线 '+wk.count+' / '+wk.total+'　站上十周线 '+pct(s.summary.above,1,false)+'</small></div><div class="flex wrap">'+
    btn('wpStudy','研究依据','book','link')+btn('rt:7','本周先看','next','link')+'</div></div>'+
    '<div class="grid g3 mt">'+keys.map(k=>{
      const r=s.stocks[k],x=s.insights.rows[k],d=x.daily
      const [action,why,color]=wdConclusion(ui,s,k)
      const note=x.signals.includes('leader')?'行业前 '+pct(x.peer,1,false)+' · 强势 '+x.power+'/13 周':x.signals.includes('high')?'新高放量后回落':wdLines(x)
      return '<button class="wp-reason" data-a="stk:'+k+'"><span class="row"><b>'+esc(r.name)+'</b>'+tag(action,color)+'</span><strong>日线 '+esc(d.stage)+'　·　周线 '+esc(x.weekly.stage)+'</strong><span>'+esc(note)+'</span><small>'+esc(why)+' · 周收 '+num(r.close)+' / 十周线 '+num(r.m10)+'</small></button>'
    }).join('')+'</div>'+
    (status?'<div class="row wrap wp-feed"><span>盘后 · '+esc(status.day||'尚未生成')+'　'+(status.scheduled?'自动检查':'手动更新')+'　'+(status.stale||status.error?'<b class="amber">数据待更新</b>':'当日 '+active.length+' 条')+'　持仓与星标 '+selected.size+' 只</span>'+btn('wpTape','查看预警与状态','next','link')+'</div>':'')+'</section>'
}
function wdTape(ui,s){
  const t=ui.tape||{},seen=new Set(),{btn}=weeklyUI
  const owned=new Set([...(ui.recapHeld||[]).map(i=>i.symbol),...ui.watches])
  const ordered=(t.events||[]).slice().sort((a,b)=>Number(owned.has(b.symbol))-Number(owned.has(a.symbol))||b.confirmed_on.localeCompare(a.confirmed_on)||['lost','blade','range','high','advance','break','recover_line','rebound','surge'].indexOf(a.type)-['lost','blade','range','high','advance','break','recover_line','rebound','surge'].indexOf(b.type))
  const rows=ordered.filter(r=>{
    if(!swingCode(r.symbol)||seen.has(r.symbol))return false
    seen.add(r.symbol);return true
  })
  return '<p>'+esc(t.scheduled?'宿主每 15 分钟核对已归档的收盘数据':'宿主未注册定时任务，可手动运行')+'</p>'+
    '<div class="hint mt">'+esc(t.error||'')+' 最新成功日 '+esc(t.day||'—')+' · 检查 '+esc(t.checked_at||'—')+'。'+(t.stale?'行情滞后，不能作为今日信号。':'')+'周线正式判断仍截至 '+s.day+'。</div>'+
    '<div class="row gap">'+btn('wpSync','重新核对盘后数据','history')+'<small>同股合并 · 关注优先 · '+rows.length+' 只</small></div>'+
    (rows.map(r=>'<div class="row wrap cut pad">'+(s.stocks[r.symbol]?btn('stk:'+r.symbol,esc(s.stocks[r.symbol].name)+' '+r.symbol,'','link'):esc(r.symbol))+
      '<span>'+esc(s.insights.labels[r.type]||r.type)+' · '+esc(r.confirmed_on)+'</span></div>').join('')||'<p class="mt">暂无可展示的盘后预警。</p>')
}
function wdEvidenceDetail(ui,s,k){
  const {btn,num,pct,kv,tag}=weeklyUI
  const x=s.insights.rows[k],d=x.daily,r=s.stocks[k]
  const [label,why,color]=wdConclusion(ui,s,k)
  const anchor=x.anchors
  const flags=x.signals.map(id=>tag(esc(s.insights.labels[id]),['stall','blade','high','failure','climax','wk','lowerhigh'].includes(id)?'amber':'blue')).join('')
  const logs=x.events.map(e=>{
    const line=e.side?'前势 '+pct(e.move,2)+' · '+e.side+'点 '+num(e.price)+'，此前'+e.side+'点 '+num(e.reference)+'。确认收盘 '+num(e.close)+'，'+(e.crossed?'已':'未')+(e.side==='高'?'跌穿':'收复')+' '+num(e.threshold)+'。前序周线'+esc(e.weekly)+'，月线'+esc(e.monthly)+'。':'收盘 '+num(e.close)+' 元。'
    return '<div class="wp-event"><div class="row wrap"><b>'+esc(s.insights.labels[e.type])+'</b><small>'+esc(e.observed_on)+' 发生 · '+esc(e.confirmed_on)+' 确认</small></div><div class="sm mt6">量比 '+num(e.ratio)+' 倍　'+line+
      (['bottom','top'].includes(e.type)?'仅作局部记录，不改变周线判断。':'')+'</div></div>'
  }).join('')
  const act=ui.recapHeld?.find(i=>i.symbol===k)
  return '<div class="pad cut"><div class="row wrap"><h2>本周结论</h2>'+tag(label,color)+'</div><div class="hint mt">'+esc(why)+'。'+esc(wdLines(x))+'。'+(act?act.weeks+' 周退出参考 '+num(act.line)+' 元。':'')+'</div>'+
    kv('日线 / 周线',esc(d.stage+' / '+x.weekly.stage))+kv('月线背景',esc(x.month||'—')+' · '+esc(x.monthly)+' · 十月线 '+num(x.ma_month))+
    kv('相对领先',x.peer==null?'同行样本不足':'一级行业前 '+pct(x.peer,1,false)+' · 强势 '+(x.power??'—')+'/13 周')+
    kv('近十三周抗跌',x.declining?('指数下跌 '+x.declining+' 周，其中 '+x.defensive+' 周跑赢'):'缺少可比较的下跌周')+kv('行业广度',x.above+'/'+x.peers+' 守住十周线')+kv('距 26 周高',pct(x.from_high))+
    kv('近五日阳 / 阴', (d.positive??'—')+' / '+(d.negative??'—')+' · 平均实体 '+pct(d.red,2,false)+' / '+pct(d.green,2,false))+
    '<div class="flex wrap mt">'+flags+'</div>'+
    '<p class="sm mt">'+(r.close<r.m10?'周收低于十周线，不能用局部反弹确认反转。':d.lower?'收破下沿复核风险，收复上沿看延续。':'价格领先还需核实订单、盈利和产业地位。')+'</p>'+
    '<details class="mt"><summary>评分与原始数据</summary>'+wdRankDetails(s,k,ui.mode===7?wdRankModel(ui.category):'general')+'</details>'+
    '<h3 class="mt">日线预警与周末复核</h3>'+(!x.complete?'<small>日线覆盖不全，不跨缺口推断。</small>':'')+
    (logs||'<small>本周没有新确认的日线结构。</small>')+
    ['h2','l2'].map((id,i)=>anchor[id+'_t']?kv(i?'前谷':'前峰',num(anchor[id])+' · '+esc(anchor[id+'_t'][0])+' 发生 / '+esc(anchor[id+'_t'][1])+' 确认'):'').join('')+
    (anchor.line?kv('冻结突破位',num(anchor.line)):'')+(anchor.locked?kv('原区间上沿',num(anchor.locked)):'')+
    '<div class="flex wrap mt">'+btn('wpStudy','查看历史依据与反证','','link')+btn('wpReplay:'+k,'主升回放','history','link')+'</div></div>'
}
function wdStudies(){
  return '<p class="sm">2018 年至 2026-12-11 历史研究，非当时可见收益，不改变原始排名。新窗口和评分权重未经收益验证。</p>'+
    [['结构与相对强度','峰谷、离开区间后回试、回撤深度与推升力度分别解释。原趋势池 9,222 个后来曾涨 30% 的股票周中，仅 374 个同周出现区间回试，不能据此过滤。'],
    ['主升与分歧','日收越过此前 10 日高，若同时越过 20 日高则优先取后者。近五日至少三根上涨阳线或末两根连续上攻，平均阳线更长。周线独立用两周和四周压力、三周实体。两根未创新高或反向大阴线标分歧，不推断派发。'],
    ['急跌放量低点','中心日前十日跌 8%，创新低、量比 1.5 以上，确认日收复中心日最高。5,353 笔的 20 日均值 +8.75%，日期等权 +1.08%，独立试错组合均为负。只有局部低点不提示反转。'],
    ['放量新高与利润保护','5,503 笔固定入场，放量新高日顶减半后，亏损至少 20% 的比例由 8.11% 降到 6.67%，盈利至少 50% 由 4.02% 降到 3.73%。断头铡刀和放量日顶只提高复核优先级。'],
    ['强势回踩与追加','十周线 3% 内回踩，次周开盘持有 13 周均值 +2.40%，首次破线退出 +0.19%。事件收益不等于账户净收益。保留强市与盈利追加条件。']
    ].map(([a,b])=>'<h3 class="gap">'+a+'</h3><p class="mt">'+b+'</p>').join('')
}


function wdActionChart(rows,title){
  const {num}=weeklyUI,valid=rows.filter(d=>d.bar),q=rows.at(-1)
  if(!valid.length)return '<p>该段缺少有效行情。</p>'
  const levels=(q.lower?[q.upper,q.lower]:[q.level]).filter(Number.isFinite)
  const hi=Math.max(...valid.map(r=>r.bar[1]),...levels),lo=Math.min(...valid.map(r=>r.bar[2]),...levels)
  const vmax=Math.max(...valid.map(r=>r.bar[4]),1),dx=618/rows.length
  const X=i=>64+(i+.5)*dx,Y=v=>15+175*(hi-v)/(hi-lo||1)
  let html='<h3>'+title+' · '+esc(q.stage)+'　'+num(q.bar?.[3])+'</h3><svg class="wp-chart" viewBox="0 0 690 276" role="img" aria-label="'+title+'和成交量">'
  for(let t=0;t<5;t++){
    const price=lo+(hi-lo)*t/4,y=Y(price)
    html+='<path d="M62 '+y+'H686" stroke="var(--bd)"/><text x="56" y="'+(y+4)+'" text-anchor="end">'+num(price,price>999?0:2)+'</text>'
  }
  const at=rows.findIndex(r=>r.as_of>=(q.pause||q.lost||q.breakout||''))
  if(q.lower)html+='<rect fill="var(--amber)" opacity=".14" x="'+(X(at)-dx/2)+'" width="'+(rows.length-at)*dx+'" y="'+Y(q.upper)+'" height="'+(Y(q.lower)-Y(q.upper))+'"/>'
  for(const level of levels)html+='<path stroke="var(--amber)" stroke-dasharray="4 3" d="M'+(X(at)-dx/2)+' '+Y(level)+'H685"/>'
  rows.forEach((r,i)=>{
    if(!r.bar)return
    const [o,h,l,c,v]=r.bar,x=X(i),color=c>=o?'var(--red)':'var(--green)',w=dx*.64
    html+='<g fill="'+color+'"><title>'+esc(r.as_of)+' 开 '+num(o)+' 高 '+num(h)+' 低 '+num(l)+' 收 '+num(c)+' 量 '+num(v,0)+' 手</title><path d="M'+x+' '+Y(h)+'V'+Y(l)+'" stroke="'+color+'"/><rect x="'+(x-w/2)+'" y="'+Y(Math.max(c,o))+'" width="'+w+'" height="'+Math.max(1,Math.abs(Y(o)-Y(c)))+'"/><rect x="'+(x-w/2)+'" y="'+(245-40*v/vmax)+'" width="'+w+'" height="'+(40*v/vmax)+'"/></g>'
    if([q.start,q.breakout,q.pause,q.lost].includes(r.as_of))html+='<circle fill="var(--amber)" cx="'+x+'" cy="'+(Y(l)+7)+'" r="3"/>'
  })
  for(let j=0;j<6;j++){
    const i=Math.round((rows.length-1)*j/5)
    html+='<text x="'+(j===5?682:X(i))+'" y="267" text-anchor="'+(j===5?'end':'middle')+'">'+rows[i].as_of.slice(5)+'</text>'
  }
  return html+'</svg>'
}
async function wdTimeline(el,api,s,k,full=false){
  const {num,pct,btn}=weeklyUI
  const key=s.day+'|'+k
  el.dataset.timeline=key
  const live=()=>el.isConnected&&el.dataset.timeline===key
  try{
    const v=await api.extensionRequest('research.weekly-desk','timeline?as_of='+friday(s.day)+'&symbol='+k,{timeoutMs:120000})
    if(!live())return
    const {daily,weekly}=v
    if(v.symbol!==k||v.meta.day!==s.day||v.meta.source_id!==s.insights.source_id||
      daily.at(-1).as_of!==s.day||weekly.at(-1).as_of!==s.day||
      [daily,weekly].some(seq=>seq.some((r,i)=>!swingValidDay(r.as_of)||r.as_of>s.day||i&&r.as_of<=seq[i-1].as_of)))throw Error()
    let i=full?Math.max(0,daily.length-65):daily.length-1,wide=false
    el.innerHTML=(full?'<div class="row wrap wp-steps"><button class="btn" data-move="-1">前一天</button><button class="btn" data-move="1">后一天</button><button class="btn" data-move="5">后五日</button><button class="btn" data-span-days>近五个月</button><input type="range" aria-label="逐日回放" min="0" max="'+(daily.length-1)+'" value="'+i+'"></div>':'')+'<div data-plots></div>'
    const plots=el.querySelector('[data-plots]'),slider=el.querySelector('input')
    function paint(){
      const days=daily.slice(Math.max(0,i+1-(wide?110:45)),i+1),q=days.at(-1)
      const weeks=weekly.filter(w=>w.as_of<=q.as_of).slice(-19)
      plots.innerHTML='<div class="row wrap mt"><b>'+esc(s.stocks[k].name)+'　'+q.as_of+'</b>'+(full?'<small>完整周线截至 '+esc(weeks.at(-1)?.as_of)+'</small>':btn('wpReplay:'+k,'逐日回放','history','link'))+'</div>'+
        '<div class="'+(full?'wp-charts':'mt')+'"><div>'+wdActionChart(days,'日线')+'</div>'+(full?'<div>'+wdActionChart(weeks,'周线')+'</div>':'')+'</div>'+
        '<div class="sm">近五日阳 / 阴 '+(q.positive??'—')+' / '+(q.negative??'—')+'　平均实体 '+pct(q.red,2,false)+' / '+pct(q.green,2,false)+'　'+esc(wdLines({daily:q,h4:q.pressure}))+'</div>'+
        '<p class="hint mt">'+(q.start?'启动 '+q.start+' · 持续 '+q.duration+' 个交易日。':'')+(q.advance&&q.stage!=='反弹上攻'?'出现推进 '+q.advance+'。':'')+
        (q.first_pause?'首次分歧 '+q.first_pause+'。':'')+(q.lower?'收盘突破上沿看延续，收破下沿复核风险。':q.lost?'失守 '+q.lost+'，重新核对支撑。':'复核周线趋势和量能。')+
        (full?' 十周线 '+num(weeks.at(-1)?.ma10)+' 元。':'')+'</p>'
      if(slider)slider.value=i
    }
    if(slider){
      slider.oninput=()=>{i=Number(slider.value);paint()}
      for(const button of el.querySelectorAll('[data-move]'))button.onclick=()=>{i=Math.min(daily.length-1,Math.max(0,i+Number(button.dataset.move)));paint()}
      el.querySelector('[data-span-days]').onclick=e=>{wide=!wide;e.target.textContent=wide?'近 45 日':'近五个月';paint()}
    }
    paint()
  }catch{
    if(live())el.innerHTML='<p class="hint">日周行情暂不可用，请重新扫描核对日期。</p>'
  }
}
