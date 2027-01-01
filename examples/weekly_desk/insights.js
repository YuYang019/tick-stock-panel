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
  const keep=pickFacts(v,'daily weekly ma20 ma20_prior month monthly ma_month anchors h4 peer above peers industry_breadth breadth_source breadth_fill power defensive declining location from_high complete signals events')
  return {...keep,version:x.version,revision:x.revision,day:x.day,price_basis:x.price_basis,
    thresholds:x.thresholds,scores:{general:v.scores?.general},weights:{general:x.weights?.general},breadth:x.breadth,role:'research_only',
    labels:Object.fromEntries(v.signals.map(id=>[id,x.labels[id]])),
    support:v.support??[v.signals.includes('leader')?'价格持续领先':null,s.stocks[k].trend_rank?'进入原趋势榜':null].filter(Boolean),
    counter:v.counter??[s.stocks[k].close<s.stocks[k].m10?'十周线失守':null,...v.signals.filter(t=>['failure','dowrisk','blade','lowerhigh','stall','climax','high'].includes(t)).map(t=>x.labels[t])].filter(Boolean),
    review_next:v.review_next??'核实支撑、压力与量价，检查行业地位和业绩的支持、反证及披露时间。'}
}
function wdLines(x){
  const n=weeklyUI.num,d=x.daily
  if(d.lower!=null)return '分歧区 '+n(d.lower)+' – '+n(d.upper)+' 元'
  if(d.lost)return '失守参考 '+n(d.level)+' 元'
  if(d.level)return '原突破位 '+n(d.level)+' 元'
  return '前四周压力 '+n(x.h4)+' 元'
}
function wdTape(ui,s){
  const t=ui.tape||{},seen=new Set(),{btn}=weeklyUI
  const owned=new Set([...(ui.recapHeld||[]).map(i=>i.symbol),...ui.watches,...(ui.observed||[])])
  const ordered=(t.events||[]).slice().sort((a,b)=>Number(owned.has(b.symbol))-Number(owned.has(a.symbol))||b.confirmed_on.localeCompare(a.confirmed_on)||['lost','blade','range','high','advance','break','recover_line','rebound','surge'].indexOf(a.type)-['lost','blade','range','high','advance','break','recover_line','rebound','surge'].indexOf(b.type))
  const rows=ordered.filter(r=>{
    if(!swingCode(r.symbol)||seen.has(r.symbol))return false
    seen.add(r.symbol);return true
  })
  return '<p>'+esc(t.scheduled?'宿主每 15 分钟核对已归档的收盘数据':'宿主未注册定时任务，可手动运行')+'</p>'+
    '<div class="hint mt">'+esc(t.error||'')+' 全市场预警最近成功日 '+esc(t.day||'—')+' · 检查 '+esc(t.checked_at||'—')+'。'+(t.stale?'行情滞后，不能作为今日信号。':'')+'周线正式判断仍截至 '+s.day+'。</div>'+
    '<div class="row gap">'+btn('wpSync','重新核对盘后数据','history')+'<small>同股合并 · 关注优先 · '+rows.length+' 只</small></div>'+
    (rows.map(r=>'<div class="row wrap cut pad">'+(s.stocks[r.symbol]?btn('stk:'+r.symbol,esc(s.stocks[r.symbol].name)+' '+r.symbol,'','link'):esc(r.symbol))+
      '<span>'+esc(s.insights.labels[r.type]||r.type)+' · '+esc(r.confirmed_on)+'</span></div>').join('')||'<p class="mt">暂无可展示的盘后预警。</p>')
}
function wdEvidenceDetail(ui,s,k,scoreInDiagnosis=false){
  const {btn,num,pct,kv,tag}=weeklyUI
  const x=s.insights.rows[k],d=x.daily,r=s.stocks[k]
  const anchor=x.anchors
  const flags=x.signals.map(id=>tag(esc(s.insights.labels[id]),['stall','blade','high','failure','climax','wk','lowerhigh'].includes(id)?'amber':'blue')).join('')
  const logs=x.events.map(e=>{
    const line=e.side?'前势 '+pct(e.move,2)+' · '+e.side+'点 '+num(e.price)+'，此前'+e.side+'点 '+num(e.reference)+'。确认收盘 '+num(e.close)+'，'+(e.crossed?'已':'未')+(e.side==='高'?'跌穿':'收复')+' '+num(e.threshold)+'。前序周线'+esc(e.weekly)+'，月线'+esc(e.monthly)+'。':'收盘 '+num(e.close)+' 元。'
    return '<div class="wp-event"><div class="row wrap"><b>'+esc(s.insights.labels[e.type])+'</b><small>'+esc(e.observed_on)+' 发生 · '+esc(e.confirmed_on)+' 确认</small></div><div class="sm mt6">量比 '+num(e.ratio)+' 倍　'+line+
      (['bottom','top'].includes(e.type)?'仅作局部记录，不改变周线判断。':'')+'</div></div>'
  }).join('')
  return '<div class="pad cut"><div class="hint">'+esc(wdLines(x))+'</div>'+
    kv('截至 '+s.day+' · 日线 / 周线',esc(d.stage+' / '+x.weekly.stage))+kv('月线背景',esc(x.month||'—')+' · '+esc(x.monthly)+' · 十月线 '+num(x.ma_month))+
    kv('相对领先',x.peer==null?'同行样本不足':'一级行业前 '+pct(x.peer,1,false)+' · 强势 '+(x.power??'—')+'/13 周')+
    kv('近十三周抗跌',x.declining?('指数下跌 '+x.declining+' 周，其中 '+x.defensive+' 周跑赢'):'缺少可比较的下跌周')+kv('行业广度',esc(wdBreadthText(r,x)))+kv('距 26 周高',pct(x.from_high))+
    kv('近五日阳 / 阴', (d.positive??'—')+' / '+(d.negative??'—')+' · 平均实体 '+pct(d.red,2,false)+' / '+pct(d.green,2,false))+
    '<div class="flex wrap mt">'+flags+'</div>'+
    '<p class="sm mt">'+(r.close<r.m10?'周收低于十周线，不能用局部反弹确认反转。':d.lower?'收破下沿复核风险，收复上沿看延续。':'价格领先还需核实订单、盈利和产业地位。')+'</p>'+
    (scoreInDiagnosis?'':'<details class="mt"><summary>评分与原始数据</summary>'+wdRankDetails(s,k)+'</details>')+
    '<h3 class="mt">日线预警与周末复核</h3>'+(!x.complete?'<small>日线覆盖不全，不跨缺口推断。</small>':'')+
    (logs||'<small>本周没有新确认的日线结构。</small>')+
    ['h2','l2'].map((id,i)=>anchor[id+'_t']?kv(i?'前谷':'前峰',num(anchor[id])+' · '+esc(anchor[id+'_t'][0])+' 发生 / '+esc(anchor[id+'_t'][1])+' 确认'):'').join('')+
    (anchor.line?kv('冻结突破位',num(anchor.line)):'')+(anchor.locked?kv('原区间上沿',num(anchor.locked)):'')+
    '</div>'
}
function wdTracking(tape,s,k){
  const data=tape?.tracking,quote=data?.rows?.[k]
  if(!quote||!swingValidDay(data.day)||data.day<=s.day||data.days?.at(-1)!==data.day)return null
  const ix=data.days.indexOf(s.day)
  if(ix<0||!Number.isFinite(quote.recent?.[ix])||!Number.isFinite(s.stocks[k]?.close)||
    Math.abs(quote.recent[ix]-s.stocks[k].close)>.005||!Number.isFinite(quote.close)||
    quote.ma?.length!==3||!quote.ma.every(Number.isFinite))return null
  return {...quote,day:data.day,stale:!!data.stale}
}
function wdDailyText(tape,s,k,full=false){
  const q=wdTracking(tape,s,k),{pct,num}=weeklyUI
  if(!q)return tape?.tracking&&(tape.tracking.stale||tape.tracking.day>s.day)?
    '<small class="amber">日线待更新或价格不匹配 · 周收 '+esc(s.day)+'</small>':''
  const rising=q.close>Math.max(...q.ma),color=q.stale?'quiet':rising?'teal':'amber'
  const line=(typeof wmRisk==='function'?wmRisk(tape,k):'')+'<b class="'+color+'">'+esc(q.day.slice(5))+' '+(q.stale?'上次记录 · 待更新':esc(q.state))+'　'+num(q.close)+'　'+weeklyUI.ret(q.change,2)+'</b>'
  if(!full)return '<small class="wp-daily">'+line+'</small>'
  const r=s.stocks[k]
  return '<div class="wp-daily hint mt">'+line+'<div class="sm mt6">两日 '+pct(q.two,2)+'，'+
    (rising?'站上 5、10、20 日线。':'5 / 10 / 20 日线 '+q.ma.map(p=>num(p)).join(' / ')+'。')+
    (r.m5&&r.close<r.m5&&q.close>=r.m5?'站回上周的五周线 '+num(r.m5)+'。':'')+
    '成交量为前一日 '+num(q.ratio)+' 倍、前五日均量 '+num(q.ratio5)+' 倍。</div>'+
    '<small>周五收盘再看均线，日线变化不改变周线交易规则。</small></div>'
}

