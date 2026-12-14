import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const sources=await Promise.all(['weekly_desk','phase','risk'].map(
  name=>readFile(new URL('./'+name+'.js',import.meta.url),'utf8')
))
const source=sources.join('\n')+'\nexport {riskWindow,lineReview,lineCard,mountRiskReview}'
const {riskWindow,lineReview,lineCard,mountRiskReview}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const sessions=Array.from({length:40},(_,i)=>new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10))
const history=()=>({sessions, missing:[], weeks:sessions.map((day,i)=>({
  day, confirmed:i===35, below:i===34||i===35, setup:i===37,
  guard:i===29?{trigger:sessions[33]}:null
}))})

test('prior completed-week acceleration arms only the adjacent entry',()=>{
  const h=history()
  const r=riskWindow(h,sessions[30])
  assert.ok(r.hit)
  assert.equal(r.setup.day,sessions[37])
  assert.equal(r.confirmation.day,sessions[35])
  assert.equal(riskWindow(h,sessions[31]).hot,undefined)
  assert.equal(riskWindow(h,sessions[36]).setup,undefined)
})
test('weekly confirmation has priority, gaps cannot certify coverage',()=>{
  const h=history()
  h.weeks[29].guard.trigger=sessions[35]
  h.missing=[sessions[31]]
  const r=riskWindow(h,sessions[30])
  assert.ok(!r.hit && r.warm)
  assert.ok(riskWindow(h,sessions[31]).error)
})

test('a loss, the very next weekly close and the latest status have separate clocks',()=>{
  const bars=[10,9,8,11,9,10].map((close,i)=>({day:sessions[i],close,ma10:10,ma24:9}))
  assert.equal(lineReview(bars.slice(0,2),'ma10').outcome,'pending')
  const r=lineReview(bars,'ma10')
  assert.equal(r.first.day,sessions[1])
  assert.equal(r.outcome,'twice')
  assert.equal(r.current,'back')
  assert.equal(r.next.day,sessions[2])
  assert.equal(lineReview(bars,'ma24').outcome,'back')
  assert.equal(lineReview(bars.slice(4),'ma10').outcome,'back')
  assert.equal(lineReview([{close:10-1e-14,ma10:10}],'ma10').outcome,'none')
})
test('unknown next close does not certify a recovery and weeks before the anchor cannot confirm a breach',()=>{
  const t=[9,null,11].map((close,i)=>({day:sessions[i],close,ma10:10}))
  assert.equal(lineReview(t,'ma10').outcome,'unknown')
  assert.equal(lineReview(t.slice(0,2),'ma10').current,'unknown')
  assert.equal(lineReview([],'ma10').current,'unknown')
  assert.equal(riskWindow(history(),sessions[35]).confirmation,undefined)
})

test('first loss and next week retain their actual evidence even if the latest quote recovers',()=>{
  const bars=[8,9,12].map((close,i)=>({day:sessions[i],close,ma10:10,ma24:9}))
  const card=key=>lineCard(lineReview(bars,key),key)
  assert.match(card('ma10'),/已收回.*下跌16\.67% 到线/)
  assert.match(card('ma10'),/首次失守 2025-01-01 · 周收 8\.00 \/ 线 10\.00/)
  assert.match(card('ma10'),/次周仍在线下 2025-01-02 · 周收 9\.00 \/ 线 10\.00/)
  assert.match(card('ma24'),/次周收回 2025-01-02 · 周收 9\.00 \/ 线 9\.00/)
  bars[2].ma24=null
  assert.match(card('ma24'),/数据不足.*—/)
  assert.doesNotMatch(card('ma24'),/到线/)
})

test('changing the local lot window does not send dates or clear, move or backdate public evidence',async()=>{
  const h=history()
  Object.assign(h,{symbol:'000811.SZ',week:sessions.at(-1),last:sessions.at(-1),verified:true})
  h.weeks=h.weeks.map(b=>({...b,close:b.below?8:12,ma10:10,ma24:9}))
  for(const day of [h.week,sessions.at(-2),null]){
    h.phase_v1=day?{day,close:12,c4:11,h4:14,above_c4:true,h4_state:'inside'}:null
    const calls=[],input={value:sessions[30]},body={}
    const el={querySelector:k=>k==='[data-risk-date]'?input:body,replaceChildren(){}}
    const ctx={api:{extensionRequest:async(...args)=>{calls.push(args);return h}}}
    const dispose=mountRiskReview(el,ctx,{symbol:h.symbol,name:'样本',buyDate:input.value,weekDay:h.week})
    await new Promise(resolve=>setImmediate(resolve))
    assert.match(body.innerHTML,/曾连续两周破十周线/)
    assert.match(body.innerHTML,/破位后收复 · 观察/)
    assert.match(body.innerHTML,/按最早登记批次复核/)
    const markup=el.innerHTML
    assert.equal(markup.includes('阶段证据与复核'),day===h.week)
    if (day===h.week) assert.ok(markup.indexOf('data-risk-body')<markup.indexOf('wd-phase-summary'))
    input.value=sessions[36]
    input.onchange()
    assert.doesNotMatch(body.innerHTML,/曾连续两周破十周线|破位后收复 · 观察/)
    assert.equal(el.innerHTML,markup)
    assert.deepEqual(calls,[['research.weekly-desk','risk?symbol=000811.SZ',{timeoutMs:60000}]])
    dispose()
  }
})
