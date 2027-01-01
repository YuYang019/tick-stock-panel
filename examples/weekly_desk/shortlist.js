// Frozen public order. Only presentation and the explicitly opened private lists are local.
const wdShortTabs={picks:'重点机会',mine:'我的关注',market:'全市场',ranked:'综合全榜',original:'原综合前十',scan:'前百跟踪',extra:'新启动',all:'全部分类'}
const wdShortRequests=new WeakMap()

function wdShortOrigin(ui){
  let title=wdShortTabs[ui.shortView||'picks']
  if(ui.purpose)title=(ui.scKind&&scKinds[ui.purpose]?.[ui.scKind])||scPurposes[ui.purpose]
  return '机会发现 · '+title+' · 第 '+((ui.shortPage||0)+1)+' 页'
}

function wdShortCheck(s,v){
  if(v?.version!=='priority-3'||v.day!==s.day||v.source_id!==s.insights.source_id||
    !v.revision||v.total!==v.items?.length||!Array.isArray(v.items)||!Array.isArray(v.selected)||
    !Array.isArray(v.dropped)||v.previous_day>=s.day||v.selected.length>10||
    new Set(v.selected).size!==v.selected.length||v.items.some(r=>!swingCode(r.symbol)||
      !s.stocks[r.symbol]||!Number.isSafeInteger(r.rank)||r.rank<1||r.rank>v.full||
      r.last_shown>=s.day||!Number.isFinite(r.score?.total)||r.score.coverage<80||
      !Array.isArray(r.score.parts)||r.score.parts.length!==5))throw Error('综合名单与所选周不一致')
  const rows=new Map(v.items.map(r=>[r.symbol,r]))
  const scan=v.items.filter(r=>r.rank<=100)
  if(rows.size!==v.total||scan.length!==Math.min(100,v.full)||scan.some((r,i)=>r.rank!==i+1)||
    v.selected.some((k,i)=>!rows.has(k)||(i<5?rows.get(k).rank!==i+1:rows.get(k).last_shown!=null)))
    throw Error('缺少完整的当周优先顺序')
  if(v.rotation_ready&&(!Array.isArray(v.rotation?.selected)||v.rotation.selected.length!==v.selected.length||
    new Set(v.rotation.selected).size!==v.selected.length||v.rotation.selected.some(k=>!rows.has(k))))throw Error('去重名单不完整')
  return {...v,leaders:new Set(v.watched100||[]),rows,picks:v.selected.map(k=>rows.get(k)),scan,original:scan.slice(0,10),
    extra:v.selected.map(k=>rows.get(k)).filter(r=>r.reason==='alert')}
}