// One native chart for the entire replay. Update its cutoff rather than rendering
// a second set of candles. No account, later markers, outcomes or current labels.
function wdTimeline(el,target,ctx,s,k,signal){
  const {num,pct,btn}=weeklyUI
  // The host removes the React portal asynchronously. Detach its wrapper
  // instead of removing any child owned by React on page navigation.
  const portal=target.ownerDocument.createElement('div')
  portal.style.height='100%'
  target.append(portal)
  let disposed=false,chart
  const alive=()=>!disposed&&el.isConnected
  async function read(){
    try{
      const anchored=swingValidDay(signal)&&signal<=s.day
      const reply=await ctx.api.extensionRequest('research.weekly-desk','timeline?as_of='+friday(anchored?signal:s.day)+'&symbol='+k,{timeoutMs:120000})
      if(!alive())return
      const {daily,weekly}=reply
      if(reply.symbol!==k||(!anchored&&(reply.meta.day!==s.day||reply.meta.source_id!==s.insights.source_id))||reply.meta.day>s.day||
        daily.at(-1).as_of!==reply.meta.day||weekly.at(-1).as_of!==reply.meta.day||
        [daily,weekly].some(seq=>seq.some((r,i)=>!swingValidDay(r.as_of)||r.as_of>s.day||i&&r.as_of<=seq[i-1].as_of)))throw Error()
      let i=anchored?daily.findIndex(r=>r.as_of===signal):Math.max(0,daily.length-65)
      if(i<0)throw Error()
      el.innerHTML='<div class="row wrap"><h2>'+esc(s.stocks[k].name)+' · 逐日回放</h2>'+btn('endReplay','退出回放','back')+'</div>'+
        '<div class="row wrap wp-steps mt"><button class="btn" data-move="-1">前一天</button><button class="btn" data-move="1">后一天</button><button class="btn" data-move="5">后五日</button><input type="range" aria-label="逐日回放" min="0" max="'+(daily.length-1)+'"></div><div data-summary></div>'
      const slider=el.querySelector('input'),note=el.querySelector('[data-summary]')
      function paint(){
        if(!alive())return
        const q=daily[i],w=weekly.filter(r=>r.as_of<=q.as_of).at(-1)
        slider.value=i
        const options={mode:'detail',symbol:k,asOf:q.as_of,expectedClose:q.bar?.[3],period:'daily',visibleBars:95}
        if(chart)chart.update(options)
        else chart=ctx.ui?.mountStockChart?.(portal,options)
        if(!chart)portal.textContent='请更新主程序以启用内嵌行情图'
        note.innerHTML='<div class="row wrap mt"><b>'+q.as_of+'　'+(q.bar?esc(q.stage)+' · 收盘 '+num(q.bar[3]):'当日缺行情')+'</b><small>最近完整周 '+esc(w?.as_of||'—')+'　十周线 '+num(w?.ma10)+' · '+esc(w?.stage||'—')+'</small></div>'+
          '<div class="sm mt">近五日阳 / 阴 '+(q.positive??'—')+' / '+(q.negative??'—')+'　平均实体 '+pct(q.red,2,false)+' / '+pct(q.green,2,false)+'　'+esc(wdLines({daily:q,h4:q.pressure}))+'</div>'+
          '<div class="hint mt">'+(q.start?'启动 '+esc(q.start)+' · 持续 '+q.duration+' 个交易日。':'')+
          (q.advance&&q.stage!=='反弹上攻'?'出现推进 '+esc(q.advance)+'。':'')+
          (q.first_pause?'首次分歧 '+esc(q.first_pause)+'。':'')+(q.lower?'收盘突破上沿看延续，收破下沿复核风险。':q.lost?'失守 '+esc(q.lost)+'，重新核对支撑。':'复核周线趋势和量能。')+' 图中最后一根周线或月线可能尚未完成。</div>'
        for(const b of el.querySelectorAll('[data-move]'))b.disabled=+b.dataset.move>0?i===daily.length-1:i===0
      }
      slider.oninput=()=>{i=Number(slider.value);paint()}
      for(const b of el.querySelectorAll('[data-move]'))b.onclick=()=>{i=Math.min(daily.length-1,Math.max(0,i+Number(b.dataset.move)));paint()}
      paint()
    }catch{
      if(alive())el.innerHTML='<p class="hint">日周行情暂不可用，请重新扫描核对日期。</p>'+btn('endReplay','返回','back')
    }
  }
  read()
  return ()=>{disposed=true;chart?.unmount()}
}
