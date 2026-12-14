import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {resolveObjectURL} from 'node:buffer'

const source=await readFile(new URL('decisions.js',import.meta.url),'utf8')
const helpers='export {wdDecisionBoard,wdDecisionWeek,wdDecisionAppend,wdDecisionExport,wdDecisionMerge}'
const {createDecisionJournal,wdDecisionBoard:board,wdDecisionWeek:week,wdDecisionAppend:append,
  wdDecisionExport:dump,wdDecisionMerge:merge}=await import('data:text/javascript;base64,'+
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

// The native widget depends on ownerDocument only. Stub the specific elements it owns.
function surface(){
  const nodes=new Map(),downloads=[]
  const doc={createElement:tag=>({
    tag,children:[],value:'',hidden:false,
    replaceChildren(...items){this.children=items},
    append(...items){this.children.push(...items)},
    setAttribute(k,v){this[k]=v},
    focus(){this.focused=true},
    click(){if(tag==='a')downloads.push(resolveObjectURL(this.href));else this.onclick?.()}
  })}
  const el={
    ownerDocument:doc,
    set innerHTML(html){
      this.markup=html
      nodes.clear()
      for(const [,key] of html.matchAll(/data-wdj-([a-z]+)(?=[ >])/g))nodes.set(key,doc.createElement(key))
    },
    querySelector(selector){return nodes.get(selector.slice(10,-1))},
    replaceChildren(){nodes.clear()}
  }
  function read(key){return nodes.get(key)}
  function input(key,value){
    const node=read(key)
    node.value=value
    node.oninput?.()
    node.onchange?.()
  }
  function save(reason='基本面未变'){
    input('why',reason)
    input('until','周收跌回原线')
    read('save').click()
  }
  async function load(text){
    const field=read('file')
    field.files=[{size:100,text:async()=>text}]
    await field.onchange()
  }
  return {el,read,input,save,load,downloads}
}

test('date switching preserves drafts and decisions per page and a revised list never rewrites a choice',async()=>{
  const mount=createDecisionJournal(),other=createDecisionJournal()
  const {el,read,input,save,downloads}=surface()
  const release=mount(el,snapshot())
  input('why','原始判断')
  mount(el,snapshot(older))
  release()
  assert.equal(read('why').value,'')
  mount(el,snapshot())
  assert.equal(read('why').value,'原始判断')
  read('save').click()
  assert.match(read('notice').textContent,/请填写/)
  read('replace').click()
  input('target',c)
  save()
  input('slot',b)
  read('replace').click()
  assert.ok(!read('target').children.some(x=>x.value===c))
  read('skip').click()
  save('风险过高')
  mount(el,{...snapshot(),version:'swing-v2'})
  assert.match(read('context').textContent,/swing-v1/)
  assert.match(read('warning').textContent,/沿用/)
  assert.match(read('count').textContent,/2 \/ 2/)
  read('export').click()
  const file=JSON.parse(await downloads.at(-1).text())
  assert.deepEqual(file.weeks[0].entries.map(x=>x.symbol),[c,null])
  assert.equal(file.weeks[0].board.version,'swing-v1')
  mount.dispose()
  assert.equal(read('slot'),undefined)
  mount(el,snapshot())
  assert.equal(read('slot'),undefined)
  other(el,snapshot())
  assert.equal(read('export').disabled,true)
  other.dispose()
})

test('unavailable and empty boards allow manual history inspection, text does not become markup',async()=>{
  const mount=createDecisionJournal()
  const {el,read,load}=surface()
  mount(el,null)
  assert.ok(read('editor').hidden)
  const file=JSON.parse(dump(journal(current)))
  const untrusted='<img src=x onerror=alert(1)>'
  file.weeks[0].entries[0].reason=untrusted
  await load(JSON.stringify(file))
  assert.match(read('notice').textContent,/新增 1 条/)
  assert.equal(read('historyday').value,current)
  assert.ok(read('log').children.at(-1).children[2].textContent.includes(untrusted))
  assert.ok(!el.markup.includes(untrusted))
  mount(el,{...snapshot(older),picks:[],candidates:[]})
  assert.equal(read('editor').hidden,true)
  assert.equal(read('export').disabled,false)
  mount.dispose()
})

test('replacement search uses the archived candidate list and cannot save a filtered-out symbol',()=>{
  const mount=createDecisionJournal(),{el,read,input,save}=surface()
  const s=snapshot()
  mount(el,s)
  s.candidates.pop()
  read('replace').click()
  const options=()=>read('target').children.map(x=>x.value)
  input('search','169.bj')
  assert.deepEqual(options(),['',c])
  input('target',c)
  input('search','乙')
  assert.deepEqual(options(),['',b])
  save()
  assert.match(read('notice').textContent,/核对原始名额/)
  assert.equal(read('export').disabled,true)
  input('search','丙')
  input('target',c)
  save()
  assert.match(read('notice').textContent,/已记录 改选 丙/)
  mount.dispose()
})

test('a late file read cannot mutate another observation or a disposed page',async()=>{
  const mount=createDecisionJournal(),{el,load,read}=surface()
  mount(el,snapshot())
  let finish
  const pending=load(new Promise(resolve=>{finish=resolve}))
  mount(el,snapshot(older))
  finish(dump(journal(current)))
  await pending
  mount(el,snapshot())
  assert.equal(read('export').disabled,true)
  mount.dispose()
})
