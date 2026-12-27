import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source=(await Promise.all(['swing','layout','rules','priority','reading','study','focus'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {policy,explain,order,select,read,scoreSummary,trial,fcBuckets,rdPriorRows,rdPrior}=Function('esc',source+';return {policy:wdMarketPolicy,explain:fcMarketExplanation,order:rdRows,select:rdChooseOrder,read:fcReadKey,scoreSummary:rdStudySummary,trial:wdRuleDefaults.trial,fcBuckets,rdPriorRows,rdPrior}')(x=>x??'')
test('市场说明区分开新仓和给已有持仓加仓，并尊重试仓开关',()=>{
  for(const state of ['dry','side','down','missing']){
    const p=policy(state,{blockDry:true})
    assert.ok(p.paused)
    assert.match(p.label,/不开新仓/)
    assert.match(p.label,/不加仓/)
  }
  assert.equal(policy('up',{}).paused,false)
  assert.equal(policy('transition',{blockDry:true}).trial,true)
  assert.equal(policy('dry',{blockDry:false}).trial,true)
  assert.equal(policy('side',{blockDry:false}).trial,false)
  assert.equal(policy('dry',{}).paused,true)
  const day='2026-12-04',m={state:'dry',day,reason:'示例',return4:-.0332,close:4945.42,volume_ratio:.746,ma10:5153,ma20:5497,ma20_prev:5747}
  const ui={rules:{trial,blockDry:false,allowAdd:false}}
  const html=explain(ui,{day,market:m})
  assert.match(html,/空仓/);assert.match(html,/10%/);assert.match(html,/加仓.*关闭/)
  assert.doesNotMatch(html,/NaN|undefined|仅观察，暂停新增/)
  assert.doesNotMatch(explain(ui,{day,market:{day,state:'missing'}}),/NaN|undefined|缩量下跌/)
})
test('排序恢复不清搜索、涨幅范围、结构条件或对比对象',()=>{
  const ui={rules:{maxGain:.5},rdMode:'base',shortKeyword:'银行',rdCap:true,waveFilter:'leaders',sortBy:'',rdCodes:['AA']}
  const stocks={A:{r13:.15,rps:70},B:{r13:.1,rps:82},C:{r13:.51,rps:96}}
  const list=Object.keys(stocks).map((symbol,i)=>({symbol,rank:i+1,score:{total:90-i}}))
  const rows=()=>order(ui,{stocks},list).map(r=>r.symbol)
  select(ui,'rps');assert.deepEqual(rows(),['B','A'])
  select(ui,'path');assert.equal(ui.sortBy,'')
  select(ui,'score');assert.equal(ui.rdMode,'base')
  select(ui,'');assert.deepEqual(rows(),['A','B'])
  assert.equal(ui.shortKeyword,'银行');assert.equal(ui.waveFilter,'leaders')
  assert.deepEqual(ui.rdCodes,['AA']);assert.equal(ui.rdCap,true)
})
test('同一天同一事件读过后，新一周或不同事件仍是未读',()=>{
  const first=read('2026-11-27','watch','600100.SH','收复')
  assert.equal(first,read('2026-11-27','watch','600100.SH','收复'))
  assert.notEqual(first,read('2026-11-27','watch','600100.SH','失守'))
  assert.notEqual(first,read('2026-12-04','watch','600100.SH','收复'))
  assert.notEqual(first,read('2026-11-27','held','600100.SH','收复'))
})
test('评分回测的主要说明跟随选择的到期期限',()=>{
  for(const n of [4,13,26]){
    const html=scoreSummary(n)
    assert.match(html,new RegExp(n+' 周后'))
    assert.doesNotMatch(html,/undefined|NaN/)
    if(n!==13)assert.doesNotMatch(html,/13 周主检验/)
  }
  assert.match(scoreSummary(13),/6.60/);assert.match(scoreSummary(13),/1.91/)
})
test('持仓、我的关注和行业优先。扩展市场和只看未读不影响原始风险',()=>{
  const events=['held','watch','industry','market','market'].map((group,i)=>({group,read:i%2===0}))
  const brief=fcBuckets(events,false,false)
  assert.deepEqual(brief.mine,events.slice(0,2))
  assert.deepEqual(brief.view,events.slice(0,3))
  assert.deepEqual(brief.market,events.slice(-2))
  assert.deepEqual(fcBuckets(events,true,true).view,[events[1],events[3]])
  assert.deepEqual(fcBuckets(events,false,true).view,[events[1]])
  assert.deepEqual(fcBuckets(events.slice(-1),false,false).view,events.slice(-1))
  assert.deepEqual(fcBuckets([],true,true).view,[])
  assert.equal(events[0].read,true)
  assert.deepEqual(events.map(x=>x.group),['held','watch','industry','market','market'])
})
test('上期复核按上期原名单，不补当前强者。缺价不当零，日期和顺序不一致时拒绝显示',()=>{
  const day='2026-11-27',a='600032.SH',b='300111.SZ'
  const s={day:'2026-12-04',stocks:{[a]:{name:'甲',prev_close:10,close:11},'300222.SZ':{prev_close:5,close:9}}}
  const v={day,version:'priority-3',revision:'r',source_id:'prior',selected:[a,b],full:200,total:2,page:1,items:[{symbol:a,rank:1},{symbol:b,rank:2}]}
  const rows=rdPriorRows(s,day,v)
  assert.deepEqual(rows.map(r=>r.k),[a,b])
  assert.equal(rows[1].gain,null)
  assert.ok(Math.abs(rows[0].gain-.1)<1e-10)
  for (const diff of [{day:s.day},{revision:''},{source_id:''},{selected:[b,a]},{selected:[a,a]},{items:v.items.slice(1)},{items:[v.items[0],{symbol:b,rank:1}]},{full:1},{page:2}]){
    assert.throws(()=>rdPriorRows(s,day,{...v,...diff}),/上期/)
  }
  for(const b of [{gain1:.1,gain4:null},{gain4:.4,gain1:-1},{gain1:null,gain4:.2}])assert.equal(rdPrior(b),null)
})
test('同源归档可直接复核，缺上期时才按上期查询，过期请求不覆盖当前页面',async()=>{
  const show=Function('esc','friday',source+';return rdLastWeek')(String,s=>s)
  const day='2026-11-27',today='2026-12-04',k='000001.SZ'
  const prior={day,version:'priority-3',source_id:'prev',revision:'published',full:100,selected:[k],page:1,total:1,items:[{symbol:k,rank:1}]}
  const s={day:today,quality:{days:[day,today]},stocks:{[k]:{name:'示例',prev_close:10,close:10.5}},
    shortlist:{day:today,previous_day:day,previous_picks:prior}}
  const requests=[]
  const ctx={api:{extensionRequest:async(id,path)=>{requests.push(path);return prior}}}
  const node={isConnected:true}
  await show(node,ctx,s)
  assert.match(node.innerHTML,/\+5\.00%/)
  assert.deepEqual(requests,[])
  delete s.shortlist.previous_picks
  await show(node,ctx,s)
  assert.match(node.innerHTML,/固定 1 只/)
  assert.deepEqual(requests,['priority?view=picks&size=10&as_of='+day])
  s.shortlist.previous_picks={...prior,day:'2026-11-20'}
  await show(node,ctx,s)
  assert.equal(requests.length,2)
  const detached={isConnected:true}
  await show(detached,{api:{extensionRequest:async()=>{detached.isConnected=false;return prior}}},s)
  assert.doesNotMatch(detached.innerHTML,/示例|一周平均涨跌/)
})
