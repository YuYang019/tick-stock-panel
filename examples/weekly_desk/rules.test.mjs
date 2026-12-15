import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {resolveObjectURL} from 'node:buffer'

const source=await readFile(new URL('rules.js',import.meta.url),'utf8')
const newPage=Function('localStorage',source+
  '\nreturn {load:wdLoadRules,notice:wdRulesNotice,edit:wdEditRules,save:wdSaveRules,encode:wdExportRules,decode:wdImportRules}')
function storage(){
  const items=new Map()
  return {getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,v),items}
}

test('rules use fractional weights, enforce limits and only accept a complete rules file',()=>{
  const {load,encode,decode}=newPage(storage())
  const base=load()
  assert.deepEqual(base,{slots:2,entry:.2,stockCap:.3,add:.1,totalCap:.8,trial:.1,sectorCap:null,
    pause:.3,lock:.4,letRun:true,blockDry:true,alertWeeks:2,trendWeeks:13,exitWeeks:10,cycleWeeks:24,
    peakDrop:.2,maxGain:.5,allowAdd:false})
  const custom={...base,slots:10,entry:.29,sectorCap:.55,allowAdd:true}
  const raw=encode(custom)
  assert.deepEqual(decode(raw),custom)
  const file=JSON.parse(raw)
  assert.throws(()=>decode('not JSON'))
  assert.throws(()=>decode(JSON.stringify({...file,version:2})))
  const edge={...base,slots:1,entry:.11,trial:.11,sectorCap:.8,pause:.99,lock:1,
    alertWeeks:8,trendWeeks:4,exitWeeks:20,cycleWeeks:12,peakDrop:.05,maxGain:2}
  assert.deepEqual(decode(encode(edge)),edge)
  for(const bad of [{slots:0},{slots:11},{slots:2.5},{entry:.31},{entry:'0.2'},{entry:20},{add:.4},
    {stockCap:.81},{trial:.21},{sectorCap:0},{sectorCap:.81},{lock:.3},{pause:-1},{allowAdd:'true'},
    {blockDry:null},{trendWeeks:3},{trendWeeks:27},{cycleWeeks:11},{cycleWeeks:31},{exitWeeks:6.5},
    {alertWeeks:1},{alertWeeks:9},{exitWeeks:4},{exitWeeks:21},{maxGain:null},{maxGain:.09},
    {maxGain:2.01},{peakDrop:.04},{peakDrop:.51},{entry:.125},{entry:undefined},{holdings:[]},{cash:500}]){
    const rules={...base,...bad}
    assert.throws(()=>decode(JSON.stringify({...file,rules})),JSON.stringify(bad))
    assert.throws(()=>encode(rules))
  }
})

test('unchanged saves preserve earlier versions and only five distinct successive revisions are kept',()=>{
  const disk=storage(),page=newPage(disk),base=page.load()
  for(let slots=1;slots<=7;slots++){
    page.save({...base,slots})
    page.save({...base,slots})
  }
  const stored=JSON.parse([...disk.items.values()][0])
  assert.equal(stored.revision,7)
  assert.deepEqual(stored.history.map(r=>r.slots),[7,6,5,4,3])
})

test('a reload reads the saved revision, stale tabs and future versions never replace it',()=>{
  const disk=storage(),a=newPage(disk),b=newPage(disk)
  const base=a.load(),next={...base,entry:.15}
  b.load()
  a.save(next)
  assert.throws(()=>b.save({...base,entry:.18}),/刷新/)
  assert.deepEqual(newPage(disk).load(),next)
  assert.equal(disk.items.size,1)
  const [key,raw]=[...disk.items][0]
  for(const invalid of ['{',JSON.stringify({...JSON.parse(raw),version:2})]){
    disk.setItem(key,invalid)
    const page=newPage(disk)
    assert.deepEqual(page.load(),base)
    assert.match(page.notice(),/默认/)
    page.save(next)
    assert.ok(page.notice())
    assert.equal(disk.getItem(key),invalid)
  }
})

test('browser storage blocked or full is visible and changes only last in memory',()=>{
  for(const disk of [undefined,{...storage(),setItem(){throw Error('quota')}}]){
    const page=newPage(disk),base=page.load(),next={...base,letRun:false}
    page.save(next)
    assert.match(page.notice(),/本页/)
    assert.deepEqual(page.load(),next)
    assert.deepEqual(newPage(disk).load(),base)
  }
})

