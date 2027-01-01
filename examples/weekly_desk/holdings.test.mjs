// node --test examples/weekly_desk/holdings.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sources = await Promise.all(['weekly_desk', 'phase', 'swing', 'holdings'].map(
  name => readFile(new URL('./' + name + '.js', import.meta.url), 'utf8')
))
const code = sources.join('\n') + [
  'function mountRiskReview(panel,ctx,fields) { return ctx.review(panel,fields) }',
  'export {holdingWeek,holdingBudget,mountHoldings}'
].join('\n')
const { holdingWeek, holdingBudget, mountHoldings } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

const quote = {
  symbol:'A',name:'甲',l1_name:'行业',raw_close:10,close:8,m5:9.2,m10:9,m30:8.5,
  prev_close:10,prev_m10:11,twice:true,danger:true,accelerated:false,return_watch:false
}
const labels = q => holdingWeek(q).tags.map(([, label]) => label)
const day='2025-06-27'
const market={day,state:'up',close:105,ma10:102,ma20:100,ma20_prev:98,return4:.03,volume_ratio:1}
const board={day,ready:true,market}
const budget=overrides=>holdingBudget({
  day,swing:board,count:1,cap:2,assets:80000,peak:100000,cash:40000,verified:true,...overrides
})

test('account limits and drawdown checks have exact boundaries and cannot be cleared by a stronger market',()=>{
  const base=budget()
  assert.equal(base.target,16000)
  assert.equal(base.free,1)
  assert.ok(base.review && !base.trial)
  assert.equal(budget({count:2}).review,false)
  assert.equal(budget({count:2,cap:3}).review,true)
  assert.equal(budget({count:3,cap:3}).review,false)
  assert.equal(budget({cap:99}).limit,2)
  assert.equal(budget({assets:70000.01}).review,true)
  assert.equal(budget({assets:70000}).review,false)
  assert.equal(budget({assets:60000.01}).lock,false)
  assert.equal(budget({assets:60000}).lock,true)
  assert.equal(budget({locked:true}).review,false)
  assert.equal(budget({locked:true,peak:null}).lock,true)
  for (const values of [{peak:null},{peak:70000},{assets:0},{cash:NaN},{cash:15000},{verified:false},{problem:'持仓待核'}]) {
    assert.equal(budget(values).review,false)
  }
})

test('missing or mismatched evidence, dry markets and non-empty transition portfolios cannot qualify',()=>{
  for (const swing of [null,{market},{...board,ready:false},{...board,day:'2025-06-20'}]) {
    assert.equal(budget({swing}).review,false)
  }
  for (const m of [undefined,null,{...market,day:'2025-06-20'},{...market,ma20_prev:null},{...market,return4:null},
    ...['dry','side','down','missing','future'].map(state=>({...market,state}))]) {
    const v=budget({swing:{...board,market:m}})
    assert.ok(!v.review && !v.trial)
  }
  const swing={...board,market:{...market,state:'transition'},reversal:['000811.SZ']}
  const empty=budget({swing,count:0})
  assert.ok(empty.trial && !empty.review)
  assert.equal(budget({swing,count:1}).trial,false)
  assert.equal(budget({swing,count:0,locked:true}).trial,false)
  assert.equal(budget({swing,count:0,verified:false}).trial,false)
  assert.equal(budget({swing:{...swing,ready:false},count:0}).trial,false)
  assert.equal(budget({swing:{...swing,day:'2025-06-20'},count:0}).trial,false)
  for (const reversal of [undefined,[],[''],[null]]) {
    assert.equal(budget({swing:{...swing,reversal},count:0}).trial,false)
  }
})

test('each weekly close is compared with its own average, equality ends a break', () => {
  assert.deepEqual(labels(quote), ['连续两周低于十周线','跌破三十周线','加速后转弱'])
  assert.deepEqual(labels({...quote,prev_m10:10,twice:false,danger:false,m30:8}), ['首次跌破十周线'])
  const recover = {...quote,close:9,twice:false,danger:false}
  assert.deepEqual(labels(recover), ['收回十周线'])
  const watch = {...recover,close:14,accelerated:true,return_watch:true}
  assert.deepEqual(labels(watch), ['收回十周线','本周加速','破位后收复 · 观察'])
  assert.equal(holdingWeek(watch).risk, false)
  assert.equal(holdingWeek({...watch,accelerated:false,danger:true}).risk, true)
})

