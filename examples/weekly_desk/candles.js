// KlinePeriod supplies adjusted prices and weekly total volume. The last 26
// sessions must also match the completed weeks used by the selection replay.
function deskBars(rows,track,day){
  const validDay=d=>swingValidDay(d)&&d<=day
  const data=new Map()
  for(const b of rows){
    if(!validDay(b.date)||b.symbol&&b.symbol!==track.symbol)continue
    const {date,open,high,low,close,volume,ma10}=b
    const valid=[open,high,low,close].every(v=>Number.isFinite(v)&&v>0)&&
      high>=Math.max(open,close)&&low<=Math.min(open,close)&&volume!==0
    data.set(date,valid?{date,open,high,low,close,volume:Number.isFinite(volume)&&volume>0?volume:null,
      ma10:Number.isFinite(ma10)&&ma10>0?ma10:null}:{date})
  }
  const path=track.path||[]
  const bars=[...data.values()].filter(b=>!path.length||friday(b.date)<friday(path[0].day))
    .sort((a,b)=>a.date.localeCompare(b.date))
  for(const p of path){
    if(!validDay(p.day))continue
    const bar=data.get(p.day)
    if(bar?.close&&Number.isFinite(p.close)&&Math.abs(bar.close-p.close)>.005)throw Error('行情版本不一致')
    bars.push(bar?.close&&Number.isFinite(p.close)?{...bar,ma10:p.ma10}:{date:p.day})
  }
  if(!bars.some(b=>b.close))throw Error('暂无周 K')
  return bars
}

// One queue per mounted page, including rapid date switches. Drop jobs that
// haven't started when the card leaves the viewport. In-flight reads are shared.
function deskSeries(api){
  const jobs=new Map(),cache=new Map()
  let running=0,epoch=0
  function pump(){
    for(const [key,job] of jobs){
      if(running>=4)break
      if(job.active)continue
      job.active=true
      running++
      const {track,day}=job
      const start=new Date(Date.parse(day)-840*DAY).toISOString().slice(0,10)
      const fetchBars=()=>api.klinePeriod(track.symbol,'1w',{start,end:day})
      // Cold host caches can exceed the SDK timeout. Retry only live reads,
      // inside the same concurrency slot and before validating price data.
      Promise.resolve().then(fetchBars)
        .catch(err=>{
          if(err?.status!==0||!job.listeners.size||job.epoch!==epoch)throw err
          return fetchBars()
        })
        .then(result=>{
          if(result.symbol&&result.symbol!==track.symbol)throw Error('行情代码不符')
          const bars=deskBars(result.rows,track,day)
          if(job.epoch===epoch){
            if(cache.size>=96)cache.delete(cache.keys().next().value)
            cache.set(key,bars)
          }
          return bars
        }).then(bars=>finish(bars),err=>finish(null,err))
      function finish(bars,error){
        jobs.delete(key)
        running--
        pump()
        for(const notify of job.listeners)notify(bars,error)
      }
    }
  }
  function read(model,track,notify){
    const {day,revision}=model
    const key=[epoch,day,revision,track.symbol].join('/')
    if(cache.has(key)){
      notify(cache.get(key))
      return ()=>{}
    }
    if(!jobs.has(key))jobs.set(key,{epoch,track,day,listeners:new Set()})
    const job=jobs.get(key)
    job.listeners.add(notify)
    pump()
    return ()=>{
      job.listeners.delete(notify)
      if(!job.active&&!job.listeners.size)jobs.delete(key)
    }
  }
  return {read,clear(){
    epoch++
    cache.clear()
    for(const [key,job] of jobs){
      job.listeners.clear()
      if(!job.active)jobs.delete(key)
    }
  }}
}

// Cancel queued reads as rows scroll out. A retry replaces only the failed plot.
function deskCharts(container,model,series,mountChart,rows){
  const tracks=new Map(rows.map(t=>[t.symbol,t]))
  const win=container.ownerDocument.defaultView
  const active=new Map()
  let disposed=false
  function stop(el){
    active.get(el)?.()
    active.delete(el)
  }
  function start(el){
    const track=tracks.get(el.dataset.plot)
    if(!mountChart){el.textContent='需更新主程序以显示图表';return}
    if(!track){el.textContent='暂无周 K';return}
    el.innerHTML='<span class="pending">读取周 K…</span>'
    let dispose
    const release=series.read(model,model.tracks.get(track.symbol)||track,(bars,error)=>{
      if(!bars){
        el.innerHTML=`<button type="button" data-retry>${error?.message==='暂无周 K'?'暂无周 K':'加载失败'} · 重试</button>`
        el.querySelector('button').onclick=e=>{e.stopPropagation();stop(el);start(el)}
        return
      }
      const mode=el.dataset.mode,pair=mode==='pair'
      if(mode==='plan'&&(bars.at(-1)?.date!==model.day||!Number.isFinite(track.expected)||
        !Number.isFinite(bars.at(-1).close)||Math.abs(bars.at(-1).close-track.expected)>.005)){
        el.textContent='行情版本不一致，请重新扫描'
        return
      }
      const count=mode==='mini'?(Number(el.dataset.bars)||18):mode==='plan'?Number(el.dataset.bars):26
      const view=bars.slice(-count)
      el.replaceChildren()
      if(!view.some(r=>r.close)){el.textContent='此区间暂无行情';return}
      const target=el.ownerDocument.createElement('div')
      target.className='drawing'
      el.append(target)
      const handle=mountChart(target,{
        mode:'mini',symbol:track.symbol,asOf:model.day,compact:mode==='mini',
        rows:view.map(b=>b.close?b:null),level:mode==='mini'?undefined:track.entry?.h4,
        marker:pair&&track.entry?{date:track.entry.day,label:'入选'}:undefined,labelLevel:pair
      })
      dispose=()=>handle.unmount()
      if(!bars.at(-1).close||bars.at(-1).date!==model.day)el.insertAdjacentHTML('beforeend','<span class="stale">本周无行情</span>')
    })
    active.set(el,()=>{release();dispose?.()})
  }
  const observer=win.IntersectionObserver&&new win.IntersectionObserver(entries=>{
    if(disposed)return
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)stop(target)
      else if(!active.has(target))start(target)
    }
  })
  for(const el of container.querySelectorAll('[data-plot]')){
    if(observer)observer.observe(el)
    else start(el)
  }
  return ()=>{
    disposed=true
    observer?.disconnect()
    for(const el of active.keys())stop(el)
  }
}
