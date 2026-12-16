import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source=(await Promise.all(['swing','layout','priority','recap','shortlist'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {check,view,home,events,load,act}=Function('esc','friday',source+';return {check:wdShortCheck,view:wdShortView,home:wdShortHome,events:wdShortEvents,load:wdShortLoad,act:wdShortAction}')(s=>s??'',s=>s)
const key=i=>String(i).padStart(6,'0')+'.SZ'
function fixture(){
  const stocks={},day='2026-12-11',source_id='week'
  const selected=[1,2,3,4,5,36,107,111,115,129].map(key)
  const items=[...Array.from({length:100},(_,i)=>i+1),107,111,115,129].map(rank=>{
    const symbol=key(rank),alert=selected.includes(symbol)&&rank>5
    stocks[symbol]={name:'股票'+rank,close:20,prev_close:18,m10:15,prev_m10:15,r13:.49,rps:95,vol:1.5}
    return {symbol,rank,ranks:{trend:rank},reason:rank<=5?'top':alert?'alert':null,alert_rps:92,alert,
      score:{total:99.9,coverage:100,parts:[25,25,20,15,14.9]},stage:'突破启动',previous:rank+2,h4:19}
  })
  const s={day,stocks,insights:{source_id,labels:{}},market:{state:'up'},priority:{}}
  const raw={version:'priority-1',day,source_id,selected,items,full:3010,total:104,revision:'abc',previous_day:'2026-12-04',dropped:[],history_complete:true}
  const ui={watches:new Set(),canFollow:true,rules:{maxGain:.5},preferences:{exclude:[key(2)]}}
  return {s,raw,ui}
}
test('shortlist uses the frozen ranks even outside the first hundred, home omissions never rerank',()=>{
  const {s,raw,ui}=fixture()
  s.shortlist=check(s,raw)
  const x=view(ui,s,k=>'<i>'+k+'</i>')
  assert.deepEqual(x.listed(),raw.selected)
  assert.match(x.find(),/#107/)
  assert.doesNotMatch(home(ui,s),/shortStock:000002.SZ/)
  assert.match(home(ui,s),/隐藏 1 只/)
  ui.shortView='scan';ui.shortPage=1;ui.shortScore=key(14)
  const result=view(ui,s,()=>'<i/>').results()
  assert.match(result,/stk:000014.SZ/)
  assert.doesNotMatch(result,/stk:000010.SZ/)
  assert.match(result,/行业广度/)
  assert.equal((result.match(/article class=/g)||[]).length,10)
  ui.shortView='extra'
  assert.deepEqual(view(ui,s,()=>{}).listed(),raw.selected.slice(5))
  ui.shortKeyword='111'
  assert.deepEqual(view(ui,s,()=>{}).listed(),[key(111)])
})
test('wrong date, source, missing rank and invalid rotation cannot be used',()=>{
  const {s,raw}=fixture()
  for(const f of [v=>v.source_id='other',v=>v.day='2026-12-04',v=>v.items[3].rank=77,
    v=>v.items[22].score.coverage=50,v=>v.selected[6]=v.selected[5],v=>v.items[35].last_shown='2026-12-04']){
    const x=structuredClone(raw)
    f(x)
    assert.throws(()=>check(s,x))
  }
})
test('daily changes deduplicate by date, code and type, never cross into history',()=>{
  const {s,raw,ui}=fixture()
  const v=check(s,raw),symbol=key(999)
  s.stocks[symbol]={}
  ui.observed=new Set([symbol])
  const event={type:'blade',confirmed_on:'2026-12-14',symbol}
  ui.tape={day:event.confirmed_on,events:[event,event,{...event,type:'break'},{...event,confirmed_on:'2026-12-15'}]}
  assert.equal(events(ui,s,v).length,2)
  ui.canFollow=false
  assert.equal(events(ui,s,v).length,0)
})
test('one request per public snapshot, old request cannot redraw another week',async()=>{
  const {s,raw,ui}=fixture()
  let calls=0,writes=0
  const ctx={api:{extensionRequest:async()=>{calls++;return raw}}}
  const body={querySelector(){writes++}}
  ui.view=0
  for(let i=0;i<3;i++)load(ctx,ui,s,()=>false,body,()=>{})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(calls,1)
  assert.equal(writes,0)
  assert.equal(s.shortlist.full,3010)
})
test('bookmark only updates the observation group on the latest week',async()=>{
  const {s,ui}=fixture(),changes=[]
  ui.observed=new Set([key(1)])
  const ctx={ui,s,changeLong:async(k,r)=>changes.push([k,r]),currentWeek:()=>true,toast:()=>{},box:{scrollTop:100}}
  for(const k of [key(1),key(2)])act('shortFollow',k,ctx)
  act('shortFollow',key(3),{...ctx,currentWeek:()=>false})
  assert.deepEqual(changes,[[[key(1)],true],[[key(2)],false]])
  assert.equal(ui.watches.size,0)
})
