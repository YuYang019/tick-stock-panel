import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const script=(await Promise.all(['weekly_desk','swing','candles','relative'].map(
  k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {mountWeeklyChart,weeklyRelative}=await import('data:text/javascript;base64,'+
  Buffer.from(script+'\nexport {mountWeeklyChart,weeklyRelative}').toString('base64'))

const symbol='600123.SH',day='2026-01-16'
const weekly=[['2025-12-26',100],['2025-12-31',80],['2026-01-09',90],[day,120]]
const market={day,weekly}
const stock={symbol,close:15}
const lead={symbol,low1_day:'2025-12-26',low2_day:'2026-01-09',price_change:-.05,rs_change:19/18-1}
const rows=weekly.map(([date],i)=>{
  const close=[10,8.5,9.5,15][i]
  return {date,symbol,close,open:close,high:close,low:close,volume:100}
})
const state={market,symbol,day,stock,period:26,lead,revision:'rev1'}

test('normalizes stock / benchmark only on matched trading dates, even with a short week',()=>{
  const points=weeklyRelative([...rows,{...rows[0],date:'2026-01-23'}],state)
  assert.deepEqual(points.map(p=>p.day),weekly.map(r=>r[0]))
  assert.deepEqual(points.map(p=>p.low),[1,0,2,0])
  assert.deepEqual(points.map(p=>p.rs.toFixed(2)),['100.00','106.25','105.56','125.00'])
  const gaps=weeklyRelative(rows.slice(1),{...state,lead:null})
  assert.equal(gaps[0].rs,null)
  assert.equal(gaps[1].rs,100)
})

test('suppresses inconsistent quotes, future calendars, bad index points and conflicting lows',()=>{
  assert.throws(()=>weeklyRelative(rows,{...state,stock:{...stock,close:13}}),/行情/)
  assert.throws(()=>weeklyRelative(rows,{...state,market:{day,weekly:[...weekly,['2026-01-23',120]]}}),/指数/)
  assert.throws(()=>weeklyRelative(rows,{...state,market:{day,weekly:[[weekly[0][0],0],...weekly.slice(1)]}}),/指数/)
  assert.throws(()=>weeklyRelative(rows,{...state,lead:{...lead,price_change:.2}}),/低点/)
  assert.throws(()=>weeklyRelative(rows.slice(1),state),/低点/)
  assert.throws(()=>weeklyRelative(rows.slice(0,-1),state),/周收/)
})

function target(t){
  const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{host.resolve('jsdom')}catch{t.skip('DOM checks need the host dev dependencies');return}
  const {window}=new (host('jsdom').JSDOM)('<main></main>')
  t.after(()=>window.close())
  return window.document.querySelector('main')
}

test('mounts only the native detail chart and shares the card series by date, version and symbol',t=>{
  const el=target(t)
  if(!el)return
  let chart,unmounted=0,stopCount=0,finish
  const ctx={ui:{mountStockChart(target,options){
    assert.equal(target.parentElement,el)
    chart=options
    return {unmount(){unmounted++}}
  }}}
  const series={read(model,track,cb){
    assert.equal(model.day,day)
    assert.equal(model.revision,state.revision)
    assert.equal(track.symbol,symbol)
    finish=cb
    return ()=>{stopCount++}
  }}
  const dispose=mountWeeklyChart(el,ctx,{...state,series,entry:{day:'2025-12-31',h4:7.2}})
  assert.deepEqual(chart,{mode:'detail',symbol,asOf:day,expectedClose:15,period:'weekly',
    visibleBars:26,marker:{date:'2025-12-31',label:'入选'},level:7.2})
  finish(rows)
  assert.equal(el.querySelectorAll('svg [data-low]').length,2)
  assert.match(el.textContent,/2025-12-26/)
  assert.match(el.textContent,/2026-01-16/)
  assert.match(el.textContent,/125.00/)
  dispose()
  finish(null,new Error('a request from another stock'))
  dispose()
  assert.equal(unmounted,1)
  assert.equal(stopCount,1)
  assert.equal(el.children.length,0)
})

test('uses only a historical weekly range and does not interpolate a suspended week',async t=>{
  const el=target(t)
  if(!el)return
  const requests=[]
  const ctx={api:{async klinePeriod(...args){
    requests.push(args)
    return {symbol,rows:rows.map((r,i)=>i===1?{...r,volume:0}:r)}
  }}}
  const stop=mountWeeklyChart(el,ctx,state)
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(el.textContent,/更新主程序/)
  assert.deepEqual(requests.map(([s,p,r])=>[s,p,r.end]),[[symbol,'1w',day]])
  assert.match(el.textContent,/缺 1 周/)
  assert.equal(el.querySelector('svg path').getAttribute('d').match(/M/g).length,2)
  stop()
})

test('missing index skips reads, chart failures stay local, retries do not remount the portal',t=>{
  const el=target(t)
  if(!el)return
  let calls=0,native=0
  const series={read(model,track,cb){cb(++calls===1?null:rows);return ()=>{}}}
  const ctx={ui:{mountStockChart(){native++;return {unmount(){}}}}}
  const release=mountWeeklyChart(el,ctx,{...state,series,market:{state:'missing',day}})
  assert.match(el.textContent,/指数/)
  assert.equal(calls,0)
  release()
  const stop=mountWeeklyChart(el,ctx,{...state,series})
  assert.equal(calls,1)
  el.querySelector('button').click()
  assert.equal(calls,2)
  assert.equal(native,2)
  assert.match(el.textContent,/125.00/)
  stop()
})

test('only a matched pair can mark the second low on the host, with no hindsight marker',t=>{
  const el=target(t)
  if(!el)return
  const native=[]
  const ctx={ui:{mountStockChart(target,options){
    native.push(options)
    return {update:o=>native.push(o),unmount(){}}
  }}}
  const series={read(model,track,cb){cb(rows);return ()=>{}}}
  const dispose=mountWeeklyChart(el,ctx,{...state,series,entry:{day:'2026-01-23',h4:25}})
  assert.equal(native[0].level,undefined)
  assert.equal(native[0].marker,undefined)
  assert.deepEqual(native[1].marker,{date:lead.low2_day,label:'低点 2'})
  dispose()
  const stop=mountWeeklyChart(el,ctx,{...state,series,lead:{...lead,rs_change:.3}})
  assert.equal(native.length,3)
  assert.equal(native[2].marker,undefined)
  assert.match(el.textContent,/低点与当前行情不一致/)
  assert.equal(el.querySelector('svg'),null)
  stop()
})

test('an early alert marks the observed week and prior high without claiming a formal pick',t=>{
  const el=target(t)
  if(!el)return
  let chart
  const ctx={ui:{mountStockChart(target,options){
    chart=options
    return {unmount(){}}
  }}}
  const stop=mountWeeklyChart(el,ctx,{...state,market:{day},entry:{day,h4:14,label:'预警'}})
  assert.deepEqual(chart.marker,{date:day,label:'预警'})
  assert.equal(chart.level,14)
  stop()
})

test('分歧标注保留原来的价格线和生命周期事件，切股时释放订阅',t=>{
  const el=target(t)
  if(!el)return
  const v={day:'2026-01-09',status:'broken',low:10.2,high:11.25}
  for(const existing of [false,true]){
    let annotate,marks,stopped=false,last
    const ctx={ui:{mountStockChart(){return {update:n=>last=n,unmount(){}}}}}
    const dispose=mountWeeklyChart(el,ctx,{...state,market:{day},
      entry:existing?{day,h4:13}:null,
      annotate:fn=>{annotate=fn;return ()=>stopped=true},
      attachEvents:fn=>{marks=fn;return ()=>{}}
    })
    annotate(v)
    marks([{date:'2025-12-31',label:'转强'}])
    assert.equal(last.level,existing?13:undefined)
    assert.deepEqual(last.support,existing?undefined:{date:v.day,value:v.low})
    assert.deepEqual(last.markers.map(x=>x.label),['分歧 11.25','破下沿','转强'])
    dispose()
    assert.equal(stopped,true)
  }
})
