// This private view is opt-in. Clearing the view also invalidates pending reads.
function wdLedger(el,ctx,s,current,track,linkReview){
  const {table,pct,num,btn}=weeklyUI
  el.innerHTML='<h2>我的成交</h2>'+
    '<p class="sm mt">截至 '+esc(s.day)+'，按完整平仓计算盈亏。只读取你选择的实际成交文件，核对后交给本机计算。</p>'+
    '<div class="flex gap wrap"><label class="btn">选择成交 JSON<input type="file" data-file hidden accept=".json,application/json"></label>'+
    '<span class="sm" data-ready role="status"></span></div>'+
    '<div class="mt" data-options hidden><div class="row gap wrap"><label><input type="checkbox" data-verified> 已核对同一账户、股数、成交顺序、公司行动和费用</label><button class="btn primary" data-run disabled>查看盈亏</button></div>'+
    (track&&current?'<label class="sm mt"><input type="checkbox" data-track-rounds> 使用这份完整趋势仓成交更新本机清仓跟踪，不保存流水</label>':'')+'</div>'+
    '<details class="mt"><summary>导入格式与口径</summary><p class="sm mt">按成交先后提供 JSON 数组。每笔包括 id、day、symbol、qty、price、fee。买入为正股数，卖出为负。原始成交价，费用与税费合计为元。送转可填 split 倍数，现金分红填税后总额 dividend。独立权益记录的 qty 和 price 填 0。仅导入同一账户，须从零持仓开始。按剩余份额比例分摊，卖出净额与首仓和追加成本分别核算。</p></details>'+
    (linkReview?'<small class="sm mt">复核后可在「推荐表现」查经过，仅本次页面关联，刷新或切周清除。</small>':'')+
    '<div class="gap" data-attribution></div>'
  const get=q=>el.querySelector(q),file=get('[data-file]'),box=get('[data-attribution]'),run=get('[data-run]'),verified=get('[data-verified]'),ready=get('[data-ready]'),options=get('[data-options]')
  const source='private'
  let seq=0,trades=[]
  const clear=(reset=true)=>{
    if(reset)linkReview?.(null)
    seq++;trades=[];verified.checked=false;run.disabled=true;options.hidden=true
    const rounds=get('[data-track-rounds]')
    if(rounds)rounds.checked=false
    ready.textContent='';box.replaceChildren()
  }
  const fail=()=>{clear();ready.textContent='无法核对流水，请检查完整性、日期、公司行动和费用。'}
  const accept=rows=>{
    if(!Array.isArray(rows)||!rows.length||rows.length>10000)return fail()
    options.hidden=false
    trades=rows.map(t=>({...pickFacts(t,'day symbol id qty price fee'),split:t.split??1,dividend:t.dividend??0}))
    ready.textContent='个人成交 '+rows.length+' 条，核对后计算。'
  }
  file.onchange=async()=>{
    clear()
    const n=seq,f=file.files[0];file.value=''
    if(!f||f.size>3000000)return fail()
    try{const r=JSON.parse(await f.text());if(n===seq)accept(r)}catch{if(n===seq)fail()}
  }
  verified.onchange=()=>{linkReview?.(null);seq++;box.replaceChildren();run.disabled=!verified.checked||!trades.length}
  run.onclick=async()=>{
    if(!verified.checked||!trades.length)return
    const acceptRounds=current&&get('[data-track-rounds]')?.checked
    const n=++seq
    box.textContent='正在核对持仓周期…'
    try{
      const r=await ctx.api.extensionRequest('research.weekly-desk','attribution?as_of='+friday(s.day),{
        method:'POST',body:JSON.stringify({source,verified:true,trades}),quiet:true,timeoutMs:120000})
      if(n!==seq||!el.isConnected)return
      if(r.meta.day!==s.day||r.meta.source_id!==s.insights.source_id)throw Error()
      if(source!==r.source)throw Error()
      if(linkReview)linkReview(crLinkLedger(r,trades,s.day))
      const synced=acceptRounds&&get('[data-track-rounds]')?.checked&&Array.isArray(r.rounds)
      const notice=synced?(track(r.rounds,trades.filter(t=>t.qty).map(t=>({symbol:t.symbol,day:t.day,side:t.qty>0?'买入':'卖出'})))?'本机已同步 '+r.rounds.length+' 笔符合条件的旧仓，已买回及未清仓股票不入池。':'本机存储失败，未替换跟踪记录。'):''
      const history=typeof lifeTradeReview==='function'?lifeTradeReview(r,s):''
      const metric=(label,value)=>'<div class="wr-result"><small>'+label+'</small><strong>'+value+'</strong></div>'
      box.innerHTML=(linkReview?'<div class="row wrap mb"><small>个人成交已关联本次复盘</small>'+btn('reviewHome','看名单与个人经过','history','link')+'</div>':'')+(notice?'<div class="hint mb">'+notice+'</div>':'')+'<h3>实际成交 · 已平 '+r.closed+' 笔，未平 '+r.open+' 笔</h3><div class="grid g3 mt">'+
        metric('已平净利 / 元',num(r.net))+metric('首仓贡献 / 元',num(r.first))+metric('追加贡献 / 元',num(r.extra))+
        metric('胜率 · 平均盈亏比',pct(r.win_rate,1,false)+' · '+num(r.payoff))+metric('期望 / 元 · 利润因子',num(r.expectancy)+' · '+num(r.factor))+
        metric('最长连亏 · 前三笔贡献',r.streak+' · '+pct(r.top3,1,false))+'</div>'+
        '<p class="sm mt">按剩余股数分摊，首仓与追加之和等于周期净利。未平仓不计，缺少可比分母显示横线。</p>'+
        table(['标的','首仓','退出','追加次数','首仓贡献','追加贡献','净利','退出后 13 周'],r.cycles.map(t=>'<tr><td>'+esc(t.symbol)+'</td><td>'+t.start+'</td><td>'+t.exit+'</td><td>'+t.additions+'</td><td>'+num(t.first)+'</td><td>'+num(t.extra)+'</td><td>'+num(t.net)+'</td><td>'+pct(t.after_13,2)+'</td></tr>').join(''))+
        '<p class="sm mt">退出后 13 周为退出当日收盘至第 13 周末的复权价格变化，仅核对最近 104 周内、已到期且有价的记录。</p>'+
        '<div class="mt"><button class="link" data-missed>复核错过的原精选股</button><div data-gaps></div></div>'+
        history+'<h3 class="gap">平仓后 13 周观察</h3>'+ (r.watch.map(t=>{
          const q=s.stocks[t.symbol]
          return '<div class="row wrap mt">'+(q?btn('stk:'+t.symbol,esc(q.name),'','link'):esc(t.symbol))+
            '<small>退出 '+t.exit+' · 含本周剩 '+t.left+' 周</small><span>'+(!q?.close||!q.m10?'资料不足':q.trend_rank?'重新入榜 #'+q.trend_rank:q.close>=q.m10?'已站上十周线，等待突破':'仍在十周线下')+'</span></div>'
        }).join('')||'<small>暂无相应平仓记录。</small>')+
        '<p class="sm mt">与本周候选重新竞争，不自动回补。'+btn('rt:7','对照同周候选','next','link')+'</p>'
      box.querySelector('[data-missed]').onclick=async()=>{
        const dest=box.querySelector('[data-gaps]')
        dest.textContent='正在重建原精选名单…'
        try{
          const report=await ctx.api.extensionRequest('research.weekly-desk','missed?as_of='+friday(s.day),{
            method:'POST',body:JSON.stringify({source,verified:true,trades}),quiet:true,timeoutMs:120000})
          if(n!==seq||!dest.isConnected)return
          if(report.meta?.day!==s.day||report.meta.source_id!==s.insights.source_id)throw Error()
          dest.innerHTML='<p class="sm mt">从首笔流水至观察周，重建的原精选股中有 '+report.count+' 次在 26 周内先涨 50% 且未在本账本持有。仅展示最近 30 次完整报价，按股票周统计。未考虑账户当时能否买入，不等于可实现利润。</p>'+
           table(['信号日','标的','原排名','首次触及','观察截至'],report.rows.map(a=>'<tr><td>'+esc(a.day)+'</td><td>'+esc(a.name)+' '+esc(a.symbol)+'</td><td>'+a.rank+'</td><td>'+esc(a.up_day)+'</td><td>'+esc(a.through)+'</td></tr>').join(''))
        }catch{dest.textContent='无法重建同一期原名单，请核对数据后重试。'}
      }
    }catch{if(n===seq)fail()}
  }
  return ()=>clear(false)
}
