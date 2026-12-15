import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const modules = ['weekly_desk', 'phase', 'discovery', 'changes', 'hub', 'quality']
const source = await Promise.all(modules.map(name =>
  readFile(new URL('./' + name + '.js', import.meta.url), 'utf8')))
source.push('export {phaseFilter,decodeSnapshot,cycleReview,taskData}')
const {phaseFilter, decodeSnapshot, cycleReview, taskData} = await import(
  'data:text/javascript;base64,' + Buffer.from(source.join('\n')).toString('base64'))

const day = '2026-09-18', previous = '2026-09-11'
const ranks = {
  return_watch: {rank_n:367, sigma_percentile:.7357, high_vol:false},
  retry: {rank_n:432, sigma_percentile:.7569, high_vol:true}
}
const table = {day, columns:['symbol'], rows:[['A'],['B'],['C']]}
const phase_v1 = {columns:['symbol','day','ranks','run','prior_runup'],
  rows:[['A',day,ranks,true,2.5018],['C',day,ranks,true,1],['C',previous,ranks,true,1]]}

test('2.3 stock order survives partial, mismatched or absent evidence',()=>{
  const legacy=decodeSnapshot(table,day)
  const {stocks}=decodeSnapshot({...table,phase_v1},day)
  assert.deepEqual(stocks.slice(1),legacy.stocks.slice(1))
  assert.deepEqual(decodeSnapshot({...table,phase_v1:{...phase_v1,rows:[]}},day),legacy)
  assert.throws(()=>decodeSnapshot(table,previous),/晚于/)
  assert.deepEqual(phaseFilter(stocks,day,'return_watch',false,true),stocks)
  assert.deepEqual(phaseFilter(stocks,day,'retry',false,true),stocks.slice(1))
  assert.deepEqual(phaseFilter(stocks,day,'pull',true,false),stocks.slice(1))
  assert.equal(stocks.length,3)
})

test('event exports use independent dates and only the selected route',()=>{
  const row={symbol:'A',phase_v1:{day:previous,ranks,qty:200},
    latest:{phase_v1:{day,ranks,cost_price:21}}}
  const event={day:previous,route:'return_watch',stocks:[row],added:[]}
  const data={market:{day},day,events:[event]}
  const result=taskData(data,event,row).stocks[0]
  assert.equal(result.phase_v1.day,previous)
  assert.equal(result.latest.phase_v1.rank_n,367)
  assert.doesNotMatch(JSON.stringify(result),/qty|cost_price|retry/)
  row.phase_v1.day=day
  assert.equal(taskData(data,event,row).stocks[0].phase_v1,undefined)
})

test('cycle comparison shows mature groups only and keeps path coverage explicit',()=>{
  const group={n:4,valid:3,median:-.18,downs:1,paths:2,winners:1}
  const c={day:previous,all:group,kept:group,high:group,unknown:2}
  assert.match(cycleReview(c,day),/曾跌 ≥20% 1 \/ 2/)
  assert.equal(cycleReview(c,previous),'')
  assert.equal(cycleReview(null,day),'')
  assert.equal(cycleReview({...c,unknown:'<img>'},day),'')
})
