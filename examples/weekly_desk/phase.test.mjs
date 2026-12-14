import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const source=await readFile(new URL('phase.js',import.meta.url),'utf8')
const {phaseSummary,phaseDetail,phasePublic,phaseForRoute,phaseStyles}=await import(
  'data:text/javascript;base64,'+Buffer.from(source).toString('base64'))

const day='2026-09-18'
const watch={rank_n:367,sigma_percentile:.7356948228882834,high_vol:false}
const retry={rank_n:432,sigma_percentile:.7569444444444444,high_vol:true}
const p={
  day,close:41.52,week_low:35.49,week_high:41.70,c4:41.01,h4:45.99,
  c4_week:'2026-08-21',h4_week:'2026-08-21',above_c4:true,h4_state:'inside',up_to_h4:.1076589595,
  prior_runup:2.501799,base_close:16.705698,base_week:'2026-04-03',high_price:58.50,high_week:'2026-07-03',
  run:true,lower:true,risk:true,sigma13:.141313,volume_ratio10:.800016,close_position:.971,heavy_lower:false,
  rank_scope:'return_watch',...watch,ranks:{return_watch:watch,retry},
  ma10:40.096,ma10_4w_ago:44.5418,ma10_direction:'down',structure:'mixed',
  prev_peak:58.5,prev_peak_week:'2026-07-03',prev_peak_confirmed_on:'2026-07-17',
  last_peak:45.99,peak_week:'2026-08-21',confirmed_on:'2026-09-04',
  prev_trough:28.55,prev_trough_week:'2026-06-12',prev_trough_confirmed_on:'2026-06-26',
  last_trough:32.33,trough_week:'2026-08-07',trough_confirmed_on:'2026-08-21',
  complete:true,next_test:null
}

test('old observations have no new controls and missing facts remain unknown',()=>{
  for(const old of [null,undefined,{},[],false]){
    assert.equal(phaseSummary(old),'')
    assert.equal(phaseDetail(old),'')
    assert.equal(phasePublic(old,day),null)
  }
  const partial={day,prior_runup:null,sigma13:.1,structure:'unknown'}
  assert.match(phaseSummary(partial),/前期位置未知/)
  assert.match(phaseDetail(partial),/10\.00%/)
  assert.match(phaseDetail(partial),/峰谷不足/)
  assert.doesNotMatch(phaseDetail(partial),/undefined|NaN|null|已越过|日均量为|前期涨幅大/)
})

test('as-of card separates closes and intraday highs and shows confirmation dates and counterevidence',()=>{
  const title=phaseSummary(p),card=phaseDetail(p)
  assert.match(title,/仅收复四周收盘高点.*前期涨幅大/)
  assert.doesNotMatch(title,/本组波动较高|<details/)
  assert.match(card,/^<details[^>]*><summary>/)
  for(const fact of [day,'41.52','41.01','41.70','45.99','10.77%','250.18%','14.13%','73.57%',
    '0.80 倍','367 只','2026-04-03','2026-09-04 确认','下周复核','低点仍在抬高','反证','十周线下行']){
    assert.ok(card.includes(fact),fact)
  }
  assert.doesNotMatch(card,/2026-09-24|2026-12-11|建议买入|确认站稳/)
  assert.deepEqual(phasePublic(p,day),p)
})

test('export requires an exact valid date and rejects future or contradictory anchors',()=>{
  const {day:_,...undated}=p
  assert.deepEqual(phasePublic({...undated,as_of:day},day),p)
  for(const bad of [undefined,'2026-09-11','2026-09-24','2026-02-29','2026-09-18T16:00:00+08:00']){
    assert.equal(phasePublic(p,bad),null)
  }
  for(const delta of [
    {as_of:'2026-09-11'},{base_week:p.high_week},{h4_week:day},{peak_week:day},
    {trough_confirmed_on:'2026-09-24'},{prev_peak_confirmed_on:'2026-07-01'},
    {next_test:{breakout_week:day,h4:45}}, {confirmed_on:'2026-02-29'}
  ]){
    assert.equal(phasePublic({...p,...delta},day),null)
    assert.equal(phaseDetail({...p,...delta}),'')
  }
  assert.equal(phasePublic({...p,confirmed_on:null},day).last_peak,null)
})

test('only scalar public facts and recognized route ranks survive nested hostile fields',()=>{
  const attack='<img onerror="alert(1)">'
  const object={...p,notes:attack,account:42,quantity:100,private:'secret',c4:{price:19},
    rank_scope:attack,h4_state:attack,ma10_direction:'__proto__',structure:'constructor',sigma13:Infinity,
    ranks:{bad:watch,retry:{...retry,private:'secret',cost:55},[attack]:retry},
    next_test:{breakout_week:'2026-09-11',h4:38,held:true,volume_ratio:.91,shrinking:true,secret:42}}
  const clean=phasePublic(object,day)
  assert.deepEqual(clean.ranks,{retry})
  assert.equal(clean.sigma13,null)
  assert.equal(clean.c4,null)
  assert.equal(clean.rank_scope,null)
  assert.doesNotMatch(JSON.stringify(clean)+phaseDetail(object)+phaseSummary(object),
    /<img|onerror|account|quantity|private|secret|cost|__proto__|constructor/)
  assert.equal(phasePublic(Object.create(p),day),null)
  assert.equal(phasePublic({...p,peak_week:attack},day),null)
})

test('only the selected original universe determines a volatility warning',()=>{
  const x=phaseForRoute(p,day,'retry')
  assert.match(phaseSummary(x),/本组波动较高/)
  assert.match(phaseDetail(x),/432 只，波动分位 75\.69%/)
  assert.equal(p.rank_scope,'return_watch')
  assert.deepEqual(p.ranks,{return_watch:watch,retry})
  for(const route of [null,'both','trend','constructor']){
    const noRank=phaseForRoute(p,day,route)
    assert.deepEqual(noRank.ranks,{})
    assert.doesNotMatch(phaseDetail(noRank),/波动分位/)
    assert.match(phaseDetail(noRank),/14\.13%/)
  }
  assert.equal(phaseForRoute(p,'2026-09-11','retry'),null)
  assert.doesNotMatch(phaseSummary({...p,sigma_percentile:.75,high_vol:true}),/本组波动较高/)
  assert.equal(phasePublic({...p,rank_n:3},day).sigma_percentile,null)
})

test('touch, rejection, close above and next-week retest are separate observations',()=>{
  assert.match(phaseSummary({...p,week_high:p.h4}),/触及/)
  assert.match(phaseSummary({...p,week_high:47,h4_state:'rejected'}),/越过盘中高后回落/)
  assert.match(phaseSummary({...p,week_high:48,close:47,h4_state:'above'}),/周收越过四周盘中高/)
  const next_test={breakout_week:'2026-09-11',h4:36.9,held:true,shrinking:true,volume_ratio:.87}
  assert.match(phaseDetail({...p,next_test}),/2026-09-11 越过 36\.90，本周缩量回踩守住/)
  for(const x of [{held:false},{held:null},{shrinking:false},{shrinking:null}]){
    assert.doesNotMatch(phaseDetail({...p,next_test:{...next_test,...x}}),/缩量回踩守住/)
  }
  const css=phaseStyles()
  assert.doesNotMatch(css,/<style|:host|!important/)
  assert.match(css,/minmax\(min\(100%/)
})
