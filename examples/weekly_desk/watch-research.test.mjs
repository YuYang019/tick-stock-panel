// Run with Node.js only. The market and the host are represented by fixtures.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sources=await Promise.all(['weekly_desk','watch-research'].map(
  name=>readFile(new URL('./'+name+'.js',import.meta.url),'utf8')
))
const code=sources.join('\n')+'\nexport {createResearch,researchComparison}'
const {createResearch,researchComparison}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))

function event(id='day1') {
  return {
    id,day:'2025-06-27',industry:'示例行业',route:'reclaim',
    stocks:[
      {symbol:'002466.SZ',name:'甲',close:20,m10:18,m24:19,rps:95},
      {symbol:'002460.SZ',name:'乙',close:30,m10:25,m24:null,rps:0}
    ]
  }
}

test('each hub owns its events; repeated capture preserves initial evidence, names and state',()=>{
  const a=createResearch({}), b=createResearch({})
  const input=event()
  const changes=[]
  const stop=a.subscribe(id=>changes.push(id))
  assert.equal(a.add(input),true)
  input.stocks[0].close=999
  assert.equal(a.setState(input.id,'继续跟踪'),true)
  assert.equal(a.add({...input,industry:'替换'}),false)
  assert.equal(a.has(input.id),true)
  assert.deepEqual(a.list(),[{...event(),state:'继续跟踪'}])
  assert.equal(b.has(input.id),false)
  stop()
  assert.equal(a.remove(input.id),true)
  assert.deepEqual(changes,['day1',undefined])
  assert.equal(a.add(input),true)
  assert.equal(a.list()[0].state,'待研究')
  a.dispose()
  assert.equal(a.has(input.id),false)
  assert.equal(a.add(input),false)
})

test('JSON round trip is an explicit, atomic merge and exports only market evidence',()=>{
  const src=createResearch({}), dest=createResearch({})
  const first=event()
  first.extra='ignore-me'
  first.stocks[0].qty=100
  first.stocks.push({...first.stocks[0],symbol:'002466.sz'})
  src.add(first)
  src.add(event('day2'))
  src.setState('day2','暂缓')
  const file=src.exportText()
  assert.doesNotMatch(file,/ignore-me|qty/)
  dest.add(event())
  dest.setState('day1','继续跟踪')
  assert.deepEqual(dest.importText(file),{added:1,skipped:1})
  assert.deepEqual(dest.list(),[{...event(),state:'继续跟踪'},{...event('day2'),state:'暂缓'}])
  const invalid=JSON.parse(file)
  invalid.events[0].id='day3'
  invalid.events[1].day='2025-02-30'
  assert.throws(()=>dest.importText(JSON.stringify(invalid)))
  assert.equal(dest.has('day3'),false)
  assert.throws(()=>dest.importText('{"version":99,"events":[]}'))
  assert.throws(()=>dest.add({...event('day4'),stocks:[{symbol:'000001',close:10}]}))
  assert.throws(()=>dest.add({...event('day5'),stocks:[{symbol:'000001.SZ',rps:101}]}))
})

test('compare the original members only, with separate averages for each route and explicit unknowns',()=>{
  const e=event()
  e.stocks[0].name='<b>甲</b>'
  const latest={day:'2025-07-04',quotes:new Map([
    ['002466.SZ',{close:23,m10:22,m24:24,rps:98}],
    ['002467.SZ',{close:999,m10:10,m24:11,rps:90}]
  ])}
  const html=researchComparison(e,latest,false)
  assert.match(html,/&lt;b&gt;甲/)
  assert.match(html,/当时.*20\.00.*最新.*23\.00/)
  assert.match(html,/低于二十四周线/)
  assert.match(html,/原名单 2 只中，0 只高于二十四周线，1 只缺数据/)
  assert.match(html,/无有效报价/)
  assert.match(html,/RPS 0\.00/)
  assert.doesNotMatch(html,/999\.00/)
  assert.match(researchComparison({...e,route:'trend'},latest,false),/高于十周线/)
  latest.quotes.get('002466.SZ').suspended=true
  const suspended=researchComparison(e,latest,false)
  assert.match(suspended,/停牌/)
  assert.doesNotMatch(suspended,/23\.00/)
  latest.quotes.get('002466.SZ').suspended=false
  latest.day='2025-05-30'
  const stale=researchComparison(e,latest,false)
  assert.match(stale,/早于首次触发日/)
  assert.doesNotMatch(stale,/23\.00/)
})

test('a late response cannot overwrite a newer review, a failed load or an unmounted list',async()=>{
  const controls=new Map()
  const el={
    querySelector(key){
      if(!controls.has(key)) controls.set(key,{})
      return controls.get(key)
    },
    replaceChildren(){controls.clear()}
  }
  const list=el.querySelector('[data-research-list]')
  const pending=[]
  const research=createResearch({},(...args)=>{
    assert.deepEqual(args,[])
    return new Promise((resolve,reject)=>pending.push({resolve,reject}))
  })
  research.add(event())
  const unmount=research.mount(el)
  const newest=research.refresh()
  pending[1].resolve({day:'2025-07-11',stocks:[{symbol:'002466.SZ',close:27,m24:21}]})
  await newest
  pending[0].resolve({day:'2025-07-04',stocks:[]})
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(list.innerHTML,/最新截面 2025-07-11/)
  const failed=research.refresh()
  pending[2].reject(new Error('unavailable'))
  await failed
  assert.doesNotMatch(list.innerHTML,/27\.00/)
  assert.match(list.innerHTML,/20\.00/)
  const last=research.refresh()
  unmount()
  pending[3].resolve({day:'2025-07-18',stocks:[]})
  await last
  assert.equal(controls.size,0)
  assert.equal(research.has('day1'),true)
})
