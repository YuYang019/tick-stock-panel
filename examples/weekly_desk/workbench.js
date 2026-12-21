// Private observation belongs to this browser. Never serialize it into a public snapshot.
const wdWatchKey='weekly-desk.rounds.v1'
function wdWatchState(){
  const fresh={mine:52,market:26,focus:8,cool:4,take:10,strong:50,manual:[],imported:[],removed:[],bought:[]}
  try{
    const r=JSON.parse(localStorage.getItem(wdWatchKey))
    if(!r)return fresh
    for(const key of ['mine','market','focus','cool','take','strong'])
      if(!Number.isInteger(r[key])||r[key]<(key==='cool'?0:1))return fresh
    for(const key of ['manual','imported','removed','bought']){
      if(!Array.isArray(r[key]))return fresh
      if(key==='manual'||key==='imported'){
        if(!r[key].every(a=>swingCode(a.symbol)&&swingValidDay(a.sale)))return fresh
      }else if(!r[key].every(x=>typeof x==='string'))return fresh
    }
    return r
  }catch{return fresh}
}

function wdRounds(ui,s){
  const cfg=ui.rounds,w=s.waves
  if(!w||!cfg)return []
  const privateList=ui.canFollow?[...cfg.imported,...cfg.manual]:[]
  const result=[],seen=new Set()
  for(const a of privateList){
    const k=a.symbol,id=k+'_'+a.sale
    if(a.sale>s.day||seen.has(id))continue
    seen.add(id)
    const x=w.ends.findIndex(d=>d>=a.sale)
    const age=w.ends.length-x,st=s.stocks[k],r=w.rows[k]
    const removed=cfg.removed.includes(id),bought=cfg.bought.includes(id)
    const archived=bought||removed||age>cfg.mine
    const silent=r?.weak||a.peak&&st?.close<=a.peak*.6&&st.close<st.m10
    let last=-1e6
    for(const i of r?.breaks||[])if(i>=x&&i-last>cfg.cool)last=i
    const delayed=r?.cross&&last!==w.ends.length-1
    const state=bought?'已重新买入':removed?'已移出':age>cfg.mine?'到期归档':
      !st||!r?.active?'资料待补':r.cross?'再破前高':silent?'静默观察':
      st.m10&&st.close>=st.m10?'收复均线':age<=cfg.focus?'重点观察':'静默观察'
    result.push({...a,id,age,archived,removed,bought,delayed,state,alert:!archived&&r?.cross&&!delayed})
  }
  return result.sort((a,b)=>Number(a.archived)-Number(b.archived)||Number(b.alert)-Number(a.alert)||b.sale.localeCompare(a.sale))
}

function wdWaveContext(ui,s,k){
  const w=s.waves,r=w?.rows[k],q=s.stocks[k]
  if(!q||!r)return {}
  const options=ui.rounds,old=ui.activeRounds?.get(k)
  const age=r.public?w.ends.length-r.public.start:0
  const pub=age&&age<=options.market?r.public:null
  const strong=r.active&&q.r13>options.strong/100
  const safe=r.active&&q.close>=q.m10&&q.m10>0&&q.m30>0&&q.close>q.m30&&!q.danger&&!q.twice
  const reset=strong&&r.tight&&q.trend_rank&&safe
  const label=wdShiftLabel(r.shift)||(reset?'整理再突破':r.leadership?.sustained?'持续强势':r.leadership?.rising?'强度提速':strong?r.tight?'强势整理':q.r4>=.25?'高位加速':'高涨幅':null)
  const retry=!!(old&&old.origin==='成交复核'&&s.market.state==='up'&&r.cross&&safe&&q.r13!=null&&q.r13<=.50)
  return {pub,age,old,reset,strong,label,retry,shift:r.shift,reported:pub?.reported===s.day,second:r.cross&&!!(old||pub)}
}

