// The public calculation needs four windows only. Never merge account inputs,
// personal limits or an unrecognised column into the archived research model.
function wdWindows(rules){
  return {alert_weeks:rules.alertWeeks,trend_weeks:rules.trendWeeks,
    exit_weeks:rules.exitWeeks,cycle_weeks:rules.cycleWeeks}
}
function wdPlanSnapshot(base,reply,settings,source){
  const unavailable={...base,planReady:false}
  if(!source||reply?.source_id!==source||base.day!==reply.day||
    Object.entries(settings).some(([k,v])=>reply.settings?.[k]!==v))return unavailable
  const keys='symbol alert alert_fresh alert_return alert_rps plan_trend plan_return plan_rps plan_ma plan_prev_ma plan_cycle plan_prev_cycle h4 plan_adv20'.split(' ')
  const {rows,columns}=reply
  if(!Array.isArray(rows)||rows.length!==Object.keys(base.stocks).length||
    !Array.isArray(columns)||keys.some(k=>!columns.includes(k))||columns.length!==keys.length)return unavailable
  const stocks=Object.create(null)
  for(const values of rows){
    if(!Array.isArray(values)||values.length!==columns.length)return unavailable
    const item=Object.fromEntries(columns.map((k,i)=>[k,values[i]]))
    const k=item.symbol
    if(!swingCode(k)||!base.stocks[k]||stocks[k]||
      [item.alert,item.alert_fresh,item.plan_trend].some(v=>typeof v!=='boolean'))return unavailable
    for(const name of keys.slice(3)){
      if(name!=='plan_trend'&&item[name]!==null&&!Number.isFinite(item[name]))return unavailable
    }
    stocks[k]={...base.stocks[k],...item}
  }
  return {...base,planReady:true,settings,stocks}
}


// Only an explicitly reconciled portfolio reaches the same-origin service.
// Keep personal records, broker identifiers and free-form notes out of the request.
async function wdFetchAdvice(api,inputs,rows,cycles,tools){
  const {day,swing,assets,cash,peak,locked}=inputs
  const {advanced,...rules}=inputs.rules
  const pressure=advanced&&(tools.data.insights||advanced.pressure.enabled)?advanced.pressure:undefined
  const positions=rows.map(r=>({symbol:r.symbol,qty:r.qty,cycle:cycles.has(r.symbol),
    ...(Number.isSafeInteger(r.sellable)?{sellable:r.sellable}:{}),cost:Number.isFinite(r.cost)&&r.cost>0?r.cost:null}))
  const watch=[...tools.watch]
  const result=await api.extensionRequest('research.weekly-desk','advice?as_of='+friday(day),{
    method:'POST',timeoutMs:120000,quiet:true,
    body:JSON.stringify({account_day:day,source_id:swing.source_id,verified:true,
      positions,watch,assets,cash,peak,locked,rules,pressure})
  })
  const expected=[...new Set([...rows.map(r=>r.symbol),...watch])]
  if(!result?.ready||result.meta?.day!==day||result.meta.source_id!==swing.source_id||
      !Array.isArray(result.items)||result.items.length!==expected.length||
      result.assets!==assets||result.cash!==cash||
      (pressure&&Object.keys(pressure).some(k=>result.pressure?.[k]!==pressure[k]))||
      Object.keys(rules).some(k=>result.rules?.[k]!==rules[k])){
    throw Error('同周账户或规则已变更')
  }
  const held=new Map(rows.map(r=>[r.symbol,r]))
  const items=result.items.map((i,j)=>{
    const q=tools.data.stocks[i.symbol]||{}
    const pos=held.get(i.symbol)
    if(i.symbol!==expected[j]||i.qty!==(pos?.qty||0)||!Number.isSafeInteger(i.target)||
      i.target<0||i.delta!==i.target-i.qty||i.price!==(q.raw_close??null)||
      !['待核对','退出','减仓','持有','等待','不追高','买入','试仓','加仓'].includes(i.action)){
      throw Error('仓位建议与当周持仓不一致')
    }
    return {...i,q,cost:pos?.cost}
  })
  return {...result,items}
}
