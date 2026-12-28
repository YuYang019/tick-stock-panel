// Preserve the public 2.3 stock table. Optional evidence is a separate
// columnar table tied to that exact observation, symbol and row order.
function decodeSnapshot(raw,key){
  const {columns,rows,phase_v1:phase,concepts,...meta}=raw
  if(key && meta.day>key)throw Error('截面晚于所选日期。')
  const unpack=(names,row)=>Object.fromEntries(names.map((name,i)=>[name,row[i]]))
  const linked=Array.isArray(phase?.columns)&&phase.rows?.length===rows.length
  const dated=concepts&&swingValidDay(concepts.day)&&concepts.day<=meta.day&&Array.isArray(concepts.names)
  if(dated)meta.conceptDay=concepts.day
  const stocks=rows.map((row,i)=>{
    const stock=unpack(columns,row)
    const tags=dated&&concepts.members?.[stock.symbol]
    if(Array.isArray(tags)){
      stock.concepts=tags.filter(Number.isSafeInteger).map(i=>concepts.names[i]).filter(t=>typeof t==='string'&&t.trim())
    }
    if(linked && Array.isArray(phase.rows[i]) && phase.rows[i].length===phase.columns.length){
      const {symbol,...facts}=unpack(phase.columns,phase.rows[i])
      if(symbol===stock.symbol && facts.day===meta.day)stock.phase_v1=facts
    }
    return stock
  })
  return {...meta,stocks}
}

// Shipped only with the current selection. Never merge these fields into account inputs.
function weeklyTrendCheck(board,day){
  const c=board.context
  if(c?.day!==day||c.source_id!==board.source_id||c.selection_revision!==board.revision||
    c.version!=='trend-context-v1'||c.watch_only!==true)return null
  return c.trend_check
}
function weeklyContext(board, day) {
  const c = board.context
  if (!c?.ready || !c.watch_only || c.version !== 'trend-context-v1' ||
      c.day !== day || c.source_id !== board.source_id || c.selection_revision !== board.revision)
    return null
  const facts = Object.create(null)
  for (const r of board.candidates) {
    if (!r.trend_rank) continue
    const item = c.rows?.[r.symbol]
    if (!item?.industry || !item.early || !item.reentry || !item.rs_lead) return null
    const {reentry, early, rs_lead} = item
    const prior = d => swingValidDay(d) && d < day
    if ((early.recorded && !prior(early.day)) || (rs_lead.seen && !prior(rs_lead.day)) ||
        (reentry.seen && !(prior(reentry.prior_day) && prior(reentry.first_observed_break) &&
          reentry.prior_day < reentry.first_observed_break && reentry.current_day === day))) return null
    facts[r.symbol] = {
      early: pickFacts(early, 'on_turn recorded day state'),
      reentry: pickFacts(reentry, 'seen prior_day first_observed_break break_close break_ma10 current_day complete'),
      industry: pickFacts(item.industry, 'code name valid_peers above_ma10 market_share stronger'),
      rs_lead: pickFacts(rs_lead, 'seen day'),
      existing_return_watch: item.existing_return_watch === true
    }
  }
  return {facts, version:c.version, revision:c.revision, watch_only:true}
}

const trendClues = [
  ['early','转强前入池',c => c?.early.recorded],
  ['reentry','破位后重入',c => c?.reentry.seen],
  ['rs_lead','RS 领先',c => c?.rs_lead.seen],
  ['industry','同行较强',c => c?.industry.stronger]
]

// The three and the eight have different cooldowns. Display extensions must
// never mutate either source, including during a historical replay.
function deskSnapshot(snapshot,board,report,leadFailed=false){
  const raw=report?.lead?.stocks
  const items=raw?.day===snapshot.day&&Array.isArray(raw.items)?raw.items:null
  const lead=items?.filter(r=>swingCode(r.symbol)&&swingRank(r.rank)&&r.rank<=10&&
    swingValidDay(r.low1_day)&&swingValidDay(r.low2_day)&&r.low1_day<r.low2_day&&r.low2_day<snapshot.day)
  const symbols=new Map(snapshot.stocks.map(r=>[r.symbol,r.close]))
  const ready=items!=null&&items.length===lead.length&&lead.every(r=>symbols.has(r.symbol)&&Number.isFinite(r.close)&&Math.abs(symbols.get(r.symbol)-r.close)<=.005)&&
    new Set(lead.map(r=>r.symbol)).size===lead.length&&new Set(lead.map(r=>r.rank)).size===lead.length
  const model=swingModel({...snapshot,swing:board},ready?lead:leadFailed||report?null:undefined)
  if(!model)throw Error('本周研究名单未就绪，请核对行情与历史股票池。')
  const stocks=Object.create(null)
  for(const row of snapshot.stocks){
    if(swingCode(row.symbol))stocks[row.symbol]=row
  }
  for(const r of model.rows){
    const info=stocks[r.symbol]
    if(!info)throw Error('候选名单与本周股票池不一致，请刷新。')
    stocks[r.symbol]={...info,...r,h4:info.phase_v1?.h4,lead:ready&&lead.find(i=>i.symbol===r.symbol)}
  }
  const extra=model.focus.filter(k=>!model.picks.includes(k)&&!model.picks.some(z=>
    stocks[z].l3_name&&stocks[z].l3_name===stocks[k].l3_name)).slice(0,5)
  const track=Object.create(null)
  for(const t of model.tracks.values()){
    if(t.entry.day!==model.day)track[t.symbol]={...t.entry,events:t.last.events,changed:t.changed}
  }
  const sec=(report?.events||[]).filter(e=>!e.age&&e.day===model.day).map(e=>({
    event:e,name:e.industry,n:e.then.n,now:e.now||{},prev:e.before,route:e.route,
    stocks:e.stocks.map(v=>v.symbol).filter(k=>swingCode(k)&&stocks[k])
  }))
  return {model,stocks,trendCheck:weeklyTrendCheck(board,snapshot.day),quality:wdQualitySnapshot(snapshot,stocks),context:weeklyContext(board,snapshot.day),conceptDay:snapshot.conceptDay,day:model.day,market:model.market,top:model.picks,extra,track,sec,
    pool:model.rows.map(r=>r.symbol),summary:report?.market||{},prev:report?.previous_market||{},report,leadReady:ready}
}