function wdListScore(s,row){
  return s.insights?.rows?.[row.symbol]?.scores?.general??row.score
}
function wdDefaultParts(score,weights=wdModels.general[1]){
  const {num}=weeklyUI
  return wdFactors().map((title,i)=>{
    const part=score.parts[i]
    const cap=weights[i]*100/score.coverage
    return '<span>'+title+' <b>'+num(part,1)+'</b> / '+(part==null?'—':num(cap,score.coverage===100?0:1))+'</span>'
  }).join('')
}
function wdRankStory(s,k){
  const {num}=weeklyUI,board=s.shortlist
  const row=board?.rows.get(k),x=s.insights.rows[k]
  const score=row?wdListScore(s,row):x?.scores?.general
  if(!board&&!Number.isFinite(score?.total))return '<div class="pad sm">'+wdShortPending(s)+'</div>'
  const weights=s.insights.weights?.general
  const custom=weights?.some((n,i)=>n!==wdModels.general[1][i])
  const mark=Number.isFinite(score?.total)?num(score.total,1)+' 分':'资料不足'
  const rank=row?(custom?'公开榜 #':'第 ')+row.rank+(custom?'':' 名'):board?'本周榜外':'名次待核对'
  const story=content=>'<details class="vw-disclosure ws-story" data-rank-story><summary><b>综合研究分</b>'+
    '<span><strong data-research-score>'+mark+'</strong> · '+rank+'</span>'+weeklyUI.ic('next',14)+'</summary>'+
    '<div class="vw-content">'+content+
    (x?.breadth_fill?'<small data-breadth>'+esc(wdBreadthText(s.stocks[k],x))+'</small>':'')+'</div></details>'
  if(custom||!row)return story((!board?wdShortPending(s):row?'':'未进入本周综合榜，仍可查看个股诊断。')+
    (custom?'<small>使用自设权重，公开名次保持不变。</small>':'')+
    (score?.parts&&score.coverage>0?'<div class="ws-factors">'+wdDefaultParts(score,weights)+'</div>':''))
  const prev=row.previous_score,step=row.previous==null?null:row.previous-row.rank
  const change=step==null?(board.previous_day?'上周榜外':'暂无上周排名'):
    !step?'排名持平':(step>0?'上升':'下降')+Math.abs(step)+' 名'
  const signed=n=>(n>0?'+':'')+num(n,1)
  const parts=wdFactors()
  const lines=parts.map((name,i)=>{
    const a=score.parts[i],b=prev?.parts?.[i]
    const diff=Number.isFinite(a)&&Number.isFinite(b)?Math.round((a-b)*10)/10:null
    return {name,i,diff,a,b}
  })
  const delta=prev?Math.round((score.total-prev.total)*10)/10:null
  const comparable=prev&&prev.coverage===score.coverage&&lines.every(t=>(t.a==null)===(t.b==null))
  const main=comparable&&delta?lines.filter(t=>t.diff*delta>0).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff))[0]:null
  const leader=lines.filter(t=>t.a!=null).sort((a,b)=>b.a-a.a)[0]
  const stage=row.previous_stage&&row.previous_stage!==row.stage?row.previous_stage+' → '+row.stage:row.stage
  const driver=main?main.name+' '+signed(main.diff)+' 分':prev&&!comparable?'可用分项变化':prev?'总分持平':leader?'主要得分来自'+leader.name:'有效权重不足'
  const reason=driver+' · '+stage
  return story(`<div class="row"><b>综合 #${row.rank} / ${board.full.toLocaleString()}</b><span>${change}</span></div>
      <div class="row"><small>分项</small><small>上周　→　本周　　变化</small></div>
      ${[...lines,{name:'合计',a:score.total,b:prev?.total,diff:delta}].map(t=>`<div class="row"><span>${t.name}</span><span>${num(t.b??null,1)}　→　${num(t.a,1)}　　${t.diff==null?'—':signed(t.diff)}</span></div>`).join('')}
      <small>${esc(board.previous_day||'上周缺榜')} / ${esc(s.day)} · 有效权重 ${score.coverage}%。排名也受其他股票得分影响。</small>
      <div>${esc(reason)}</div>`)
}
function wdShortPending(s){
  const busy=wdShortRequests.get(s.insights)?.busy
  if(s.shortError)return (busy?'本周名单仍未准备好，请稍后再试。':'本周研究名单暂不可用。')+weeklyUI.btn('shortRetry','重试','history','link')
  return '<span data-short-wait>'+(busy?'周榜仍在生成，将自动重试一次。':'正在核对本周评分与前四周名单…')+'</span>'
}
function wdShortHome(ui,s){
  if(!s.priority)return ''
  const v=s.shortlist,{btn,link,num}=weeklyUI
  const picked=v?.picks.filter(r=>ui.original||!wdOmit(ui.preferences,r.symbol,s.stocks[r.symbol]))||[]
  const pending=!v&&!s.shortError?'<div class="ws-ticker ws-reserve" aria-hidden="true">'+'<i></i>'.repeat(10)+'</div>':''
  const title=v&&picked.length<v.selected.length?'已按偏好隐藏 '+(v.selected.length-picked.length)+' 只，可查看原名单':'综合前五与近期未展示的启动股'
  return '<section class="panel ws-home" data-short-home><div class="row wrap"><div class="flex wrap"><h2>优先研究</h2><small>'+
    (v?title:wdShortPending(s))+'</small></div>'+link('short:picks',v?'去机会发现看 '+v.selected.length+' 只':'去机会发现')+'</div>'+
    (picked.length?'<div class="ws-ticker">'+picked.map(r=>btn('shortStock:'+r.symbol,
      '<span>'+(r.reason==='alert'?'新启动':r.reason==='fill'?'递补':'综合')+' #'+r.rank+'</span><b>'+esc(s.stocks[r.symbol].name||r.symbol)+'</b><small>'+num(wdListScore(s,r).total,1)+' 分</small>',
      '',r.reason==='top'?'':'ws-alt')).join('')+'</div>':pending)+'</section>'
}

