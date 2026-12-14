// Run with Node's built-in test runner, without installing the host frontend.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sources = await Promise.all(['weekly_desk', 'phase', 'discovery'].map(
  name => readFile(new URL('./' + name + '.js', import.meta.url), 'utf8')
))
const code = sources.join('\n') + '\nexport {industries, weeks, reviewRows, weeklyLineMove, watchPhases, detail}'
const { industries, weeks, reviewRows, weeklyLineMove, watchPhases, detail } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

test('distance measures the actual move from the closing price, with no fictional line on missing data',()=>{
  assert.equal(weeklyLineMove(100,80),'下跌20.00% 到线')
  assert.equal(weeklyLineMove(100,120),'上涨20.00% 到线')
  assert.equal(weeklyLineMove(100,100.00000000001),'周收在线上')
  assert.equal(weeklyLineMove(100,99.999),'下跌不足 0.01% 到线')
  for (const x of [undefined,null,NaN,0,-1]){
    assert.equal(weeklyLineMove(x,100),'—')
    assert.equal(weeklyLineMove(100,x),'—')
  }
})

test('watchlist only joins completed quotes to the same date and adjustment, sending a date alone',async()=>{
  const day='2026-09-18', prior='2026-09-11'
  const rows=['A','B','C','D','E'].map(symbol=>({
    symbol,a:Array(36).fill({date:symbol==='D'?prior:day,c:41.52})
  }))
  const stock=(symbol,date,close)=>({symbol,phase_v1:{day:date,close,privateField:42}})
  const stocks=[stock('A',day,41.52),stock('B',prior,41.52),stock('C',day,40),stock('D',day,41.52),{symbol:'E'}]
  const calls=[]
  const result=await watchPhases(async(...args)=>{calls.push(args);return {day,stocks}},day,rows)
  assert.deepEqual(calls,[[day]])
  assert.deepEqual([...result.keys()],['A'])
  assert.equal(result.get('A').privateField,undefined)
  assert.equal((await watchPhases(async()=>({day,stocks}),prior,rows)).size,0)
  assert.equal((await watchPhases(undefined,day,rows)).size,0)
})

test('standalone review keeps the original restart rule and does not depend on the phase module',async()=>{
  const standalone=sources[0]+'\nexport {weeks,detail,watchPhases}'
  const single=await import('data:text/javascript;base64,'+Buffer.from(standalone).toString('base64'))
  const rows=Array.from({length:40},(_,i)=>({
    date:new Date(Date.UTC(2025,0,3+7*i)).toISOString().slice(0,10),
    close:i===38?90:i===39?112:100+i/4,volume:100
  }))
  const day=rows.at(-1).date,a=single.weeks(rows,day)
  const r={a,symbol:'A'}
  assert.equal(a.at(-1).state,'收复四周收盘高点')
  assert.equal(single.detail(r,true),detail(r,true))
  assert.doesNotMatch(single.detail(r,true),/再次突破|重回观察|wd-phase|watch-phase/)
  assert.equal((await single.watchPhases(()=>assert.fail('unexpected request'),day,[r])).size,0)
})

test('watchlist remains usable while public data loads, fails, arrives late or arrives after unmount',async()=>{
  const script=code+'\nlet document; export function openWatch(doc,ctx,tools){document=doc; return mount({append(){}},ctx,tools)}'
  const {openWatch}=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'))
  const nodes=new Map()
  function node(id) {
    if (!nodes.has(id)) nodes.set(id,{value:'',options:[],replaceChildren(){},classList:{toggle(){}}})
    return nodes.get(id)
  }
  const root={querySelector:node,getElementById:node}
  const doc={createElement:()=>({attachShadow:()=>root,remove(){}})}
  Object.defineProperty(node('panel'),'innerHTML',{
    set(text){this.markup=text;node('watch-phase').innerHTML=''}
  })
  const rows=Array.from({length:40},(_,i)=>({
    date:new Date(Date.UTC(2024,0,5+7*i)).toISOString().slice(0,10),close:10,volume:1
  }))
  const api={
    watchlistList:async()=>({symbols:[{symbol:'A',name:'样本'}]}),
    klineDailyBatch:async()=>({data:{A:rows}})
  }
  const queue=[]
  const getSnapshot=()=>new Promise((resolve,reject)=>queue.push({resolve,reject}))
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  const unmount=openWatch(doc,{api},{getSnapshot})
  await tick()
  assert.match(node('panel').markup,/样本/)
  assert.equal(node('watch-phase').innerHTML,'')
  const day=rows.at(-1).date
  const snapshot={day,stocks:[{symbol:'A',phase_v1:{day,close:10}}]}
  await node('refresh').onclick()
  queue[1].reject(new Error('offline'))
  queue[0].resolve(snapshot)
  await tick()
  assert.match(node('panel').markup,/样本/)
  assert.equal(node('watch-phase').innerHTML,'')
  await node('refresh').onclick()
  queue[2].resolve(snapshot)
  await tick()
  assert.match(node('watch-phase').innerHTML,/wd-phase-detail/)
  await node('refresh').onclick()
  unmount()
  queue[3].resolve(snapshot)
  await tick()
  assert.equal(node('watch-phase').innerHTML,'')
})