function wdFollowKeys(ui,s){
  return [...new Set([...ui.watches,...(ui.observed||[]),...(ui.judgments||[]),...(ui.canFollow&&ui.library?ui.library.following(s.day):[]),...(ui.activeRounds?.keys()||[])])].filter(k=>s.stocks[k])
}
function wdNextLevel(s,k){
  const q=s.stocks[k],h=s.insights?.rows[k]?.h4,{num}=weeklyUI
  if(!(q.m10>0))return '等待补齐周线'
  if(q.close<q.m10)return '收复十周线 '+num(q.m10)
  if(q.m30>q.close)return '收复三十周线 '+num(q.m30)
  return h>0?(q.close>h?'回踩守住 ':'突破观察 ')+num(h):'守住十周线 '+num(q.m10)
}
function wdWatchGrid(ui,s){
  const {btn,pct,ret,num,ratio,tag,link}=weeklyUI
  const all=wdFollowKeys(ui,s)
  const rows=all.filter(k=>ui.followScope==='stars'?ui.watches.has(k):ui.followScope==='long'?ui.observed.has(k):ui.followScope==='old'?ui.activeRounds.has(k):true)
  const order=ui.followOrder||'source'
  const score=k=>s.insights?.rows[k]?.scores.general.total
  if(order!=='source')rows.sort((a,b)=>{
    const val=k=>(order==='score'?score(k):s.stocks[k][order])??-Infinity
    return val(b)-val(a)
  })
  const select=(name,items,value)=>`<select class="select" data-wb="${name}" aria-label="${name==='followScope'?'关注来源':'关注排序'}">${Object.entries(items).map(([k,v])=>`<option value="${k}" ${value===k?'selected':''}>${v}</option>`).join('')}</select>`
  const pg=ui.followPage=Math.min(ui.followPage||0,Math.max(0,Math.ceil(rows.length/20)-1))
  ui.followRows=rows
  return `<section class="panel wb-list">
  <div class="row cap wrap"><div class="flex wrap"><h2>我的关注</h2>${tag(rows.length+' 只','blue')}<small>${s.day} 周收 · 仅星标参与试算</small></div>
  <div class="flex wrap">${select('followScope',{all:'全部关注',stars:'本页星标',long:'长期观察',old:'清仓跟踪'},ui.followScope)}
  ${select('followOrder',{source:'默认顺序',score:'研究分 ↓',rps:'相对强度 ↓',r13:'13 周涨幅 ↓',vol:'周量比 ↓'},order)}
  ${ui.canFollow?btn('rounds','自动跟踪与归档','history','link')+btn('longList','管理长期观察','book','link'):''}</div></div>
  <div class="wb-row wb-head">${['股票 / 行业','近 26 周','周收 / 周涨跌','研究分 / 强度','13 周 / 周量比','周线 / 日线','跟踪来源','下一观察位','操作'].map(n=>'<span>'+n+'</span>').join('')}</div>
  ${rows.slice(pg*20,pg*20+20).map(k=>{
    const q=s.stocks[k],ev=s.insights?.rows[k],d=wdTracking(ui.tape,s,k),w=wdWaveContext(ui,s,k)
    const origins=[ui.watches.has(k)&&'星标',ui.observed.has(k)&&'长期',ui.judgments?.has(k)&&'判断',ui.canFollow&&ui.library?.history(k,s.day).length>0&&'研究',w.old&&'旧仓'].filter(Boolean)
    return `<article class="wb-row" role="button" tabindex="0" data-a="stk:${k}">
    <span><b>${esc(q.name||k)}</b><small class="clip" title="${esc(q.l3_name||q.l1_name)}">${k.slice(0,6)} · ${esc(q.l3_name||q.l1_name||"—")}</small></span>
    <span class="plot mini" data-bars="26" data-mode="mini" data-plot="${k}"></span>
    <span class="wb-num">${num(q.close)}<small>${ret(ratio(q.close,q.prev_close),2)}</small></span>
    <span class="wb-num">${num(score(k),1)} 分<small>强度 ${num(q.rps,1)}</small></span>
    <span class="wb-num">${ret(q.r13)}<small>量比 ${num(q.vol)} ×</small></span>
    <span>${esc(ev?.weekly.stage||'资料待补')}<small>${d?esc(d.day.slice(5)+' '+(d.stale?'待更新':d.state))+' '+ret(d.change):esc(ev?.daily.stage||'—')}</small></span>
    <span>${tag(origins.join(' · '),'blue')}<small>${w.old?esc(w.old.state)+' · 第 '+w.old.age+' 周':w.label||esc(s.insights?.labels?.[ev?.signals?.[0]]||'—')}</small></span>
    <span>${wdNextLevel(s,k)}<small>距十周线 ${ret(ratio(q.close,q.m10))}</small><small>二十周线 ${num(ev?.ma20)}　${ret(ratio(q.close,ev?.ma20))}</small></span>
    <span class="flex wrap">${(ui.library?btn('archive:'+k,'研究','','link'):'')+btn('edit:'+k,'记判断','','link')+btn('watch:'+k,ui.watches.has(k)?'取消星标':'星标','','link')}</span></article>`
  }).join('')||'<div class="empty">暂无符合条件的关注。搜索股票后可点星标或加入长期观察。</div>'}
  <div class="row wrap pad"><small>点行看图，左右键切股。取消星标保留长期观察及判断。</small>
  <div class="flex">${pg?btn('followPg:'+(pg-1),'上一页'):''}${pg+1} / ${Math.max(1,Math.ceil(rows.length/20))}${(pg+1)*20<rows.length?btn('followPg:'+(pg+1),'下一页'):''}${link('short:picks','寻找机会')}</div></div>
  </section>`
}
function wdShiftLabel(z){
  if(!z)return ''
  return {new:'股性转强',watch:'观察第 '+z.weeks+' 周',held:'三周守稳',lost:'跌回平台下',shaken:'承接有波动',incomplete:'转强后缺数'}[z.state]||''
}
function wdShiftDetail(s,k){
  const z=s.waves?.rows[k]?.shift
  if(!z||z.as_of!==s.day)return ''
  const {num,pct,tag}=weeklyUI
  const hot=z.gap!=null&&z.gap>=.3
  const tone=hot||['lost','shaken','incomplete'].includes(z.state)?'amber':'blue'
  const action={new:'观察随后三个周收盘',watch:'还需观察 '+(3-z.weeks)+' 周',held:'连续三周守住观察线',lost:'周收跌回旧高下方',shaken:'曾跌破观察线，现已回到平台上方',incomplete:'有缺周，暂不判断承接'}[z.state]
  return `<section class="ws-story" data-shift-proof>
    <div class="flex wrap">${tag(wdShiftLabel(z),tone)}<b>${esc(z.signal)} 突破 · ${action}</b></div>
    <div>四周 ${pct(z.gain4)} · 强度 ${num(z.rps_before,1)} → ${num(z.rps,1)} · 最高周量比 ${num(z.volume_peak)} 倍</div>
    <div>原半年高点 ${num(z.platform)} · 观察线 ${num(z.floor)} 元</div>
    ${hot?'<small class="amber">距十周线 '+pct(z.gap)+'，追高风险较高。</small>':''}
    <details><summary>转强前后有什么变化？</summary>
     <small>${z.quiet==null?'此前资料不足':(z.quiet?'此前窄幅整理。':'')+'截至 '+esc(z.prior_day)+' 的 13 周，最高周收比最低高 '+pct(z.prior_range,1,false)+'，强度前 20% 共 '+z.prior_strong+' 周。'}</small>
     <small>突破周收 ${num(z.signal_close)} 元。观察线取原半年高点和突破周收九成中的较高值。${z.min_close!=null?'随后最低周收 '+num(z.min_close)+' 元。':''}${z.volume_after!=null?'随后各周日均量平均为突破周的 '+num(z.volume_after)+' 倍。':''}</small>
     <small>近四周涨幅至少 20%，强度由 80 以下提升至少 20 点至 90 以上，至少一周量比达到 1.5 倍，周收突破此前 26 周最高价。只作观察。</small>
    </details>
  </section>`
}
function wdStrengthStage(s,k){
  const lead=s.waves?.rows[k]?.leadership
  const stage=s.insights.rows[k].weekly.stage
  const shift=wdShiftLabel(s.waves?.rows[k]?.shift)
  return stage+(shift?' · '+shift:lead?.sustained?' · 持续强势':lead?.rising?' · 强度提速':'')
}
function wdPosition(x,detail=false){
  const p=x?.position
  if(!p?.zone||p.gap==null)return ''
  const flag=p.upper?'放量长上影':p.pair?'连续大阳':p.rush?'四周急涨':''
  const risk=p.gap>=.2||p.gap<0||p.upper
  return `<small data-price-zone class="${risk?'amber':''}">${flag?flag+' · ':''}${esc(p.zone)}${detail?' · 距十周线 '+weeklyUI.ret(p.gap,1):''}</small>`
}
function wdStrengthProof(s,k){
  const r=s.waves?.rows[k],a=r?.leadership,flow=r?.companions
  if(!a)return ''
  const status=a.sustained?'持续强势':a.rising?'强度提速':'强势记录'
  const group=flow?.peers.map(p=>esc(p.name||p.symbol)+'（'+esc(p.industry||'行业待补')+'，'+weeklyUI.num(p.correlation,2)+'）').join('、')
  return `<span data-strength>${weeklyUI.tag(status,'blue')} 近 13 周有 ${a.strong13??'—'} 周进入强度前 20% · 近半年 ${a.strong26??'—'} 周</span>
  ${group?`<span>跨行业同步走强 · ${flow.count} 只<br>${group}<br><small>此前 13 周扣除行业走势后的相关性。需查证共同需求。</small></span>`:''}`
}
function wdWaveDetail(ui,s,k){
  const {num,pct,tag,btn}=weeklyUI,q=s.stocks[k],r=s.waves?.rows[k]
  const {pub,age,old,strong,label,retry}=wdWaveContext(ui,s,k)
  const reason=wdConclusion(ui,s,k)
  const blocked=ui.accountBlock||reason[1]
  return lifeRisk(ui,s,k)+`<div class="wb-proof">
   <span>${tag(esc(reason[0]),reason[2])} ${esc(blocked)}　<b>${wdNextLevel(s,k)}</b></span>
   ${wdStrengthProof(s,k)}
   ${old?`<span>旧仓　${esc(old.sale)} 清仓 → 第 ${old.age} / ${ui.rounds.mine} 周 → ${old.state}　${old.delayed?'提醒冷却中':retry?'旧仓再入试验通过，正式条件单独核对':'继续跟踪'}　${btn('rounds','管理跟踪','','link')}</span>`:''}
   ${pub?`<span>公共首波　${esc(pub.crest)} 峰值 ${num(pub.peak)} · 首波 ${pct(pub.gain)}　${esc(pub.sale)} 建档 · 第 ${age} / ${ui.rounds.market} 周　${r.cross?'重新突破':'等待修复'}</span>`:''}
   ${strong?`<span>${tag(r.shift?'高涨幅':label,'amber')} 13 周 ${pct(q.r13,2)} · 前四周${r.stood?'守住':'未持续守住'}十周线 · 收盘跨度 ${pct(r.span,2,false)} · 缩量回落 ${r.dips} 周　研究标签不放宽交易限制</span>`:''}
  </div>`
}


