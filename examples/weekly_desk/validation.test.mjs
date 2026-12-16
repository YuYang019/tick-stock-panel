import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const js=await readFile(new URL('validation.js',import.meta.url),'utf8')
const {wdVCheck,wdVCurves}=Function(
  'swingValidDay',js+'\nreturn {wdVCheck,wdVCurves}'
)(s=>/^\d{4}-\d\d-\d\d$/.test(s))

function report(){
  const keys=['A','B','C']
  return {
    version:'desk510-v1',kind:'historical',head:{start:'2025-01-03',day:'2025-01-10',revision:'b'.repeat(64)},
    accounts:keys.map(group=>({group,slots:2,cash:500,nav:990,dd:-0.01,average_exposure:.5,curve:[['2025-01-03',1000,0],['2025-01-10',990,-.01]]})),
    paired:{groups:keys.map(group=>({group}))}
  }
}
test('模拟对照必须在同一时间和名额下，切换截止日拒绝后续记录',()=>{
  const r=report()
  assert.equal(wdVCheck(r,2),r)
  assert.throws(()=>wdVCheck(r,2,'2025-01-03'))
  assert.throws(()=>wdVCheck(r,3))
  r.accounts[2].curve.shift()
  assert.throws(()=>wdVCheck(r,2))
  assert.throws(()=>wdVCheck({...report(),paired:{groups:[]}},2))
})
test('三条曲线保留每个估值日，单日零回撤也能显示',()=>{
  const {accounts}=report()
  for(const metric of ['dd','net']){
    const svg=wdVCurves(accounts,metric,'C')
    assert.equal(svg.match(/<polyline/g).length,3)
    assert.doesNotMatch(svg,/NaN|Infinity/)
  }
  for(const a of accounts)a.curve.pop()
  assert.doesNotMatch(wdVCurves(accounts,'dd','B'),/NaN|Infinity/)
})