// The external research contract is deliberately independent of UI state.
// Include only public facts for selected symbols. Archives keep the complete lists.
function deskPublicTask(data,keys,event){
  if(event)return taskData(data.report,event)
  const task=swingTask(data.model)
  const selected=new Set(keys)
  const rows=new Map(task.candidates.map(r=>[r.symbol,r]))
  task.candidates=keys.map(symbol=>{
    const stock=data.stocks[symbol]
    const r=rows.get(symbol)||{...pickFacts(stock,'symbol name close m10 m24 vol r13 rps'),routes:[],industry:swingString(stock.l3_name)}
    if(data.insights?.rows[symbol]&&typeof wdExportEvidence==='function')r.evidence_v2=wdExportEvidence(data,symbol)
    if(data.sessionStrength?.has(symbol))r.sustained_strength=data.sessionStrength.get(symbol)
    if(data.conceptDay&&stock.concepts?.length){
      r.concepts={source:'东财概念板块',day:data.conceptDay,names:[...stock.concepts]}
    }
    const q=data.quality?.rows[symbol]
    if(q){
      r.quality=pickFacts(q,'rank total reason gain26 fit hold consecutive weekly_rate drawdown gap intact broken best_weeks reading candle')
      if(q.burst)r.quality.burst=pickFacts(q.burst,'gain1 gain4 pct1 pct4 total')
    }
    if(data.context?.facts[symbol])r.context=data.context.facts[symbol]
    if(stock.lead)r.divergence=pickFacts(stock.lead,'low1_day low2_day price_change rs_change share4 prior_share4')
    if(weeklyAlert(data,stock)){
      r.alert={weeks:data.settings.alert_weeks,rps:stock.alert_rps,return:stock.alert_return,
        fresh:typeof stock.alert_fresh==='boolean'?stock.alert_fresh:null}
    }
    return {...r,m30:swingNumber(stock.m30),h4:swingNumber(r.alert?stock.h4:stock.phase_v1?.h4),danger:stock.danger===true,twice:stock.twice===true}
  })
  if(data.quality){
    task.quality=pickFacts(data.quality,'version day total watch_only')
    task.definitions+=' scores.general 是综合研究分，quality 为 26 周走势证据，保留原始名次。candle 上下影比例按周振幅，heavy 为日均量比至少 1.5。仅供研究。'
    if(task.candidates.some(x=>x.quality?.candle?.heavy&&x.quality.candle.long_upper))task.questions.push('本周放量长上影后，哪些证据可以解释分歧？')
    if(task.candidates.some(x=>x.quality?.candle?.long_lower))task.questions.push('下影线附近的支撑能否延续？')
  }
  if(task.candidates.some(r=>r.context)){
    task.context=pickFacts(data.context,'version revision watch_only')
    task.definitions+=' context 为公开观察线索，重入指重新进入趋势池，不含实际交易记录。'
  }
  if(task.candidates.some(r=>r.alert)){
    task.definitions+=' alert 为独立启动预警，仅作提前观察。'+alertRules(data.settings.alert_weeks)
    task.questions.push('放量突破是否有同行共振？哪些后续量价变化会否定这次启动预警？')
  }
  for(const key of ['picks','cap_picks','focus_picks','reversal','shortlist'])task[key]=task[key].filter(k=>selected.has(k))
  task.groups=task.groups.map(g=>({...g,symbols:g.symbols.filter(k=>selected.has(k))})).filter(g=>g.symbols.length)
  task.display_extra=data.extra.filter(k=>selected.has(k))
  task.scope='selection'
  return task
}
