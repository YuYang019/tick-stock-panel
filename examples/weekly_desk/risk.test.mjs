import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source=await readFile(new URL('./risk.js',import.meta.url),'utf8')
const {riskWindow}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {riskWindow}').toString('base64'))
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

const {lineReview}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {lineReview}').toString('base64'))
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