function wdRoundPanel(node,ui,s,commit){
  const {btn,num,tag}=weeklyUI
  const options=ui.rounds,w=s.waves
  if(!w){node.textContent='本周未取得完整行情，不改变已有观察。';return}
  function draw(note=''){
    const list=wdRounds(ui,s)
    node.innerHTML=`<p class="sm">本机观察 · 最新周 ${s.day}。清仓与减仓分别处理，移出不影响自选和持仓。</p>
     <div class="hint mt" role="status">${esc(note)||'在投资复盘导入经核对的趋势仓流水，可自动识别清仓。缺记录可以手动补记。'}</div>
     ${list.map((a,i)=>`<div class="row wrap wb-record"><div><b>${esc(s.stocks[a.symbol]?.name||a.symbol)}</b> ${tag(a.state)}<small>${esc(a.origin)} · ${a.sale}　${a.age>104?'超过 104 周':'第 '+a.age+' / '+options.mine+' 周'}</small></div><div class="flex wrap">
      ${s.stocks[a.symbol]?btn('stk:'+a.symbol,'看图','','link'):''}
      ${!a.archived?`<button class="link" data-drop="${i}">移出本轮</button>`:a.removed?`<button class="link" data-restore="${i}">撤销移出</button>`:''}
      ${a.origin==='手动补记'?`<button class="link" data-remove="${i}">撤销补记</button>`:''}</div></div>`).join('')||'<div class="empty">暂无旧仓跟踪记录</div>'}
     <form class="wb-form mt" data-add><h3>补记已清仓股票</h3><input required placeholder="名称或代码" name="stock" aria-label="清仓股票"><input type="date" name="day" aria-label="清仓日" required max="${s.day}" value="${s.day}"><button class="btn">补记清仓</button></form>
     <details class="mt"><summary>自动观察设置</summary><form class="wb-form" data-set>
     ${Object.entries({mine:'个人期限（周）',market:'公共期限（周）',focus:'重点期（周）',cool:'提醒冷却（周）',take:'公共首报上限',strong:'强势研究起点（%）'}).map(([k,title])=>`<label>${title}<input name="${k}" type="number" required value="${options[k]}" min="${k==='cool'?0:1}" max="${k==='take'?10:k==='strong'?10000:104}"></label>`).join('')}
     <button class="btn primary">保存设置</button></form><small>公共首报取已核对的前十只，历史最多 104 周。调整研究起点不改变交易上限。</small></details>
     ${options.imported.length?'<button class="link mt" data-clear>清除本机导入的跟踪记录</button>':''}`
    const error=t=>node.querySelector('[role=status]').textContent=t
    function save(changes){
      const next={...options,...changes}
      if(!commit(next))return error('本机存储不可用，未修改。')
      Object.assign(options,next)
      draw('已更新。长期观察、星标和持仓保持不变。')
    }
    node.querySelector('[data-set]').onsubmit=e=>{
      e.preventDefault()
      const values=Object.fromEntries([...new FormData(e.target)].map(([k,v])=>[k,+v]))
      if(values.focus>Math.min(values.mine,values.market))return error('重点期不能长于跟踪期限。')
      save(values)
    }
    node.querySelector('[data-add]').onsubmit=e=>{
      e.preventDefault()
      const form=new FormData(e.target),sale=form.get('day')
      const matches=wdSymbolIndex(s.stocks).match(form.get('stock'))
      if(matches.length!==1)return error('请填写当周可查的完整名称或代码。')
      const symbol=matches[0]
      if(!w.sessions.includes(sale)||w.ends.filter(x=>x>=sale).length>options.mine)return error('请选择跟踪期内的市场交易日。')
      if(ui.heldKeys?.includes(symbol))return error('仍有持仓，部分减仓请查看持仓明细。')
      if(list.some(r=>r.symbol===symbol&&(!r.archived||r.sale===sale)))return error('此股已有跟踪记录，请先复核或撤销。')
      save({manual:[...options.manual,{symbol,sale,origin:'手动补记'}]})
    }
    node.onclick=e=>{
      const b=e.target.closest('button')
      if(!b)return
      const d=b.dataset
      if(d.restore!=null)return save({removed:options.removed.filter(x=>x!==list[d.restore].id)})
      if(d.drop==null&&d.remove==null&&d.clear==null)return
      if(!b.hasAttribute('data-confirm')){b.dataset.confirm='1';b.textContent='再次点击确认';return}
      if(d.clear!=null)return save({imported:[]})
      if(d.drop!=null)return save({removed:[...options.removed,list[d.drop].id]})
      const item=list[d.remove]
      save({manual:options.manual.filter(a=>a.symbol!==item.symbol||a.sale!==item.sale),removed:options.removed.filter(x=>x!==item.id)})
    }
  }
  draw()
}