function wdShortSwitch(ui,s){
  const {btn}=weeklyUI
  if(ui.rounds){
    const tab=ui.shortView||'picks'
    const toggle=id=>btn('short:'+id,wdShortTabs[id],'',tab===id?'on':'')
    return '<div class="ws-nav">'+scFilters(ui)+
      '<div class="flex wrap ws-switch"><div>'+['picks','mine','market','ranked'].map(toggle).join('')+'</div>'+
      btn('short:all','专业筛选','filter',tab==='all'?'btn primary':'btn')+
      '<button class="link" data-a="pro" title="原榜与往期" aria-expanded="'+!!ui.proOpen+'">'+(ui.proOpen?'收起':'更多')+weeklyUI.ic('down',12)+'</button>'+(ui.fromHome?btn('v:0','返回工作台','back','link'):'')+'</div></div>'+
      (ui.proOpen?`<div class="wd-library panel">
        <div class="ws-switch"><small>原榜与往期</small><div>${['original','scan','extra'].map(toggle).join('')}</div></div>
        <div class="flex wrap" data-original-routes><small>原信号分类</small>${weeklyUI.routes.map((t,i)=>btn('rt:'+i,t,'','ch')).join('')}</div></div>`:'')
  }
  return '<div class="flex wrap ws-switch"><h2>机会发现 <small>'+esc(s.day.slice(5))+' 周收</small></h2><div>'+
    Object.entries(wdShortTabs).map(([id,label])=>btn('short:'+id,label,'',id===(ui.shortView||'picks')?'on':'')).join('')+'</div>'+
    (ui.fromHome&&ui.shortView!=='all'?btn('v:0','返回本周复盘','back','link'):'')+'</div>'
}

// Only date, symbol and event kind identify a read reminder. No membership or amounts are persisted.
function wdShortEvents(ui,s,v){
  const selected=new Set(v.scan.map(r=>r.symbol))
  for(const r of v.items)if(r.alert)selected.add(r.symbol)
  if(ui.canFollow){
    for(const k of [...ui.watches,...(ui.observed||[]),...(ui.heldKeys||[]),...(ui.recapHeld||[]).map(r=>r.symbol)])selected.add(k)
  }
  const events=new Map()
  const add=(k,type,day,title)=>{
    if(!selected.has(k)||!s.stocks[k])return
    const id=[day,k,type].join('|')
    events.set(id,{k,id,day,title})
  }
  for(const k of selected){
    const r=s.stocks[k]
    if(!r)continue
    if(r.trend_rank)add(k,'trend',s.day,'周线突破')
    if(r.m10>0&&r.prev_m10>0&&r.close>0&&r.prev_close>0){
      if(r.close<r.m10&&r.prev_close>=r.prev_m10)add(k,'lost10',s.day,'周收失守十周线')
      if(r.close>=r.m10&&r.prev_close<r.prev_m10)add(k,'recover10',s.day,'周收收复十周线')
    }
  }
  if(ui.canFollow)for(const e of ui.tape?.events||[]){
    if(!swingValidDay(ui.tape.day)||e.confirmed_on<=s.day||e.confirmed_on>ui.tape.day||!swingValidDay(e.confirmed_on))continue
    add(e.symbol,e.type,e.confirmed_on,s.insights.labels[e.type]||e.type)
  }
  return [...events.values()].sort((a,b)=>b.day.localeCompare(a.day))
}

function wdShortRead(s){
  try{
    const ids=JSON.parse(localStorage.getItem('weekly-desk.read.'+s.day))
    return new Set(Array.isArray(ids)?ids:[])
  }catch{return new Set()}
}

