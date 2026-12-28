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

test('a later repair may not leak through a round into an earlier frame',()=>{
  const earlier={...first,rounds:[{dip:first.day,back:day}]}
  assert.throws(()=>check({...x,days:[earlier,x.days[1]]},s,symbol,day,32))
})
test('distinguishes the move back to the peak from the decline since the peak',()=>{
  const review=Function('weeklyUI','esc',js+';return journeyReview')({
    num:v=>v.toFixed(2),pct:v=>(100*v).toFixed(2)+'%',ret:v=>(100*v).toFixed(2)+'%',ratio:(a,b)=>a/b-1,
  },String)
  const r={...first,state:'深度回撤',priority:true,close:80,gain:0.6,draw:-0.2,
    events:[{day:'2023-03-01',price:50}],rounds:[{number:2,high:100,deep:first.day}]}
  const text=review(r,{ma10:70})
  for(const expected of ['优先复核','60.00%','25.00%','-20.00%','-12.50%'])assert.ok(text.includes(expected))
  assert.doesNotMatch(review({...r,priority:false},{ma10:70}),/jrEvidence/)
})
test('batch cutoff follows covered quotes, never an unrelated tape or mixed dates',()=>{
  const quotes=Function('wdTracking',js+';return journeyQuotes')((t,s,k)=>t?.rows?.[k])
  const snap={day,stocks:{A:{close:12},B:{close:15}}}
  const ui={tape:{tracking:{day:'2023-06-30'},rows:{}}}
  assert.deepEqual(quotes(snap,ui,['A','B'],false),{day,prices:[12,15]})
  ui.tape.rows.A={day:'2023-06-05',close:14}
  assert.deepEqual(quotes(snap,ui,['A','B'],false),{day:'2023-06-05',prices:[14,null]})
  assert.deepEqual(quotes(snap,ui,['A','B'],true),{day,prices:[12,15]})
})

test('40 日前低按确认日点亮，切股、版本不符和提前失守都不标注',()=>{
  const {merge,chart}=Function('swingValidDay',js+';return {merge:journeyRepairs,chart:journeyRepairChart}')(d=>/^\d{4}-\d\d-\d\d$/.test(d))
  const f={day,origin:'2023-05-15',week:'2023-05-26',market:.015,low:27,level:28,buffer:.3,close:32,lost:null}
  const data={...x,days:x.days.map(d=>({...d}))}
  const reply={meta:x.meta,symbol,through:day,repairs:{[day]:f,[first.day]:f}}
  merge({...reply,symbol:'000837.SZ'},data)
  merge({...reply,meta:{...x.meta,source_id:'changed'}},data)
  merge({...reply,repairs:{[day]:{...f,lost:'2023-06-05'}}},data)
  assert.ok(!data.days[1].repair)
  merge(reply,data)
  assert.ok(!data.days[0].repair)
  assert.deepEqual(chart(data.days[1].repair).support,{date:day,value:28})
  assert.deepEqual(chart(f).markers.map(x=>x.label),['前低','跌破收回'])
  assert.equal(chart({...f,lost:'2023-06-05'}).markers.at(-1).label,'失守')
})

test('跨名单的前低收回与再次失守分开列出，拒绝错误版本和未来标记',()=>{
  const group=Function('swingCode','swingValidDay',js+';return repairGroups')(
    k=>/^\d{6}\.SZ$/.test(k),d=>/^\d{4}-\d\d-\d\d$/.test(d))
  const state={...s,shortlist:{revision:'week3'},stocks:{'000837.SZ':{name:'甲',close:9},'001217.SZ':{name:'乙',close:11}}}
  const item=(close,lost)=>({close,repairs:{[day]:{week:'2023-05-26',day:'2023-05-31',lost}}})
  const reply={meta:x.meta,through:day,revision:'week3',items:{'000837.SZ':item(9,day),'001217.SZ':item(11,null)}}
  assert.deepEqual(group(reply,state,day).map(rows=>rows.map(r=>[r.name,r.at])),[[['乙','2023-05-31']],[['甲',day]]])
  assert.throws(()=>group({...reply,revision:'other'},state,day))
  assert.throws(()=>group({...reply,through:'2023-06-01'},state,day))
  assert.throws(()=>group({...reply,items:{'000837.SZ':item(9,'2023-06-05')}},state,day))
  assert.throws(()=>group({...reply,items:{'000837.SZ':item(10,null)}},state,day))
})

test('周中研究数据未到时不缓存缺失结果，重试恢复真实标记', async()=>{
  const summary=Function('friday',js+';return journeySummary')(x=>x)
  let calls=0
  const flags={[symbol]:{close:10,priority:true}}
  const ctx={api:{extensionRequest:async()=>++calls===1
    ?{unavailable:true,reason:'archive_pending'}
    :{meta:{day,source_id:'frozen'},through:'2023-06-05',flags}}}
  const read=()=>summary(ctx,s,'2023-06-05',[symbol])
  assert.equal(await read(),null)
  assert.deepEqual(await read(),flags)
  assert.deepEqual(await read(),flags)
  assert.equal(calls,2)
})

test('本轮起点与首次深回撤独立，回放不能提前标记收复',()=>{
 const {phase}=Function('swingValidDay','esc','weeklyUI',js+';return {phase:journeyPhase}')(
  d=>/^\d{4}-\d\d-\d\d$/.test(d),String,{num:String,pct:String})
 const item={low_day:'2023-01-01',low:10,start:'2023-02-01',entry:13,peak:22,peak_day:'2023-04-12',double:'2023-03-04',day,
   first_deep:{deep:'2023-05-06',high:21,high_day:'2023-04-10',back:'2023-05-26',lost:day},state:'再次失守'}
 assert.equal(phase(item,'2023-06-01',17),'')
 const html=phase(item,day,17)
 assert.match(html,/120 日低点 10/)
 const detail=phase(item,day,17,false,true)
 assert.match(detail,/本轮起点与首次深回撤/)
 assert.doesNotMatch(detail,/启动以来/)
 assert.match(html,/收复后再次失守/)
 assert.match(html,/前高 21/)
  assert.ok(html.indexOf("2023-04-12")<html.indexOf("2023-05-06"))
  assert.ok(html.indexOf("2023-05-26")<html.indexOf("收复后再次失守"))
 assert.equal(phase({...item,first_deep:{...item.first_deep,lost:'2023-07-08'}},day,17),'')
})

test('快速翻页略过已离开的页面，第一批核对失败不阻塞新一页',async()=>{
  const schedule=Function(js+';return journeyVisible')()
  const model={},calls=[]
  let reject,visible=1
  const first=schedule(model,()=>visible===1,()=>{
    calls.push(1)
    return new Promise((resolve,bad)=>{reject=bad})
  })
  await Promise.resolve()
  const queue=[]
  for(let i=2;i<=16;i++){
    visible=i
    queue.push(schedule(model,()=>visible===i,async()=>{calls.push(i);return i}))
  }
  assert.deepEqual(calls,[1])
  reject(Error('旧周行情不可用'))
  await assert.rejects(first)
  const result=await Promise.all(queue)
  assert.deepEqual(calls,[1,16])
  assert.equal(result.at(-1),16)
  assert.ok(result.slice(0,-1).every(x=>x===null))
})