// Retire automatic candidates after the rolling window or confirmed weakness.
function wdLeaderChanges(ui,s,skip){
  if(!s.waves||!s.shortlist)return []
  const recent=s.waves.ends.length-1
  return Object.keys(s.waves.rows).filter(k=>{
    const w=s.waves.rows[k],ev=w.events||{},stock=s.stocks[k]
    if(!stock||!w.active||w.weak||skip.has(k)||wdOmit(ui.preferences,k,stock))return false
    const past=w.shift||s.shortlist.leaders?.has(k)||['trend','lifting','sustained'].some(t=>ev[t]?.some(i=>i>recent-52))
    return past&&lifeChanges(s,k).some(t=>t!=='新进前百')
  }).sort((a,b)=>(s.shortlist.rows.get(a)?.rank??Infinity)-(s.shortlist.rows.get(b)?.rank??Infinity)||
    (s.stocks[b].rps??-1)-(s.stocks[a].rps??-1)).slice(0,ui.rounds.take)
}
function wdChanged(ui,s){
  const {btn,pct,num,tag,ret}=weeklyUI
  const cfg=ui.rounds
  if(!cfg)return ''
  const personal=Array.from(ui.activeRounds?.values()||[]).filter(a=>!a.delayed&&(a.alert||[1,4].includes(a.age)))
  const extra=wdPublicPicks(ui,s)
  const held=new Set(ui.heldKeys||[])
  const changes=wdFollowKeys(ui,s).filter(k=>lifeChanges(s,k).length)
  const leaders=wdLeaderChanges(ui,s,new Set([...held,...changes,...extra,...(s.shortlist?.selected||[])]))
  const items=[...new Set([...personal.map(a=>a.symbol),...changes,...extra.slice(0,1),...leaders,...extra])].filter(k=>s.stocks[k]&&!held.has(k))
  const message=s.waveError?'跟踪数据暂不可用，请重新扫描':!s.waves?'正在核对历史行情…':!s.waves.available?'缺少限价或停牌数据，暂停公共首报':'本周暂无新的跟踪变化'
  return `<section class="panel pad wb-changed"><div class="row wrap"><h2>跟踪变化与再突破</h2>${ui.canFollow?btn('rounds','管理跟踪','history','link'):tag('历史周')}</div>
  ${items.slice(0,3).map(k=>{
    const r=s.stocks[k],w=wdWaveContext(ui,s,k)
    return `<button class="wb-ping" data-a="stk:${k}"><span><b>${esc(r.name)}</b><small>${w.old?'旧仓 · 第 '+w.old.age+' 周':changes.includes(k)?'我的关注':leaders.includes(k)?'强势跟踪':'市场首波 · 第 '+w.age+' 周'}</small></span><span>${tag(esc(lifeChanges(s,k)[0]||w.old?.state||'重新突破'),'blue')}<small>${wdNextLevel(s,k)}</small></span><span>${num(r.close)}<small>${ret(weeklyUI.ratio(r.close,r.prev_close))}</small></span></button>`
  }).join('')||'<p class="sm mt">'+message+'</p>'}
  ${ui.canFollow&&ui.library?'<div data-dr-notices>'+drNotices(ui.library,s)+'</div>':''}
  <div class="row wrap mt"><small>关注变化 ${changes.length} 只 · 市场首报 ${extra.length} 只 · 强势精选 ${leaders.length} 只</small><div class="flex wrap">${btn('lifeChanges','本周变化','','link')}${btn('short:picks','重点机会','next','link')}</div></div></section>`
}
function wdPublicPicks(ui,s){
  if(!s.waves?.available)return []
  return Object.keys(s.waves.rows).filter(k=>s.waves.rows[k].public?.reported===s.day&&wdWaveContext(ui,s,k).pub&&!wdOmit(ui.preferences,k,s.stocks[k]))
    .sort((a,b)=>Math.abs(s.stocks[a].close/s.waves.rows[a].public.peak-1)-Math.abs(s.stocks[b].close/s.waves.rows[b].public.peak-1)).slice(0,ui.rounds.take)
}
function wdOpportunity(ui,s){
  const board=s.shortlist
  if(!board)return []
  const tab=ui.shortView||'picks'
  let keys
  if(tab==='ranked')keys=board.items.map(r=>r.symbol)
  else if(tab==='mine')keys=wdFollowKeys(ui,s)
  else if(tab==='market')keys=Object.keys(s.stocks).sort((a,b)=>(board.rows.get(a)?.rank||1e6)-(board.rows.get(b)?.rank||1e6))
  else if(tab==='picks'){
    const old=[...(ui.activeRounds?.values()||[])].filter(a=>a.alert).map(a=>a.symbol)
    const resets=Object.keys(s.stocks).filter(k=>wdWaveContext(ui,s,k).reset).sort((a,b)=>s.stocks[b].rps-s.stocks[a].rps)
    const fresh=[...new Set([...lifeReading(ui,s),...board.scan.map(r=>r.symbol)])]
      .filter(k=>!wdOmit(ui.preferences,k,s.stocks[k])&&!ui.heldKeys?.includes(k)).slice(0,10)
    keys=[...new Set([...old,...fresh,...wdPublicPicks(ui,s),...resets.filter(k=>!wdOmit(ui.preferences,k,s.stocks[k]))])].filter(k=>!ui.heldKeys?.includes(k))
  }else return board[tab]||[]
  const field=ui.waveFilter
  if(field==='shift'&&tab==='market'){
    const level=k=>{
      const z=s.waves?.rows[k]?.shift
      if(!z||z.state==='incomplete')return 3
      if(['lost','shaken'].includes(z.state))return 2
      return z.gap!=null&&z.gap>=0&&z.gap<.3?0:1
    }
    keys=keys.filter(k=>s.waves?.rows[k]?.shift&&!wdOmit(ui.preferences,k,s.stocks[k]))
      .sort((a,b)=>level(a)-level(b))
  }
  if(tab==='market'&&field==='changes'){
    const extra=wdPublicPicks(ui,s)
    const mine=wdFollowKeys(ui,s)
    const leaders=wdLeaderChanges(ui,s,new Set([...(ui.heldKeys||[]),...mine,...extra,...board.selected]))
    keys=[...new Set([...mine,...leaders,...keys])]
  }
  return keys.filter(k=>{
    if(!s.stocks[k])return false
    if(!field)return true
    const w=wdWaveContext(ui,s,k)
    if(field==='changes')return lifeChanges(s,k).length
    if(field==='pastLeaders')return board.leaders?.has(k)||['trend','lifting','sustained'].some(t=>s.waves?.rows[k]?.events?.[t]?.some(i=>i>=s.waves.ends.length-52))
    if(field==='hundred')return board.rows.get(k)?.rank<=100
    if(field==='leaders')return s.insights.rows[k]?.signals.includes('leader')
    return w[field]
  }).map(k=>{
    const ev=s.insights.rows[k]
    return board.rows.get(k)||{symbol:k,stage:ev?.weekly?.stage||'资料待补',h4:ev?.h4,
      ranks:{},score:ev?.scores.general||{parts:Array(5).fill(null),coverage:0}}
  })
}
function wdReviewSummary(node,ctx,s,cut){
  let active=true
  node.innerHTML='<div class="panel pad">正在读取已平仓的模拟对照…</div>'
  const params='validation?kind=historical&slots=2'+(cut?'&as_of='+cut:'')
  const {btn,tag,pct,num,ret}=weeklyUI
  const empty=()=>{node.innerHTML=`<section class="panel pad"><h2>先复核实际交易</h2><p class="sm mt">可导入个人成交流水查看首仓、追加和减仓贡献。本周暂无已完成的模拟对照。</p><div class="flex wrap mt">${btn('wpLedger:1','计算交易归因','wallet')+btn('wpLedger:0','查看往期名单','history')}</div></section>`}
  ctx.api.extensionRequest('research.weekly-desk',params,{quiet:true,timeoutMs:120000}).then(report=>{
    if(!active||!node.isConnected)return
    const all=report.comparison
    if(!all?.length||report.head.day>s.day)return empty()
    const recent=all.filter(a=>a.signal.slice(0,4)>=String(+s.day.slice(0,4)-1))
    const rows=recent.length?recent:all.slice(0,20)
    const diff=r=>Math.abs(r.ret-r.base)<0.00005?0:r.ret-r.base
    const up=rows.filter(r=>diff(r)>0).length,down=rows.filter(r=>diff(r)<0).length
    node.innerHTML=`<section class="panel pad"><div class="row wrap"><div class="flex wrap"><h2>减仓保护了多少，又错过了多少？</h2>${tag('历史模拟 · 两只持仓','amber')}</div>${btn('wpLedger:1','复核我的成交','wallet','link')}</div>
    <p class="sm mt">${recent.length?'上年初至 '+report.head.day:'最近共同平仓'} · 同股、同信号且三组均已平仓的 ${rows.length} 笔。比较持有期净收益率，投入金额可能不同。不是个人业绩。</p>
    <div class="wb-counts">${[[up,'保护后更好'],[down,'保护后更差'],[rows.length-up-down,'结果相同']].map(([n,t])=>`<span>${t}<b>${n} 笔</b></span>`).join('')}<span>下一步<b>复核卖早与回补</b></span></div></section>
    <div class="wb-review gap"><section class="panel"><div class="wb-trade wb-head"><span>股票 / 信号</span><span>原持有</span><span>提前减仓</span><span>相差百分点</span></div>
    ${rows.map((r,i)=>`<button class="wb-trade" data-trade="${i}"><span><b>${esc(r.name||r.symbol)}</b><small>${esc(r.signal)}</small></span><span>${pct(r.base,2)}</span><span>${pct(r.ret,2)}</span><b class="${diff(r)>0?'red':diff(r)<0?'green':''}">${num(diff(r)*100)}</b></button>`).join('')}</section>
    <section class="panel pad" data-story></section></div>`
    function show(i){
      const r=rows[i]
      node.querySelectorAll('[data-trade]').forEach(b=>b.classList.toggle('active',+b.dataset.trade===i))
      node.querySelector('[data-story]').innerHTML=`<h2>${esc(r.name||r.symbol)} · ${diff(r)>0?'减仓有帮助':diff(r)<0?'提前保护有代价':'结果相同'}</h2>
       <div class="wb-proof gap"><span>原持有<b>${ret(r.base,2)}</b></span><span>周线保护<b>${ret(r.weekly,2)}</b></span><span>日周联动<b>${ret(r.ret,2)}</b></span></div>
       <p class="mt">${esc(r.signal)} 信号确认 → ${esc(r.buy)} 买入</p>
       <p class="mt">${r.half?esc(r.half_signal)+' '+esc(wdVReasons[r.half_reason]||'出现风险')+'，'+esc(r.half_day)+' 减半。':'持有期间未提前减仓。'}</p>
       <p class="mt">${esc(r.exit)} 退出 · 净收益差 ${num(diff(r)*100)} 个百分点</p>
       <div class="flex wrap gap">${s.stocks[r.symbol]?btn('reviewSignal:'+r.symbol+':'+r.signal,'从信号日回放','history'):tag('当周不在可用股票池')+''}${btn('wpValidation','完整验证依据','next','link')}</div>
       <p class="sm gap">保护动作会同时减少重亏和部分大赢家。减仓保留底仓，重新突破要复核剩余仓位、涨幅和名额。原退出与加仓规则保持独立。</p>`
    }
    node.onclick=e=>{const b=e.target.closest('[data-trade]');if(b)show(+b.dataset.trade)}
    show(0)
  }).catch(()=>{if(active&&node.isConnected)empty()})
  return ()=>{active=false;node.onclick=null}
}

