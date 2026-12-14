import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolveObjectURL} from 'node:buffer'

import {createRequire} from 'node:module'

const source=(await Promise.all(['weekly_desk','swing','decisions'].map(key=>
  readFile(new URL(key+'.js',import.meta.url),'utf8')))).join('\n')
const helpers='export {wdDecisionBoard,wdDecisionWeek,wdDecisionAppend,wdDecisionExport,wdDecisionMerge,wdDecisionTiming}'
const {createWeeklyJournal,wdDecisionBoard:board,wdDecisionWeek:week,wdDecisionAppend:append,
  wdDecisionExport:dump,wdDecisionMerge:merge,wdDecisionTiming:timing}=await import('data:text/javascript;base64,'+
  Buffer.from(source+'\n'+helpers).toString('base64'))

const current='2025-06-27',older='2025-06-20'
const a='000811.SZ',b='603236.SH',c='920169.BJ'
function snapshot(day=current){
  const candidates=[a,b,c].map((symbol,i)=>({symbol,name:['甲','乙','丙'][i],rank:[3,3,1][i],
    routes:i===2?['放量收复']:['趋势突破','背离与轮动'],qty:42,cost:80,balance:10}))
  return {day,version:'swing-v1',picks:candidates.slice(0,2),candidates,market:'缩量下跌',secret:123}
}
function choice(extra={}){
  return {original:a,action:'choose',symbol:a,reason:'有扩散',invalidation:'连续两周破位',
    at:'2025-06-27T11:00:00.000Z',...extra}
}
function journal(...days){
  return new Map(days.map(day=>{
    const w=week(board(snapshot(day)))
    append(w,choice())
    return [day,w]
  }))
}

test('retrospective label follows next Friday at 16:00 in Shanghai, even after a short trading week',()=>{
  for(const day of [current,'2025-06-25']){
    assert.equal(timing(day,'2025-07-04T07:59:59.999Z'),'当周记录')
    assert.equal(timing(day,'2025-07-04T08:00:00.000Z'),'历史回看')
  }
})

test('original order and duplicate route ranks survive, host private fields never enter files',()=>{
  const s=snapshot(),w=week(board(s))
  s.picks.reverse()
  s.candidates[0].name='替换'
  s.candidates[0].routes.pop()
  append(w,choice())
  assert.deepEqual(w.board.picks.map(x=>[x.symbol,x.name,x.rank]),[[a,'甲',3],[b,'乙',3]])
  assert.deepEqual(w.board.picks[0].routes,['趋势突破','背离与轮动'])
  assert.throws(()=>w.board.picks.pop())
  assert.doesNotMatch(dump(new Map([[current,w]])),/qty|cost|balance|secret|替换/)
  for(const bad of [{day:'2025-02-30'},{picks:[s.picks[0],s.picks[0]]},{candidates:[]},{version:2}])
    assert.throws(()=>board({...s,...bad}))
})

test('slot history accepts changes, frees a skipped target and rejects double assignments',()=>{
  const w=week(board(snapshot()))
  append(w,choice({action:'replace',symbol:c}))
  assert.throws(()=>append(w,choice({original:b,action:'replace',symbol:c})),/其他名额/)
  for(const invalid of [{original:c},{symbol:b},{action:'skip'},{action:'replace'},{reason:'  '},
    {invalidation:''},{action:'replace',symbol:'600000.SH'},{at:'2025-06-26T11:00:00.000Z'},
    {at:'2025-06-27T10:30:00.000Z'},{at:'2999-03-14T09:00:00.000Z'}])
    assert.throws(()=>append(w,choice(invalid)))
  append(w,choice({action:'skip',symbol:null}))
  append(w,choice({original:b,action:'replace',symbol:c}))
  append(w,choice())
  assert.equal(w.latest.get(b).symbol,c)
  assert.deepEqual(w.entries.map(x=>x.symbol),[c,null,c,a])
})