function wdShortUpdates(ui,s,v){
  const {btn}=weeklyUI
  const events=wdShortEvents(ui,s,v),read=wdShortRead(s)
  const unread=events.filter(r=>!read.has(r.id))
  const peek=k=>s.stocks[k]?btn('stk:'+k,esc(s.stocks[k].name||k),'','link'):esc(k)+' · 当周缺资料'
  const fresh=v.scan.filter(r=>r.previous>100||r.previous==null)
  const from=v.previous_day?'新进前百 '+fresh.length+' 只 · 离开 '+v.dropped.length+' 只':'上周资料不足'
  const tape=ui.tape
  return '<details class="ws-changes"><summary>'+from+' · 变化 '+events.length+' 条 · 未读 '+unread.length+'</summary>'+
    (v.previous_day?'<p>新进　'+(fresh.map(r=>peek(r.symbol)).join('　')||'无')+'</p><p>离开　'+(v.dropped.map(peek).join('　')||'无')+'<small>离开前百只反映本周排序和覆盖，不触发卖出。</small></p>':'')+
    '<div class="row wrap mt"><b>前百与启动预警'+(ui.canFollow?'、持仓、星标及长期观察':'')+'</b>'+
      (unread.length?btn('shortRead','全部标为已读','check','link'):'')+'</div>'+
    (ui.canFollow?'<small>全市场预警 '+esc(tape?.day||'待更新')+(tape?.error||tape?.stale?' · 未同步，仅显示上次结果':'')+'　个股跟踪 '+esc(tape?.tracking?.day||'待更新')+(tape?.tracking?.stale?' · 滞后':'')+'</small>':'')+
    '<div class="ws-feed">'+events.map(e=>'<span>'+esc(e.day)+'　'+peek(e.k)+'　'+esc(e.title)+(read.has(e.id)?' · 已读':'')+'</span>').join('')+'</div></details>'
}

function wdShortBase(ui,s,meta){
  const list=ui.rounds?wdOpportunity(ui,s):s.shortlist?.[ui.shortView||'picks']||[],word=(ui.shortKeyword||'').trim().toLowerCase()
  const source=ui.purpose?scSelect(ui,s,list,meta):list
  return source.filter(matches)
  function matches(row){
    const r=s.stocks[row.symbol]
    return !word||[row.symbol,r.name,r.l1_name,r.l2_name,r.l3_name,...(r.concepts||[])].join(' ').toLowerCase().includes(word)
  }
}