function wdQuickOptions(ui,s){
  const pick=(field,title,options)=>`<select class="select" data-wb="${field}" aria-label="${title}">${Object.entries(options).map(([id,n])=>`<option value="${id}" ${ui[field]===id?'selected':''}>${n}</option>`).join('')}</select>`
  const options={'':'全部结构',shift:'股性转强 · 跟踪三周',changes:'只看本周变化',pastLeaders:'曾进前百或趋势榜',hundred:'原榜前百',leaders:'强度领先',strong:'超级强势',reset:'整理再突破',second:'二波候选',pub:'首波跟踪',old:'曾持有'}
  return `<div class="row wrap wb-filter"><div class="flex wrap">${pick('waveFilter','机会条件',options)}
  ${pick('sortBy','排序方式',{'':'默认顺序',score:'研究分 ↓',burst:'爆发力 ↓',quality:'趋势质量 ↓',legacy:'旧质量对照 ↓',rps:'相对强度 ↓',r13:'13 周涨幅 ↓',vol:'周量比 ↓'})}
  ${ui.shortView==='picks'?lifeRotation(ui,s):''}<small>当前范围 <b data-wb-total>${wdShortRows(ui,s).length}</b> 只</small></div>
  <small>${s.waveError?'结构跟踪不可用，请重新扫描':!s.waves?'正在核对再突破与整理数据…':ui.waveFilter==='shift'?'含本周转强及此后三周。默认先看守住平台且距十周线不足三成的股票，组内按原榜排序。':ui.shortView==='picks'?'先看旧仓异动，再看原十只、市场首报和整理再突破。重复信号不加分。':'同一股票只显示一次，研究排序不改变交易资格。'}</small></div>`
}

