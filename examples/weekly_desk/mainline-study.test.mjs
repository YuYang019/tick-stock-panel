import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
const {JSDOM}=createRequire(new URL('../../frontend/package.json',import.meta.url))('jsdom')
const parts=['weekly_desk','swing','layout','deep_research','mainline-report','mainline-study']
const source=(await Promise.all(parts.map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const api=Function(source.replace('export default weeklyDeskPack','')+';return {mrPrompt,mrPreview,mrOpen,mrReport,mrReview,mrTaskMatch,mrHistory,mrTeam,mrUpdateData}')()
const day='2026-12-25',through='2026-12-29',key='dc:'+'a'.repeat(64),id='b'.repeat(64)
const code='600011.SH'
function fixture(){
 const symbol={symbol:code,name:'测试公司',role:'原价格领先',close:53,change:.06,amount_ratio:1.8,industry:'软件',valuation:{total_mv:200,pe_ttm:33},method:{name:'软件',checks:'核实续费',valuation:'现金流',reversal:'回款转弱'}}
 const group={name:'方向<script>',scope_id:key,member_version:'m',leaders:[code],stage:'扩散',size:10,stats:{valid:10,up:9},
    joint:{hits:[code],outside:[],comparable:[code],added:[code],previous:'2026-12-28',paired:[code]}}
 const t={task_id:id,schema:'weekly.mainline.v1',scope:group,scope_id:key,through,day,lane:'overview',as_of:through,
    cutoff:through+'T15:00:00+08:00',week_cutoff:day+'T15:00:00+08:00',source_id:'src',symbols:[code],subjects:[symbol],
    market:{state:'mixed'},cycle:{state:'up'},members:[symbol],branches:[],coverage:{status:'complete',as_of:day},label:'综合研判',basis:'按周收',questions:['核实需求'],instructions:['仅采用原始资料'],title:'谁能赚到钱？'}
 const draft={schema:'weekly.mainline.finding.v1',task_id:id,scope_id:key,through,as_of:through,lane:'overview',thesis:'<img src=x>未证实',missing:'原始公告',status:'待核实',earnings:'未知',expectation:'未确认',change:'无新事实',counter:'缺回款',pricing:'待查',invalidate:'销售停滞',next_check:'看年报',review_on:null,sources:[],companies:[{symbol:code,profit:'未披露',evidence:'待查',risk:'收入',source_no:null}]}
 const prior={id:'c'.repeat(64),title:group.name,day,result:{...draft,through:day,thesis:'绝密旧结论'},subjects:[symbol],delta:{available:true,reasons:['到期'],through,from_day:day}}
 const s={source_id:'src',day,stocks:{[code]:symbol},lines:{day,pulse:{day,follow:through,stocks:{},bundles:[[group]]}}}
 return {group,t,s,draft,prior}
}
test('网页提问不附私人档案，明确同意才把原假设放入增量，独立反方始终隔离',()=>{
 const {t,prior}=fixture()
 const prompt=api.mrPrompt(t,prior)
 assert.match(prompt,/原价格领先/)
 assert.match(prompt,/2026-12-29/)
 assert(!prompt.includes('绝密'))
 assert(!api.mrPrompt({...t,lane:'challenge'},prior).includes('绝密'))
 assert(api.mrPrompt({...t,lane:'update'},prior).includes('绝密旧结论'))
 assert(!api.mrPrompt({...t,lane:'update'}).includes('绝密旧结论'))
})
test('拒绝错周、错组、未来来源、伪造字段，报告转义且能看到反证',()=>{
 const {t,draft}=fixture()
 for(const override of [{task_id:'c'.repeat(64)},{through:day},{lane:'update'},{status:'增强'},{earnings:'上调'},{holdings:['secret']},
   {companies:[]},{review_on:through},{sources:[{url:'https://example.org/test',title:'样例',published_at:through+'T15:00:01+08:00'}]}]){
    assert.throws(()=>api.mrPreview({...draft,...override},t))
 }
 const v=api.mrPreview(draft,t)
 const el=JSDOM.fragment(api.mrReport(v,t.subjects))
 assert(!el.querySelector('img'))
 assert(el.textContent.includes('缺回款'))
 assert(el.textContent.includes('看年报'))
})
test('同名成员修订、盘后错期拒用，迟到请求不覆盖切换后的反方研究',async()=>{
 const {s,t,group}=fixture()
 assert(api.mrTaskMatch(t,s,group,'overview'))
 assert(!api.mrTaskMatch({...t,through:day},s,group,'overview'))
 assert(!api.mrTaskMatch(t,s,{...group,member_version:'changed'},'overview'))
 const dom=new JSDOM('<section class="sheet"><div id="target"></div></section>')
 const dest=dom.window.document.querySelector('#target')
 const requests=[]
 const ctx={api:{extensionRequest:(ext,url)=>new Promise(resolve=>requests.push({url,resolve}))}}
 const stop=api.mrOpen(dest,ctx,s,group,()=>{},()=>{})
 const btn=dest.querySelector('[data-mr-lane=challenge]')
 btn.click()
 assert.equal(requests.length,2)
 requests[1].resolve({meta:{source_id:'src',day},research_task:{...t,title:'反方问题',lane:'challenge',label:'独立反方'}})
 await new Promise(r=>setImmediate(r))
 requests[0].resolve({meta:{source_id:'src',day},research_task:t})
 await new Promise(r=>setImmediate(r))
 assert(dest.textContent.includes('反方问题'))
 assert(!dest.textContent.includes('谁能赚到钱'))
 assert(!dest.querySelector('script'))
 stop()
})

test('三份任务取同一公开样本，每个角色单独回传，不混入原结论',()=>{
 const {t,prior}=fixture()
 t.evidence_id=id
 const assignments=['industry','valuation','challenge'].map((lane,i)=>({
   lane,label:lane,title:lane,questions:[lane],task_id:String(i).repeat(64),
   response_template:{scope_id:t.scope_id,through:t.through,lane,task_id:String(i).repeat(64)},extra:'绝密'
 }))
 const pack=api.mrTeam(t,assignments)
 assert.equal(pack.tasks.length,3)
 assert(!JSON.stringify(pack).includes('绝密'))
 for(const u of pack.tasks){
   assert.equal(u.evidence_id,t.evidence_id)
   assert.equal(u.symbols,t.symbols)
   assert.equal(u.task_id,u.response_template.task_id)
   assert(!api.mrPrompt(u,prior).includes('绝密'))
 }
 assignments[2].response_template.through=day
 assert.equal(api.mrTeam(t,assignments),null)
 assert.equal(api.mrTeam({...t,lane:'update'},assignments),null)
})
test('旧版核对、归档引文和增量预览保持时间边界',()=>{
 const {t,prior,draft}=fixture()
 t.lane='update'
 prior.delta={...prior.delta,added:[code],paired:5,exited:[],quotes:[{symbol:code,name:'样例',before:11,now:18,lost:false}]}
 prior.scope=t.scope
 prior.when='2026-12-28T18:00:00+08:00'
 prior.backfilled=true
 const ok=api.mrUpdateData(t,prior)
 assert.equal(ok.backfilled,true)
 assert.equal(ok.saved_at,prior.when)
 assert(ok.details[0].includes('样例'))
 assert.equal(api.mrUpdateData(t,{...prior,result:draft}),null)
 assert.equal(api.mrUpdateData(t,{...prior,delta:{...prior.delta,available:false}}),null)
 assert.equal(api.mrUpdateData(t,{...prior,scope:{...t.scope,member_version:'other'}}),null)
 assert.equal(api.mrUpdateData(t,{...prior,result:{...prior.result,lane:'challenge'}}),null)
 const row=JSDOM.fragment(api.mrHistory({items:[prior],total:1},0))
 assert(row.textContent.includes('后补记录'))
 assert(row.textContent.includes('样例'))
 assert(!row.querySelector('script'))
 const src={title:'示例原文',url:'https://example.org/test',published_at:through+'T07:00:00Z'}
 t.lane='overview'
 const cited={...draft,thesis:'样例 [1]',sources:[src],status:'增强',expectation:'文件 [1]',earnings:'上调'}
 assert.equal(api.mrPreview(cited,t).status,'增强')
 assert.throws(()=>api.mrPreview({...cited,companies:[{...draft.companies[0],evidence:'错误引用 [2]'}]},t))
 assert.throws(()=>api.mrPreview({...cited,expectation:'未引用'},t))
})