test('manual import is atomic, accepts a compatible longer history and rejects conflicts',()=>{
  const w=journal(current),copy=new Map(),initial=dump(w)
  assert.equal(merge(copy,initial),1)
  assert.equal(merge(copy,initial),0)
  append(w.get(current),choice({action:'replace',symbol:c}))
  assert.equal(merge(copy,dump(w)),1)
  assert.equal(merge(copy,initial),0)
  assert.equal(dump(copy),dump(w))
  const before=dump(copy)
  const both=dump(journal(older,current))
  for(const change of [
    f=>{f.format='weekly-desk.research'},
    f=>{f.version=2},
    f=>{f.weeks.push(f.weeks[0])},
    f=>{f.weeks[1].board.version='new'},
    f=>{f.weeks[1].entries[0].reason='分叉'},
    f=>{f.weeks[1].board.picks[0].qty=10},
    f=>{f.weeks[1].entries[0].symbol='NaN'},
    f=>{f.weeks[1].entries[0].at='2025-02-30T12:00:00.000Z'}
  ]){
    const file=JSON.parse(both)
    change(file)
    assert.throws(()=>merge(copy,JSON.stringify(file)))
    assert.equal(dump(copy),before)
  }
  assert.throws(()=>merge(copy,'not json'))
  assert.equal(merge(copy,both),1)
  assert.equal(copy.size,2)
})

function report(day=current){
  const rows=snapshot().candidates.map((r,i)=>({...r,trend_rank:i<2?r.rank:null,
    reversal_rank:i===2?1:null,routes:i===2?['reversal']:['trend']}))
  return {day,market:{state:'dry'},revision:'immutable-revision',version:'swing-v1',
    picks:[a,b],focus:[b,c],rows,expanded:true}
}

function setup(t){
  const require=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{require.resolve('jsdom')}catch{return t.skip('DOM test needs the frontend dev dependencies')}
  const dom=new (require('jsdom').JSDOM)('<main></main><aside></aside>')
  const doc=dom.window.document,el=doc.querySelector('main'),drawer=doc.querySelector('aside')
  const page=createWeeklyJournal(),downloads=[]
  dom.window.HTMLAnchorElement.prototype.click=function(){downloads.push(resolveObjectURL(this.href))}
  let release,detach=page.mount(el)
  const get=key=>drawer.querySelector('[data-wdj-'+key+']')||doc.querySelector('[data-wdj-'+key+']')
  function edit(symbol=c,model=report()){
    release?.()
    release=page.edit(drawer,{symbol,model,stock:{symbol,name:'非重点',qty:77,balance:3,secret:'sensitive'},
      close:()=>release(),saved:()=>{release();detach();detach=page.mount(el)}})
  }
  function save(text='私人判断'){
    get('why').value=text
    get('until').value='周收失守'
    get('save').click()
  }
  async function load(text){
    const file=get('file')
    Object.defineProperty(file,'files',{value:[{text:async()=>text}],configurable:true})
    await file.onchange()
  }
  async function exported(){
    get('export').click()
    return await downloads.at(-1).text()
  }
  function unmount(){release?.();detach();page.dispose()}
  t.after(()=>{unmount();dom.window.close()})
  return {el,drawer,get,edit,load,save,exported,page,unmount}
}

test('independent decisions preserve the original three, omit account data and round trip in v2',async t=>{
  const ui=setup(t)
  if(!ui)return
  const {edit,drawer,get,save,page,exported,load}=ui
  edit()
  assert.match(get('picks').textContent,/甲.*乙/)
  get('save').click()
  assert.match(get('notice').textContent,/请填写/)
  assert.equal(page.size(),0)
  save()
  edit('600000.SH')
  assert.equal(get('replace').disabled,true)
  get('priority').click()
  save()
  edit(b)
  get('pass').click()
  save()
  assert.equal(page.size(),3)
  assert.equal(drawer.childElementCount,0)
  const text=await exported()
  assert.doesNotMatch(text,/qty|balance|secret|sensitive/)
  const file=JSON.parse(text)
  assert.equal(file.version,2)
  const {board:frozen,entries}=file.weeks[0]
  assert.deepEqual(frozen.picks.map(x=>x.symbol),[a,b])
  assert.deepEqual(entries.map(x=>x.action),['watch','priority','pass'])
  assert.equal(entries[1].symbol,'600000.SH')
  assert.equal(entries[1].revision,'immutable-revision')
  assert.match(ui.el.textContent,/回看/)
  const target=new Map()
  assert.equal(merge(target,text),3)
  assert.equal(dump(target),text)
  const renamed=JSON.parse(text)
  renamed.weeks[0].entries[0].name='改写原候选名称'
  assert.throws(()=>merge(new Map(),JSON.stringify(renamed)))
  await load(text)
  assert.equal(page.size(),3)
  for(const change of [
    e=>{e.qty=1},e=>{e.action='replace';e.original=a},e=>{e.symbol='n/a'},
    e=>{e.revision=''},e=>{e.name=''},e=>{e.action='constructor'}
  ]){
    const invalid=JSON.parse(text)
    change(invalid.weeks[0].entries[1])
    assert.throws(()=>merge(new Map(),JSON.stringify(invalid)))
  }
})

