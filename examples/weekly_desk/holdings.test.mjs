// node --test examples/weekly_desk/holdings.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sources = await Promise.all(['weekly_desk', 'phase', 'swing', 'holdings'].map(
  name => readFile(new URL('./' + name + '.js', import.meta.url), 'utf8')
))
const code = sources.join('\n') + [
  '\nclass Option {}',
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

test('observations never demote acceleration risk or create a new pressure-test trigger',()=>{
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
    if (!nodes.has(key)) nodes.set(key, {value:'',options:[],add(){},replaceChildren(){}})
    return nodes.get(key)
  }
  const node = key => querySelector('[data-'+key+']')
  node('scope').value='all'
  const bars = [5,10,20].map(n=>({dataset:{scenario:String(n)},classList:{toggle(_,on){if(on)node('review').highlight=n}}}))
  node('review').querySelectorAll=key=>key==='[data-scenario]'?bars:[]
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
      paperAccounts:async()=>({accounts:[{id:'demo'}]}),
      paperOverview:options.paperOverview|| (async()=>({account_id:'demo',total:20000,cash:15000,
        holdings:[{symbol:'A',qty:400,market_value:5000,avg_cost:8,buy_date:'2025-01-03'}]})),
      lotsList:async()=>({lots:options.lots??lots})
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

function confirmBudget(node,assets,peak) {
  if (assets!=null) node('budget-assets').value=String(assets)
  node('budget-peak').value=String(peak)
  node('budget-peak').oninput()
  node('budget-verified').checked=true
  node('budget-verified').onchange()
  return node('budget-status').innerHTML
}

test('budget is separate from open reviews and stress tests; lots of one stock use just one slot',async()=>{
  const lots=[100,300].map(qty=>({symbol:'A',qty,buy_date:day,cost_price:8}))
  const {node,click,events,unmount}=await mounted(quote,{lots,swing:board})
  assert.match(node('budget-status').innerHTML,/暂停开仓和加仓/)
  assert.equal(node('review').highlight,10)
  assert.match(node('review').innerHTML,/跌 20%/)
  const impact=node('impact').textContent
  click(0)
  const html=confirmBudget(node,16000,20000)
  assert.match(html,/仅复核趋势候选/)
  assert.match(html,/1 \/ 2 只/)
  assert.match(html,/3,200.00/)
  assert.match(html,/甲 25\.0%（\+5\.0 个百分点）/)
  node('budget-limit').value='3'
  node('budget-limit').onchange()
  assert.match(node('budget-status').innerHTML,/空位 2 只/)
  node('budget-assets').oninput()
  assert.match(node('budget-status').innerHTML,/暂停开仓和加仓/)
  assert.equal(node('impact').textContent,impact)
  assert.equal(events.length,1)
  unmount()
  assert.equal(events[1],'close A')
})

test('a 40% lock survives editing, refresh, and remount on the same page but cannot cross account boundaries',async()=>{
  const locks=new Set()
  const options={locks,lots:[],swing:board,paperOverview:async()=>({
    initialized:true,account_id:'demo',status:'active',estimating:false,cash:20000,total:20000,holdings:[]
  })}
  const {node,unmount}=await mounted(quote,options)
  assert.match(confirmBudget(node,14000,20000),/达到 30%/)
  assert.equal(locks.size,0)
  assert.match(confirmBudget(node,12000,20000),/风险锁定/)
  assert.match(confirmBudget(node,20000,20000),/风险锁定/)
  assert.deepEqual([...locks],['lots'])
  await node('reload').onclick()
  assert.equal(node('budget-assets').value,'')
  assert.match(node('budget-status').innerHTML,/风险锁定/)
  node('book').value='demo'
  await node('book').onchange()
  assert.equal(node('budget-peak').value,'')
  assert.match(confirmBudget(node,null,20000),/仅复核趋势候选/)
  unmount()
  const again=await mounted(quote,options)
  assert.match(again.node('budget-status').innerHTML,/风险锁定/)
  again.unmount()
})

test('transition only displays a 10% simulation with a verified empty account and confirmed reversal',async()=>{
  const swing={...board,market:{...market,state:'transition'},reversal:['000811.SZ']}
  const {node,unmount}=await mounted(quote,{lots:[],swing})
  assert.doesNotMatch(node('budget-status').innerHTML,/10%/)
  assert.match(confirmBudget(node,10000,11000),/仅模拟 1 只，10% 参考金额 1,000.00 元/)
  unmount()
  const partial=await mounted(quote,{lots:[{symbol:'A',qty:1,buy_date:'2025-07-01'}],swing})
  assert.doesNotMatch(confirmBudget(partial.node,10000,11000),/10%/)
  partial.unmount()
})

test('paper balances must reconcile to same-week unadjusted prices, with no live or frozen account pass',async()=>{
  const paper={initialized:true,account_id:'demo',status:'active',estimating:false,total:20000,cash:16000,
    holdings:[{symbol:'A',qty:400,market_value:4000,avg_cost:8}]}
  for(const extra of [{},{estimating:true},{status:'frozen'},{cash:16001},
    {total:21000,holdings:[{symbol:'A',qty:400,market_value:5000,avg_cost:8}]}]){
    const {node,unmount}=await mounted(quote,{swing:board,paperOverview:async()=>({...paper,...extra})})
    node('book').value='demo'
    await node('book').onchange()
    const html=confirmBudget(node,null,22000)
    assert.equal(html.includes('仅复核趋势候选'),Object.keys(extra).length===0)
    assert.match(node('lines').innerHTML,/data-risk-symbol="A"/)
    unmount()
  }
})

test('several risk flags and two lots count once, and opening another review cleans up the first', async () => {
  const {events,node,buttons,click,unmount} = await mounted()
  assert.deepEqual(events, [])
  assert.match(node('impact').textContent, /400\.00 元/)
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
    assert.match(node('impact').textContent,/400\.00 元/)
    unmount()
  }
})

test('filter, refresh, switch and unmount release the active review, paper never sends a purchase date', async () => {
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
  node('book').value='demo'
  await node('book').onchange()
  assert.match(node('impact').textContent, /500\.00 元.*2\.5%/)
  click(0)
  assert.deepEqual(events.at(-1), {symbol:'A',name:'甲',buyDate:'',weekDay:'2025-06-27'})
  unmount()
  assert.deepEqual(events.filter(e=>typeof e==='string'), ['close A','close B','close A','close A'])
})

test('position cards use raw ledger values, rebase weights without reloading and send only codes to the shell', async t => {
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
      paperAccounts:async()=>({accounts:[{id:'demo',name:'纸面账户'}]})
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
  assert.equal(q('book').options[1].value,'demo')
  assert.match(q('book').options[1].textContent,/纸面账户/)
  assert.equal(el.querySelector('em'),null)
  assert.match(q('lines').textContent,/甲<em>股/)
  assert.match(q('lines').textContent,/\+25\.0%/)
  assert.match(q('lines').textContent,/100 股/)
  assert.equal(q('position-weight').textContent,'—')
  assert.match(q('lines').textContent,/-11\.1%/)
  const status=confirmBudget(q,5000,6250)
  assert.match(status,/回撤/)
  assert.match(status,/20\.00%/)
  assert.equal(q('position-weight').textContent,'20.0%')
  assert.match(q('budget-status').textContent,/4,000\.00/)
  q('budget-assets').value='10000'
  q('budget-assets').oninput()
  assert.equal(q('budget-verified').checked,false)
  assert.equal(q('position-weight').textContent,'10.0%')
  q('budget-assets').value='999'
  q('budget-assets').oninput()
  assert.equal(q('position-weight').textContent,'—')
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

test('an earlier account request cannot repaint a switched or disposed view',async()=>{
  let complete
  const {node,unmount}=await mounted(quote,{lots:[],paperOverview:()=>new Promise(resolve=>{complete=resolve})})
  node('book').value='demo'
  const slow=node('book').onchange()
  node('book').value=''
  await node('book').onchange()
  const previous=node('review').innerHTML
  complete({account_id:'demo',holdings:[]})
  await slow
  assert.equal(node('review').innerHTML,previous)
  node('book').value='demo'
  const pending=node('book').onchange()
  unmount()
  complete({account_id:'demo',holdings:[]})
  await pending
  assert.equal(node('review').innerHTML,previous)
})
