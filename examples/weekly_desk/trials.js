// Read-only historical stress results and a separate, dated trial journal.
// Neither surface sends account inputs or changes the active strategy.
function txRisk(account,forward,open){
  const z=account.risk_review
  if(!z)return ''
  const {num,pct}=weeklyUI
  const rate=v=>Number.isFinite(v)?pct(v,2,false):'—'
  const stamp=z.cash_pause>0?'空仓暂停 · 需复核':account.locked?'已锁定':account.paused?'暂停新增':'未触发暂停'
  const emphasis=z.cash_pause>0?
    '<div class="hint amber mt" data-tx-warning>自 '+esc(z.cash_since)+' 起空仓暂停 '+z.cash_pause+' 个交易日。模拟现金不计息，净值无法自行回到暂停线以上。系统不会重设历史高点。</div>':''
  const metric=(t,v)=>'<div><small>'+t+'</small><b>'+v+'</b></div>'
  const stats=metric('平均仓位',rate(account.average_exposure))+metric('空仓天数',num(z.flat_days,0)+' 天')+
    metric('最长空仓暂停',num(z.longest,0)+' 天')+metric('延期卖出',num(z.deferred,0)+' 次')
  const winner=z.name&&z.name!==z.positive?esc(z.name)+' · '+esc(z.positive):esc(z.positive||'')
  const best=z.positive?winner+' 盈利 '+(z.gain>=10000?num(z.gain/10000,2)+' 万元':num(z.gain,0)+' 元')+(z.marked?'（含未平仓估值）':'')+
    (z.share==null?'。全期未取得正利润，不计算占比。':'，占全期净利润 '+rate(z.share)+'。'):'暂无正收益的交易。'
  const trials=account.sensitivity
  const scenario=(name,v)=>'<div class="tx-order"><span>'+name+'</span><b>'+rate(v?.cagr)+'</b><span>'+rate(v?.dd)+'</span></div>'
  const tests=forward?'前瞻记录只展示当时账户路径。':!trials?
    (account.closed+account.opened?'该版本缺少顺序对照，可重建历史后查看。':'本组没有成交，暂不比较顺序。'):
    '<div class="tx-order sm"><span>保持同一退出规则</span><span>年化</span><span>最大回撤</span></div>'+
    scenario('原顺序',account)+(trials.exclude?scenario('全期剔除 '+esc(trials.exclude.excluded),trials.exclude):'')+
    scenario('同周第一名移到第五位',trials.rotate)+scenario('同周顺序倒置',trials.reverse)+
    '<p class="sm mt">移除最大盈利单笔对应股票后，从同一起点重新分配现金和名额。顺序对照同时调整趋势和反转候选，仅测试路径敏感性。</p>'
  return emphasis+'<details class="panel pad gap wv-advanced tx-risk" data-tx-risk '+(open?'open':'')+'><summary>盈利来源与风险　·　'+stamp+'</summary>'+
    '<div class="tx-stats">'+stats+'</div><p class="mt"><b>最大单笔盈利</b>　'+best+'</p>'+
    '<p class="sm">当前回撤 '+rate(z.drawdown)+'，累计暂停 '+z.pause_days+' 天。回撤达到 30% 暂停新增，40% 锁定。当日还有持仓时继续核对退出。</p>'+
    '<div class="mt">'+tests+'</div></details>'
}

