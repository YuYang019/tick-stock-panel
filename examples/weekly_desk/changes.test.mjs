import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source = (await Promise.all(['weekly_desk','discovery','changes'].map(
  key=>readFile(new URL(key+'.js',import.meta.url),'utf8')
))).join('\n')+'\nexport {taskData,taskText,focusEvents,checkReport}'
const {taskData,taskText,focusEvents,checkReport}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const day='2025-07-04'
const stock={symbol:'001111.SZ',name:'示例',close:12,latest:{close:13,rps:93,qty:300},cost_price:55}
const event={id:'wd',industry:'行业',code:'123',route:'trend',day:'2025-06-27',age:1,then:{n:10},now:{n:10},above:1,ahead:1,
  stocks:[stock,{symbol:'002222.SZ',name:'另一家',close:15,missing:true}],added:[],lost:0,missing:1,account:'private'}
const report={day,events:[event],rule:'test',market:{day,above:0.33},index:null,revision:'abc',available_at:day+'T16:00:00+08:00'}
test('handoff explicitly selects public data and keeps group counts when focusing one company',()=>{
  const rows=taskData(report,event)
  const single=taskData(report,event,stock)
  assert.equal(rows.stocks.length,2)
  assert.equal(single.stocks.length,1)
  assert.equal(single.stocks[0].latest.rps,93)
  assert.equal(single.event.count,2)
  assert.doesNotMatch(JSON.stringify(single),/private|qty|cost_price|002222/)
  assert.match(taskText(single),/001111.SZ/)
  assert.match(taskText(single),/反证/)
  assert.match(taskText(single),/2025-07-04/)
})
test('avoid stale weeks and evidence later than the observation',()=>{
  assert.doesNotThrow(()=>checkReport(report,day))
  assert.throws(()=>checkReport(report,'2025-06-27'))
  assert.throws(()=>checkReport({...report,events:[{...event,day:'2025-07-11'}]},day))
  assert.throws(()=>checkReport({...report,events:[{...event,stocks:[{...stock,repaired:'2025-07-11'}]}]},day))
})
test('three directions means three industries, followed by remaining events on expansion',()=>{
  const list=['A','A','B','C','D'].map((code,i)=>({code,id:String(i)}))
  assert.deepEqual(focusEvents(list,false).map(x=>x.id),['0','2','3'])
  assert.deepEqual(focusEvents(list,true),list)
  assert.deepEqual(focusEvents([],false),[])
})
