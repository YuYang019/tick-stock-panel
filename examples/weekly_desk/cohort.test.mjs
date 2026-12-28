import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const js=(await Promise.all(['swing','layout','study','carry','comparison','cohort'].map(k=>readFile(new URL(k+'.js',import.meta.url),'utf8')))).join('\n')
const {check,compare,review,link,participation,trades}=Function('esc',js+';return {check:crCheck,compare:crCompare,review:crPersonal,link:crLinkLedger,participation:crParticipation,trades:crTrades}')(String)
const start='2026-12-04',day='2026-12-11',a='600001.SH',b='600002.SH',c='600003.SH'
const s={day,stocks:{[a]:{name:'甲'},[b]:{name:'乙'}},insights:{source_id:'end'}}
const api={meta:{day,source_id:'end'},days:[start,day],start,weeks:1,covered:[start],rebuilt:false,
  public:{version:'priority-3',day:start,source_id:'prior',revision:'r',page:1,full:100,total:2,selected:[a,b],items:[{symbol:a,rank:1},{symbol:b,rank:2}]},
  rows:{[a]:{rank:1,name:'甲',gain:.2,first:start,peak:.2,low:.2},[b]:{rank:2,name:'乙',gain:null},[c]:{rank:null,name:'丙',gain:.8,peak:.8,low:.8,hit:day,peak_day:day}}}
test('名单不可替换，个人顺序保留，榜外赢家不塞回原榜',()=>{
 const x=check(s,api,1),shot={codes:[b,c],ranks:{[b]:2,[c]:18},picks:[a,b],causes:{[a]:'偏好过滤'}}
 assert.deepEqual(compare(x,null).map(r=>r.k),[a,b])
 assert.deepEqual(compare(x,shot).map(r=>r.k),[b,c])
 assert.equal(compare(x,shot)[0].gain,null)
 assert.equal(compare(x,shot)[1].rank,18)
 assert.equal(compare(x,null)[0].gain,.2)
 assert.equal(x.rows[c].rank,null)
 for(const v of [{weeks:4},{covered:[]},{covered:[start,start]},{meta:{day,source_id:'wrong'}},{days:[day,start]},{rows:{[c]:{...api.rows[c],hit:'2026-12-18'}}}]){
   assert.throws(()=>check(s,{...api,...v},1))
 }
})
test('回看不引用个人存储，未核实或模拟流水不能当成个人参与',()=>{
 const ui={canFollow:false,cw:{week(){throw Error('读取了私人记录')}}}
 assert.equal(review(ui,start),null)
 ui.canFollow=true
 ui.cw={week:()=>({shots:[],opened:[]})}
 assert.equal(review(ui,start).shots.length,0)
})
test('只有同一截止日的个人核对流水可关联，区别达标后建仓、分次退出和再入',()=>{
 const end='2026-12-18'
 const rows=[{symbol:a,day:start,qty:100},{symbol:a,day,qty:100},
   {symbol:a,day,qty:-100},{symbol:a,day,qty:-100},
   {symbol:a,day:end,qty:100},{symbol:b,day:end,qty:100}]
 const report={source:'private',cycles:[{symbol:a,start,exit:day,net:380,first:200,extra:180,sales:2,next_entry:end}],open_symbols:[a,b]}
 assert.equal(link({...report,source:'simulation'},rows,end),null)
 const book=link(report,rows,end)
 assert.deepEqual(book.fills.map(f=>f.action),['建仓','加仓','减仓','清仓','建仓','建仓'])
 assert.equal(participation(book,a,start,day,end),'达标前或当日有持仓记录')
 assert.equal(participation(book,b,start,day,end),'仅见达标后建仓')
 assert.equal(participation(book,c,start,day,end),'这份流水未见达标前持有')
 assert.equal(participation(book,a,start,day,day),null)
 assert.equal(participation(book,b,start,null,end),null)
 assert.match(trades(book,a,start,end),/380\.00.*已再入/)
 assert.match(trades(book,b,start,end),/未平仓位/)
 assert.match(trades(book,c,start,end),/未见这段/)
 assert.match(trades(book,a,start,day),/参与情况未知/)
})
test('重建缺失的起点榜不清空查价结果，失败可重试，旧请求不覆盖新期限',async()=>{
  const mount=Function('esc','friday',js+';return crMount')(String,s=>s)
  const ui={canFollow:false,cwReview:{n:1,home:false,i:0,deep:true,key:'',scope:'all',page:0,query:''}}
  const older='2026-11-27'
  const missing={...api,public:null,covered:[],rows:{[c]:api.rows[c]}}
  const two={...missing,start:older,weeks:2,days:[older,start,day]}
  let release
  const node={isConnected:true,querySelector:()=>null}
  const ctx={api:{extensionRequest:async(id,url)=>{
    if(url.includes('rebuild=true'))return new Promise(resolve=>{release=resolve})
    return url.includes('weeks=2')?two:missing
  }}}
  const close=mount(node,ctx,s,ui)
  const click=dataset=>node.onclick({target:{closest:()=>({dataset})}})
  await new Promise(r=>setImmediate(r))
  assert.match(node.innerHTML,/没有可核对的同版公开名单/)
  const first=click({crRebuild:''})
  assert.match(node.innerHTML,/仍可查股票池/)
  assert.match(node.innerHTML,/起点股票池 1 只/)
  assert.doesNotMatch(node.innerHTML,/data-cr-scope="missed"/)
  release(missing)
  await first
  assert.match(node.innerHTML,/暂未重建/)
  const second=click({crRebuild:''})
  await click({crWeeks:'2'})
  release({...api,rebuilt:true})
  await second
  assert.equal(ui.cwReview.day,older)
  assert.doesNotMatch(node.innerHTML,/本次已按入选周/)
  close()
  assert.equal(node.onclick,null)
})
test('初次进入自动补齐历史公开名单，不替换今天的顺序或读取当前账户',async()=>{
  const warm=Function('esc','friday',js+';return cwWarm')(String,s=>s)
  const view=()=>({...s,shortlist:{day,previous_day:start,selected:[c],recent_picks:[]}})
  const reply={meta:api.meta,recent_picks:[api.public]}
  let response=reply,requested=0,updates=0
  const ctx={api:{extensionRequest:async (id,route)=>{
    assert.equal(route,'recent-picks?as_of='+day)
    requested++
    return response
  }}}
  const batch=view(),notify=()=>updates++
  await Promise.all([warm(ctx,batch,()=>true,notify),warm(ctx,batch,()=>true,notify)])
  assert.equal(requested,1)
  assert.equal(updates,1)
  assert.equal(batch.shortlist.cwBusy,false)
  assert.deepEqual(batch.shortlist.selected,[c])
  assert.deepEqual(batch.shortlist.previous_picks.selected,[a,b])
  const abandoned=view()
  await warm(ctx,abandoned,()=>false,notify)
  assert.equal(updates,1)
  assert.deepEqual(abandoned.shortlist.recent_picks,[])
  response={...reply,meta:{day,source_id:'different'}}
  const stale=view()
  await warm(ctx,stale,()=>true,notify)
  assert.deepEqual(stale.shortlist.recent_picks,[])
  assert.equal(stale.shortlist.cwBusy,false)
})

