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