function txChecked(result,week){
  if(result?.version!=='reading-1'||!swingValidDay(result.meta?.day)||week&&
    (result.meta.day!==week.day||result.meta.source_id!==week.source_id)||
    result.study&&(result.cutoff>result.meta.day||result.study.rows?.length!==29||
    new Set(result.study.rows.map(t=>t.id)).size!==29||
    result.study.rows.some(t=>!/^([AB]\d|S\d{1,2})$/.test(t.id)||t.end>result.cutoff||!Number.isFinite(t.adjusted))))throw Error()
  const p=result.progress
  if(p&&(p.through!==result.meta.day||!Array.isArray(p.records)||p.records.some(z=>
    !swingValidDay(z.day)||z.day<=result.cutoff||!swingValidDay(z.due)||z.due<=z.day||z.due>p.through)))throw Error()
  return result
}
function txMonitor(x){
  const m=x.progress
  if(!m)return '<p class="hint amber mt">本期对照资料不完整，暂不统计。原推荐不受影响。</p>'
  const current=m.current
  const status=!current?.ready?'起点或排重周榜待补':current.source==='observed'?'本周已留存':'根据当时行情复核'
  const gap=current&&current.history_complete===false?'<p class="amber">只查到连续 '+current.covered+' 周归档，较早周次待补。对照结果可能变化，不计入前瞻。</p>':''
  const label=current?.ready?' · 与公开十只相差 '+current.differs+' 只':''
  const row=(n,title)=>{
    const data=m.records.map(r=>r.groups[n])
    const sum=field=>data.reduce((total,v)=>total+v[field],0)
    return '<div class="tx-order"><span>'+title+' · '+sum('n')+' 个名额</span><b>'+sum('wins')+' 只次</b><span>'+sum('losses')+' 只次</span></div>'+
      (sum('missing')?'<small>两组共 '+sum('missing')+' 个名额缺完整路径。</small>':'')
  }
  const count=m.records.length
  const change=(title,items)=>items?.length?'<div class="flex wrap tx-names"><b>'+title+'</b>'+
    items.filter(t=>swingCode(t.symbol)&&Number.isSafeInteger(t.rank)&&t.rank>0).map(t=>weeklyUI.btn('stk:'+t.symbol,esc(t.name)+' #'+t.rank,'','link')).join('')+'</div>':''
  const sample=change('对照换入',current?.added)+change('原榜保留',current?.removed)
  return '<h3>后五只优先持续领先股　·　'+status+label+'</h3>'+
    '<p>前五只照旧。后五只排除近期已展示股票，再优先考虑行业内强度靠前且持续领先的股票。结果只作对照。</p>'+
    gap+sample+'<div class="tx-stats">'+[['最早核对周',m.first],['当周留存',m.observed+' 期'],['已满 13 周',count+' 期'],['未到期',m.pending+' 期']].map(([k,v])=>'<div><small>'+k+'</small><b>'+esc(String(v))+'</b></div>').join('')+'</div>'+
    (count?'<div class="tx-order sm"><span>与公开十只同周比较</span><span>净多先涨五成</span><span>净多先跌两成</span></div>'+
      row('3','精读新面孔')+row('10','完整十只'):'<p class="sm">还没有走满 13 周的当周留存名单。历史重建不会补成前瞻成绩。</p>')+
    '<small>最多查看最近 65 周，只纳入研究截止后当周留存的名单。相邻观察期有重叠。具体换入和挤出可在「名单表现 → 对比名单」查看。</small>'+
    (x.scheduled?'':'<p class="amber">当前未启用宿主定时任务，不会自动留存后续名单。</p>')
}
function txTrials(x,state){
  const study=x.study
  if(!study)return '<p class="sm">该交易周尚无这批历史研究结论。</p>'
  const filter=state.txFilter||'S'
  const controls=[['A','启动条件'],['B','参与时机'],['S','推荐排序']].map(([key,name])=>
    '<button class="ch '+(filter===key?'on':'')+'" data-tx-filter="'+key+'" aria-pressed="'+(filter===key)+'">'+name+'</button>').join('')
  const value=v=>v===0?'0.00':Math.abs(v)<.00005?'≈0.00':(v*100).toFixed(2)
  const trials=study.rows.filter(q=>q.id[0]===filter).map(q=>{
    const base=q.id[0]==='A'?'同周同业相近股票':q.id[0]==='B'?'次日开盘尝试':'公开十只'
    const read=q.n<30?'有效周不足，不作显著性判断。':
      esc(q.unit)+' '+value(q.mean)+'，95% 区间 '+value(q.lo26)+' 至 '+value(q.hi26)+'。校正后 p 值 '+q.adjusted.toFixed(3)+'。'
    return '<details class="tx-one" data-tx-rule="'+q.id+'"><summary><span>'+q.id+'　'+esc(q.name)+'</span><span>'+esc(q.verdict)+'</span></summary>'+
      '<p><b>'+esc(q.id==='S10'?'精读三只时多 12 次先涨，少 8 次先跌。全看十只则多 41 次先涨，也多 141 次先跌。保留对照，原推荐不变。':q.note)+'</b></p><p>'+esc(q.id==='S10'?'前五不动。后五只先排重，再优先选择行业强度前 10% 且 13 周中有至少 8 周进入市场前 20% 的股票':q.formula)+'。对照为'+base+'。</p><p class="sm">'+esc(q.start)+' 至 '+esc(q.end)+' 的起点，'+q.n+' 个有效周。'+read+'</p></details>'
  }).join('')
  return '<div class="row wrap"><h3>29 项主要检验 · 0 项达到升级标准</h3><div class="flex wrap">'+controls+'</div></div>'+
    '<p class="sm">历史样本截至 '+esc(x.cutoff)+'。信号后 13 周先涨五成与先跌两成分开计数。时机对照使用扣费后的现金收益。年度滚动验证，29 项合并校正。历史曾重复使用。</p>'+
    trials+'<p class="sm">研究基线 '+esc(study.source.slice(0,8))+' · 协议 '+esc(study.protocol.slice(0,12))+' · 输入 '+esc(study.inputs.slice(0,12))+' · 结果 '+esc(study.registry.slice(0,12))+'</p>'
}
function txRuns(x){
  const rows=x.attempts.entries
  return '<h3>本机最近的模拟核对</h3><p class="sm">仅列升级后最新 12 条运行记录。运行成功只代表模拟已完成。</p>'+
    (x.attempts.unreadable?'<p class="amber">有记录读取失败，本页统计可能不完整。</p>':'')+
    (rows.length?rows.map(r=>'<div class="tx-run"><b>'+esc(r.at.slice(0,16).replace('T',' '))+'　'+(r.kind==='forward'?'前瞻':'历史')+
      (r.manual?' · 手动':' · 自动')+'</b><span>'+ (r.state==='failed'?'未完成　'+esc(r.error):'已发布　'+esc(r.start)+' 至 '+esc(r.day))+
      '</span><small>运行 '+esc(r.job.slice(0,8))+(r.revision?' · 记录 '+esc(r.revision.slice(0,12)):'')+'</small></div>').join(''):'<p>暂无本机运行记录。</p>')
}
function txJournal(x,state){
  const selected=state.txSection||'monitor'
  const tabs=[['monitor','持续观察'],['study','研究结论'],['runs','运行记录']].map(([key,label])=>
    '<button class="btn '+(selected===key?'on':'')+'" data-tx-tab="'+key+'" aria-pressed="'+(selected===key)+'">'+label+'</button>').join('')
  return '<div class="flex wrap mt">'+tabs+'</div><section class="tx-read">'+
    (selected==='study'?txTrials(x,state):selected==='runs'?txRuns(x):txMonitor(x))+'</section>'
}