test('observations never demote acceleration risk or create a new alert',()=>{
  const observed={...quote,close:10,m5:11,m24:12,twice:false,return_watch:true,retry:true}
  assert.deepEqual(labels(observed),['加速后转弱','收回十周线','破位后收复 · 观察'])
  assert.equal(holdingWeek(observed).risk,true)
  const recovery={...observed,danger:false,return_watch:false}
  assert.deepEqual(labels(recovery),['收回十周线','收复四周收盘高点'])
  assert.equal(holdingWeek(recovery).risk,false)
})

test('missing history and averages do not create false signals or hide observed risk', () => {
  const partial = {...quote,prev_close:null,m30:null,danger:false,twice:false}
  assert.deepEqual(labels(partial), ['低于十周线','周线依据不全'])
  assert.equal(holdingWeek(partial).risk, true)
  assert.equal(holdingWeek({...quote,twice:false}).complete, false)
  assert.deepEqual(labels({...quote,m10:null,danger:false}), ['跌破三十周线','周线依据不全'])
  assert.deepEqual(labels({...quote,close:null}), ['周线缺失'])
  assert.equal(holdingWeek().known, false)
})

test('an acceleration warning remains visible if the five-week evidence is missing', () => {
  assert.equal(holdingWeek(quote).complete,true)
  const incomplete=holdingWeek({...quote,m5:null})
  assert.equal(incomplete.risk,true)
  assert.equal(incomplete.complete,false)
  assert.equal(holdingWeek({...quote,m5:8}).complete,false)
})

// Only the controls touched by the view. No DOM package or real account.
async function mounted(stock=quote,options={}) {
  const nodes = new Map()
  function querySelector(key) {
    if (!nodes.has(key)) nodes.set(key, {value:'',querySelectorAll:()=>[],replaceChildren(){this.innerHTML=''}})
    return nodes.get(key)
  }
  const node = key => querySelector('[data-'+key+']')
  node('scope').value='all'
  const buttons = [0,1].map(i => ({
    dataset:{i},getAttribute:()=> 'wd-review-'+i,
    setAttribute(k,v){this[k]=v},
    closest(k){return k==='[data-risk-symbol]' ? this : null}
  }))
  const events = []
  const lots = [
    ['A',100,'2025-06-27'],['A',300,'2025-05-02'],['A',900,'2025-07-01'],['A',0,'2022-01-01'],
    ['B',200,'2025-02-30'],['B',100,'2025-06-17']
  ].map(([symbol,qty,buy_date])=>({symbol,qty,buy_date,cost_price:8}))
  const ctx = {
    api:{
      paperAccounts:async()=>events.push('unexpected paper account read'),
      paperOverview:async()=>events.push('unexpected paper holdings read'),
      lotsList:options.lotsList|| (async()=>({lots:options.lots??lots}))
    },
    review(panel,fields) {
      events.push(fields)
      return ()=>events.push('close '+fields.symbol)
    }
  }
  const el = {querySelector,replaceChildren(){}}
  const getSnapshot = async(...args)=>{
    assert.deepEqual(args,[])
    return {day,swing:options.swing,stocks:[stock,{...quote,symbol:'B',name:'乙',close:null}]}
  }
  const unmount = mountHoldings(el,ctx,{getSnapshot,holdingLocks:options.locks})
  await new Promise(resolve=>setImmediate(resolve))
  const click = i => node('lines').onclick({target:buttons[i]})
  return {events,node,buttons,click,unmount}
}

test('the current account layout never queries paper data or renders simulations',async()=>{
  const lots=[100,300].map(qty=>({symbol:'A',qty,buy_date:day,cost_price:8}))
  const {node,events,unmount}=await mounted(quote,{lots,swing:board})
  assert.deepEqual(events,[])
  assert.doesNotMatch(node('review').innerHTML,/压力|同跌|模拟盘|转弱持仓跌幅/)
  assert.match(node('lines').innerHTML,/400 股/)
  await node('reload').onclick()
  assert.deepEqual(events,[])
  unmount()
})

test('several risk flags and two lots count once, and opening another review cleans up the first', async () => {
  const {events,node,buttons,click,unmount} = await mounted()
  assert.deepEqual(events, [])
  assert.match(node('lines').innerHTML,/4,000\.00 元/)
  assert.match(node('lines').innerHTML, /周收 8\.00.*上周收盘 \/ 十周线 10\.00 \/ 11\.00/)
  assert.match(node('lines').innerHTML, /十周线 9.00（上涨12.50% 到线） · 二十四周线 —/)
  assert.doesNotMatch(node('lines').innerHTML,/wd-phase-summary/)
  assert.equal(node('lines').innerHTML.match(/data-risk-symbol="A"/g).length, 1)
  click(0)
  assert.deepEqual(events[0], {symbol:'A',name:'甲',buyDate:'2025-05-02',weekDay:'2025-06-27'})
  click(1)
  assert.equal(events[1], 'close A')
  assert.equal(buttons[0]['aria-expanded'], 'false')
  assert.equal(events[2].buyDate, '')
  click(1)
  assert.equal(events[3], 'close B')
  unmount()
  assert.equal(events.length, 4)
})

