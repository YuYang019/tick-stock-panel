import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
const bundle=(await Promise.all(['weekly_desk','swing','review'].map(
  k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')+'\nexport {mountWeeklyReview}'
const {mountWeeklyReview}=await import('data:text/javascript;base64,'+Buffer.from(bundle).toString('base64'))
const settle=()=>new Promise(resolve=>setImmediate(resolve))
const day='2026-06-18'
const original={day:'2025-06-27',name:'天齐锂业',symbol:'002466.SZ',rank:1,base:32.27,through:'2025-12-26',
  up_day:null,down_day:'2025-09-26',outcome:'risk',missing:1,revision:null}

function fixture(t,extra={}){
  try{host.resolve('jsdom')}catch{t.skip('DOM tests require the frontend dev dependencies');return}
  const {JSDOM}=host('jsdom')
  const {window}=new JSDOM('<main></main>')
  const el=window.document.querySelector('main'),calls=[],selected=[]
  const api={extensionRequest(id,path,options){
    let resolve,reject
    const promise=new Promise((yes,no)=>{ resolve=yes;reject=no })
    const [route,query]=path.split('?')
    const params=Object.fromEntries(new URLSearchParams(query))
    calls.push({id,route,params,options,reject,respond(changes={}){
      resolve({day,since:'2017-12-29',bucket:params.bucket,origin:params.origin,
        summary:{weeks:5,hit_weeks:2,n:12,before:3,risk:4,neither:5,pending:2,unavailable_weeks:0,conflict_weeks:0},
        total:1,page:Number(params.page),size:10,rows:[original],...changes})
    }})
    return promise
  }}
  const stop=mountWeeklyReview(el,{api},{day,onDay:(...args)=>selected.push(args),...extra})
  t.after(()=>{stop();window.close()})
  const find=s=>el.querySelector(s)
  function change(selector,value){
    const input=find(selector)
    input.value=value
    input.dispatchEvent(new window.Event('change',{bubbles:true}))
  }
  return {window,el,find,change,click:s=>find(s).click(),calls,selected,stop}
}

test('summary uses all matured signal weeks, including empty weeks. Failure rows open the original trading date',async t=>{
  const ui=fixture(t)
  if(!ui)return
  const {find,calls,selected,click}=ui
  assert.match(find('[role=status]').textContent,/核对/)
  const req=calls[0]
  assert.equal(req.id,'research.weekly-desk')
  assert.equal(req.route,'review')
  assert.equal(req.options.timeoutMs,120000)
  assert.equal(req.params.as_of,'2026-06-19')
  assert.equal(req.params.bucket,'picks')
  req.respond()
  await settle()
  assert.match(find('[data-wr-stats]').textContent,/40.00%/)
  assert.match(find('[data-wr-stats]').textContent,/25.00%/)
  assert.match(find('tbody').textContent,/先跌 20%/)
  click('tbody button')
  assert.deepEqual(selected,[[original.day,original.symbol]])
  click('[data-wr-result=risk]')
  assert.equal(calls[1].params.outcome,'risk')
  calls[1].respond()
  await settle()
  assert.match(find('[data-wr-stats]').textContent,/40.00%/)
})

test('search, paging and switching lists use server results. A late response never overwrites a new request',async t=>{
  const ui=fixture(t)
  if(!ui)return
  const {el,calls,find,click,change,window}=ui
  change('[data-wr-bucket]','focus')
  assert.equal(calls[0].options.signal.aborted,true)
  assert.equal(calls[1].params.bucket,'focus')
  calls[1].respond({rows:[{...original,name:'<b>赣锋锂业</b>'}]})
  await settle()
  calls[0].respond()
  await settle()
  assert.match(el.textContent,/<b>赣锋锂业<\/b>/)
  assert.doesNotMatch(el.textContent,/天齐锂业/)
  const input=find('[type=search]')
  input.value='赣锋锂业 & A'
  input.dispatchEvent(new window.Event('input',{bubbles:true}))
  input.dispatchEvent(new window.KeyboardEvent('keydown',{bubbles:true,key:'Enter'}))
  assert.equal(calls[2].params.q,input.value)
  calls[2].respond({total:11,rows:Array.from({length:10},()=>original)})
  await settle()
  click('[data-wr-page="2"]')
  assert.equal(calls[3].params.page,'2')
  calls[3].respond({total:11})
  await settle()
  assert.equal(find('[data-wr-page="3"]').disabled,true)
  change('[data-wr-bucket]','lead')
  assert.equal(calls[4].params.page,'1')
  assert.equal(calls[4].params.origin,'archive')
  assert.equal(find('[data-wr-origin]').disabled,true)
  calls[4].respond({total:0,rows:[],summary:{weeks:0,hit_weeks:0,n:0,before:0,risk:0,neither:0,pending:0,
    unavailable_weeks:7,conflict_weeks:2}})
  await settle()
  assert.match(el.textContent,/7 周/)
  assert.match(el.textContent,/2 周/)
  assert.doesNotMatch(el.textContent,/NaN|0\.00%/)
  change('[data-wr-bucket]','reversal')
  assert.equal(calls.at(-1).params.origin,'rebuild')
  assert.equal(find('[data-wr-origin]').disabled,false)
})

test('reject mismatched week or future dates, show retry and permission errors, release requests on abort',async t=>{
  const signal=new AbortController()
  const ui=fixture(t,{signal:signal.signal})
  if(!ui)return
  const {find,click,calls,el}=ui
  calls[0].respond({day:'2026-06-12'})
  await settle()
  assert.ok(find('[role=alert]'))
  click('[data-wr-retry]')
  calls[1].respond({rows:[{...original,through:'2026-12-25'}]})
  await settle()
  assert.ok(find('[role=alert]'))
  assert.doesNotMatch(el.textContent,/天齐锂业/)
  click('[data-wr-retry]')
  calls[2].reject({status:403,message:'sensitive details'})
  await settle()
  assert.match(el.textContent,/权限/)
  assert.doesNotMatch(el.textContent,/sensitive details/)
  click('[data-wr-retry]')
  signal.abort()
  assert.equal(calls[3].options.signal.aborted,true)
  calls[3].respond()
  await settle()
  assert.doesNotMatch(el.textContent,/天齐锂业/)
  el.textContent='新页面'
  ui.stop()
  assert.equal(el.textContent,'新页面')
})

test('archive and rebuild are separate. Pending weeks are not reported as an empty outcome',async t=>{
  const ui=fixture(t)
  if(!ui)return
  const {find,change,calls}=ui
  change('[data-wr-origin]','archive')
  assert.equal(calls[1].params.origin,'archive')
  calls[1].respond({rows:[{...original,day,through:null,down_day:null,outcome:'pending',missing:null,revision:'a'.repeat(64)}]})
  await settle()
  assert.match(find('tbody').textContent,/未到期/)
  assert.doesNotMatch(find('tbody').textContent,/均未触及/)
  assert.match(find('tbody').textContent,/aaaaaaaa/)
})

test('jump to a specific page retains the active result filter and rejects invalid page numbers',async t=>{
  const ui=fixture(t)
  if(!ui)return
  const {click,find,calls}=ui
  click('[data-wr-result=mature]')
  assert.equal(calls[1].params.outcome,'mature')
  calls[1].respond({total:11,rows:Array.from({length:10},()=>original)})
  await settle()
  const jump=find('[data-wr-jump]')
  jump.value='3'
  jump.form.requestSubmit()
  assert.equal(calls.length,2)
  jump.value='2'
  jump.form.requestSubmit()
  assert.equal(calls[2].params.page,'2')
  assert.equal(calls[2].params.outcome,'mature')
  calls[2].respond({total:11,rows:[{...original,through:null,outcome:'pending',down_day:null,missing:null}]})
  await settle()
  assert.ok(find('[role=alert]'))
})

test('live follow-up uses existing same-week tracking instead of requesting historical outcomes',t=>{
  const path=Array.from({length:26},(_,i)=>({day:i===25?day:'2025-06-27',close:i+21,events:['lost']}))
  const row={name:original.name,symbol:original.symbol,path,entry:{day:original.day,close:50,h4:49},last:path.at(-1),changed:true}
  const model={day,tracks:new Map([[row.symbol,row]])}
  const ui=fixture(t,{model,dynamic:true})
  if(!ui)return
  assert.equal(ui.calls.length,0)
  assert.equal(ui.find('[data-wr-bucket]').hidden,true)
  assert.match(ui.find('tbody').textContent,/跌回突破位/)
  assert.match(ui.find('tbody').textContent,/-8\.0%/)
  ui.click('tbody button')
  assert.deepEqual(ui.selected,[[original.day,original.symbol]])
  ui.click('[data-wr-result=strong]')
  assert.ok(!ui.find('tbody'))
  assert.equal(ui.calls.length,0)
})
