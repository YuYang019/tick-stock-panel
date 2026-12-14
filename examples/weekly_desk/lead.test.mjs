import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const source=(await Promise.all(['weekly_desk','changes','lead'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {leadList,leadTask,leadText}=await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {leadList,leadTask,leadText}').toString('base64'))
const item={name:'甲股',industry:'测试',symbol:'000001.SZ',code:'A',route:'both',rs_change:.03,low1_day:'2026-09-01',low2_day:'2026-11-06',qty:42,account:'private'}
const day='2026-12-11'
const board={day,items:[item,{route:'rotation'},{route:'divergence'},{route:'both'}],strength:[],stocks:{day,items:[item],rule:'stock-lead-1'}}
test('screen pools overlap by design and the public list is capped',()=>{
  assert.equal(leadList(board,'both').length,2)
  assert.equal(leadList(board,'rotation').length,3)
  assert.equal(leadList(board,'divergence').length,3)
  assert.equal(leadList(board,'stocks').length,1)
  assert.equal(leadList(board,'strength').length,0)
})
test('lead exports whitelist the observation and reject future lows or mixed snapshots',()=>{
  const report={day,lead:board,revision:'abc'}
  const t=leadTask(report,item,'stocks')
  assert.doesNotMatch(JSON.stringify(t),/qty|private|account/)
  assert.match(leadText(t),/中证全指/)
  assert.match(leadText(t),/反证/)
  assert.throws(()=>leadTask(report,{...item,low2_day:day},'stocks'))
  assert.throws(()=>leadTask({...report,day:'2026-11-27'},item,'both'))
})
