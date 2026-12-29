// A view onto the public simulation universe. Keep its order, filters and
// pagination separate from both the ten reading slots and the account queue.
function pcView(ui,s){
  const check=s.trendCheck,state=s.market?.state
  const unknown={known:false,rows:[],outside:null}
  if(!check||state==='missing'||check.state!==state||!Array.isArray(check.eligible)||
    !Array.isArray(check.missing)||!Number.isInteger(check.raw)||check.raw<0)return unknown
  const {eligible,missing}=check
  const all=[...eligible,...missing]
  if(new Set(all).size!==all.length||all.length>check.raw||
    all.some(k=>!swingCode(k)||!Number.isInteger(s.stocks[k]?.trend_rank)||s.stocks[k].trend_rank<1)||
    eligible.some((k,i)=>i&&s.stocks[k].trend_rank<=s.stocks[eligible[i-1]].trend_rank)||
    state!=='up'&&all.length)return unknown
  const board=s.shortlist
  const candidates=eligible.map((k,i)=>({
    ...(board?.rows.get(k)||{symbol:k,score:s.insights?.rows[k]?.scores?.general}),
    pcRank:i+1,pcSeat:board?board.selected.indexOf(k)+1:null
  }))
  const outside=board?candidates.filter(r=>!r.pcSeat):null
  const only=!!ui.pcOnly&&!!outside?.length&&outside.length<candidates.length
  const list=only?outside:candidates
  const pages=Math.max(1,Math.ceil(list.length/10))
  const page=Math.min(Math.max(ui.pcPage||0,0),pages-1)
  return {known:true,paused:state!=='up',total:candidates.length,unknown:missing.length,only,
    outside:outside?.length??null,candidates,pages,page,rows:list.slice(page*10,page*10+10)}
}
function pcSwitch(ui,s){
  const v=pcView(ui,s)
  const label=!v.known?'趋势待核对':v.paused?'趋势开仓暂停':
    v.unknown?'趋势待补 '+v.unknown+' 只':'趋势候选 '+v.total+' 只'
  const title=!v.known?'等待同周市场和股票池数据':v.paused?'查看暂停原因':
    '按默认模拟条件核对'+(v.outside==null?'':'，其中 '+v.outside+' 只在公开十只外')
  return '<button class="ch pc-switch" data-a="pcEnter" title="'+title+'">'+label+' ›</button>'
}
function pcNavigate(ui,action,value){
  if(action==='pcEnter'){
    ui.pcFrom={fcSymbol:ui.fcSymbol,jrFilter:ui.jrFilter}
    Object.assign(ui,{pcMode:true,pcOnly:false,pcPage:0})
  }else if(action==='pcLeave'){
    Object.assign(ui,ui.pcFrom,{pcMode:false,pcFrom:null,pcPage:0,pcOnly:false})
    return
  }else if(action==='pcOnly'){
    ui.pcOnly=!ui.pcOnly
    ui.pcPage=0
  }else if(action==='pcPage'&&Number.isSafeInteger(+value)&&+value>=0)ui.pcPage=+value
  ui.jrFilter=null
  ui.fcSymbol=''
}
function pcPanel(ui,s){
  const v=pcView(ui,s),{btn}=weeklyUI
  const back=btn('pcLeave','返回周线精选','back','link')
  const header='<div class="row wrap pc-title"><div class="flex wrap">'+back+'<b>趋势候选</b></div>'+
    '<small>'+esc(s.day)+' · '+btn('pcExplain','默认模拟条件','help','link')+'</small></div>'
  let text
  if(!v.known)text='同周行情或趋势资料不足。请检查指数、周收和股票池。'
  else if(v.paused){
    const p=wdMarketPolicy(s.market.state,ui.rules)
    text=p.trial?(ui.heldKeys?.length?'已有持仓，暂不试仓。':'趋势开仓暂停，仅空仓时可另查放量收复。'):p.label
  }else if(!v.total)text=v.unknown?'仍有 '+v.unknown+' 只资料待补，暂不能判断。':'本周没有同时符合趋势条件的股票。'
  const empty=text?'<div class="pad pc-empty">'+esc(text)+'　'+btn('market','大盘依据','help','link')+
    (v.paused&&wdMarketPolicy(s.market.state,ui.rules).trial?btn('rt:2','查看放量收复','','link'):'')+'</div>':''
  return '<section data-short-home class="pc-panel">'+header+(empty||fcWeek(ui,s,v.rows,null,v))+'</section>'
}
function pcTools(ui,s,v){
  const {btn}=weeklyUI
  const pager=v.pages>2?'<select class="select" aria-label="趋势候选页码" data-pc-page>'+
    Array.from({length:v.pages},(_,i)=>'<option value="'+i+'" '+(i===v.page?'selected':'')+'>'+(i+1)+' / '+v.pages+'</option>').join('')+'</select>':
    '<small>'+ (v.page+1)+' / '+v.pages+'</small>'
  const pages=v.pages>1?'<div class="flex">'+
    (v.page?btn('pcPage:'+(v.page-1),'上一页','','link'):'')+pager+
    (v.page+1<v.pages?btn('pcPage:'+(v.page+1),'下一页','','link'):'')+'</div>':''
  const overlap=v.outside==null?'公开十只待核对':v.outside?v.outside+' 只在公开十只外':'均在公开十只内'
  const filter=v.outside>0&&v.total!==v.outside?
    '<button class="ch '+(v.only?'on':'')+'" data-a="pcOnly" aria-pressed="'+v.only+'">'+(v.only?'恢复全部':'只看十只外')+'</button>':''
  return '<div class="rd-tools pc-tools" data-reading><div class="flex wrap"><b>符合 '+v.total+' 只</b><small>'+overlap+
    (v.unknown?' · 另有 '+v.unknown+' 只待补':'')+'</small>'+filter+'</div>'+pages+
    rdCompared(ui,s)+'</div>'
}

