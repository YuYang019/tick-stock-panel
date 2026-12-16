import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {webcrypto} from 'node:crypto'
const source=(await Promise.all(['narrative.js','deep_research.js'].map(f=>readFile(new URL(f,import.meta.url),'utf8')))).join('\n')
const {drStore,drFinding,drTriggers,drDiff}=Function('swingCode',source+';return {drStore,drFinding,drTriggers,drDiff}')(x=>/^\d{6}\.SH$/.test(x))
const symbol='600001.SH'
const task={symbols:[symbol],day:'2025-07-04',cutoff:'2025-07-04T15:00:00+08:00',task_id:'t',
  subjects:[{symbol,close:34,ma10:30,industry:'演示',industry_total:10,industry_above:7}]}
const reply=()=>({schema:'weekly.finding.v1',task_id:'t',as_of:task.day,conclusion:'仅供测试',
  findings:[{symbol,priority:'继续跟踪',thesis:'利润有待兑现',fact:'收入披露',counter:'存货偏高',invalidate:'回款恶化',
    next_check:'检查现金流',review_on:'2025-07-25',price_below:30,sources:[{published_at:'2025-07-04T07:00:00Z',title:'公开资料',url:'https://example.org/report'}]}]})
test('clocks, task, explicit sources, point-in-time and exact peer coverage',()=>{
  assert.equal(drFinding(reply(),task).findings[0].symbol,symbol)
  for(const change of [
    x=>x.task_id='unknown',x=>x.as_of='2026-01-01',x=>x.findings[0].symbol='600002.SH',
    x=>x.findings[0].sources[0].published_at='2025-07-04T15:00:01+08:00',
    x=>x.findings[0].sources[0].published_at='2025-07-04',
    x=>x.findings[0].sources[0].url='javascript:alert(1)',x=>x.findings[0].sources=[],
    x=>x.findings[0].price_above=25,x=>x.findings[0].review_on='2025-02-30'
  ]){
    const x=reply();change(x);assert.throws(()=>drFinding(x,task))
  }
  assert.throws(()=>drFinding(reply(),{...task,symbols:[symbol,'600002.SH']}))
})
test('retains both versions, restores after deletion and never imports unknown private fields',()=>{
  let memory=null
  const win={crypto:webcrypto,localStorage:{getItem:()=>memory,setItem:(_,v)=>{memory=v}}}
  const store=drStore(win)
  const first=reply();first.cash=11000
  store.save(task,first)
  assert(!memory.includes('cash'))
  assert.throws(()=>store.save(task,first))
  const later=reply();later.findings[0].priority='暂缓'
  store.save(task,later)
  const reader=drStore(win)
  assert.equal(reader.history(symbol,'2025-06-20').length,0)
  const records=reader.history(symbol,task.day)
  assert.equal(records.length,2)
  assert.match(drDiff(records[0].result.findings[0],records[1].result.findings[0]),/优先级/)
  reader.forget(records[0].id)
  assert.equal(reader.history(symbol,task.day)[0].result.findings[0].priority,'继续跟踪')
  win.localStorage.setItem=()=>{throw Error('quota')}
  assert.throws(()=>reader.clear())
  assert.equal(reader.history(symbol,task.day).length,1)
})
test('dated checkpoints, reports, industry breadth, price and manual news only trigger after their date',()=>{
  const store={state:{news:[{symbol,day:'2025-07-17',note:'测试新公告'}]}}
  const record={task,result:reply()}
  const s={day:'2025-07-25',stocks:{[symbol]:{close:29,m10:32,l3_name:'演示'}},insights:{rows:{[symbol]:{peers:10,above:3}}},drCalendar:{reports:{[symbol]:'2025-07-15'}}}
  const alerts=drTriggers(store,record,s,symbol)
  assert.equal(alerts.length,6)
  assert.deepEqual(drTriggers(store,record,{...s,day:task.day},symbol),[])
  assert(!drTriggers(store,record,{...s,day:'2025-07-15'},symbol).some(x=>x.includes('财报')||x.includes('公告')))
})

test('server tracking respects opt-in, remains out of browser storage and ignores backfilled trade rationales',()=>{
  let raw
  const store=drStore({crypto:webcrypto,localStorage:{getItem:()=>null,setItem:(_,s)=>{raw=s}}})
  const report={id:'a'.repeat(64),task,result:reply(),server:true,watch:[symbol],when:'2025-07-10T17:00:00Z'}
  store.sync([report])
  assert.deepEqual(store.following(task.day),[symbol])
  store.note(symbol,task.day,'独立备注')
  assert(!raw.includes('利润有待兑现'))
  const later={...report,id:'b'.repeat(64),watch:[],when:'2025-07-11T06:00:00Z'}
  store.sync([later,report])
  assert.deepEqual(store.following(task.day),[])
  const review=Function('weeklyUI','esc',source+';return drTradeReview')({btn:()=>''},x=>x)
  assert.equal(review(store,[{symbol,day:'2025-07-11'}],'2025-07-18'),'')
  assert.match(review(store,[{symbol,day:'2025-07-14'}],'2025-07-18'),/利润有待兑现/)
  store.removed(later.id)
  assert.deepEqual(store.following(task.day),[symbol])
  store.clear()
  assert.equal(store.history(symbol,task.day).length,1)
})

test('narrative phases require dated sources and public copy never includes a private theory',()=>{
  const {nrFinding,nrSpread,drPrompt}=Function('weeklyUI',source+';return {nrFinding,nrSpread,drPrompt}')({pct:String,num:String})
  const data={phase:'钝化',story:'本机判断',previous:'高预期',change:'落空',leadership:'稀缺',substitute:'同业',priced_in:'未知',alternative:'市场走弱',catalyst:'订单',source_no:1}
  assert.throws(()=>nrFinding(data,[]))
  const v=reply()
  v.findings[0].narrative=data
  assert.deepEqual(drFinding(v,task).findings[0].narrative,{...data,routes:[]})
  assert.throws(()=>nrFinding({...data,phase:'押注'},[{}]))
  assert.equal(nrSpread({gain:.4,spread:null}),'同行不足')
  const prompt=drPrompt({...task,subjects:[{...task.subjects[0],concepts:[],methods:[],support:[],counter:[],restrictions:[],narrative:data}],questions:[],instructions:[],narrative_questions:['比较不同预期']})
  assert.match(prompt,/比较不同预期/)
  assert.doesNotMatch(prompt,/本机判断|source_no/)
})
