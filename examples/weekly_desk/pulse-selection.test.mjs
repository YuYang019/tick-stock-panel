import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
const src=(await Promise.all(['recap','pulse','pulse-nav','weekly-focus'].map(f=>
 readFile(new URL(f+'.js',import.meta.url),'utf8')))).join('\n')
const api=Function(src+';return {pdFeed,pdKeys,pdExport,pdSelected,wfDirections,'+
 'section:(...v)=>pdSection(...v),link:(...v)=>pdLink(...v),resolve:(...v)=>pdResolve(...v)}')()
const day='2026-12-25',follow='2026-12-29',a='600001.SH',b='600002.SH',c='600003.SH',d='600004.SH'
function fixture(){
 const stocks={[a]:{name:'第一家'},[b]:{name:'第二家'},[c]:{name:'小银行',l1_name:'银行'},[d]:{name:'中坚'}}
 const group=(name,kind,keys,leaders,gain)=>({name,kind,keys,leaders,gain,focus:{checks:[]},stage:'扩散',scope_id:name,
    stats:{total:keys.length,high:1,up:1,valid:2,active:1,volumes:2,share:true}})
 const joint=group('共同成分','交集',[a,b],[a,b],.08)
 const X=group('X<&','概念',[a,b,c],[a,b,c],.2)
 const Y=group('细分 A','概念',[a,b,d],[a,b,d],.1)
 const L=group('单股未带队','三级行业',[d],[],.5)
 const Z=group('原有','三级行业',[a,d],[d],.3)
 const K=group('其他','三级行业',[a,b,c,d],[c,a],.1)
 L.first_in_4w=true;Z.first_in_4w=null;K.first_in_4w=true
 const p={day,concept_day:day,sessions:18,follow,coverage:{status:'complete',as_of:day,expected:7,covered:7,missing:0},
   bundles:[[joint,X,Y],[K],[Z],[L]],archive:[],
   stocks:Object.fromEntries([a,b,c,d].map((k,i)=>[k,{recent:i,streak:i===1?2:3,price:10}]))}
 K.joint={comparable:[a,b,c,d],hits:[a,c,d],outside:[d],previous:'2026-12-28',paired:[a,c,d],added:[c],exited:[],exit_reasons:{}}
 K.past={down_weeks:3,beat_weeks:1,weeks_above:4}
 const ui={preferences:{bank:true,exclude:[]}}
 return {ui,s:{day,stocks,lines:{day,pulse:p}},p,K,Y,L}
}
test('过期或确实缺组的概念单列，显示范围不改变周收代表选择',()=>{
 const {ui,s,p}=fixture()
 const before=api.wfDirections(p,k=>k!==c).map(x=>x.name)
 assert.equal(before[0],'X<& · 细分 A')
 p.coverage={status:'partial',as_of:day,expected:7,covered:6,missing:1}
 assert.equal(api.pdFeed(ui,s).some(x=>x.g.kind==='交集'),false)
 assert.equal(api.section(ui,s,'history')[0].name,before[0])
 assert.deepEqual(api.wfDirections(p,k=>k!==c).map(x=>x.name),before)
 p.coverage={status:'unknown'}
 assert.equal(api.section(ui,s,'history').length,0)
 p.concept_day='2026-11-30'
 assert.equal(api.section(ui,s,'history').length,1)
 assert.equal(api.wfDirections(p,k=>k!==c).length,0)
 assert.equal(api.section(ui,s,'all').length,3)
})
test('新入围只取周收已核对的三级行业，允许无前排，搜索尊重偏好',()=>{
 const {ui,s,p}=fixture()
 assert.deepEqual(api.section(ui,s,'first').map(x=>x.name),['单股未带队','其他'])
 p.bundles.reverse()
 assert.equal(api.section(ui,s,'first')[0].g.leaders.length,0)
 ui.pdQuery='中坚'
 assert.equal(api.section(ui,s,'all').length,4)
 ui.pdQuery='600003'
 assert.equal(api.section(ui,s,'all').length,0)
 ui.pdQuery='细分 A'
 assert.equal(api.section(ui,s,'all').length,1)
 assert.equal(api.section(ui,s,'first').length,2)
})
test('跨日交换组序与两原组顺序仍能定位原分支，消失或跨周不可默认回第一卡',()=>{
 const {ui,s,p,Y}=fixture()
 const ref=api.link(p,0,2,d)
 assert(!/["<>]/.test(ref))
 p.bundles[0]=[p.bundles[0][0],Y,p.bundles[0][1]]
 p.bundles.reverse()
 assert(api.resolve(ui,s,ref))
 assert.equal(api.pdSelected(ui,s).g,Y)
 assert.equal(api.pdSelected(ui,s).part,1)
 assert(api.pdKeys(ui,s,Y).includes(d))
 p.bundles.reverse()
 assert.equal(api.pdSelected(ui,s).g,Y)
 p.bundles.shift()
 assert(api.pdSelected(ui,s).unavailable)
 assert.equal(api.pdSelected(ui,s).g,undefined)
 assert(!api.resolve(ui,s,ref))
 const t=fixture()
 t.s.day=t.p.day='2027-01-08'
 assert(!api.resolve(t.ui,t.s,ref))
})
test('名单按偏好过滤，公开证据仍是全组，周收与首日无法比较不能导出为零',()=>{
 const {ui,s,K,p}=fixture(), item=api.pdFeed(ui,s).find(v=>v.g===K)
 assert.deepEqual(api.pdKeys({...ui,pdTab:'added'},s,K),[])
 assert.deepEqual(api.pdKeys({...ui,pdTab:'outside'},s,K),[d])
 assert.deepEqual(api.pdKeys({...ui,pdAll:true,pdTab:'hits'},s,K),[a,d])
 p.coverage.privateMemo='secret'
 K.joint.notes='secret'
 const r=api.pdExport(s,K,item)
 assert(!JSON.stringify(r).includes('secret'))
 assert.equal(r.sample.length,4)
 assert.deepEqual(r.joint.added,[c])
 assert.equal(r.coverage.expected,7)
 assert.equal(r.scopeId,K.scope_id)
 assert.equal(r.past.weeks_above,4)
 assert.equal(r.firstIn4w,true)
 K.joint.previous=null;K.joint.added=null
 assert.equal(api.pdExport(s,K,item).joint.added,null)
 p.follow=null
 assert.equal(api.pdExport(s,K,item).joint,null)
})

test('旧入口与筛选状态都拒绝跨成员修订的同名方向',()=>{
 const {ui,s,p,Y}=fixture()
 Y.member_version='first'
 const ref=api.link(p,0,2,d)
 assert(api.resolve(ui,s,ref))
 Y.member_version='revised'
 assert.equal(api.resolve(ui,s,ref),false)
 assert.equal(api.pdSelected(ui,s).unavailable,true)
})

test('刷新后已经消失的增减标签回到可用名单，不能留下一张空表',()=>{
 const {s,ui,K}=fixture()
 assert.deepEqual(api.pdKeys({...ui,pdTab:'exited',pdAll:true},s,K),[a])
 K.joint.paired=[]
 assert.deepEqual(api.pdKeys({...ui,pdTab:'added',pdAll:true},s,K),[a])
 K.joint.comparable=[]
 assert.deepEqual(api.pdKeys({...ui,pdTab:'hits',pdAll:true},s,K),[a])
})

test('无周收前排的行业默认可查活跃股，即使当天放量突破为零',()=>{
 const {s,ui,L,p}=fixture()
 L.joint={comparable:[d],hits:[],outside:[],paired:[d],previous:'2026-12-28',added:[],exited:[]}
 assert.deepEqual(api.pdKeys(ui,s,L),[d])
 assert.deepEqual(api.pdKeys({...ui,pdTab:'hits',pdAll:true},s,L),[])
 L.weak=true
 L.leaders=[d]
 assert.deepEqual(api.pdKeys(ui,s,L),[d])
 p.follow=null
 assert.deepEqual(api.pdKeys(ui,s,L),[d])
})
