// Comparisons live exclusively in 投资复盘. An absent prior week is unknown,
// not an empty list that makes every symbol look new.
const crMethods={S10:'后五优先持续领先',S1:'纯综合分',S2:'纯 13 周 RPS'}
const crOpenings={open:'次开未见价格阻断',pending:'待下个交易日',unknown:'次开资料待补',suspension:'次开停牌',limit_up:'次开涨停',delist:'已退市',missing:'次开缺价',no_limits:'限价待补',price_error:'开盘价异常'}
function crLens(state){
  return '<div class="flex wrap cr-lens">'+[['base','看涨跌'],['compare','对比名单'],['path','参与经过']].map(([key,label])=>
    '<button class="ch '+(state.lens===key?'on':'')+'" data-cr-lens="'+key+'" aria-pressed="'+(state.lens===key)+'">'+label+'</button>'
  ).join('')+'</div>'
}
function crVerdict(row){
  if(!row||row.peak==null||row.low==null)return '资料不足'
  if(row.hit&&(!row.dip||row.hit<row.dip))return '先涨五成'
  return row.dip?'先跌两成':'均未触及'
}
function crCertify(v){
  const c=v.comparison
  if(c){
    if(!v.public||c.version!=='reading-1'||c.day!==v.start||!['observed','replay'].includes(c.source)||
      !Array.isArray(c.boards?.S0)||c.boards.S0.join()!==v.public.selected.join())throw Error('对照起点不符')
    for(const [key,tickers] of Object.entries(c.boards)){
      if(key!=='S0'&&!Object.hasOwn(crMethods,key)||!Array.isArray(tickers)||tickers.length>10||
        new Set(tickers).size!==tickers.length||tickers.some(k=>!Object.hasOwn(v.rows,k)))throw Error('对照名单不完整')
    }
    for(const [key,tickers] of Object.entries(c.fresh)){
      if(!c.boards[key]||!Array.isArray(tickers)||tickers.length>3||new Set(tickers).size!==tickers.length||
        tickers.some(k=>!c.boards[key].includes(k)))throw Error('去重历史不符')
    }
  }
  if(v.participation&&(v.participation.through!==v.days.at(-1)||
    v.days.some(d=>!Object.hasOwn(v.participation.states,d))))throw Error('参与经过的日期不一致')
  return v
}
function crCount(v,group){
  const result={win:0,loss:0,neither:0,missing:0}
  for(const k of group)result[v.rows[k].verdict]++
  return result
}
function crBudget(v,method,size){
  const sample=v.comparison
  const pool=size===3?sample.fresh:sample.boards
  if(!pool.S0||!pool[method])return null
  const n=Math.min(size,pool.S0.length,pool[method].length)
  const before=pool.S0.slice(0,n),after=pool[method].slice(0,n)
  const original=crCount(v,before),current=crCount(v,after)
  const added=after.filter(k=>!before.includes(k)),cut=before.filter(k=>!after.includes(k))
  return {n,original,current,before,after,added,cut,win:current.win-original.win,loss:current.loss-original.loss}
}
function crChoices(state,v,recovery){
  const compare=state.method||'S10',size=state.budget||3
  const toggle=(field,key,label,on)=>'<button class="ch '+(on?'on':'')+'" data-cr-'+field+'="'+key+'" aria-pressed="'+on+'">'+label+'</button>'
  const opts=Object.entries(crMethods).map(([key,label])=>toggle('method',key,label,key===compare)).join('')
  const filters='<div class="row wrap cr-controls"><div class="flex wrap">'+opts+'</div><div class="flex wrap">'+
    toggle('budget',3,'新面孔 · 最多三只',size===3)+toggle('budget',10,'完整十只',size===10)+'</div></div>'
  const sample=v.comparison
  if(!sample)return filters
  const result=crBudget(v,compare,size)
  const source=compare!=='S10'?'历史对照':sample.source==='observed'?'当周留存':
    sample.history_complete===false?'仅按连续 '+sample.covered+' 周归档回建，更早排重可能影响结果，不计入前瞻':'历史重建'
  if(!result){
    const action=recovery==='working'?'正在按当周行情核对…':recovery==='failed'?'资料仍不足，可先看完整十只。':
      '<button class="link" data-cr-rebuild>补齐早期周榜</button>'
    return filters+'<div class="cr-note">缺少连续的同版名单，无法确定当时的换位。'+action+'</div>'
  }
  if(!result.n)return filters+'<div class="fc-quiet">至少一组本周没有新名字。请切换“完整十只”查看，不额外补位。</div>'
  const {n,added,cut,before,after,original,current}=result
  const change=x=>x===0?'持平':(x>0?'多 ':'少 ')+Math.abs(x)+' 只'
  const cell=(label,value)=>'<span><small>'+label+'</small><b>'+value+'</b></span>'
  const verdict=(label,counts)=>'<span>'+label+'　先涨 '+counts.win+' · 先跌 '+counts.loss+' · 未触及 '+counts.neither+' · 缺价 '+counts.missing+'</span>'
  const common=before.filter(k=>after.includes(k))
  const codes=[...added,...cut,...(state.common||!added.length?common:[])]
  const table=codes.map(k=>{
    const a=v.rows[k]
    const inBoth=before.includes(k)&&after.includes(k)
    const status=inBoth?'共同保留':added.includes(k)?'换入':'挤出'
    const location=added.includes(k)?sample.boards.S0.includes(k):sample.boards[compare].includes(k)
    const title=crVerdict(a)
    const date=a.verdict==='win'?a.hit:a.verdict==='loss'?a.dip:null
    return '<button class="cr-pool-line cr-swap '+(state.key===k?'active':'')+'" data-cr-detail="'+k+'">'+
      '<span><b>'+esc(a.name||k)+'</b><small>'+k.slice(0,6)+' · 综合 #'+a.rank+'</small></span>'+
      '<span>'+status+'<small>'+(inBoth?'两边都看':location?'也在另一组十只内':'在另一组十只外')+'</small></span>'+
      '<span>'+title+'<small>'+(date||'')+'</small></span>'+weeklyUI.ret(a.gain,2)+'</button>'
  }).join('')
  return filters+'<div class="fc-facts cr-facts">'+cell('每组比较',n+' 只')+cell('换入 / 挤出',added.length+' / '+cut.length)+
    cell('先涨五成',change(result.win))+cell('先跌两成',change(result.loss))+'</div>'+
    '<div class="cr-note cr-numbers">'+verdict('公开十只',original)+verdict(crMethods[compare],current)+'</div>'+
    '<div class="cr-note"><small>'+source+' · '+(size===3?'各自排除前四周已展示的股票，再按较少方对齐。':'按双方原顺序对齐。')+
    '按起点后 '+v.weeks+' 周收盘先后计数，缺价不算命中。点股票查经过。</small></div>'+
    '<div class="cr-pool-line cr-swap cr-head"><span>股票 / 综合榜</span><span>对照变化</span><span>先达到</span><span>期末</span></div>'+table+
    (common.length&&added.length?'<div class="cr-note"><button class="link" data-cr-common aria-expanded="'+!!state.common+'">'+
      (state.common?'收起':'查看')+'共同保留的 '+common.length+' 只</button></div>':'')
}
function crCondition(v,r){
  if(!v.participation)return '缺少当期条件记录'
  if(!r?.condition)return '期间未满足强市趋势条件'
  const c=r.condition
  return c.day+' 符合默认趋势条件'+(c.rank?'，原序第 '+c.rank+' 位':'')+'。'+
    (c.next_day?c.next_day+' ':'')+crOpenings[c.status]+'。实际成交以核实的流水为准。'
}
function crPath(state,v,rows){
  if(!v.participation)return '<div class="cr-note">原趋势条件资料不足。名单和已取得的价格仍可查看。</div>'
  if(!rows.length)return '<div class="cr-note">暂无可核对的名单。</div>'
  const sample=rows.map(o=>({k:o.k,r:v.rows[o.k]}))
  const qualifies=sample.filter(x=>x.r?.condition)
  const open=qualifies.filter(x=>x.r.condition.status==='open').length
  const blocked=qualifies.filter(x=>['suspension','limit_up','delist'].includes(x.r.condition.status)).length
  const pending=qualifies.length-open-blocked
  const cell=(label,value)=>'<span><small>'+label+'</small><b>'+value+' 只</b></span>'
  return '<div class="fc-facts cr-facts">'+cell('期间符合条件',qualifies.length)+cell('次开未见阻断',open)+cell('涨停、停牌或退市',blocked)+cell('待确认',pending)+'</div>'+
    '<div class="cr-note"><small>只看从起点至今首次满足默认趋势条件的周次。对照两种起点至同一截止日的周收涨跌，未扣费用。'+
    (v.participation.opening?'开盘可核对不代表成交。':'缺少完整开盘资料，成交情况未知。')+'当周刚满足条件时，后续涨跌留空。</small></div>'+
    '<div class="cr-pool-line cr-route cr-head"><span>股票</span><span>首次符合 / 下个开盘</span><span>入选起</span><span>符合起</span></div>'+
    sample.map(({k,r})=>{
      const c=r?.condition
      return '<button class="cr-pool-line cr-route '+(state.key===k?'active':'')+'" data-cr-detail="'+k+'"><span><b>'+esc(r?.name||k)+'</b><small>'+k.slice(0,6)+'</small></span>'+
        '<span>'+(c?c.day+'<small>'+crOpenings[c.status]+'</small>':r?'未符合':'资料待补')+'</span>'+
        weeklyUI.ret(r?.gain??null,2)+weeklyUI.ret(r?.condition_gain??null,2)+'</button>'
    }).join('')
}