function wdShortRows(ui,s){
  const base=wdShortBase(ui,s)
  return rdEnabled(ui)?rdRows(ui,s,base):base
}
function rdEnabled(ui){
  return ui.rounds&&['picks','market','mine','ranked'].includes(ui.shortView||'picks')
}
function wdShortView(ui,s,mini){
  const {btn,num,ret,pct,ic,tag,ratio,marketNames}=weeklyUI
  const tab=ui.shortView||'picks',v=s.shortlist
  function row(r,progress){
    const k=r.symbol,st=s.stocks[k],open=ui.shortScore===k
    const fresh=r.reason==='alert',fill=r.reason==='fill'
    const via=['trend','quality','near','cycle','leaders','alert'].find(key=>r.ranks[key])
    const w=ui.rounds?wdWaveContext(ui,s,k):{}
    const mark=r.screen?'':(ui.canFollow&&ui.midActive?.has(k)?'持续跟踪':'')||(ui.rounds&&ui.waveFilter==='changes'?lifeChanges(s,k)[0]:'')||w.old?.state||w.label||(w.reported?'市场再突破':w.pub?'首波跟踪':'')
    const why=r.screen?tag(esc(r.screen.title),ui.purpose==='risk'||ui.purpose==='hot'?'amber':'blue'):fresh?wdPickTag('alert','独立启动'):fill?tag('综合递补','blue'):via?wdPickTag(via,wdLabels[via]):tag(esc(r.stage),'blue')
    const prev=!r.rank?'未进原榜':!v.previous_day?'上周未归档':!r.previous?'上周无综合名次':
      '上周 #'+r.previous+(r.previous>100&&r.rank<=100?' · 新进前百':r.previous===r.rank?' · 持平':(r.previous>r.rank?' · 升':' · 降')+Math.abs(r.previous-r.rank))
    const hint=w.shift?'观察线 '+num(w.shift.floor):ui.rounds?wdNextLevel(s,k):r.h4>0&&st.close>r.h4?'回踩关注 '+num(r.h4):st.m10>0?'观察十周线 '+num(st.m10):'十周线待补'
    const conf=w.shift?'四周 '+pct(w.shift.gain4)+' · '+wdConclusion(ui,s,k)[0]:ui.rounds?wdConclusion(ui,s,k)[0]:st.r13>ui.rules.maxGain?'涨幅超限 · 不追高':fresh?'等周线进一步确认':st.m10>0?'距十周线 '+pct(st.close/st.m10-1):'等待完整数据'
    const score=wdListScore(s,r),parts=wdDefaultParts(score,s.insights.weights?.general)
    const rd=rdEnabled(ui),facts=rd?rdFacts(ui,s,k):[]
    const compact=rd&&(!ui.rdMode||ui.rdMode==='base')
    const next=r.screen?esc(r.screen.text):compact?hint+'<small>'+facts[1]+'</small>':rd?facts[1]+'<small>'+hint+'</small>':hint
    const action=r.screen?scDetail(ui,s,k,r.screen,conf):compact&&conf==='仅观察'&&wdMarketPolicy(s.market.state,ui.rules).paused?'':conf
    const track=progress?.get(k)
    return '<article class="ws-row ws-grid'+(ui.lastRead===k?' wp-read':'')+'" role="button" tabindex="0" data-a="stk:'+k+'">'+
      '<button class="ws-score" data-a="shortScore:'+k+'" aria-expanded="'+open+'" aria-label="'+esc(st.name)+'评分明细"><span>'+(r.rank?'#'+r.rank:'榜外')+'</span><b>'+num(score.total,1)+'</b>'+(open?'⌃':'⌄')+'</button>'+
      '<span class="ws-name">'+(rd?rdToggle(ui,k,st):'')+'<b>'+esc(st.name||k)+'</b><small>'+k.slice(0,6)+' · '+esc(st.l3_name||st.l1_name||'暂无行业')+'</small></span>'+
      '<span class="ws-plot">'+mini(k,26)+'</span><span class="end"><b>'+num(st.close)+'</b><small>'+ret(ratio(st.close,st.prev_close),2)+'</small></span>'+
      '<span class="ws-reason">'+(mark?tag(esc(mark),'blue')+' ':'')+(mark===r.stage?'':why)+(compact?'<small>'+esc(r.stage)+' · 量比 '+num(st.vol)+'×</small>':'<small>'+prev+'</small>'+(rd?'<small>'+esc(r.stage)+' · 量比 '+num(st.vol)+'×</small>':''))+'</span><span class="ws-stage">'+(rd?facts[0]:esc(r.stage)+(ui.rounds?wdPosition(s.insights.rows[k]):'')+'<small>量比 '+num(st.vol)+' ×　'+(fresh?'两周强度 '+num(r.alert_rps,1):'强度 '+num(st.rps,1))+'</small>')+'</span>'+
      '<span class="ws-next">'+next+(action?'<small>'+action+'</small>':'')+
        (track?'<small class="sc-progress" data-sc-track="'+k+'">'+esc(track)+'</small>':'')+'</span>'+
      (ui.canFollow?'<button data-a="shortFollow:'+k+'" data-short-follow="'+k+'" class="ws-mark" aria-label="跟踪'+esc(st.name||k)+'">'+ic('book')+'</button>':'<small>历史</small>')+
      '</article>'+(open?'<div class="ws-factors"><small>'+prev+'　·　13 周相对强度 '+num(st.rps,1)+'</small><div class="flex wrap">'+parts+'</div><small>综合研究分 · 有效权重 '+score.coverage+'% · '+
      Object.entries(r.ranks).map(([id,n])=>esc(wdLabels[id])+' #'+n).join('　')+
      (r.last_shown?' · 上次展示 '+esc(r.last_shown):v.history_complete?' · 近四周未展示':' · 去重历史不足')+
      '</small>'+(s.insights.rows?.[k]?.breadth_fill?'<small>'+esc(wdBreadthText(st,s.insights.rows[k]))+'</small>':'')+'<small>只调整研究顺序，不改变正式买入条件。</small></div>':'')
  }
  function results(){
    if(!v)return ''
    const meta={}
    const base=wdShortBase(ui,s,meta),found=rdEnabled(ui)?rdRows(ui,s,base):base,pages=Math.max(Math.ceil(found.length/10),1)
    const progress=ui.dg?sqProgress(scBatch(ui,s,'radar')):null
    const pg=ui.shortPage=Math.min(Math.max(ui.shortPage||0,0),pages-1)
    const group=found.slice(pg*10,pg*10+10)
    const rows=group.map((r,i)=>{
      const first=!ui.rounds&&tab==='picks'&&!ui.shortKeyword&&(i===0||i===5)
      return (first?'<div class="ws-sep '+(i?'ws-alt':'')+'"><b>'+
        (i?'新启动 '+v.extra.length+' 只'+(v.picks.length-5>v.extra.length?' · 递补 '+(v.picks.length-5-v.extra.length)+' 只':''):'综合前五 · '+Math.min(v.picks.length,5)+' 只')+
        '</b><small>'+(i?(v.history_complete?'近四周未在此展示，优先独立预警':'去重历史不足 · 只核对已有周次'):'按全池综合分排序，允许连续入选')+'</small></div>':'')+row(r,progress)
    }).join('')
    const pager=pages>1?'<div class="flex">'+(pg?btn('shortPg:'+(pg-1),'上一页','prev','link'):'')+(pg+1)+' / '+pages+
      (pg+1<pages?btn('shortPg:'+(pg+1),'下一页','next','link'):'')+'</div>':''
    const unavailable=!s.waves&&(ui.purpose==='pull'&&ui.scKind==='held'||ui.purpose==='risk'&&ui.scKind==='lost')
    const note=ui.purpose?scNotes(ui,s,meta):''
    if(ui.purpose&&(meta.block||unavailable))return note+'<div class="empty">'+
      (s.waveError&&unavailable?btn('retry','重新核对','','link'):'')+btn('rdClearFilters','清除筛选','','link')+'</div>'
    const toolbar=rdEnabled(ui)?rdTools(ui,s,base,found):''
    const info=note?'<div class="ws-info">'+note+toolbar+'</div>':toolbar
    return info+(rows?'<div class="ws-head ws-grid"><span>原榜 / 综合分</span><span>股票 · 细分行业</span><span>近 26 周</span><span class="end">周收 / 周涨跌</span><span>为什么入选</span><span>趋势与量能</span><span>'+(ui.purpose?'核对依据':'下周看什么')+'</span><span>跟踪</span></div>'+rows:
      '<div class="empty">'+(ui.shortKeyword?'名单内无匹配。'+btn('shortClear','清空搜索','','link'):'当周没有符合条件的标的。')+'</div>')+
      '<div class="row wrap ws-foot"><small>当周 '+v.full.toLocaleString('zh-CN')+' 只有综合评分 · '+(v.scheduled?'自动检查':'未启用自动任务')+' · 原榜名次不随研究权重变化</small>'+pager+'</div>'
  }
  function find(){
    const intro={ranked:'仅保留当周综合原榜，先全榜排序再分页',mine:'长期观察、星标、判断与未到期的旧仓',market:'含未入榜股票，原始综合名次保留',picks:'综合前五 ＋ 近期未展示的启动股',original:'按原综合名次保留前十',extra:'未进正式突破或收复榜，按综合分排序',scan:'比较当周名次及变化'}
    const market=marketNames[s.market.state]||marketNames.missing
    const gate=wdMarketPolicy(s.market.state,ui.rules)
    const title=ui.purpose?scPurposes[ui.purpose]:tab==='picks'?'本周优先研究':wdShortTabs[tab]
    return wdShortSwitch(ui,s)+'<section class="panel ws-panel" data-short-pane>'+
      (!v?'<div class="pad sm" role="status">'+wdShortPending(s)+'　'+btn('short:all','先看全部分类','next','link')+'</div>':
        '<div class="row wrap ws-top"><div class="flex wrap"><h2>'+title+'</h2>'+
        btn('market',esc(market[0])+' · '+gate.label,'','link ws-market')+'<small class="ws-scope">'+esc(ui.purpose?'全市场 · '+s.day+' 周收':intro[tab]||'')+'</small></div>'+
        '<input id="ws-query" type="search" class="select" placeholder="名称、代码或行业" aria-label="在此名单内搜索" value="'+esc(ui.shortKeyword||'')+'"></div>'+
        (rdEnabled(ui)?scOptions(ui)+wdQuickOptions(ui,s):'')+
        (tab==='picks'?'<details class="ws-why"><summary>为什么这样选'+(!v.history_complete?' · 去重历史不足':'')+'</summary>'+
        '<p>综合前五之后，优先看两周强度 ≥ 90、突破前四周高点且站上十周线、量比 ≥ 1.5、近 13 周涨幅 ≤ 50% 的独立预警。剔除正式突破和收复，按近四周去重，不足时综合递补。</p>'+
        '</details>':'')+
        (tab==='scan'?wdShortUpdates(ui,s,v):'')+'<div id="ws-results">'+results()+'</div>')+'</section>'+
        (tab==='picks'?'<div class="pt-board" data-pt-board></div>':'')
  }
  return {find,listed:()=>wdShortRows(ui,s).map(r=>r.symbol),results}
}

