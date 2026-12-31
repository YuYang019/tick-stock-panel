// Results are attached to the review route only. All requests describe a
// completed public period. Browser history and the opt-in ledger stay local.
const crPeriods=[1,2,4,13,26]
function crCheck(s,v,n){
  const days=v?.days
  if(v?.meta?.day!==s.day||v.meta.source_id!==s.insights.source_id||v.weeks!==n||
    !Array.isArray(days)||days.length!==n+1||days.at(-1)!==s.day||days[0]!==v.start||
    days.some((d,i)=>!swingValidDay(d)||i&&d<=days[i-1])||!Array.isArray(v.covered)||
    new Set(v.covered).size!==v.covered.length||v.covered.some(d=>!days.includes(d))||
    !!v.public!==v.covered.includes(v.start)||!v.rows||typeof v.rows!=='object')throw Error('名单与观察日期不一致')
  if(v.public)rdPriorRows(s,v.start,v.public)
  for(const [k,row] of Object.entries(v.rows)){
    if(!swingCode(k)||!row||typeof row.name!=='string'||
      row.rank!=null&&(!Number.isSafeInteger(row.rank)||row.rank<=0)||
      row.first!=null&&!v.covered.includes(row.first)||[row.peak_day,row.hit,row.dip].some(day=>day!=null&&days.indexOf(day)<1)||
      row.condition&&(!v.days.includes(row.condition.day)||!Object.hasOwn(crOpenings,row.condition.status)||
        row.condition.next_day&&(!swingValidDay(row.condition.next_day)||row.condition.next_day<=row.condition.day||row.condition.next_day>s.day))||
      row.verdict!=null&&row.verdict!==(row.peak==null||row.low==null?'missing':row.hit&&(!row.dip||row.hit<row.dip)?'win':row.dip?'loss':'neither')||
      [row.gain,row.peak,row.low,row.first_gain,row.condition_gain].some(x=>x!=null&&(!Number.isFinite(x)||x<=-1)))throw Error('复盘资料不符')
  }
  return v.comparison||v.participation?crCertify(v):v
}
function crPersonal(ui,start){
  return ui.cw&&ui.canFollow?ui.cw.week(start):null
}
function crCompare(v,shot){
  const keys=shot?shot.codes:v.public?.selected||[]
  return keys.map((k,i)=>{
    const row=v.rows[k]
    return {k,name:row?.name||k,rank:shot?shot.ranks[k]:v.public?.items[i]?.rank,
      gain:row?.gain??null,first:row?.first,peak:row?.peak,low:row?.low,hit:row?.hit}
  })
}
function crSummary(rows){
  const stats=cwSummary(rows),{ret}=weeklyUI
  const valid=rows.filter(r=>Number.isFinite(r.gain)).sort((a,b)=>b.gain-a.gain)
  const cell=(name,value)=>`<span><small>${name}</small><b>${value}</b></span>`
  const summary=`<div class="fc-facts cr-facts">
    ${cell('平均涨跌',ret(stats.mean,2))}${cell('涨跌中位数',ret(stats.median,2))}
    ${cell('上涨 / 持平 / 下跌',stats.up+' / '+stats.flat+' / '+stats.down)}
    ${cell('收盘价缺失',stats.missing+' 只')}</div>`
  if(!valid.length)return summary
  const best=valid[0],last=valid.at(-1)
  return summary+`<div class="cr-spread">最高　${esc(best.name)} ${ret(best.gain,2)}　
     ${best===last?'':'最低　'+esc(last.name)+' '+ret(last.gain,2)+'　'}
     <small>最高一只对等权均值贡献 ${weeklyUI.num(best.gain*100/valid.length,2)} 个百分点</small></div>`
}
function crReason(k,shot,v){
  if(!shot)return '没有当周首页记录'
  const at=shot.codes.indexOf(k)
  if(at>=0){
    const role=shot.reasons?.[k]
    const note=shot.switched?.in===k&&swingValidDay(shot.switched.day)?' · '+shot.switched.day+' 换入':''
    return '首页第 '+(at+1)+' 位'+(shot.picks.includes(k)?'':' · 仅首页')+
      (['主线代表','综合领先','独立启动','周中确认','综合递补','原榜保留'].includes(role)?' · '+role:'')+note
  }
  if(shot.picks.includes(k))return '仅公开 · '+(shot.causes[k]||'未展示')
  return shot.picks?'两份名单均未展示':'未在本机名单'
}
function crTrades(ledger,k,from,until){
  if(!ledger||ledger.source!=='private'||ledger.day!==until)return '没有当次已核对的个人流水，参与情况未知。'
  const cycles=ledger.cycles.filter(c=>c.symbol===k&&c.start<=until&&c.exit>=from)
  const events=ledger.fills.filter(a=>a.symbol===k&&a.day>=from&&a.day<=until)
  const opened=ledger.active.includes(k)
  const {num,pct}=weeklyUI
  if(!events.length&&!cycles.length&&!opened)return '导入的个人流水未见这段持有或成交。不能据此推断原因。'
  const time=events.map(a=>a.day+' '+a.action).join(' → ')
  const lines=cycles.map(c=>{
    const diff=c.sales>1&&Number.isFinite(c.hold_delta)?'。假设未提前减仓并持有至末笔卖价，差额 '+num(c.hold_delta)+' 元':''
    const after=c.through&&c.through<=until?'。退出后 13 周股价 '+pct(c.after_13,2):'。退出后 13 周资料未齐'
    const again=c.next_entry&&c.next_entry<=until?'，'+c.next_entry+' 已再入':'，未见随后再入记录'
    return c.start+' 至 '+c.exit+' 完整周期净利 '+num(c.net)+' 元，首仓 '+num(c.first)+' 元，加仓 '+num(c.extra)+' 元'+diff+after+again
  })
  return [time,...lines,opened?'有未平仓位，未结算盈亏。':''].filter(Boolean).join('。')
}
function crLinkLedger(r,trades,day){
  if(r?.source!=='private'||!Array.isArray(r.cycles)||!Array.isArray(r.open_symbols))return null
  const positions=new Map(),fills=[]
  for(const trade of trades){
    const k=trade.symbol
    let qty=Math.round((positions.get(k)||0)*(trade.split||1))
    const delta=trade.qty
    if(delta)fills.push({symbol:k,day:trade.day,action:delta>0?qty?'加仓':'建仓':qty+delta?'减仓':'清仓'})
    qty+=delta
    positions.set(k,qty)
  }
  return {source:'private',day,cycles:r.cycles,active:r.open_symbols,fills}
}
function crDecision(ui,key,day){
  const own=ui.cwNote?.(key,day)
  if(!own)return '没有可核实的当周判断。'
  const text=own.action&&Object.hasOwn(wdDecisionActions,own.action)?wdDecisionActions[own.action]:'记录'
  const time=own.at?wdDecisionTiming(day,own.at)+' · ':''
  return time+text+'　'+own.reason+'。失效条件　'+own.invalidation
}
function crCard(ui,s,v,k,shot,record){
  const x=v.rows[k]
  if(!x)return '<div class="cr-note">该股缺少起始周行情，仍保留名单位置。</div>'
  const {btn,pct}=weeklyUI
  const chosen=v.public?.selected.includes(k)
  const rank=x.rank?'综合榜 #'+x.rank:'起始周未进综合榜'
  const when=!x.hit?'':x.first<x.hit?'（达标前）':x.first===x.hit?'（达标同周）':'（达标后）'
  const first=x.first&&x.first>v.start?'，区间首次进公开十只 '+x.first+when:''
  const path=chosen?'起始周已入选公开十只':v.public?'起始周未进公开十只':'起始周公开归档不足'
  const fact=x.peak!=null?`期间最高周收相对起点 ${pct(x.peak,2)}（${x.peak_day}），最低 ${pct(x.low,2)}。${x.hit?'首次达到 +50%　'+x.hit:'期间未达 +50%。'}`:
    '路径资料待补。缺中间周收时只展示可核实的期末涨跌。'
  const pair=(title,content)=>`<div><b>${title}</b><p>${esc(content)}</p></div>`
  return `<section class="cr-card" data-cr-card="${k}"><div class="row wrap"><h3>${esc(x.name)}　${k.slice(0,6)}</h3>
    <div class="flex wrap">${btn('fcPrior:'+k+':'+v.start,'看起点行情','history','link')}<button class="link" data-cr-detail="">收起</button></div></div>
    ${pair('起点时的名单',(v.public?rank+'，':'')+path+first+'。'+(v.covered.length<v.days.length?'部分周榜缺档，首次仅指可查周次。':''))}
    ${pair('后续价格',fact+(x.dip?' 首次跌两成 '+x.dip+'。':'')+(x.verdict?' 先后结果为“'+crVerdict(x)+'”。':''))}
    ${v.participation?pair('趋势条件与开盘',crCondition(v,x)):''}
    <div><b>起点时的模拟基线</b><div data-sq-review="${esc(k)}">正在核对当周条件和空位…</div></div>
    ${record?pair('本机展示与操作',crReason(k,shot,v)+'。'+(record.opened.includes(k)?'当周有主动打开记录。':'没有当周打开记录，不能推断是否阅读。'))+
      pair('当时的限制',shot?.limits?.[k]||'没有记录到具体限制，交易资格未知。')+
      pair('我的判断',crDecision(ui,k,v.start))+
      pair('持有、退出与再入',[crParticipation(ui.cwLedger,k,v.start,x.hit,s.day),crTrades(ui.cwLedger,k,v.start,s.day)].filter(Boolean).join('。')):
      '<p class="sm">历史回看只展示公开行情。</p>'}</section>`
}
function crControls(state,record,v){
  const tab=(key,val,label,active)=>`<button class="ch ${active?'on':''}" data-cr-${key}="${val}" aria-pressed="${active}">${label}</button>`
  const day=v?.start
  const origin=record?.shots[state.i]
  const select=record?.shots.length>1?`<label class="sm">首页记录 <select class="select" data-cr-version aria-label="选择首页展示记录">
    ${record.shots.map((shot,i)=>{
      const time=new Date(shot.at+8*3600000).toISOString().slice(5,16).replace('T',' ')
      return '<option value="'+i+'" '+(state.i===i?'selected':'')+'>'+(i===0?'首次':i===record.shots.length-1?'最近':'第 '+(i+1)+' 次')+' · '+time+'</option>'
    }).join('')}</select></label>`:''
  return `<div class="row wrap cr-controls"><div class="flex wrap"><h2>名单表现</h2>
    ${crPeriods.map(n=>tab('weeks',n,n+' 周',state.n===n)).join('')}</div>
    <div class="flex wrap">${state.lens==='compare'?'':tab('pool','public','公开优先十只',!state.home)}${record&&state.lens!=='compare'?tab('pool','local','当时首页',state.home):''}</div></div>
    ${crLens(state)}
    ${day?`<div class="row wrap cr-meta"><small>${day} 起点 · 截至 ${v.days.at(-1)} · 固定名单，不补位</small>${select}</div>`:''}
    ${origin&&state.lens!=='compare'?crDifference(origin,v,state.home):''}`
}
function crDifference(shot,v,home){
  const name=k=>esc(v.rows[k]?.name||k)
  const extra=shot.codes.filter(k=>!shot.picks.includes(k)),cut=shot.picks.filter(k=>!shot.codes.includes(k))
  const revised=v.public&&(shot.source&&shot.source!==v.public.source_id||shot.revision!==v.public.revision||shot.picks.join()!==v.public.selected.join())
  const diff=cut.length||extra.length?
    '当次公开与首页重合 '+(shot.codes.length-extra.length)+' 只'+
    (cut.length?' · 未展示 '+cut.map(k=>name(k)+'（'+esc(shot.causes[k]||'非本次范围')+'）').join('、'):'')+
    (extra.length?' · 递补 '+extra.map(name).join('、'):''):'当次首页与公开名单股票相同'
  return `<div class="cr-note">${diff}${home&&shot.order?' · 当次为自选排序':''}${shot.capped?' · 已筛涨幅':''}${shot.reviewOnly?' · 只看待复核':''}
    ${revised?'<p class="amber">公开归档版本有变化。首页保留记录时的名次，涨跌以本次同一复权口径复算。</p>':''}</div>`
}
function crRow(s,v,row,chosen){
  const {btn,ret}=weeklyUI,k=row.k
  const q=s.insights?.rows?.[k],label=q?.weekly?.stage||'资料待补'
  return `<div class="fc-last-row cr-row">
    <div>${btn('fcPrior:'+k+':'+v.start,esc(row.name),'','link','看入选时的行情')}<small>${k}</small></div>
    <span>${row.rank?'#'+row.rank:'榜外'}</span><b>${ret(row.gain,2)}</b>
    <span class="cr-stage">${esc(label)}</span>
    <button class="link" data-cr-detail="${chosen?'':k}" aria-expanded="${chosen}">${chosen?'收起':'查经过'}</button>
  </div>`
}
function crScan(ui,v,state,record,shot){
  const {ret,btn}=weeklyUI
  const all=Object.entries(v.rows).map(([k,x])=>({k,...x}))
  const wins=all.filter(x=>!!x.hit)
  const full=all.filter(x=>x.peak!=null)
  const missed=wins.filter(x=>!v.public?.selected.includes(x.k))
  const query=state.query.trim().toLowerCase()
  const list=query?all.filter(x=>(x.k+' '+x.name).toLowerCase().includes(query)):
    state.scope==='winners'?wins:state.scope==='missed'?missed:state.scope==='loss'?full.filter(x=>x.low<=-.2+1e-12):all
  list.sort((a,b)=>state.scope==='loss'?(a.low??1)-(b.low??1):(b.peak??-2)-(a.peak??-2))
  const pages=Math.max(1,Math.ceil(list.length/10)),pg=state.page=Math.min(pages-1,state.page)
  const tabs=[['winners','曾涨 ≥50%'],...(v.public?[['missed','起点未入十只']]:[]),['loss','曾跌 ≥20%'],['all','全池']]
  return `<section class="panel cr-scan gap" data-cr-scan>
   <div class="row wrap"><h2>大赢家与遗漏</h2><button class="link" data-cr-scan-toggle>收起复核</button></div>
   <p>起点股票池 ${all.length} 只，${full.length} 只周收完整。期间有 <b>${wins.length}</b> 只曾涨至少 50%。${v.public?'':'缺起始周公开榜，不能判断遗漏。'}</p>
   ${crCoverage(ui,v,wins,shot,record)}
   <div class="row wrap"><div class="flex wrap">${tabs.map(([key,label])=>`<button class="ch ${key===state.scope&&!query?'on':''}" data-cr-scope="${key}">${label}</button>`).join('')}</div>
    <form data-cr-search class="flex"><input class="select" aria-label="从起点股票池查找" placeholder="股票名称或代码" value="${esc(state.query)}" maxlength="40" type="search"><button class="btn">查找</button></form></div>
   <div class="cr-pool-line cr-head"><span>股票</span><span>起点去向</span><span>区间最高</span><span>区间最低</span><span>期末</span></div>
   ${list.slice(pg*10,pg*10+10).map(x=>{
     const reason=v.public?(v.public.selected.includes(x.k)?'在公开十只':x.rank?'入榜未进十只':'综合榜外'):'归档不足'
     return `<button class="cr-pool-line ${x.k===state.key?'active':''}" data-cr-detail="${x.k}"><span><b>${esc(x.name)}</b><small>${x.k.slice(0,6)}${x.rank?' · #'+x.rank:''}</small></span>
        <span>${reason}<small>${shot?(shot.codes.includes(x.k)?'首页已展示':'当次未展示'):x.hit?'达标 '+x.hit.slice(5):''}</small></span>
        ${ret(x.peak,2)}${ret(x.low,2)}${ret(x.gain,2)}</button>`
   }).join('')||'<p class="fc-quiet">'+(query?'起点股票池未找到，先核对当时名称或代码。':'当期没有符合条件的完整记录。')+'</p>'}
   <div class="row wrap cr-page"><small>${list.length} 只 · 按后续周收相对起点计算 · 缺价不判命中</small>
   <div class="flex">${pg?'<button class="link" data-cr-page="'+(pg-1)+'">上一页</button>':''}${pg+1} / ${pages}
    ${pg+1<pages?'<button class="link" data-cr-page="'+(pg+1)+'">下一页</button>':''}</div></div>
   <small>点股票看发现、展示、判断、持有及离场经过。${record?'本机记录只证明页面显示过，不能证明看过。':'仅复核公开信息。'}${state.n<26?' 要检查半年表现可选择 26 周。':''}</small>
   </section>`
}
function crMount(node,ctx,s,ui,restorePosition){
  const {btn}=weeklyUI
  const state=ui.cwReview||={n:1,lens:'base',method:'S10',budget:3,home:false,i:0,deep:false,key:'',scope:'winners',page:0,query:''}
  state.lens ||= 'base'
  let v=null,token=0,closed=false,complete=false,recovery=''
  const alive=id=>!closed&&id===token&&node.isConnected
  function show(scroll=false){
    const record=crPersonal(ui,v.start)
    const shot=record?.shots[state.i]
    const rows=crCompare(v,state.home?shot:null)
    const pending=state.home&&!shot
    const title=state.home?'当时首页':'公开优先'
    const partial=v.public?'':recovery==='working'?'正在按起点行情重建公开十只，首次可能需要几分钟。仍可查股票池和后续涨跌。':
      recovery==='failed'?'公开名单暂未重建，已保留原有行情。':'起始周没有可核对的同版公开名单。'
    const retry=recovery==='working'?'':'<button class="link" data-cr-rebuild>按当时行情重建</button>'
    const local=record&&!record.shots.length?(ui.cw.off?'本机留存已关闭。':ui.cw.failed?'本机记录暂不可读。':'本机没有当周首页记录，不能用当前偏好还原。'):''
    const head=crControls(state,record,v)
    const list=state.lens==='compare'?crChoices(state,v,recovery):pending?'<div class="fc-quiet">'+local+'</div>':
      !state.home&&partial?'':!rows.length?'<div class="fc-quiet">本次名单没有股票。</div>':
      state.lens==='path'?crPath(state,v,rows):crSummary(rows)+`<div class="fc-last-row cr-row fc-last-header"><span>${title} · ${rows.length} 只</span><span>原榜</span><span>${state.n} 周涨跌</span><span class="cr-stage">当前周线</span><span>复核</span></div>`+
      rows.map(r=>crRow(s,v,r,state.key===r.k)).join('')
    const key=state.key
    const details=key?crCard(ui,s,v,key,shot,record):''
    const prompt=state.deep?'':`<button class="btn" data-cr-scan-toggle>${weeklyUI.ic('search')}查大赢家与遗漏</button>`
    node.innerHTML=`<section class="panel fc-last cr-last">${head}
      ${partial?'<div class="hint amber" role="status">'+partial+' '+retry+'</div>':''}
      ${v.rebuilt||v.public?.reconstructed?'<div class="cr-note">本次已按入选周的行情重建，先用此前四周去重。不能证明当时实际浏览。</div>':''}
      ${list}
      <div class="row wrap cr-foot"><small>${state.lens==='base'?'点名称回到入选周 · 缺价不计均值':'点行查经过，可打开起点行情'} · 公开名单不代表个人成交。</small>${btn('short:picks','看所选周的机会','next','link')}</div>
      </section>
      ${details}
      <div class="cr-tools row wrap">${prompt}${record?`<div class="flex wrap">${btn('wpLedger:1',ui.cwLedger?'查看我的成交':'核对个人成交','wallet','link')}
        ${ui.cwLedger?'<button class="link" data-cr-delete>清除本次成交关联</button>':''}${btn('cwSettings','本机记录设置','filter','link')}</div>`:''}</div>
      ${state.deep?crScan(ui,v,state,record,shot):''}`
    const check=node.querySelector('[data-sq-review]')
    if(check)sqReview(check,ctx,s.day,v.start)
    if(scroll){
      const el=node.querySelector(scroll==='card'?'[data-cr-card]':scroll==='scan'?'[data-cr-scan]':'.cr-last')
      el?.scrollIntoView({block:'start'})
    }
  }
  async function load(rebuild=false,scroll=false){
    const id=++token
    // Archive repair for distant periods may take several minutes. Never
    // discard a price-only scan or disable search while waiting for ranks.
    recovery=rebuild?'working':''
    if(rebuild)show()
    else{
      state.day=null
      node.innerHTML='<section class="panel cr-last">'+crControls(state)+'<div class="fc-quiet" role="status">正在核对起始周和后续周收…</div></section>'
    }
    try{
      const n=state.n
      const day=s.quality?.days?.at(-1)===s.day?s.quality.days.at(-2):null
      // Reuse the validated public snapshot for the initial one-week view.
      // On a gap, use the historical pool so a local list can still be checked.
      const quick=n===1&&state.lens==='base'&&!state.deep&&!rebuild&&swingValidDay(day)&&day<s.day?
        await rdPreviousBoard(ctx,s,day,()=>alive(id),true).catch(()=>null):null
      if(!alive(id))return
      if(quick){
        const {board:pub,rows:prior}=quick
        const keys=new Set([...pub.selected,...(crPersonal(ui,day)?.shots||[]).flatMap(x=>x.codes)])
        const rows={}
        for(const k of keys){
          const stock=s.stocks[k],gain=weeklyUI.ratio(stock?.close,stock?.prev_close)
          const rank=prior.find(x=>x.k===k)?.rank
          rows[k]={name:stock?.name||k,rank,gain}
        }
        v={start:day,weeks:n,public:pub,days:[day,s.day],covered:[day],rows}
        complete=false
      }else{
        const reply=await ctx.api.extensionRequest('research.weekly-desk','cohort-review?as_of='+friday(s.day)+'&weeks='+n+(state.lens==='base'?'':'&lens='+state.lens)+(rebuild?'&rebuild=true':''),{quiet:true,timeoutMs:rebuild?600000:180000})
        if(!alive(id))return
        if(rebuild&&(reply?.start!==v.start||!reply.public))throw Error('起点名单仍然缺失')
        v=crCheck(s,reply,n)
        recovery=''
        complete=true
      }
      if(!v.public&&state.scope==='missed')state.scope='winners'
      state.day=v.start
      show(scroll)
      if(id===1){
        restorePosition?.()
        // The host shell (outside the shadow root) may own the scrollbar.
        // Restore the clicked card or row at its previous viewport position.
        const anchor=state.anchor
        delete state.anchor
        if(anchor){
          const rows=node.querySelectorAll(anchor.card?'[data-cr-card]':'.cr-row')
          const item=Array.from(rows).find(el=>el.querySelector('[data-a^="fcPrior:"]')?.dataset.a===anchor.action)
          if(item){
            item.style.scrollMarginTop=anchor.top+'px'
            item.scrollIntoView({block:'start',behavior:'instant'})
            item.style.removeProperty('scroll-margin-top')
          }
        }
      }
    }catch{
      if(!alive(id))return
      if(rebuild){
        recovery='failed'
        return show()
      }
      node.innerHTML='<section class="panel cr-last">'+crControls(state)+'<div class="hint amber">该期限的名单或当时行情暂未核对。可切换其他期限或重新扫描。 <button class="link" data-cr-retry>重试</button></div></section>'
    }
  }
  node.onclick=e=>{
    const d=e.target.closest('button')?.dataset
    if(!d)return
    if(d.a?.startsWith('fcPrior:')){
      const item=e.target.closest('[data-cr-card],.cr-row')
      if(item)state.anchor={action:d.a,card:item.hasAttribute('data-cr-card'),top:item.getBoundingClientRect().top}
      return
    }
    if(['base','compare','path'].includes(d.crLens)&&state.lens!==d.crLens){
      Object.assign(state,{lens:d.crLens,key:'',deep:false,query:'',page:0,home:false})
      return load()
    }
    if(d.crWeeks){
      if(!crPeriods.includes(+d.crWeeks)||state.n===+d.crWeeks)return
      Object.assign(state,{n:+d.crWeeks,i:0,key:'',query:'',page:0})
      return load()
    }
    if(d.crRetry!=null)return load()
    if(!state.day||!v)return
    if(d.crRebuild!=null&&(!v.public||state.lens==='compare')&&recovery!=='working')return load(true)
    if(d.crCommon!=null){
      state.common=!state.common
      return show()
    }
    if(d.crMethod&&Object.hasOwn(crMethods,d.crMethod)){
      state.method=d.crMethod;state.key=''
      return show()
    }
    if([3,10].includes(+d.crBudget)){
      state.budget=+d.crBudget;state.key=''
      return show()
    }
    if(d.crPool){
      state.home=d.crPool==='local'
      state.key=''
      return show()
    }
    if(d.crDelete!=null){
      ui.cwLedger=null
      return show()
    }
    if(d.crScanToggle!=null){
      state.deep=!state.deep;state.page=0;state.key=''
      if(state.deep)return complete?show('scan'):load(false,'scan')
      return show('list')
    }
    if(d.crScope){
      state.scope=d.crScope;state.query='';state.page=0;state.key=''
      return show('scan')
    }
    if(d.crPage!=null){
      state.page=+d.crPage;state.key=''
      return show('scan')
    }
    if(d.crDetail!=null){
      state.key=d.crDetail
      if(state.key&&!v.rows[state.key])return show()
      if(state.key&&!complete){
        state.deep=true
        return load(false,'card')
      }
      return show(state.key?'card':state.deep?'scan':'list')
    }
  }
  node.onsubmit=e=>{
    if(!e.target.matches('[data-cr-search]'))return
    e.preventDefault()
    state.query=e.target.querySelector('input').value.trim()
    state.page=0;state.key=''
    show('scan')
  }
  node.onchange=e=>{
    if(!e.target.matches('[data-cr-version]'))return
    state.i=+e.target.value
    show()
  }
  load()
  return ()=>{closed=true;token++;node.onsubmit=node.onchange=node.onclick=null}
}
// Outcome review is explicitly retrospective. A late buy and an unknown
// holding are not interchangeable. Do not infer why a trade did not occur.
function crParticipation(ledger,k,from,hit,until){
  if(!hit||!ledger||ledger.source!=='private'||ledger.day!==until)return null
  const overlaps=ledger.cycles.some(c=>c.symbol===k&&c.start<=hit&&c.exit>=from)
  const lastBuy=ledger.fills.findLast(f=>f.symbol===k&&f.action==='建仓')
  if(overlaps||ledger.active.includes(k)&&lastBuy?.day<=hit)return '达标前或当日有持仓记录'
  if(ledger.fills.some(f=>f.symbol===k&&f.day>hit&&f.action==='建仓'))return '仅见达标后建仓'
  return '这份流水未见达标前持有'
}
function crCoverage(ui,v,wins,shot,record){
  if(!wins.length)return ''
  const from=v.start,until=v.days.at(-1)
  const line=(label,value)=>`<div><small>${label}</small><b>${value==null?'未知':value+' 只'}</b></div>`
  const inPool=v.public?wins.filter(x=>x.rank).length:null
  const picked=v.public?wins.filter(x=>v.public.selected.includes(x.k)).length:null
  const displayed=shot?wins.filter(x=>shot.codes.includes(x.k)).length:null
  const opened=record?.opened?.length?wins.filter(x=>record.opened.includes(x.k)).length:null
  const decided=record&&ui.cwNote&&(shot||record.opened.length)?wins.filter(x=>{
    const note=ui.cwNote(x.k,from)
    return note?.at&&Number.isFinite(Date.parse(note.at))&&wdDecisionTiming(from,note.at)==='当周记录'
  }).length:null
  const held=record&&ui.cwLedger?.source==='private'&&ui.cwLedger.day===until?
    wins.filter(x=>crParticipation(ui.cwLedger,x.k,from,x.hit,until)==='达标前或当日有持仓记录').length:null
  const gap=v.public?`其中 ${wins.length-inPool} 只在起点综合榜外，${inPool-picked} 只已入榜但未进公开十只。`:''
  return `<div class="cr-coverage">${line('起点在综合榜',inPool)}${line('起点在公开十只',picked)}
    ${record?line('当次首页已展示',displayed)+line('当周有打开记录',opened)+line('当周判断有记录',decided)+line('达标前或当日持有',held):''}</div>
    <small>${gap}各项可重叠。${record?'持有仅按核对过的个人流水统计，不代表实际赚到的涨幅。':''}</small>`
}
