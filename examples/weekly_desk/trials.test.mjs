import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const source=(await Promise.all(['swing','layout','trials'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {txRisk,txChecked,txJournal}=Function('esc',source+';return {txRisk,txChecked,txJournal}')(String)

test('空仓暂停给出复核原因，前瞻账户不展示事后重排',()=>{
  const a={average_exposure:.12,paused:true,risk_review:{cash_pause:3,cash_since:'2026-08-07',
    longest:3,drawdown:-.31,positive:'600002.SH',gain:50000,flat_days:15,pause_days:5,deferred:0},
    sensitivity:{exclude:{cagr:.1,dd:-.2,excluded:'600002.SH'}}}
  const text=txRisk(a,false,true)
  assert.match(text,/空仓暂停 · 需复核/)
  assert.match(text,/不能|无法自行/)
  assert.match(text,/全期剔除/)
  assert.doesNotMatch(text,/NaN|undefined|Infinity/)
  assert.doesNotMatch(txRisk(a,true,true),/全期剔除|顺序倒置/)
})
test('试验簿拒绝错周、用历史代替前瞻和晚于当周的结算',()=>{
  const week={day:'2026-12-25',source_id:'x'}
  const x={version:'reading-1',meta:week,cutoff:'2026-12-18',progress:{through:week.day,observed:0,records:[],pending:0,first:'2026-01-02'}}
  assert.equal(txChecked(x,week),x)
  assert.match(txJournal(x,{}),/还没有走满/)
  assert.throws(()=>txChecked(x,{...week,source_id:'y'}))
  x.progress.records=[{day:'2026-12-11',due:week.day}]
  assert.throws(()=>txChecked(x,week))
  x.progress.records=[{day:'2026-12-25',due:'2027-01-22'}]
  assert.throws(()=>txChecked(x,week))
})
