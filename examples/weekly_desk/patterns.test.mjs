import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const src=await readFile(new URL('patterns.js',import.meta.url),'utf8')
const {check,chart,proof}=Function('swingValidDay','weeklyUI',src+';return {check:ptCheck,chart:ptChart,proof:ptProof}')(
  d=>/^\d{4}-\d\d-\d\d$/.test(d),{num:v=>v.toFixed(2)})
const d=n=>'2025-01-'+String(n).padStart(2,'0')
const days=[1,2,3,4,5,6,7,8].map(n=>({day:d(n),close:n===8?9:11}))
const e={kind:'c3',day:d(7),anchor:d(6),level:10,low:10.2,delay:1,zone:[d(1),d(3),9.8,10],points:[[d(1),10],[d(2),9.8],[d(4),11],[d(6),10.2]]}

test('中枢、笔端点和确认日必须在可见日期内，先显示确认再标失守',()=>{
  assert.ok(check(e,d(7)))
  assert.ok(!check(e,d(6)))
  assert.ok(!check({...e,zone:[d(1),d(8),9,10]},d(7)))
  assert.ok(!check({...e,points:[...e.points,[d(8),11]]},d(8)))
  const x=chart(e,days,6)
  assert.equal(x.options.pattern.zone.high,10)
  assert.equal(x.options.markers.at(-1).date,d(7))
  assert.equal(x.lost,undefined)
  assert.match(proof(e,x),/缠论三买/)
  assert.doesNotMatch(proof(e,x),/跌破/)
  assert.equal(chart(e,days,7).lost.day,d(8))
})

test('VCP 按实际收缩次数显示，分段计算跌幅及成交量',()=>{
  const v={kind:'vcp',day:d(7),points:[[d(1),10],[d(2),8],[d(4),10],[d(5),9],[d(7),11]],
    depths:[.2,.1],volume:1.8,dry:.6,level:10}
  assert.ok(check(v,d(7)))
  const x=chart(v,days,6)
  assert.deepEqual(x.options.markers.map(a=>a.label),['20.0%','10.0%','放量突破'])
  assert.match(proof(v,x),/60.0%/)
  assert.match(proof(v,x),/1.80 倍/)
  assert.ok(!check({...v,depths:[.2,.1,.05]},d(7)))
})

test('列表和诊断独立记忆，浏览器禁用存储时仍能开关',()=>{
  const saved=new Map()
  const create=store=>Function('localStorage',src+';return ptVisibility')(store)
  const store={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}
  const toggle={setAttribute(k,v){this[k]=v}}
  let hidden
  const mount=(use,part)=>use(toggle,part,'形态',v=>{hidden=v})
  const use=create(store)
  mount(use,'board')
  assert.equal(hidden,false)
  toggle.onclick()
  assert.equal(toggle.textContent,'显示形态')
  assert.equal(toggle['aria-expanded'],'false')
  mount(use,'detail')
  assert.equal(hidden,false)
  mount(create(store),'board')
  assert.equal(hidden,true)
  const fallback=create(null)
  mount(fallback,'overlay')
  toggle.onclick()
  mount(fallback,'overlay')
  assert.equal(hidden,true)
  toggle.onclick()
  assert.equal(hidden,false)
})