test('replace targets only original slots, and observation and revised data never rewrite frozen picks',async t=>{
  const ui=setup(t)
  if(!ui)return
  const {edit,get,save,page,exported}=ui
  const data=report()
  edit(c,data)
  get('replace').click()
  assert.deepEqual([...get('slot').options].map(x=>x.value),[a,b])
  get('slot').value=b
  save()
  edit(c,{...data,revision:'updated'})
  assert.match(ui.drawer.textContent,/沿用/)
  data.picks=[b]
  data.rows.pop()
  edit(c,data)
  assert.match(ui.drawer.textContent,/沿用/)
  assert.match(get('picks').textContent,/甲.*乙/)
  get('replace').click()
  get('slot').value=a
  save()
  assert.match(get('notice').textContent,/其他名额/)
  get('watch').click()
  save()
  assert.equal(page.size(),2)
  const file=JSON.parse(await exported())
  assert.deepEqual(file.weeks[0].entries.map(x=>[x.original,x.action,x.symbol]),[[b,'replace',c],[null,'watch',c]])
  edit(a,report(older))
  assert.equal(get('why').value,'')
  get('why').value='未保存'
  get('cancel').click()
  edit(c)
  assert.equal(get('why').value,'')
  assert.equal(get('replace').getAttribute('aria-pressed'),'false')
})

test('legacy 2.5 and 4.1.1 decisions import safely with no current board and no HTML interpretation',async t=>{
  const ui=setup(t)
  if(!ui)return
  const {el,drawer,edit,get,save,page,exported,load}=ui
  edit(a,null)
  assert.equal(get('save'),null)
  assert.match(drawer.textContent,/原名单/)
  const file=JSON.parse(dump(journal(current,older)))
  const old=file.weeks[1].board
  old.version='swing-v1-focus8'
  for(let i=4;i<=8;i++)old.candidates.push({symbol:'60000'+i+'.SH',name:'旧版'+i,rank:i,routes:['趋势突破']})
  old.picks=[...old.candidates]
  const untrusted='<img src=x onerror=alert(1)>'
  file.weeks[0].entries[0].reason=untrusted
  await load(JSON.stringify(file))
  assert.equal(page.size(),2)
  assert.equal(el.querySelector('img'),null)
  assert.ok(el.textContent.includes(untrusted))
  assert.deepEqual(JSON.parse(await exported()),file)
  edit(c,report(older))
  assert.match(get('picks').textContent,/甲.*乙.*丙/)
  assert.equal(get('replace').disabled,true)
  save()
  const upgraded=await exported()
  assert.equal(merge(new Map(),upgraded),3)
  assert.deepEqual(JSON.parse(upgraded).weeks[1].board,old)
  file.weeks[0].entries[0].reason='分叉记录'
  await load(JSON.stringify(file))
  assert.match(el.textContent,/冲突/)
  assert.equal(await exported(),upgraded)
})

test('empty picks allow notes but not replacement, and late reads cannot mutate disposed pages',async t=>{
  const ui=setup(t)
  if(!ui)return
  const {page,get,load,unmount,el,drawer,edit,save}=ui
  edit(c,{...report(),picks:[]})
  assert.equal(get('replace').disabled,true)
  save()
  assert.equal(page.size(),1)
  let finish
  const pending=load(new Promise(resolve=>{finish=resolve}))
  unmount()
  finish(dump(journal(older)))
  await pending
  assert.equal(page.size(),0)
  assert.equal(el.childElementCount,0)
  assert.equal(drawer.childElementCount,0)
})
