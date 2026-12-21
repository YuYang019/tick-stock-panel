// All four panes share a single native chart and a frozen source order.
function vwSummary(ui,s,k,item){
  const {num,tag,ret}=weeklyUI
  const r=s.stocks[k],x=s.insights.rows[k]
  const d=ui.canFollow?wdTracking(ui.tape,s,k):null
  const [action,why,color]=wdConclusion(ui,s,k)
  const signal=item?.level?((item.steady?'连续两日守住 ':'今日站上 ')+num(item.level)+' 元'):item?.reason||wdNextLevel(s,k)
  const warning=item?.change>.15?'周中涨幅较大，留意回踩。':x.counter?.[0]
  return `<section class="vw-summary">
    <div class="row wrap">${tag(esc(item?.reason||x.weekly.stage),'blue')}${tag(esc(action),color)}</div>
    <h3>${esc(signal)}</h3>${wdPosition(x,true)}
    <p>${esc(ui.accountBlock||why)}${warning?' · '+esc(warning):''}</p>
    ${d?`<small>${esc(d.day)} ${d.stale?'上次日收':esc(d.state)}　周中 ${ret(d.close/r.close-1,2)}</small>`:''}
  </section>`
}
function vwScore(item){
  if(!item)return ''
  const {num}=weeklyUI
  if(item.score===null)return '<p class="pad quiet">资料不全，未计异动分。</p>'
  return `<section class="vw-grade">
    <div class="row"><h3>异动分 · ${item.rank?'全池 #'+item.rank:'持续入池'}</h3><b class="blue">${num(item.score,1)} / 100</b></div>
    ${['周线基础','站稳观察位','日线强度','量能确认'].map((label,i)=>{
      const max=[45,25,15,15][i]
      return `<div class="vw-factor"><span>${label}</span><i><i style="width:${item.parts[i]*100/max}%"></i></i><small>${num(item.parts[i],1)} / ${max}</small></div>`
    }).join('')}</section>`
}
function vwRail(ui,s){
  const {num,ret}=weeklyUI
  const group=ui.source
  if(group.length<2)return ''
  const start=Math.floor(group.indexOf(ui.stock)/10)*10
  const items=group.slice(start,start+10).map(k=>{
    const r=s.stocks[k],x=s.insights.rows[k],item=ui.moveGroup?.get(k)
    const quote=ui.live&&wdTracking(ui.tape,s,k)
    const change=quote?quote.close/r.close-1:weeklyUI.ratio(r.close,r.prev_close)
    const label=item?(item.slot||item.kind)+' · '+num(item.score,1):x.weekly.stage
    return `<button data-a="vwPick:${k}" aria-pressed="${k===ui.stock}">
      <span class="row"><b class="clip">${esc(r.name)}</b>${ret(change,1)}</span>
      <small class="clip">${k.slice(0,6)}　${esc(label)}</small></button>`
  }).join('')
  return `<aside class="panel vw-rail"><div class="row"><b>当前名单</b><small>${ui.live&&ui.tape?.tracking?.day>s.day?'周中涨幅':'周涨跌'}</small></div>
    <div class="vw-codes">${items}</div><small>第 ${1+start/10} / ${Math.ceil(group.length/10)} 页</small></aside>`
}
function vwValuation(s,k){
  const v=s.quality?.valuations?.[k]
  const cells=[['总市值','total_mv','亿'],['流通市值','circ_mv','亿'],['PE (TTM)','pe_ttm','倍'],['PE (静)','pe','倍'],['PB','pb','倍'],['PS (TTM)','ps_ttm','倍']]
  return `<div class="vw-value" aria-label="估值快照"><small>估值 · ${esc(s.day)}${v?'':' · 当日暂无估值'}</small><div>${cells.map(([label,key,unit])=>{
    const n=v?.[key]
    const text=!Number.isFinite(n)?'—':(key==='pe'||key==='pe_ttm')&&n<0?'亏损':weeklyUI.num(n,2)+unit
    return `<span><small>${label}</small><b>${text}</b></span>`
  }).join('')}</div></div>`
}