test('等名额比较只使用有效的各自四周排重。换入、挤出和先后顺序可核查',()=>{
 const {budget,validate}=Function(js+';return {budget:crBudget,validate:crCertify}')()
 const sample={version:'reading-1',source:'replay',day:start,boards:{S0:[a,b],S10:[b,c],S1:[a,c]},fresh:{S0:[a,b],S10:[b],S1:[]}}
 const v={...api,comparison:sample,rows:{[a]:{verdict:'win'},[b]:{verdict:'loss'},[c]:{verdict:'missing'}}}
 const result=budget(validate(v),'S10',3)
 assert.equal(result.n,1)
 assert.equal(result.win,-1)
 assert.equal(result.loss,1)
 assert.deepEqual(result.added,[b])
 assert.deepEqual(result.cut,[a])
 assert.equal(budget(v,'S1',3).n,0)
 const all=budget(v,'S10',10)
 assert.equal(all.current.missing,1)
 assert.equal(all.loss,0)
 assert.deepEqual(all.cut,[a])
 assert.deepEqual(all.added,[c])
 assert.equal(budget(v,'S2',3),null)
 sample.fresh.S10=[b,b]
 assert.throws(()=>validate(v),/去重/)
})
test('拒绝回填未来开盘和早于首次达到阈值的错误结论',()=>{
 const row={...api.rows[a],hit:day,verdict:'loss'}
 const v={...api,rows:{...api.rows,[a]:row}}
 assert.throws(()=>check(s,v,1))
 row.verdict='win'
 row.condition={day,status:'open',next_day:'2026-12-14'}
 assert.throws(()=>check(s,v,1))
 row.condition={day,status:'pending',next_day:null}
 assert.equal(check(s,v,1),v)
})