function wdLabHeader(report,state,sub){
  const variants=[['base','原双路线'],['sold','旧仓 52 周'],['reset','整理再突破'],['both','两项合并']]
  const scenarios=[...report.accounts,...report.experiments].filter(a=>a.group===state.group)
  const stress=[['fees','双倍费用'],['thin','买入容量 0.1%'],['equal','总目标 40%']]
  const tests=scenarios.map(a=>'<tr><td class="left">'+variants.find(v=>v[0]===a.variant)[1]+'</td>'+stress.map(([key])=>{
    const v=a.stress?.[key]
    return '<td>'+(v?weeklyUI.pct(v.cagr,2)+' / '+weeklyUI.pct(v.dd,2):'未测')+'</td>'
  }).join('')+'</tr>').join('')
  const rows=variants.map(([key,label])=>{
    const s=scenarios.find(r=>r.variant===key)
    return s?`<tr><td class="left">${label}</td><td>${weeklyUI.pct(s.cagr,2)}</td><td>${weeklyUI.pct(s.dd,2)}</td><td>${s.closed}</td><td>${weeklyUI.num(s.fees,0)}</td><td>${s.entries??'—'}</td><td>${weeklyUI.num(s.direct_pnl,0)}</td></tr>`:''
  })
  return `<section class="panel pad mb"><div class="row wrap"><h2>二波与强势整理 · ${state.slots} 只持仓</h2>${sub('variant',variants,state.variant||'base')}</div>
  <p class="sm mt">当前按「${wdValidationGroups[state.group]}」退出。切换入口后，下面的净值、回撤与账户流水同步变化。固定入场对照独立于入口。</p>
  ${weeklyUI.table(['入场试验','年化','最大回撤','平仓','费用（元）','再入或整理成交','直接盈亏（元）'],rows.join(''))}
  <details class="mt"><summary>压力测试 · 年化 / 最大回撤</summary>
  ${weeklyUI.table(['入场试验',...stress.map(t=>t[1])],tests)}
  <small>独立重算全部费用翻倍、买入容量降至近二十日日均成交额 0.1%、常规首仓按 40% 平分。直接盈亏包含未平仓估值，不能解释名额替代收益。</small></details>
  <small>只在各自模拟账户使用已成交的旧仓。前四周守住十周线、周收跨度不超过 20%、至少一次缩量回落，才研究超涨例外。结论不写入交易规则。</small>
  ${report.kind==='historical'&&report.head.day>='2026-12-11'?'<details class="mt"><summary>历史压力测试与反证</summary><p class="sm mt">2018 至 2026-12-11 既有研究，固定原退出。剔除智光电气、五粮液、鼎泰高科、石大胜华后，合并入口两只持仓年化从 17.81% 降至 6.56%，同期基准 8.19%。相邻五名轮换 100 次，两只和三只持仓收益与回撤同时改善 34 次、31 次。没有据此启用真实优先权。</p></details>':''}</section>`
}