function vwDetail(ui,s,k,{tags,concepts,notes,evidence}){
  const {btn,tag,ret,ratio,num,link}=weeklyUI
  const r=s.stocks[k],x=s.insights.rows[k],item=ui.moveGroup?.get(k)
  const recent=wdTracking(ui.tape,s,k),d=ui.live&&recent
  const rail=ui.source.length>1
  const change=d?d.change:ratio(r.close,r.prev_close)
  const alert=weeklyAlert(s,r)
  const basics=[['13 周涨幅',ret(r.r13)],['周量比',num(r.vol)+'×'],['距十周线',ret(ratio(r.close,r.m10))],
    ['距前四周高点',ret(ratio(r.close,x.h4))]]
  if(alert)basics.push([s.settings.alert_weeks+' 周涨幅',ret(r.alert_return)],[s.settings.alert_weeks+' 周 RPS',num(r.alert_rps,1)])
  const context='<div class="vw-basics">'+basics.map(([n,v])=>'<span>'+n+'　<b>'+v+'</b></span>').join('')+'</div>'
  const panes=[
    ['诊断','<div class="pt-detail" data-pt-detail></div><div data-journey-facts></div>'+(typeof wmProof==='function'?wmProof(ui,s,k):'')+vwScore(item)+`<div data-shift-for="${k}">${wdShiftDetail(s,k)}</div><div data-rank-for="${k}">${wdRankStory(s,k)}</div>`+wdDiagnosis(ui,s,k)+'<div data-dx-note></div>'+wdWaveDetail(ui,s,k)+
      '<details class="vw-more"><summary>本周证据 · 名单与风险</summary>'+notes+evidence+'</details>'],
    ['趋势质量','<div data-vw-rs></div>'+context+wdQualityDetail(s.quality?.rows[k],r)+
      '<details class="vw-more"><summary>评分、月线与量价证据</summary>'+wdEvidenceDetail(ui,s,k)+'</details>'],
    ['节点',(typeof wmProof==='function'?wmProof(ui,s,k):'')+'<section data-life class="life-box"></section>'+btn('past:'+k,'查往期趋势','history','link pad')+
      '<div class="pad">'+(ui.watches.has(k)?link('v:2','查看买卖与仓位建议'):'加入星标后，在我的投资查看仓位建议。')+'</div>'],
    ['投资逻辑',drCard(ui,s,k,true)+concepts]
  ]
  const active=ui.pane||0
  const stats=[['周收 '+s.day.slice(5),num(r.close)],['周中涨幅',recent?ret(recent.close/r.close-1,2):'—'],
    [recent?'五日量比':'周量比',num(recent?recent.ratio5:r.vol)+'×'],['十周线',num(r.m10)],['二十周线',num(x.ma20)]]
  return `<section class="vw" data-pane="${active}">
   <div class="row vw-top">
    <div class="flex"><button class="btn vw-back" data-a="back" title="返回${esc(ui.origin)}">← <span class="clip">返回${esc(ui.origin)}</span></button>
    ${rail?btn('vwRail',ui.hideRail?'展开名单':'收起名单','list','link vw-fold'):''}</div>
    <div class="flex">${rail?btn('switch:-1','','prev','btn square','上一只')+'<small>'+(ui.source.indexOf(k)+1)+' / '+ui.source.length+'</small>'+btn('switch:1','','next','btn square','下一只'):''}
    ${ui.canPreview?btn('quote','完整行情','stock','btn'):''}${btn('edit:'+k,'记录判断','edit','btn')}</div>
   </div>
   <div class="vw-shell ${!rail||ui.hideRail?'vw-wide':''}">
    ${vwRail(ui,s)}
    <section class="panel vw-center">
     <div class="row wrap vw-title"><div class="flex wrap"><h2 class="pageTitle">${esc(r.name)}</h2><small>${k}</small>${tag(esc(r.l3_name||'—'))}${tags}</div>
     <div class="flex"><b>${num(d?d.close:r.close)}</b>${ret(change,2)}<small>${d?esc(d.day)+(d.stale?' 上次日收':' 日收'):s.day+' 周收'}</small></div></div>
     ${vwValuation(s,k)}
     <div class="row wrap vw-tools"><div class="flex">
       ${[26,52].map(n=>btn('period:'+n,n+' 根','',ui.period===n?'on':'')).join('')}
       ${recent?btn('track',d?'回看周收 '+s.day.slice(5):(recent.stale?'上次日收 ':'最新日 ')+recent.day.slice(5),'','link'):''}</div>
       <div class="flex">${btn('wpReplay:'+k,'逐日回放','history','link')}${btn('lifeAt:'+s.day,'逐周复核','history','link')}</div></div>
     <div class="chartwrap"><slot name="native-chart"></slot></div>
     <div class="jr-track" data-journey></div>
     <div class="vw-stats">${stats.map(([n,v])=>`<div><small>${n}</small><b>${v}</b></div>`).join('')}</div>
    </section>
    <aside class="panel vw-right">
      ${vwSummary(ui,s,k,item)}
      <div class="vw-tabs">${panes.map(([title],i)=>`<button data-a="vwPane:${i}" aria-pressed="${i===active}">${title}</button>`).join('')}</div>
      <div class="vw-actions">
        <div class="row">${ui.canFollow?'<button class="link" data-follow data-a="follow:'+k+'">加入长期观察</button>':''}
        ${btn('contrast','对比持仓','list','link')+btn('archive:'+k,'研究档案','book','link')}</div>
        <div class="flex">${btn('watch:'+k,ui.watches.has(k)?'取消星标':'加入星标','star','btn')+btn('export','发起深研','agent','btn primary')}</div>
      </div>
      ${panes.map(([title,markup],i)=>`<section class="vw-pane" aria-label="${title}" data-vw-pane="${i}" ${i===active?'':'hidden'}>${markup}</section>`).join('')}
    </aside>
   </div>
  </section>`
}
function vwFit(box,root){
  const shell=root.querySelector('.vw-shell')
  if(!shell)return ()=>{}
  const win=box.ownerDocument.defaultView
  function fit(){
    // The extension host may size itself to its content. Measuring its height
    // here would make every resize shrink the three columns to their minimum.
    const top=root.querySelector('header').offsetHeight+root.querySelector('.vw-top').offsetHeight+
      root.querySelector('#message').offsetHeight+root.querySelector('#pref-note').offsetHeight
    shell.style.setProperty('--room',Math.floor(win.innerHeight-top-12)+'px')
  }
  fit()
  const observer=win.ResizeObserver&&new win.ResizeObserver(fit)
  win.addEventListener('resize',fit)
  observer?.observe(root.querySelector('header'))
  observer?.observe(root.querySelector('.vw-top'))
  return ()=>{observer?.disconnect();win.removeEventListener('resize',fit)}
}
