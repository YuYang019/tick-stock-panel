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

function wdAdvice({data,rows,watch,rules,cycles=new Set(),assets,cash,peak,swing,verified,locked,problem}){
  const pos=x=>Number.isFinite(x)&&x>0
  const invested=rows.reduce((n,r)=>n+r.value,0)
  const budget=holdingBudget({day:data.day,swing,assets,peak,cash,verified,locked,problem,count:rows.length,rules})
  const {state,lock,drawdown}=budget
  const ready=verified===true&&!problem&&Number.isFinite(drawdown)&&pos(assets)&&
    cash>=0&&Number.isFinite(cash)&&invested<=assets+.01&&rows.every(r=>Number.isSafeInteger(r.qty)&&r.qty>0&&pos(r.value))
  const trial=state==='transition'||state==='dry'&&!rules.blockDry
  const blocked=!data.planReady?'同周规则数据待核对':!ready?'先核对账户与净值':
    lock?'回撤已锁定，暂停新增':drawdown>=rules.pause-1e-12?'达到暂停回撤线':
    !swing?.ready||swing.day!==data.day?'本周名单待核对':
    trial&&rows.length?'试仓只适用于空仓':!trial&&state!=='up'?budget.marketLabel+'，暂停开仓和追加':
    rows.length>rules.slots?'已超过持仓数量上限':''
  const sectors=new Map()
  for(const r of rows)sectors.set(r.sector,(sectors.get(r.sector)||0)+r.value)
  // The only available resources are those in the original ledger. Never use
  // anticipated sales or slots, and reserve each purchase before the next.
  let free=budget.free,available=cash,room=assets*rules.totalCap-invested,trialUsed=false
  const held=new Map(rows.map(r=>[r.symbol,r]))
  const items=[]
  for(const symbol of new Set([...held.keys(),...watch])){
    const r=held.get(symbol)
    const q=data.stocks[symbol]||{}
    const qty=r?.qty||0,value=r?.value??0,price=q.raw_close
    const cycle=r?cycles.has(symbol):trial
    const weeks=cycle?rules.cycleWeeks:rules.exitWeeks
    const line=cycle?q.plan_cycle:q.plan_ma,prev=cycle?q.plan_prev_cycle:q.plan_prev_ma
    const below=pos(line)&&q.close<line*(1-1e-12)
    const twice=below&&pos(prev)&&pos(q.prev_close)&&q.prev_close<prev*(1-1e-12)
    const sector=r?.sector||q.l1_name
    const minLot=/^68[89]/.test(symbol)?200:100
    const trend=q.plan_trend===true&&pos(q.h4)&&q.close>q.h4
    const reversal=swingRank(q.reversal_rank)&&q.reclaim===true&&data.model.reversal.includes(symbol)
    const plan=(action,reason,target=qty,limit=0,cap='')=>{
      const delta=target-qty
      items.push({symbol,q,name:q.name||r?.name||symbol,qty,value,price,cycle,weeks,line,prev,twice,
        cost:r?.cost,action,reason,target,delta,limit,cap,sector})
    }
    const wait=reason=>plan(r?'持有':'等待',reason)
    if(!data.planReady||!swingCode(symbol)||q.symbol!==symbol||!pos(q.close)||!pos(line)||!pos(price)||
      r&&(!r.complete||!Number.isSafeInteger(qty)||!pos(qty)||Math.abs(value-qty*price)>.011)){
      plan('待核对','周线、股数或估值不完整')
    }else if(!ready){
      plan('待核对',below?'周收跌破 '+weeks+' 周线，请核对账户':'先核对账户与净值')
    }else if(r&&below){
      plan('退出',(twice?'连续两周收在 ':'周收跌破 ')+weeks+' 周线'+(twice?'下方':''),0)
    }else if(r&&!rules.letRun&&value>assets*rules.stockCap+.001){
      const sell=Math.min(qty,Math.max(minLot,Math.ceil((value-assets*rules.stockCap)/price/100-1e-10)*100))
      plan(sell===qty?'退出':'减仓','超过单股 '+Math.round(100*rules.stockCap)+'% 上限',qty-sell)
    }else if(blocked){
      wait(r?'守住 '+weeks+' 周线，暂不追加':(reversal?'放量收复，':'')+blocked)
    }else if(r&&(!rules.allowAdd||cycle||!pos(r.cost)||r.cost>=value)){
      wait(cycle?'守住周期线，暂不追加':!rules.allowAdd?'守住趋势线，未开启追加':'仅对已核实的盈利仓追加')
    }else if(trial?!reversal:!trend){
      wait(q.alert?'启动预警，等待确认':trial?'尚未确认放量收复':reversal?'放量收复，等待趋势确认':'等待趋势突破')
    }else if(below||q.danger!==false||q.twice!==false||!pos(q.m30)||q.close<=q.m30||/^(\*?ST|退市)/i.test(q.name||'')){
      wait('存在转弱信号或风险依据不全')
    }else if(!Number.isFinite(q.r13)||!pos(q.plan_adv20)){
      wait('涨幅或成交额待核对')
    }else if(q.r13>rules.maxGain+1e-12){
      plan(r?'持有':'不追高','13 周涨幅 '+pct(q.r13)+'，超过上限')
    }else if(!r&&(!free||trialUsed)){
      wait(trialUsed?'本次试仓名额已用':'没有空位，不预支卖出名额')
    }else if(rules.sectorCap!=null&&(!sector||rows.some(v=>!v.sector))){
      wait('缺少行业，无法核对集中度')
    }else{
      const caps=[
        [assets*(trial?rules.trial:r?rules.add:rules.entry),trial?'试仓规模':r?'单次追加':'首次开仓'],
        [assets*rules.stockCap-value,'单股上限'],[room,'总仓上限'],[q.plan_adv20*.01,'日均成交额的 1%'],
        [Math.min((available-5)/1.0005,available/1.0007),'可用现金（预留费用）']
      ]
      if(rules.sectorCap!=null)caps.push([assets*rules.sectorCap-(sectors.get(sector)||0),'同行业上限'])
      const [limit,cap]=caps.sort((a,b)=>a[0]-b[0])[0]
      const shares=Math.floor((limit+1e-8)/price/100)*100
      if(shares<minLot||!Number.isSafeInteger(shares)){
        wait(cap+'限制，额度不足 '+minLot+' 股')
        continue
      }
      const amount=shares*price
      available-=amount*1.0005+Math.max(5,amount*.0002)
      room-=amount
      sectors.set(sector,(sectors.get(sector)||0)+amount)
      if(!r)free--
      if(trial)trialUsed=true
      plan(trial?'试仓':r?'加仓':'买入',trial?'空仓放量收复，仅试一只':
        r?'底仓盈利，再次突破四周高点':'突破前四周高点，趋势确认',qty+shares,limit,cap)
    }
  }
  const change=items.reduce((n,i)=>i.delta?n+i.delta*i.price:n,0)
  return {items,budget,ready,assets,cash,blocked,trial,invested,reference:invested+change}
}