test('concentration uses all members, including missing prices, but never unclassified stocks', () => {
  const stocks = Array.from({length: 12}, (_, i) => ({
    l3_name: '样本', reclaim: i < 4, repeated: i === 3, r13: i === 0 ? 0 : null
  }))
  const [base] = industries({stocks}, 'l3_name', 'reclaim')
  assert.equal(base.ratio, .25)
  assert.equal(base.ret, 0)
  assert.equal(base.active, true)
  assert.equal(industries({stocks}, 'l3_name', 'reclaim', false, 4)[0].active, false)
  assert.equal(industries({stocks}, 'l3_name', 'reclaim', true, 4)[0].active, true)
  assert.equal(industries({stocks}, 'l2_name', 'reclaim')[0].active, false)
})

test('a midweek as-of date cannot reveal that week’s close', () => {
  const rows = ['2025-06-20','2025-06-26','2025-06-27'].map((date, i) => ({date, close: i+1, volume: 10}))
  assert.equal(weeks(rows, '2025-06-26').at(-1).c, 1)
  assert.equal(weeks(rows, '2025-06-27').at(-1).c, 3)
})

test('batch history preserves liquid names when a suspended name has older data', async () => {
  const day = i => new Date(Date.UTC(2023,0,2+i)).toISOString().slice(0,10)
  const bars = Array.from({length: 500}, (_, i) => ({date:day(i),close:i+1,volume:100}))
    .filter(row => ![0,6].includes(new Date(row.date).getUTCDay()))
  const end = day(470)
  const series = {A: bars, B: bars.filter(row => row.date < day(260) || row.date > day(420))}
  const api = { klineDailyBatch: async (names,n,_,{asOf}) => ({
    data: Object.fromEntries(names.map(key => [key,series[key].filter(row=>row.date<=asOf).slice(-n)]))
  })}
  const result = await reviewRows({api}, [{symbol:'B'}, {symbol:'A'}], end, new AbortController().signal)
  for (const r of result) assert.deepEqual(r.a, weeks(series[r.symbol], end))
})

test('week navigation uses the last complete Friday across a year boundary',async()=>{
  const {reviewFriday}=await import('data:text/javascript;base64,'+
    Buffer.from(code+'\nexport {reviewFriday}').toString('base64'))
  assert.equal(reviewFriday('2026-12-14'),'2026-12-11')
  assert.equal(reviewFriday('2026-12-11',-1),'2026-12-04')
  assert.equal(reviewFriday('2027-01-03',1),'2027-01-08')
  assert.equal(reviewFriday('2027-01-01',-1),'2026-12-25')
})

test('view switches keep the active snapshot, search and reset. Older requests cannot repaint it',async t=>{
  const {createRequire}=await import('node:module')
  const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{host.resolve('jsdom')}catch{return t.skip('DOM test needs the frontend dev dependencies')}
  const {JSDOM}=host('jsdom')
  const dom=new JSDOM('<main></main>')
  t.after(()=>dom.window.close())
  dom.window.HTMLElement.prototype.scrollIntoView=()=>{}
  const extra=await Promise.all(['hub','watch-research','swing','decisions','changes'].map(name=>
    readFile(new URL(name+'.js',import.meta.url),'utf8')))
  const entry=code+'\n'+extra.join('\n')+
    '\nlet document,Option; export function boot(doc,api){document=doc;Option=doc.defaultView.Option;return mountHub(doc.querySelector("main"),{api})}'
  const {boot}=await import('data:text/javascript;base64,'+Buffer.from(entry).toString('base64'))
  const doc=dom.window.document
  const waiting=[]
  const stop=boot(doc,{
    extensionRequest:(_,path)=>{
      if(path.startsWith('discover'))return new Promise(resolve=>waiting.push(resolve))
      throw Error('no industry events')
    },
    screenerStrategies:async()=>({presets:[]})
  })
  const hub=doc.querySelector('main').firstChild.shadowRoot
  const button=id=>hub.querySelector('[data-view="'+id+'"]')
  const view=hub.getElementById('discovery').firstChild.shadowRoot
  const get=id=>view.getElementById(id)
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  const day=get('when').value
  const snapshot={source:'申万',day,columns:['symbol','name','l3_name','trend'],
    rows:[['000001.SZ','样本','行业',true]],total:1,valid:1}
  get('prevWeek').click()
  const older=get('when').value
  assert.ok(older<day)
  waiting[1]({...snapshot,day:older})
  await tick()
  waiting[0](snapshot)
  await tick()
  assert.ok(get('status').textContent.includes(older))
  get('swing').querySelector('[data-sw-board]').click()
  assert.equal(get('board').hidden,false)
  assert.equal(get('swing').hidden,true)
  get('search').value='不存在'
  get('search').dispatchEvent(new dom.window.Event('input'))
  assert.match(get('names').textContent,/没有匹配/)
  button('events').click()
  assert.match(get('changes').textContent,/暂不可用/)
  button('board').click()
  assert.equal(get('search').value,'不存在')
  get('resetFilters').click()
  assert.match(get('names').textContent,/样本/)
  assert.equal(waiting.length,2)
  get('latest').click()
  assert.equal(get('when').value,day)
  stop()
  waiting[2](snapshot)
  await tick()
  assert.equal(doc.querySelector('main').childElementCount,0)
})