// Explain the user's current constraints without sizing a trade or loosening
// personal settings. Holdings are resolved first by wdConclusion.
function pcReadiness(ui,s,k){
  const r=s.stocks[k],rules=ui.rules,state=s.market?.state
  const blocked=why=>['规则限制',why,'amber']
  const pending=why=>['资料待补',why,'quiet']
  const wait=why=>['等待确认',why,'quiet']
  if(!state||state==='missing')return pending('大盘数据不足，暂不判断开仓条件')
  const policy=wdMarketPolicy(state,rules)
  if(ui.canFollow&&ui.heldKeys?.includes(k))return pending('请先核对持仓与退出条件')
  if(ui.canFollow&&ui.accountBlock)return blocked(ui.accountBlock)
  if(policy.trial&&ui.canFollow&&ui.heldKeys?.length)return blocked('已有持仓，试仓只适用于空仓')
  if(policy.paused&&!policy.trial)return blocked(policy.label)
  // A known cap breach stays visible even if the optional execution tape
  // is missing. Missing inputs can never qualify a security.
  if(Number.isFinite(r.r13)&&r.r13>rules.maxGain+1e-12)
    return blocked('13 周涨幅超过 '+weeklyUI.pct(rules.maxGain,0,false)+' 上限，暂不追高')
  if(!s.planReady||!(r.close>0&&r.raw_close>0&&r.m30>0)||!Number.isFinite(r.r13)||
    typeof r.danger!=='boolean'||typeof r.twice!=='boolean')return pending('请补齐周收、原价与均线资料')
  const line=policy.trial?r.plan_cycle:r.plan_ma
  if(!(line>0)||!policy.trial&&!(r.h4>0))return pending('周线或观察位待补')
  if(r.close<=r.m30||r.close<line*(1-1e-12))return wait('周收尚未守住趋势所需均线')
  if(r.danger||r.twice||/^(\*?ST|退市)/i.test(r.name||''))return blocked('存在转弱或风险警示')
  if(policy.trial){
    if(!r.reversal_rank||!r.reclaim)return wait('只复核空仓试仓，尚未确认放量收复')
  }else if(!r.plan_trend||r.close<=r.h4)return wait('等待周收确认趋势突破')
  if(!(r.plan_adv20>0))return pending('近二十日成交额待补')
  // Only surface a constraint from the last verified plan for a current
  // star. Never size a position or infer cash from the displayed stock.
  const check=ui.canFollow&&ui.watches?.has(k)&&ui.pcChecks?.get(k)
  if(check){
    if(check.action==='待核对')return pending(check.reason)
    if(!['买入','试仓'].includes(check.action))return blocked(check.reason)
    return ['条件符合','本次试算受'+(check.cap||'账户额度')+'限制，开盘仍需核对','blue']
  }
  return ['条件符合',!ui.canFollow?'当周行情达标，未核对个人账户':policy.trial?'仅空仓可试仓，资金和成交待核对':
    '个股条件已满足，仍需核对资金、名额及成交限制','blue']
}

function pcCounter(reason,over,rules,items){
  if(over)return reason?.includes('13 周涨幅')?'':'13 周涨幅超过 '+weeklyUI.pct(rules.maxGain,0,false)+' 上限'
  // The public counter can cite the default gain limit. Do not repeat it
  // or represent it as a personal limit when different parameters are saved.
  return Array.isArray(items)?items.find(x=>typeof x==='string'&&x!==reason&&!x.includes('默认新增上限')):''
}
function pcExplanation(ui,s){
  const {pct}=weeklyUI
  const state=pcView(ui,s)
  const count=state.known?'原趋势突破 '+s.trendCheck.raw+' 只。'+(state.paused?'本周暂停趋势开仓。':
    '符合默认条件 '+state.total+' 只。'+(state.unknown?'另有 '+state.unknown+' 只资料待补。':'')):'当周数据不足，暂不能核实完整数量。'
  return '<div class="fc-explain"><p><b>'+esc(s.day)+'　'+count+'</b></p>'+
    '<h3>从原趋势突破池开始</h3><p>强市中，周收高于三十周线、守住十周线，近 13 周涨幅不超过 50%，排除加速后转弱。按持续强度和市值顺序排列，保留综合榜外的股票。</p>'+
    '<h3>为什么还有开仓限制？</h3><p>十只内外按公开推荐核对。图旁判断另看交易设置，当前涨幅上限 '+pct(ui.rules.maxGain,0,false)+'，趋势强度窗口 '+ui.rules.trendWeeks+' 周。现金、名额、持仓风险和实际成交仍须另行核实。</p>'+
    '<small>仅用于复核，不改推荐、星标或试算次序。</small></div>'
}

// Replacing a long list several times should not start ten miniatures,
// a historical journey scan and a full chart for every transient page.
// The table, keyboard selection and next/previous controls stay synchronous.
function pcVisiblePage(win,load){
  let release
  const timer=win.setTimeout(()=>{release=load()},180)
  return ()=>{
    win.clearTimeout(timer)
    release?.()
    release=null
  }
}
