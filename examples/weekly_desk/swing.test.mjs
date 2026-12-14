import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'

const source=(await Promise.all(['weekly_desk','phase','swing'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {swingModel,swingList,swingMarket,swingView,swingDetail,swingTask,swingJournal,swingBreadth,swingReview}=
  await import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {swingModel,swingList,swingMarket,swingView,swingDetail,swingTask,swingJournal,swingBreadth,swingReview}').toString('base64'))
const day='2026-12-11'
const a='300760.SZ',b='688617.SH',c='603939.SH',d='605499.SH',e='000811.SZ'
const names=['迈瑞医疗','惠泰医疗','益丰药房','东鹏饮料','冰轮环境']
const stocks=[a,b,c,d,e].map((symbol,i)=>({symbol,name:names[i],l1_name:i<3?'医药生物':'其他',l3_name:'行业'+i,
  close:100,m10:80,rps:91,r13:.22,vol:1.2,pull:i===1,danger:i===2,account:'private',qty:400,
  phase_v1:{day,c4:95,h4:98,prior_runup:.4,secret:'private'}}))
const market={day,state:'dry',close:4974.14,ma10:5200,ma20:5462.08,ma20_prev:5680.17,return4:-.0166,volume_ratio:.7724,balance:'private'}
const trend={symbol:a,strong_weeks:12,trend_rank:5,cap_rank:2,first_trend:'2026-06-12',last_trend:day,first_trend_close:65,initial_close:65,reason:'入选',future13:.45}
const reversal={symbol:d,reversal_rank:1,strong_weeks:2,first_reversal:day,last_reversal:day,first_reversal_close:100,reason:'非趋势候选'}
const swing={version:'swing-v1',day,revision:'abc',since:'2017-12-29',ready:true,market,
  picks:[a,b,c],cap_picks:[c,a,b],shortlist:[b,c,a],reversal:[d],
  groups:[{name:'医药',code:'x',symbols:[a,b],count:2,total:4,secret:'private'}],
  candidates:[trend,{...trend,symbol:b,trend_rank:8,cap_rank:3},{...trend,symbol:c,trend_rank:1,cap_rank:1,first_trend:day},reversal]}
const report={day,stocks,swing}
const lead=[{symbol:e,name:'冰轮环境',rank:1,pnl:'private'},{symbol:d,rank:2}]
const model=swingModel(report,lead)
test('merge routes by symbol without losing order or confusing an unknown lead list with zero',()=>{
  assert.equal(model.rows.length,5)
  assert.deepEqual(swingList(model,'lead').map(x=>x.symbol),[e,d])
  assert.deepEqual(swingList(model,'trend').map(x=>x.symbol),[c,a,b])
  assert.deepEqual(swingList(model,'reversal').map(x=>x.symbol),[d])
  assert.deepEqual(swingList(model,'shortlist').map(x=>x.symbol),[b,c,a])
  assert.equal(swingBreadth(model,'trend').fresh,1)
  assert.equal(swingBreadth(model,'lead').fresh,null)
  assert.equal(swingBreadth(swingModel(report,null),'lead').total,null)
  assert.equal(swingBreadth(swingModel(report,[]),'lead').total,0)
})
test('filters preserve the original ranking and primary journal comparison',()=>{
  assert.equal(swingList(model,'all','new').length,2)
  assert.deepEqual(swingList(model,'all','repeat').map(x=>x.symbol).sort(),[a,b])
  assert.equal(swingList(model,'all','risk')[0].symbol,c)
  assert.equal(swingList(model,'all','pull')[0].symbol,b)
  assert.equal(swingList(model,'all','all','迈瑞')[0].trend_rank,5)
  assert.equal(swingList(model,'all','all','605499')[0].reversal_rank,1)
  const j=swingJournal(model)
  assert.deepEqual(j.picks.map(r=>r.symbol),[a,b,c])
  assert.equal(j.picks[0].rank,5)
  assert.deepEqual(j.candidates.find(r=>r.symbol===d).routes,['放量收复','背离与轮动'])
  assert.doesNotMatch(JSON.stringify(j),/private|future13/)
})
test('five regimes and missing index have distinct wording, no actions when data is missing',()=>{
  for(const [state,name] of Object.entries({dry:'缩量下跌',up:'强市',transition:'过渡',down:'下跌',side:'震荡',missing:'数据不足'})){
    assert.match(swingMarket({...market,state}),new RegExp(name))
  }
  assert.match(swingMarket(market),/77.24%/)
  assert.match(swingMarket(market),/仅观察/)
  assert.match(swingMarket({...market,state:'missing'}),/仅观察/)
  assert.match(swingMarket({...market,state:'transition'}),/放量收复/)
})
test('full public task contains the two intact lists, no account, later outcome, or personal decision',()=>{
  const t=swingTask({...model,manual:'private',qty:80,rows:model.rows.map(r=>({...r,cost:'private',pnl:9}))})
  assert.deepEqual(t.picks,[a,b,c])
  assert.deepEqual(t.cap_picks,[c,a,b])
  assert.equal(t.candidates.length,5)
  assert.equal(t.candidates.find(r=>r.symbol===d).first_reversal_close,100)
  assert.doesNotMatch(JSON.stringify(t),/private|manual|qty|future13|account|pnl|balance|secret/)
  assert.match(JSON.stringify(t),/反证/)
})
test('legacy, incomplete and mismatched snapshots cannot present a current machine list',()=>{
  assert.equal(swingModel({day,stocks}),null)
  for(const fields of [{ready:false},{day:'2026-12-18'},{candidates:[{...trend,last_trend:'2026-12-18'}]}])
    assert.equal(swingModel({...report,swing:{...swing,...fields}}),null)
  assert.equal(swingModel({...report,swing:{...swing,market:{...market,day:'2026-12-18'}}}).market.state,'missing')
})
test('render market and concentration, retain both original barriers and escape display values',()=>{
  const s=swingView(model,'picks')
  for(const x of ['迈瑞医疗','医药生物','缩量下跌','持续强度','市值对照','本周研究'])assert.ok(s.includes(x),x)
  assert.ok(s.indexOf('迈瑞医疗')<s.indexOf('惠泰医疗'))
  const detail=swingDetail(model,{...model.rows.find(r=>r.symbol===a),reason:'<img src=x>',name:'<b>甲</b>'})
  for(const x of ['2026-06-12','65.00','95.00','98.00','&lt;img'])assert.ok(detail.includes(x),x)
  assert.doesNotMatch(detail,/<img|<b>甲|undefined|NaN/)
})

test('mounted panel merges only its own week, leaves the journal on original picks and disposes cleanly',async t=>{
  // The standalone public bundle has no dependencies. Exercise DOM events when the host frontend is installed.
  const {createRequire}=await import('node:module')
  const fromFrontend=createRequire(new URL('../../frontend/package.json',import.meta.url))
  try{fromFrontend.resolve('jsdom')}catch{return t.skip('DOM test needs the frontend dev dependencies')}
  const {JSDOM}=fromFrontend('jsdom')
  const extras=(await Promise.all(['changes','decisions'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
  const {mountSwing}=await import('data:text/javascript;base64,'+Buffer.from(source+'\n'+extras+'\nexport {mountSwing}').toString('base64'))
  const dom=new JSDOM('<section></section>')
  dom.window.HTMLElement.prototype.scrollIntoView=()=>{}
  const host=dom.window.document.querySelector('section')
  const get=key=>host.querySelector('[data-sw-'+key+']')
  const slot=()=>host.querySelector('[data-wdj-slot]')
  let details,opened=0
  const pane=mountSwing(host,{ui:{openStockPreview:x=>{details=x.symbol}}},{openHoldings:()=>opened++})
  pane.load(report)
  assert.equal(get('export').disabled,true)
  pane.lead('2026-12-04',lead)
  assert.equal(slot(),null)
  await Promise.resolve()
  pane.lead(day,lead)
  assert.equal(slot().options.length,3)
  get('order="cap_picks"').click()
  assert.equal(get('cards').querySelector('button').dataset.swStock,c)
  assert.match(slot().options[0].textContent,/迈瑞医疗/)
  get('route="lead"').click()
  assert.equal(get('results').querySelectorAll('button').length,2)
  get('query').value='东鹏'
  get('query').dispatchEvent(new dom.window.Event('input'))
  assert.equal(get('results').querySelectorAll('button').length,1)
  get('results').querySelector('button').click()
  get('chart').click()
  assert.equal(details,d)
  get('book').click()
  assert.equal(opened,1)
  get('export').click()
  const markdown=get('handoff').querySelector('textarea').value
  assert.match(markdown,/迈瑞医疗/)
  assert.doesNotMatch(markdown,/private|future13/)
  pane.clear()
  pane.lead(day,lead)
  assert.equal(host.childElementCount,0)
  pane.load(report)
  pane.lead(day,null)
  assert.match(get('counts').textContent,/缺数/)
  pane.dispose()
  pane.load(report)
  assert.equal(host.childElementCount,0)
  dom.window.close()
})

test('entry check leaves the research list intact and applies the gain cap only to strong-market entries',()=>{
  const check=(state,r13,adv20=12000000)=>swingReview({market:{state}},{stock:{r13},adv20,trend_rank:1,reversal_rank:1})
  assert.match(check('dry',.25),/暂停新增/)
  assert.match(check('transition',.7),/10%/)
  assert.match(check('up',.5),/空位/)
  assert.match(check('up',.501),/跳过/)
  assert.match(check('up',.12,null),/暂停新增/)
})
