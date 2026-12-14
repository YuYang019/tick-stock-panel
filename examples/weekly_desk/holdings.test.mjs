// node --test examples/weekly_desk/holdings.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sources = await Promise.all(['weekly_desk', 'phase', 'holdings'].map(
  name => readFile(new URL('./' + name + '.js', import.meta.url), 'utf8')
))
const code = sources.join('\n') + [
  '\nclass Option {}',
  'function mountRiskReview(panel,ctx,fields) { return ctx.review(panel,fields) }',
  'export {holdingWeek,mountHoldings}'
].join('\n')
const { holdingWeek, mountHoldings } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

const quote = {
  symbol:'A',name:'甲',l1_name:'行业',raw_close:10,close:8,m5:9.2,m10:9,m30:8.5,
  prev_close:10,prev_m10:11,twice:true,danger:true,accelerated:false,return_watch:false
}
const labels = q => holdingWeek(q).tags.map(([, label]) => label)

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
async function mounted(stock=quote) {
  const nodes = new Map()
  function querySelector(key) {
    if (!nodes.has(key)) nodes.set(key, {value:'',options:[],add(){},replaceChildren(){}})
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
      paperAccounts:async()=>({accounts:[{id:'demo'}]}),
      paperOverview:async()=>({account_id:'demo',total:20000,cash:15000,
        holdings:[{symbol:'A',qty:400,market_value:5000,avg_cost:8,buy_date:'2025-01-03'}]}),
      lotsList:async()=>({lots})
    },
    review(panel,fields) {
      events.push(fields)
      return ()=>events.push('close '+fields.symbol)
    }
  }
  const el = {querySelector,replaceChildren(){}}
  const getSnapshot = async()=>({day:'2025-06-27',stocks:[stock,{...quote,symbol:'B',name:'乙',close:null}]})
  const unmount = mountHoldings(el,ctx,{getSnapshot})
  await new Promise(resolve=>setImmediate(resolve))
  const click = i => node('lines').onclick({target:buttons[i]})
  return {events,node,buttons,click,unmount}
}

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