function wdShortFollow(body,ui){
  for(const btn of body.querySelectorAll('[data-short-follow]')){
    const saved=ui.observed?.has(btn.dataset.shortFollow)
    btn.setAttribute('aria-pressed',String(!!saved))
    btn.title=saved?'移出长期观察，保留原自选':'加入长期观察'
    if(btn.closest('.fc-actions'))btn.innerHTML=weeklyUI.ic('book')+(saved?'已长期观察':'长期观察')
  }
}

function wdShortAction(a,v,{ui,s,go,render,box,body,changeLong,currentWeek,toast,remember,reset}){
  if(a==='category'||a==='sectors'){ui.shortView='all';ui.purpose=ui.scKind='';return false}
  if(!a.startsWith('short'))return false
  let y=box.scrollTop
  if(a==='shortStock'&&ui.view===0&&s.stocks[v]){
    ui.openedShort=s.shortlist.picks.filter(r=>ui.original||!wdOmit(ui.preferences,r.symbol,s.stocks[r.symbol])).map(r=>r.symbol)
    go('stk:'+v)
    return true
  }
  if(a==='short'&&Object.hasOwn(wdShortTabs,v)){
    if(ui.view!==1){remember();reset(1,7);ui.fromHome=true}
    ui.mode=7
    Object.assign(ui,{purpose:'',scKind:'',waveFilter:'',sortBy:'',rdMode:'base',rdCap:false,shortView:v,shortScore:'',shortPage:0,shortKeyword:''})
    y=0
  }else if(a==='shortPg'){ui.shortPage=+v;ui.shortScore='';y=0}
  else if(a==='shortClear'){ui.shortKeyword='';ui.shortPage=0}
  else if(a==='shortScore')ui.shortScore=ui.shortScore===v?'':v
  else if(a==='shortRead'&&s.shortlist){
    const read=wdShortRead(s)
    for(const e of wdShortEvents(ui,s,s.shortlist))read.add(e.id)
    try{localStorage.setItem('weekly-desk.read.'+s.day,JSON.stringify([...read]))}catch{toast('浏览器未允许保存已读记录');return true}
  }else if(a==='shortSignals'&&ui.dg&&['watch','radar'].includes(v)){
    const result=body.querySelector('#ws-results')
    const button=result?.querySelector('[data-a="shortSignals:'+v+'"]')
    if(!button||button.disabled)return true
    button.disabled=true
    button.textContent='核对中…'
    scLoad(ui.dg,v,()=>result.isConnected&&ui.dg?.active(),()=>render(y),true)
    return true
  }else if(a==='shortRetry'){
    wdShortRequests.delete(s.insights)
    s.shortError=false
  }else if(a==='shortFollow'&&currentWeek()&&s.stocks[v]){
    const remove=!!ui.observed?.has(v)
    changeLong([v],remove).then(()=>toast(remove?'已移出长期观察，保留原自选':'已加入长期观察'),e=>toast(e.message))
    return true
  }else return false
  render(y)
  if(a==='shortRead'&&body.querySelector('.ws-changes'))body.querySelector('.ws-changes').open=true
  return true
}