function mount(t){
  const host=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{host.resolve('jsdom')}catch{t.skip('DOM test needs the frontend dev dependencies');return}
  const {JSDOM}=host('jsdom')
  const {window}=new JSDOM('<main></main>',{url:'https://desk.example/'})
  t.after(()=>window.close())
  const doc=window.document,root=doc.querySelector('main'),page=newPage(window.localStorage),saved=[]
  const open=()=>page.edit(root,page.load(),rules=>saved.push(rules))
  const $=s=>root.querySelector(s),field=k=>$('[name="'+k+'"]')
  const submit=()=>$('button[type=submit]').click()
  return {window,open,$,field,submit,page,saved}
}

test('editor validates drafts, supports opt-in adds, restores prior revisions and defaults on save only',t=>{
  const f=mount(t)
  if(!f)return
  const {open,field,$,submit,page,saved}=f
  const stop=open()
  assert.equal(field('stockCap').value,'30')
  assert.equal(field('sectorCap').value,'')
  assert.equal(field('allowAdd').checked,false)
  field('entry').value=31
  submit()
  assert.equal(saved.length,0)
  assert.match($('[role=status]').textContent,/单股/)
  field('entry').value=18
  field('pause').value=40
  submit()
  assert.equal(saved.length,0)
  assert.ok(field('pause').closest('details').open)
  assert.ok(field('pause').hasAttribute('aria-invalid'))
  field('pause').value=30
  field('allowAdd').click()
  field('sectorCap').value=45
  submit()
  assert.equal(saved[0].entry,.18)
  assert.equal(saved[0].sectorCap,.45)
  assert.equal(saved[0].allowAdd,true)
  stop()
  open()
  field('entry').value=16
  submit()
  open()
  const history=$('select')
  history.selectedIndex=1
  history.dispatchEvent(new f.window.Event('change'))
  assert.equal(field('entry').value,'18')
  assert.equal(page.load().entry,.16)
  submit()
  assert.deepEqual(page.load(),saved[0])
  open()
  $('[data-defaults]').click()
  assert.equal(field('entry').value,'20')
  assert.equal(page.load().entry,.18)
  submit()
  assert.deepEqual(page.load(),newPage(storage()).load())
})

test('custom position counts and entry weights survive validation and a fresh page',t=>{
  const f=mount(t)
  if(!f)return
  const {open,field,$,submit,page,saved,window}=f
  const stop=open()
  for(const [key,max] of [['slots',10],['entry',100]]){
    assert.equal(field(key).type,'number')
    assert.equal(field(key).min,'1')
    assert.equal(field(key).max,String(max))
  }
  field('slots').value='5'
  field('entry').value='50'
  submit()
  assert.equal(saved.length,0)
  assert.match($('[role=status]').textContent,/首次建仓.*单股/)
  assert.equal(field('entry').value,'50')
  assert.equal(page.load().stockCap,.3)
  field('stockCap').value='50'
  submit()
  stop()
  const reloaded=newPage(window.localStorage).load()
  assert.equal(reloaded.slots,5)
  assert.equal(reloaded.entry,.5)
  assert.equal(reloaded.stockCap,.5)
  assert.deepEqual(saved,[reloaded])
  assert.deepEqual(page.decode(page.encode(reloaded)),reloaded)
})

test('JSON import is a draft and unfinished reads cannot leak into a reopened editor',async t=>{
  const f=mount(t)
  if(!f)return
  const {open,field,$,submit,page,saved}=f
  let blob
  f.window.HTMLAnchorElement.prototype.click=function(){blob=resolveObjectURL(this.href)}
  const stop=open()
  field('entry').value=17
  $('[data-export]').click()
  const raw=await blob.text()
  assert.equal(page.decode(raw).entry,.17)
  const read=async text=>{
    const file=$('input[type=file]')
    Object.defineProperty(file,'files',{value:[{size:raw.length,text}],configurable:true})
    file.dispatchEvent(new f.window.Event('change'))
    await new Promise(resolve=>setImmediate(resolve))
  }
  field('entry').value=15
  await read(async()=>'{')
  assert.equal(field('entry').value,'15')
  assert.equal(saved.length,0)
  await read(async()=>raw)
  assert.equal(field('entry').value,'17')
  assert.equal(page.load().entry,.2)
  submit()
  assert.equal(page.load().entry,.17)
  let resolve
  await read(()=>new Promise(done=>{resolve=done}))
  stop()
  open()
  field('entry').value=19
  resolve(raw)
  await new Promise(done=>setImmediate(done))
  assert.equal(field('entry').value,'19')
})
