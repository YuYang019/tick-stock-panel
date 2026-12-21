import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const source=(await Promise.all(['swing','layout','reading','study'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {rdRows,rdEfficiency,rdPublic,rdPrior,rdStudyResults,rdMethods,rdPath,rdSurge}=Function('esc',source+';return {rdRows,rdEfficiency,rdPublic,rdPrior,rdStudyResults,rdMethods,rdPath,rdSurge}')(String)

test('上涨效率先判断方向、缺价和无波动，再按同一截面分档',()=>{
  const rate=(er,er_pct)=>rdEfficiency({er,er_pct,er_total:150})
  assert.equal(rate(-1,99),'净下行')
  assert.equal(rate(0,90),'涨跌相抵')
  assert.equal(rdEfficiency({flat:true}),'没有波动')
  assert.equal(rdEfficiency({}),'资料不足')
  assert.equal(rdEfficiency({er:.5,er_total:2,er_pct:100}),'样本不足')
  assert.equal(rate(.22,67),'高')
  assert.equal(rate(.18,42),'一般')
  assert.equal(rate(.05,22),'低')
  assert.equal(rdPath({reason:'direction',gain26:.2}),'趋势未转正')
  assert.equal(rdSurge({gain1:.3,gain4:.17}),'本周拉起')
  assert.ok(Math.abs(rdPrior({gain1:.3,gain4:.17})+.1)<1e-10)
})

test('全榜先排后分页，未入路径仍有爆发力，恢复原序不修改选位与规则',()=>{
  const a=Array.from({length:23},(_,i)=>({symbol:String(i),rank:i+1}))
  const s={stocks:{},quality:{rows:{}}}
  for(const [i,{symbol:k}] of a.entries()){
    s.stocks[k]={rps:60+i,r13:i===1?.5:i===2?null:.52,close:10+i,m10:10}
    s.quality.rows[k]={reading:{rank:i===21?1:null},burst:{pct1:i,pct4:100-i}}
  }
  const frozen=structuredClone(s)
  const list=(rdMode,rdCap=false)=>rdRows({rdMode,rdCap,rules:{maxGain:.5}},s,a).map(r=>r.symbol)
  assert.equal(list('one')[0],'22')
  assert.equal(list('strength')[0],'22')
  assert.equal(list('four')[0],'0')
  assert.equal(list('path')[0],'21')
  assert.equal(list('position')[0],'1')
  assert.deepEqual(list('base',true),['1'])
  assert.deepEqual(list('base'),a.map(r=>r.symbol))
  assert.equal(a[0].symbol,'0')
  assert.deepEqual(s,frozen)
})

test('公开问题白名单不含账户、筛选或后续表现，实证覆盖三档期限与十一种方法',()=>{
  const s={day:'2026-12-04',stocks:{A:{name:'公开公司',close:14,holding:'秘密',r13:.25}},
    insights:{source_id:'v',rows:{A:{h4:12,note:'秘密'}}},quality:{rows:{A:{reading:{er:-.2,account:'秘密'}}}},
    future:{A:{gain:'秘密'}},watches:['秘密']}
  const a=rdPublic(s,['A'])
  assert.match(a.prompt,/公开公司/)
  assert.match(a.prompt,/净下行/)
  assert.doesNotMatch(JSON.stringify(a),/秘密|future|holding|watches/)
  assert.deepEqual(Object.values(rdStudyResults).map(g=>g.weeks),[456,447,434])
  assert.equal(rdMethods.length,11)
  assert.ok(Object.values(rdStudyResults).every(g=>g.rows.length===11))
})