// A fresh installation may be constructing the same week in the background.
// Share one bounded retry, only for the explicit archive-busy response. Never
// retry an invalid payload, a changed data source or a week no longer on screen.
async function wdShortFetch(ctx,s,entry,body){
  const path='priority?view=all&size=10000&as_of='+friday(s.day)+'&source_id='+encodeURIComponent(s.insights.source_id)
  const read=()=>ctx.api.extensionRequest('research.weekly-desk',path,{quiet:true,timeoutMs:180000})
  let result
  try{result=await read()}
  catch(error){
    if(error?.status!==503||!error.message?.includes('归档仍在构建')||!entry.current())throw error
    entry.busy=true
    for(const node of body.querySelectorAll('[data-short-wait]'))node.textContent='周榜仍在生成，将自动重试一次。'
    await new Promise(resolve=>setTimeout(resolve,error.retryAfterMs||1500))
    if(!entry.current())throw error
    result=await read()
    entry.busy=false
  }
  return wdShortCheck(s,result)
}
function wdShortLoad(ctx,ui,s,current,body,miniCharts,refreshCarry){
  const bind=()=>{
    wdShortFollow(body,ui)
    const input=body.querySelector('#ws-query')
    if(!input)return
    const result=body.querySelector('#ws-results')
    const update=()=>{
      result.innerHTML=weeklyScreens(ui,s).results()
      wdShortFollow(body,ui)
      miniCharts()
    }
    input.oninput=()=>{
      ui.shortKeyword=input.value
      ui.shortPage=0
      ui.shortScore=''
      update()
    }
    const service=ui.dg
    if(!service||!result)return
    const active=()=>current()&&service===ui.dg&&service.active()&&result.isConnected
    scLoad(service,'radar',active,update)
    if(ui.purpose==='launch'&&ui.scKind!=='trend')scLoad(service,'watch',active,update)
  }
  if(s.shortlist){bind();return}
  if(s.shortError)return
  let entry=wdShortRequests.get(s.insights)
  if(!entry){
    entry={current}
    entry.task=Promise.resolve().then(()=>wdShortFetch(ctx,s,entry,body))
    wdShortRequests.set(s.insights,entry)
  }else entry.current=current
  entry.task.then(v=>{s.shortlist=v},()=>{s.shortError=true}).then(()=>{
    if(!current()||ui.replay)return
    refreshCarry?.()
    if(ui.stock){
      const target=body.querySelector('[data-rank-for]')
      if(target?.dataset.rankFor===ui.stock){
        const open=target.querySelector('[data-rank-story]')?.open,focused=target.querySelector('summary:focus')
        target.innerHTML=wdRankStory(s,ui.stock)
        const next=target.querySelector('[data-rank-story]')
        if(open&&next)next.open=true
        if(focused)next?.querySelector('summary')?.focus({preventScroll:true})
      }
      return
    }
    if(ui.view>1)return
    const home=body.querySelector('[data-short-home]')
    if(home){
      home.outerHTML=typeof wmShowing==='function'&&wmShowing(ui,s)?wmSection(ui,s,weeklyScreens(ui,s).spark):
        ui.rounds?wdHomeTable(ui,s):wdShortHome(ui,s)
      if(ui.rounds){
        fcSyncHome(body,ui,s)
        miniCharts()
      }
      return
    }
    const pane=body.querySelector('[data-short-pane]')
    if(!pane||!pane.querySelector('[role=status]'))return
    const temp=body.ownerDocument.createElement('div')
    temp.innerHTML=weeklyScreens(ui,s).find()
    const next=temp.querySelector('[data-short-pane]')
    if(!next)return
    pane.replaceWith(next)
    bind()
    miniCharts()
  })
}
