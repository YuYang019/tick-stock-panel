// Local reading priority only. No changes to the original lists, account or exports.
const wmPref='weekly-desk.observation.v1'
function wmMode(){
  try{const x=localStorage.getItem(wmPref);if(['week','mid','auto'].includes(x))return x}catch{}
  return 'week'
}
function wmFresh(ui,s){
  const t=ui.tape?.tracking
  return !!(ui.canFollow&&swingValidDay(t?.day)&&t.day>s.day&&!t.stale&&t.days?.at(-1)===t.day&&
    t.days.includes(s.day)&&t.day<=cutoff()&&Date.parse(t.day)-Date.parse(s.day)<=7*86400000)
}
function wmShowing(ui,s){
  if(ui.pcMode||ui.lineView||!ui.canFollow||!s.priority||!ui.rounds)return false
  return ui.obsPref==='mid'||(ui.obsPref!=='week'&&wmFresh(ui,s))
}
function wmScore(ui,s,item){
  const {k}=item,r=s.stocks[k],d=wdTracking(ui.tape,s,k),x=s.insights.rows[k]
  const high=x.h4,breakout=high>0&&r.close<=high&&d.close>high
  const recovery=r.m10>0&&r.close<r.m10&&d.close>=r.m10
  const level=breakout?high:recovery?r.m10:null
  const kind=breakout?'突破':recovery?'收复':'日线'
  const steady=!!(level&&ui.tape.tracking.days.at(-2)>s.day&&d.recent.at(-2)>level&&d.close>level)
  const grade=x.scores.general,valid=grade.coverage>=80&&Number.isFinite(grade.total)&&Number.isFinite(d.ratio5)&&d.ratio5>0
  return {...item,d,level,kind,steady,industry:r.l3_name||r.l2_name||r.l1_name||'未分类',
    ...wmPoints(valid?grade.total:null,steady,5*d.ma.filter(m=>d.close>m).length,d.ratio5)}
}
function wmPoints(total,steady,position,ratio){
  const round=n=>Math.round(n*10)/10
  const valid=Number.isFinite(total)&&Number.isFinite(ratio)&&ratio>0
  const parts=[valid?round(total*.45):null,steady?25:12,position,valid?round(Math.min(15,ratio*10)):null]
  return {parts,score:valid?round(parts.reduce((a,b)=>a+b,0)):null}
}
function wmSelect(rows,week,held,byScore=false){
  const sorted=[...rows].sort((a,b)=>(b.score??-1)-(a.score??-1)||a.k.localeCompare(b.k))
  const groups=new Map(),picks=[]
  const all=sorted.map((r,i)=>({...r,rank:r.score===null?null:i+1,weekly:week.has(r.k),held:held.has(r.k)}))
  function take(pool,n,slot){
    for(const r of pool){
      if(n<=0)break
      const count=groups.get(r.industry)||0
      if(r.score===null||r.weekly||r.held||r.slot||count>=2)continue
      groups.set(r.industry,count+1)
      r.slot=slot
      picks.push(r);n--
    }
  }
  if(byScore)take(all,10,'综合')
  else {
    take(all,6,'综合')
    take(all.filter(r=>r.kind==='收复'),2,'修复')
    take(all.filter(r=>r.parts[2]===15&&r.d.ratio5>=1.5)
      .sort((a,b)=>b.change-a.change||a.k.localeCompare(b.k)),2,'异动')
    take(all,10-picks.length,'补位')
  }
  return {all,picks,byKey:new Map(all.map(r=>[r.k,r]))}
}
function wmBoard(ui,s){
  if(!wmFresh(ui,s))return wmSelect([],new Set(),new Set())
  const week=new Set(wdWeekPicks(ui,s).map(r=>r.symbol))
  const held=new Set([...(ui.heldKeys||[]),...(ui.recapHeld||ui.summary?.held||[]).map(x=>x.symbol)])
  const rows=wdMidSignals(ui,s).map(item=>wmScore(ui,s,item))
  const board=wmSelect(rows,week,held)
  if(typeof wmFuse==='function'&&!ui.original)wmFuse(ui,s,board,week,held)
  if(ui.midByScore)return wmSelect(rows,week,held,true)
  if(ui.midOriginal)return {...wmSelect(rows,week,held),original:board.original}
  return board
}
function wmRows(ui,s,board){
  const needle=(ui.midSearch||'').trim().toLowerCase()
  const pool=ui.midScope==='pick'?board.picks:board.all
  const rows=pool.filter(r=>(ui.midScope!=='star'||ui.watches.has(r.k))&&(!ui.midKind||(ui.midKind==='持续'?r.leader:r.kind===ui.midKind))&&
    (!needle||[r.k,r.industry,s.stocks[r.k].name].some(v=>v?.toLowerCase().includes(needle))))
  if(ui.midSort)rows.sort((a,b)=>{
    const value=r=>ui.midSort==='score'?s.insights.rows[r.k].scores.general.total:r[ui.midSort]
    const x=value(a),y=value(b)
    return x==null?Number(y!=null):y==null?-1:(x-y)*ui.midDir
  })
  return rows
}
function wmControls(ui,s){
  const {btn}=weeklyUI
  const mid=wmShowing(ui,s)
  const lines=typeof ltHomeNav==='function'&&typeof ltBoardTile==='function'
  return `<div class="wm-views">
    ${btn('wmView:week','本周重点','',!mid?'on':'')}
    ${lines?ltHomeNav(ui,s):''}
    ${ui.dg?btn('dg:watch:pre','突破前观察','',''):''}
    ${btn('wmView:mid','周中异动','',mid?'on':'')}
    <button class="wm-auto" data-a="wmView:auto" aria-pressed="${ui.obsPref==='auto'}" title="有更新的有效日收时自动显示周中异动，否则看周线推荐。手动选择会固定名单。">${ui.obsPref==='auto'?'自动切换中':'自动切换'}</button></div>`
}
function wmExplain(){
  return `<h2>周中先看哪十只？</h2>
  <p class="mt">沿用研究偏好，在周中上涨并触发日线异动、越过前高或收复十周线的公司中排序。已持仓与周线精选保留在全表，不重复占位。</p>
  <h3 class="gap">持续走强 · 每天最多换一只</h3>
  <p>五天前的 65 日涨幅处于市场前 20%，五天逐日上涨且跑赢市场中位数，累计至少涨 10% 并领先至少 10 个百分点，没有开盘涨停。按日均成交额取前二，先看高于 50 日线不足三成的，再优先昨日未在前二的。</p>
  <p>先排原十只。满额只换近四个交易日已展示的股票，保留前两名、修复位和至少一个异动位。没有合适位置就保留原榜。高偏离不主动换入。周线规则不变。</p>
  <h3 class="gap">周中阅读顺序</h3><p>结合已完成周的综合研究分、日线守位、均线与量能排序。先取六只，再各留两只给修复和异动，同一细分行业最多两只。切换到异动优先时取消预留名额。表内综合分始终取已完成周。</p>`
}
function wmSection(ui,s,spark){
  const {btn}=weeklyUI
  if(!wmFresh(ui,s))return '<section class="empty">尚无可核对的周中新日收。'+btn('wmView:week','看本周重点','next','link')+'</section>'
  if(!s.shortlist)return '<section data-short-home class="pad">'+wdShortPending(s)+'</section>'
  const board=wmBoard(ui,s)
  const link=(key,text)=>btn('wmScope:'+key,text,'',key===ui.midScope?'on':'')
  const options=['','突破','收复','日线','持续'].map(n=>'<option value="'+n+'" '+(ui.midKind===n?'selected':'')+'>'+(n||'全部类型')+'</option>').join('')
  return `<section data-short-home class="wm-board">
    <div class="row wrap wm-head"><div class="flex wrap"><div class="recap-tabs">${link('pick','优先 '+board.picks.length)+link('all','全部 '+board.all.length)+link('star','已星标')}</div>
    ${typeof wmTrackLink==='function'?wmTrackLink(ui,s):''}
    ${board.original?btn('wmOriginal',ui.midOriginal?'恢复动态十只':'对照原十只'+(board.add?' · 换 1 只':''),'','link'):''}
    <button class="link" data-a="wmCompare"  aria-pressed="${!!ui.midByScore}">${ui.midByScore?'恢复默认十只':'异动优先'}</button>
    ${btn('wmHelp','怎么选的？','help','link')}</div>
    <div class="flex wrap"><select class="select" aria-label="异动类型" id="wm-kind">${options}</select><input class="select" type="search" id="wm-find" aria-label="搜索异动" placeholder="代码、名称或行业" maxlength="50"></div></div>
    ${board.unsaved?'<p class="amber">本机名单未保存</p>':ui.tape?.momentum_ready===false?'<small class="wm-head">连续行情或限价资料待更新，沿用原十只</small>':''}
    <div id="wm-results">${wmTable(ui,s,board,spark)}</div></section>`
}
function wmTable(ui,s,board,spark){
  const {btn,tag,num,ret}=weeklyUI,rows=wmRows(ui,s,board)
  ui.midPage=Math.min(ui.midPage,Math.max(0,Math.ceil(rows.length/10)-1))
  const start=10*ui.midPage
  const sort=(k,t)=>btn('wmSort:'+k,t+(ui.midSort===k?ui.midDir===1?' ↑':' ↓':' ↕'),'','link')
  if(ui.midScope==='pick'&&rows.length&&typeof fcMidList==='function')return fcMidList(ui,s,rows,board,spark,sort)
  const list=rows.slice(start,start+10).map((item,i)=>{
    const {k,d,level,kind,rank,score,reason,slot,change,steady}=item
    const r=s.stocks[k],x=s.insights.rows[k],path=d.recent20||d.recent
    const warning=ui.tape?.momentum?.at(-1)?.hot?.includes(k)?'高于50日线至少30%':x.position?.gap>=.3?'上周追高风险高':change>.15?'短期涨幅较大':x.counter?.[0]|| (d.ratio5<1?'量能偏弱':'留意能否守住')
    const origin=item.held?'持仓':item.weekly?'周榜':slot||kind
    const trigger=kind==='突破'?'越过前高':kind==='收复'?'站回十周线':reason
    return `<article tabindex="0" role="button" class="wm-row ${item===board.add?'wm-promoted':''} ${ui.lastRead===k?'wp-read':''}" data-a="midStock:${k}">
     <span class="quiet">${i+1+start}</span>
     <span class="clip"><b>${esc(r.name)}</b><small class="clip">${k.slice(0,6)} · ${esc(item.industry)}</small></span>
     <span>${spark(path,path.at(-1)>=path[0]?'var(--red)':'var(--green)',115,35)}</span>
     <span class="end"><b class="blue">${num(x.scores.general.total,1)}</b><small>${rank?'异动 #'+rank:item.leader&&score!=null?'持续入池':'资料不足'}</small></span>
     <span class="end"><b>${num(d.close)}</b><small>${ret(d.change,2)}</small></span>
     <span class="end"><b>${ret(change,2)}</b><small>量比 ${num(d.ratio5)}×</small></span>
     <span>${item.leader?tag('持续走强','blue')+' 五日 '+ret(item.leader.gain,2)+'<small>领先市场 '+num(item.leader.spread*100,2)+' 个百分点</small>':tag(origin,slot==='异动'?'amber':slot==='修复'?'violet':'blue')+' '+esc(trigger)+'<small>'+(steady?'连续两日守住 · ':'')+esc(d.state)+'</small>'}</span>
     <span>${esc(x.weekly.stage)}<small>相对强度 ${num(r.rps,1)}</small></span>
     <span>${level?(kind==='突破'?'前高 ':'十周线 ')+num(level):'看量价'}<small>${esc(warning)}</small></span>
     ${btn('watch:'+k,'','star',ui.watches.has(k)?'star on':'star','星标'+esc(r.name))}</article>`
  }).join('')
  return `<div class="wm-row wm-label"><span>#</span><span>股票 / 行业</span><span>近期日收</span><span class="end">${sort('score','周综合分')}</span><span class="end">日收 / 涨跌</span><span class="end">${sort('change','周中涨幅')}</span><span>为什么看</span><span>上周结构</span><span>观察位 / 风险</span><span>关注</span></div>
    ${list||'<div class="empty">当前范围内暂无匹配的异动</div>'}
    <div class="row wrap wm-head"><small>共 ${rows.length} 只 · 每页 10 只 · 综合分取已完成周</small><div class="flex">
     ${start?btn('wmPage:'+(ui.midPage-1),'上一页','prev'):''}<span>${ui.midPage+1} / ${Math.max(1,Math.ceil(rows.length/10))}</span>${start+10<rows.length?btn('wmPage:'+(ui.midPage+1),'下一页','next'):''}
     ${list?btn('midStock:'+rows[start].k,'逐只看图','next','btn primary'):''}</div></div>`
}
