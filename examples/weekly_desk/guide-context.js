// One session per weekly load. No holdings, notes or user choices enter public data.
const dgMenu={feedback:'突破反馈',rotation:'行业迁移',watch:'参与观察',queue:'逻辑跟踪'}
const dgTabs={hold:'当前判断',entry:'趋势演变',thesis:'投资逻辑'}
const dgLoading={watch:'按同一周收核对全市场四种参与路径…',feedback:'核对已走完下一周的突破…',rotation:'正在比较前后两个四周的行业成交与走势…',paths:'核对个股、同行和原始突破周…'}
function dgSession(ctx,s,asOf,active){
  const cache=new Map(),pending=new Map()
  const key=(topic,q={})=>topic+'?'+new URLSearchParams(q)
  async function read(topic,q={},refresh=false){
    const k=key(topic,q)
    if(!active())throw Error('历史周已切换')
    if(pending.has(k))return pending.get(k)
    if(refresh)cache.delete(k)
    if(cache.has(k))return cache.get(k)
    const query=new URLSearchParams({...q,topic,as_of:asOf,source_id:s.source_id})
    const promise=ctx.api.extensionRequest('research.weekly-desk','guide?'+query,{timeoutMs:180000,quiet:true}).then(res=>{
      const x=res?.guide,m=res?.meta
      if(!active()||res?.topic!==topic||m?.day!==s.day||m?.source_id!==s.source_id||m.as_of!==asOf||
          x?.day!==s.day||x?.source_id!==s.source_id||(q.symbol&&x.symbol!==q.symbol))throw Error('行情版本不一致')
      if(['radar','response'].includes(topic)&&x.ready&&(
        x.tracked.some(t=>!drDate(t.day)||t.day>s.day||!swingCode(t.symbol)||q.symbol&&q.symbol!==t.symbol||
          t.confirmed&&(!drDate(t.confirmed)||t.confirmed<=t.day||t.confirmed>s.day))||
        topic==='radar'&&(x.weeks.at(-1)!==s.day||x.weeks.some((d,i)=>!drDate(d)||i&&d<=x.weeks[i-1]))||
        x.dispute&&(x.dispute.timeline.at(-1)?.day!==s.day||x.dispute.timeline.some((a,i)=>!drDate(a.day)||i&&a.day<=x.dispute.timeline[i-1].day))
      ))throw Error('观察日期不一致')
      if(topic==='reports'&&x.reaction&&(x.reaction.published>=s.day||x.reaction.base>x.reaction.published||
        x.reaction.rows.some(r=>r.day&&(r.day>s.day||r.day<=x.reaction.published))))throw Error('公告日期不一致')
      cache.set(k,x)
      if(cache.size>30)cache.delete([...cache.keys()].find(k=>!['feedback?','rotation?','radar?'].includes(k)))
      return x
    }).finally(()=>pending.delete(k))
    pending.set(k,promise)
    return promise
  }
  return {active,asOf,read,peek:(topic,q)=>cache.get(key(topic,q))}
}
function dgError(err){
  const msg=String(err?.message||'')
  return /版本|409|更新|不一致|切换/.test(msg)?'周收资料已变化。请关闭后重新扫描，再核对这次结果。':
    /422|请选择当前周收|原始批次/.test(msg)?'无法还原这批资料。请换到有完整行情的周收，或返回默认批次。':
    /超时|timeout/i.test(msg)?'本次核对耗时较长，请稍后重试。':'这部分资料暂未核对成功，请检查行情与归档。其他功能仍可使用。'
}
function dgBlank(msg){return '<div class="dg-empty">'+esc(msg)+'</div>'}
function dgHero(ask,title,sub='',tone=''){
  return `<section class="dg-hero ${tone}"><span>${esc(ask)}</span><h2>${esc(title)}</h2>${sub?'<p>'+esc(sub)+'</p>':''}</section>`
}
function dgSection(title,hint=''){
  return `<div class="dg-heading"><h3>${esc(title)}</h3>${hint?'<small>'+esc(hint)+'</small>':''}</div>`
}
function dgPill(label,tone=''){return '<span class="dg-pill '+tone+'">'+esc(label)+'</span>'}
function dgLink(action,text,extra=''){return `<button type="button" class="link dg-link" ${action}>${esc(text)}${extra}</button>`}
function dgSign(v){return !Number.isFinite(v)?'待补':weeklyUI.pct(v,1,false)}
function dgPoints(v,n=2){
  return !Number.isFinite(v)?'待补':(v>0?'+':'')+weeklyUI.num(v*100,n)+' 个百分点'
}
function dgMeter(n,tone=''){
  if(!Number.isFinite(n))return ''
  return `<span aria-hidden="true" class="dg-meter ${tone}"><i style="width:${Math.min(100,Math.max(0,n*100))}%"></i></span>`
}
function dgQuick(k,held){
  return weeklyUI.btn('dg:hold:'+k,held?'复核持仓':'当前判断','','link dg-jump')
}
// Only the personal review count belongs in the daily navigation.
function dgQueueHint(ui,s){
  if(!ui.dgBook)return ''
  const {items,due}=dgTracked(ui,s,ui.dg)
  return due?due+' 只需复核':items.size?items.size+' 只在跟踪':''
}
function dgBrief(ui,s){
  if(!ui.dg||!ui.canFollow)return ''
  return `<button class="link wd-queue-link" data-dg-brief data-a="dg:queue">逻辑跟踪<small data-dg-quick="queue">${esc(dgQueueHint(ui,s))}</small></button>`
}
function dgRefresh(body,ui,s){
  ui.dgRefreshPanel?.()
  ui.dgRefreshStock?.()
  if(!ui.dg||!ui.canFollow||!s||!body.querySelector('[data-dg-brief]'))return
  const text=dgQueueHint(ui,s)
  for(const el of body.querySelectorAll('[data-dg-quick="queue"]'))el.textContent=text
}
function dgWarm(service,update){
  // Non-blocking, bounded and independent. The market feedback comparison is only needed on request.
  ;(async()=>{
    for(const field of ['radar','rotation']){
      if(!service.active())return
      try{await service.read(field)}catch{/* A manual retry remains available. */}
      if(service.active())update()
    }
  })()
}
