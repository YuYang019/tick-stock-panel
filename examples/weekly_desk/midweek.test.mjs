import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const code=(await Promise.all(['midweek','recap','insights'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const methods=Function('cutoff','swingValidDay',code+';return {wmScore,wmSelect,wmRows,wmFresh,wmShowing}')(
  ()=>'2026-04-16',s=>/^2026-04-\d{2}$/.test(s))
const {wmScore,wmSelect,wmRows,wmFresh,wmShowing}=methods

function setup(){
  const k='600001.SH',day='2026-04-10'
  const d={recent:[99,104,106],ma:[103,100,98],close:106,ratio5:2}
  const s={day,stocks:{[k]:{close:99,m10:103}},priority:{},insights:{rows:{[k]:{h4:102,scores:{general:{coverage:90,total:80}}}}}}
  const ui={canFollow:true,rounds:{},obsPref:'auto',tape:{tracking:{day:'2026-04-14',days:[day,'2026-04-13','2026-04-14'],stale:false,rows:{[k]:d}}}}
  return {ui,s,k,d}
}
test('two actual closes inside the current week, cap volume and preserve missing coverage',()=>{
  const {ui,s,k,d}=setup()
  assert.deepEqual(wmScore(ui,s,{k}).parts,[36,25,15,15])
  d.ratio5=.72;d.ma[1]=107
  d.recent=[99,106]
  ui.tape.tracking.days.splice(1,1)
  assert.deepEqual(wmScore(ui,s,{k}).parts,[36,12,10,7.2])
  s.insights.rows[k].scores.general.coverage=79
  assert.equal(wmScore(ui,s,{k}).score,null)
})
test('selections keep two repairs and two surges, preserve rank and respect the sector cap',()=>{
  const pool=Array.from({length:22},(_,i)=>({k:String(i),score:i===19?null:99-i,kind:i===10||i===11?'收复':'突破',industry:i<4?'A':String(i),parts:[25,15,15,15],change:i*.01,d:{ratio5:2}}))
  const {all,picks}=wmSelect(pool,new Set(['4']),new Set(['5']))
  assert.deepEqual(picks.map(r=>r.k),['0','1','6','7','8','9','10','11','21','20'])
  assert.equal(picks[8].rank,21)
  assert.equal(all.length,pool.length)
  assert.equal(all.at(-1).rank,null)
  assert(!pool.some(r=>r.slot))
  assert.equal(wmSelect(pool.slice(0,4),new Set(),new Set()).picks.length,2)
  const rows=wmRows({midScope:'star',watches:new Set(['7','16']),midSort:'change',midDir:-1},{},{all,picks})
  assert.deepEqual(rows.map(r=>r.k),['16','7'])
})
test('auto follows fresh sessions, history and delayed tape stay separate from a manual choice',()=>{
  const {ui,s}=setup()
  assert(wmFresh(ui,s)&&wmShowing(ui,s))
  ui.obsPref='week'
  assert(!wmShowing(ui,s))
  ui.obsPref='auto'
  ui.tape.tracking.stale=true
  assert(!wmShowing(ui,s))
  ui.tape.tracking.stale=false
  ui.tape.tracking.day='2026-04-17'
  assert(!wmShowing(ui,s))
  ui.obsPref='mid';ui.canFollow=false
  assert(!wmShowing(ui,s))
})

test('score comparison has no reserved seats and keeps the original order intact',()=>{
  const pool=Array.from({length:14},(_,i)=>({k:String(i),score:90-i,kind:i>10?'收复':'突破',industry:String(i),parts:[20,12,5,5],change:.01,d:{ratio5:1}}))
  const args=[pool,new Set(['0']),new Set(['1'])]
  const original=wmSelect(...args).picks.map(r=>r.k)
  assert.deepEqual(wmSelect(...args,true).picks.map(r=>r.k),pool.slice(2,12).map(r=>r.k))
  assert.notDeepEqual(original,pool.slice(2,12).map(r=>r.k))
  assert.deepEqual(wmSelect(...args).picks.map(r=>r.k),original)
})
