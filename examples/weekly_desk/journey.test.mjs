import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const js=await readFile(new URL('journey.js',import.meta.url),'utf8')
const {check,facts,strip}=Function('swingValidDay','esc','weeklyUI',js+';return {check:journeyCheck,facts:journeyFacts,strip:journeyStrip}')(
  d=>/^\d{4}-\d\d-\d\d$/.test(d),String,{num:String,pct:String,ret:String,ratio:(a,b)=>a/b-1})
const day='2023-06-02',symbol='300502.SZ',s={day,insights:{source_id:'frozen'}}
const first={day:'2023-05-31',close:30,state:'收复前高',events:[{day:'2023-05-31',kind:'back'}]}
const x={days:[first,{day,close:32,events:[]}],meta:{day,source_id:'frozen'},symbol,
  weeks:{'2023-05-26':{ma10:22},[day]:{ma10:99}}}
test('refuses a stale selection, a revised close and a later marker',()=>{
  assert.equal(check(x,s,symbol,day,32),x)
  assert.throws(()=>check(x,s,'600000.SH',day,32))
  assert.throws(()=>check(x,s,symbol,day,33))
  assert.throws(()=>check({...x,meta:{day,source_id:'later'}},s,symbol,day,32))
  assert.throws(()=>check({...x,days:[{...first,events:[{day,kind:'deep'}]},x.days[1]]},s,symbol,day,32))
})
test('midweek replay uses the last complete week and only known nodes',()=>{
  const html=facts(x,first,symbol)
  assert.match(html,/2023-05-26/)
  assert.doesNotMatch(html,/2023-06-02/)
  assert.match(strip(x,first),/再度收复/)
  assert.doesNotMatch(strip(x,first),/深度回撤/)
})
test('narrow charts keep weekly labels, while the strip keeps every node',()=>{
  const combine=Function(js+';return journeyOverlay')()
  const weekly=[{date:'2023-05-26',label:'突破'}]
  const daily=[{date:'2023-05-31',label:'再度收复'},{date:'2023-05-01',label:'首次回撤'}]
  assert.deepEqual(combine(weekly,daily,360),weekly)
  assert.equal(combine(weekly,daily,900).at(-1).label,'回撤')
  assert.equal(daily.length,2)
})