function wdWeekPicks(ui,s){
  const board=s.shortlist
  if(!board)return []
  const source=ui.original?board.picks:[...lifeReading(ui,s).map(k=>board.rows.get(k)),...board.scan]
  return [...new Map(source.filter(r=>ui.original||!wdOmit(ui.preferences,r.symbol,s.stocks[r.symbol])&&!ui.heldKeys?.includes(r.symbol)).map(r=>[r.symbol,r])).values()].slice(0,10)
}

function wdHomeTable(ui,s){
  const {btn,tag,pct,ratio,ret,num,ic}=weeklyUI
  const board=s.shortlist
  if(!board)return '<section data-short-home>'+wdWeekTools(ui,s,'')+'<div class="pad sm" role="status">'+wdShortPending(s)+'</div>'+(s.shortError?'':wdLoadingRows())+'</section>'
  const original=wdWeekPicks(ui,s),rows=rdRows(ui,s,original)
  const moves=typeof wmFresh==='function'&&wmFresh(ui,s)?wmBoard(ui,s).byKey:null
  const row=r=>{
    const k=r.symbol,q=s.stocks[k],x=s.insights.rows[k],d=wdTracking(ui.tape,s,k)
    const move=moves?.get(k),facts=rdFacts(ui,s,k)
    const via=['trend','quality','near','cycle','leaders','alert'].find(key=>r.ranks[key])
    const why=r.reason==='alert'?wdPickTag('alert','启动预警'):via?wdPickTag(via,wdLabels[via]):tag(esc(r.stage),'blue')
    return `<div class="recap-row" data-source="priority" tabindex="0" role="button" data-a="stk:${k}">
     <span><span class="flex">${rdToggle(ui,k,q)}<b>${esc(q.name||k)}</b></span><small>${esc(q.l3_name||k)}</small></span>
     <span><span data-bars="26" class="plot mini" data-mode="mini" data-plot="${k}"></span></span>
     <span class="end wm-quote">${wdObservationQuote(ui,s,k)}</span>
     <span class="pick-cell">${why}${move?tag(move.kind==='日线'?esc(move.reason):'周中'+move.kind,'blue'):''}<small>原榜 #${r.rank} · ${r.previous?"上周 #"+r.previous:board.previous_day?"上周榜外":"上周待补"}</small>${wdPosition(x)}</span>
     <span data-strength-label="${k}">${facts[0]}<small>${esc(wdStrengthStage(s,k))} · 量比 ${num(q.vol)}</small></span>
     <span>${facts[1]}<small>${wdNextLevel(s,k)}</small><small>${d?esc(d.day.slice(5)+' '+(d.stale?'待更新':d.state)):esc(wdConclusion(ui,s,k)[0])}</small></span>
     <div class="wp-miniactions">${btn('watch:'+k,'','star',ui.watches.has(k)?'star on':'star','星标'+esc(q.name))}${ui.original?'':btn('omit:'+k,'−','','link','少看'+esc(q.name))}</div></div>`
  }
  const rotated=!ui.original&&ui.fresh&&board.rotation_ready
  const count=rotated?board.rotation.changes.length:0
  const status=ui.original?'原始名单':rotated?(count?'已替换 '+count+' 只':'本周无替换'):'已应用偏好'
  const detail=rotated?`<button class="link wm-changes" data-a="freshInfo" title="查看替换说明">${status}</button>`:status
  const controls=`<div class="row wrap wp-compare">
    <small title="前五与启动补位">${detail} · ${original.length} 只</small>
    ${ui.original?'':lifeRotation(ui,s,true)}
    ${btn('original',ui.original?'应用研究偏好':'对照原始名单','','link')}</div>`
  return `<section data-short-home>${wdWeekTools(ui,s,controls)}
   ${rdTools(ui,s,original,rows)}
   <div class="recap-row recap-label"><span>股票 / 行业</span><span>近 26 周</span><span class="end">${ui.tape?.tracking?.day>s.day?'日收 / 日涨跌':'周收 / 涨跌'}</span><span>依据 / 原榜</span><span>趋势与量价</span><span>下一观察位</span></div>
   ${rows.map(row).join('')||'<div class="empty">没有符合条件的标的</div>'}</section>`
}