test('the public phase follows individual checks, never changes exposure or uses an unmatched date',async()=>{
  for (const day of ['2025-06-27','2025-07-04']){
    const phase_v1={day,close:8,c4:7,h4:9,above_c4:true,h4_state:'inside'}
    const {node,unmount}=await mounted({...quote,m24:6,phase_v1})
    const html=node('lines').innerHTML
    assert.match(html,/二十四周线 6\.00（下跌25.00% 到线）/)
    assert.equal(html.includes('wd-phase-summary'),day==='2025-06-27')
    if (day==='2025-06-27') assert.ok(html.indexOf('加速后转弱')<html.indexOf('wd-phase-summary'))
    assert.match(node('lines').innerHTML,/4,000\.00 元/)
    unmount()
  }
})

test('filter, refresh and unmount each release the active review', async () => {
  const {events,node,click,unmount} = await mounted()
  click(0)
  node('scope').value='unknown'
  node('scope').onchange()
  assert.doesNotMatch(node('lines').innerHTML, /data-risk-symbol="A"/)
  click(0)
  await node('reload').onclick()
  node('scope').value='all'
  node('scope').onchange()
  click(0)
  unmount()
  assert.deepEqual(events.filter(e=>typeof e==='string'), ['close A','close B','close A'])
})

test('position cards use raw ledger values and send only codes to the shell', async t => {
  const { createRequire } = await import('node:module')
  const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try {host.resolve('jsdom')} catch {t.skip('DOM test needs the frontend dev dependencies');return}
  const {JSDOM}=host('jsdom')
  const {window}=new JSDOM('<main></main>')
  t.after(()=>window.close())
  const el=window.document.querySelector('main')
  const symbol='600001.SH'
  const calls=[]
  const charts=[]
  const ctx={
    api:{
      lotsList:async()=>({lots:[{symbol,qty:100,cost_price:8,buy_date:day}]}),
      paperAccounts:async()=>calls.push(['unexpected paper read'])
    }
  }
  const unmount=mountHoldings(el,ctx,{
    inspect:(...args)=>calls.push(['chart',...args]),
    decide:(...args)=>calls.push(['decision',...args]),
    attachCharts:(node,rows)=>{
      charts.push({rows,code:node.querySelector('[data-plot]').dataset.plot})
      return ()=>charts.push('unmount')
    },
    getSnapshot:async()=>({day,swing:board,stocks:[{...quote,symbol,name:'甲<em>股'}]})
  })
  await new Promise(resolve=>setImmediate(resolve))
  const q=name=>el.querySelector('[data-'+name+']')
  assert.equal(q('book'),null)
  assert.equal(q('shock'),null)
  assert.equal(el.querySelector('em'),null)
  assert.match(q('lines').textContent,/甲<em>股/)
  assert.match(q('lines').textContent,/\+25\.0%/)
  assert.match(q('lines').textContent,/100 股/)
  assert.match(q('lines').textContent,/-11\.1%/)
  assert.match(q('lines').textContent,/1,000.00 元/)
  q('inspect').click()
  q('decide').click()
  assert.deepEqual(calls,[['chart',symbol],['decision',symbol]])
  const expected={rows:[{symbol}],code:symbol}
  assert.deepEqual(charts,[expected])
  q('scope').value='unknown'
  q('scope').onchange()
  assert.deepEqual(charts,[expected,'unmount'])
  q('scope').value='all'
  q('scope').onchange()
  unmount()
  assert.deepEqual(charts,[expected,'unmount',expected,'unmount'])
  assert.equal(el.textContent,'')
})

test('late refreshes cannot overwrite a new account view or paint after leaving',async()=>{
  let complete
  const lots=[{symbol:'A',qty:400,cost_price:8,buy_date:day}]
  const options={lotsList:()=>Promise.resolve({lots})}
  let read=options.lotsList
  const {node,unmount}=await mounted(quote,{lotsList:()=>read()})
  read=()=>new Promise(resolve=>{complete=resolve})
  const slow=node('reload').onclick()
  read=options.lotsList
  await node('reload').onclick()
  const previous=node('review').innerHTML
  complete({lots:[]})
  await slow
  assert.equal(node('review').innerHTML,previous)
  read=()=>new Promise(resolve=>{complete=resolve})
  const pending=node('reload').onclick()
  unmount()
  complete({lots:[]})
  await pending
  assert.equal(node('review').innerHTML,'')
})
