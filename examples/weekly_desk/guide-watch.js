const dgRoutes={breakout:'首次突破',base:'横盘再突破',pullback:'首次回踩确认',staged:'分段观察'}
function dgWatch(dest,d,v,s,ui){
  const {ret}=weeklyUI
  if(!d.ready){dest.innerHTML=dgBlank(d.reason||'资料不足，暂不推断有无形态。');return}
  const raw=d.rows
  v.route=v.route||Object.keys(dgRoutes).find(k=>raw.some(row=>row.paths.includes(k)))||'breakout'
  v.page=v.page||0
  const policy=wdMarketPolicy(s.market.state,ui.rules)
  dest.innerHTML=`<div class="dg-rule"><span>现行条件</span><b class="${policy.paused||policy.trial?'amber':''}">${esc(policy.label)}</b>
    <small>这里列形态，是否达标仍按交易规则核对</small></div>
    <div class="dg-flex dg-spaced">
     <h3>本周哪些股票出现新变化？</h3>
     <small>${esc(d.day)} · 可核 ${d.coverage.valid} / ${d.coverage.total} 只</small></div>
    <div class="dg-filter dg-flex">
      <input class="field" type="search" maxlength="48" aria-label="查找个股或行业" placeholder="搜索名称、代码或行业" data-dg-key value="${esc(v.q||'')}">
      <label class="dg-check"><input type="checkbox" data-dg-leading ${v.leading?'checked':''}> 只看价格领先</label>
      <label class="dg-check"><input type="checkbox" data-dg-all ${v.all?'checked':''}> 包含少看项</label>
    </div><div data-dg-stocklist></div>
    <details><summary>为什么有些股票涨得多，仍然能看到？</summary>
      <p>全市场按同一价格形态筛选，符合多项时会出现在多个分类。超限、持仓和交易限制不影响公开形态识别。表中展示二级行业。“价格领先”要求近 13 周涨幅居一级行业前一成，最近 13 周中至少 8 周的同期涨幅排在全市场前两成。它不代表企业一定有竞争优势。</p>
      <p>“超限”按当前设置核对近 13 周涨幅。资料不足时保留待补。本周形成所选形态，表中日期是首次突破周。“分段观察”记录后续越过首次突破周高价，不推定你已建仓。</p>
    </details>`
  const list=dest.querySelector('[data-dg-stocklist]')
  const copy={
    breakout:'周收突破此前 13 周高点，之前八周没有同类突破。仅列本周新起点。',
    base:'首次突破后，四周整理、守线并出现缩量回落，随后本周放量越过平台。',
    pullback:'首次回踩后，下一周收盘越过回踩周高点。本周才完成确认。',
    staged:'首次突破后守住十周线，本周首次收在起点周最高价之上。不能由此判断值得追加。'}
  function paint(){
    const term=(v.q||'').trim().toUpperCase()
    const rows=raw.filter(x=>(v.all||pdVisible(ui,s,x.symbol))&&(!v.leading||x.leader===true)&&
      (!term||[x.symbol,x.name,x.industry].join(' ').toUpperCase().includes(term)))
    const matches=k=>rows.filter(x=>x.paths.includes(k))
    const visible=matches(v.route),pages=Math.ceil(visible.length/10)
    v.page=Math.min(Math.max(0,v.page),Math.max(0,pages-1))
    const menu=Object.keys(dgRoutes).map(k=>`<button type="button" data-dg-filter="${k}" aria-pressed="${k===v.route}">${dgRoutes[k]} ${matches(k).length}</button>`).join('')
    const one=x=>{
      const over=rdLimit(ui,{r13:x.gain13})
      return `<button type="button" data-dg-open="${x.symbol}" class="dg-watch-row" ${!s.stocks[x.symbol]?'disabled':''}>
      <b>${esc(x.name)}<small>${esc(x.symbol)}</small></b>
      <span>${esc(x.industry||'待补')}<small>${x.leader===true?'价格领先':x.leader==null?'领先待核':'其他成员'}</small></span>
      <span>${esc(x.anchor||'待核')}</span>
      <span>${ret(x.gain13,1)}<small class="${over?'amber':''}">${over?'涨幅超限':over==null?'待补':''}</small></span>
      ${weeklyUI.ic('next',14)}</button>`
    }
    list.innerHTML=`<div class="dg-switch" role="group" aria-label="参与路径">${menu}</div>
      <div class="dg-say">${copy[v.route]}</div>
      ${visible.length?`<div class="dg-matrix">
       <div class="dg-watch-row dg-cols"><span>股票</span><span>行业</span><span>突破起点</span><span>13 周涨幅</span></div>
       ${visible.slice(v.page*10,v.page*10+10).map(one).join('')}</div>`:
        dgBlank('当前范围没有符合条件的股票。可切换形态或放宽阅读筛选。')}
      ${pages>1?`<div class="dg-pager dg-flex">
        <button data-dg-page="-1" ${v.page?'':'disabled'}>上一页</button><small>${v.page+1} / ${pages} 页</small>
        <button data-dg-page="1" ${v.page+1<pages?'':'disabled'}>下一页</button></div>`:''}
      <p class="dg-hint">点击一只查看参与和持有依据。价格领先者优先，其次按 13 周涨幅排序。首页十只不变。</p>`
  }
  dest.querySelector('[data-dg-key]').oninput=e=>{v.q=e.target.value;v.page=0;paint()}
  for(const [sel,key]of [['leading','leading'],['all','all']]){
    dest.querySelector('[data-dg-'+sel+']').onchange=e=>{v[key]=e.target.checked;v.page=0;paint()}
  }
  list.onclick=e=>{
    const b=e.target.closest('button')
    if(b?.dataset.dgFilter){v.route=b.dataset.dgFilter;v.page=0}
    else if(b?.dataset.dgPage)v.page+=Number(b.dataset.dgPage)
    else return
    paint()
    list.querySelector('[data-dg-filter][aria-pressed=true]')?.focus({preventScroll:true})
    if(b.dataset.dgPage)list.scrollIntoView({block:'nearest'})
  }
  paint()
}
function dgEvidence(tab){
  const text={
    feedback:['失守变多，要不要一律跳过？','在 2020–2026 年的分年验证中，加入近期突破反馈，没有稳定改善对下一批失守的判断。若一律跳过，会错过 3,842 次涨幅至少三成中的 1,638 次，也会避开 9,206 次跌幅至少两成中的 4,306 次。均看随后第 13 周收盘。'],
    rotation:['热后收窄就是见顶吗？','在 114 个事后可复核的行业高点中，仅 22 个在此前一至八周出现这种提示。反过来看，重复提示至少间隔八周，808 次可核提示中只有 15 次在随后一至八周遇到这类高点。它只用于提醒复核。'],
    batch:['等回调和等便宜，长期差别有多大？','1,856 段完整的强市首破记录中，有 242 段后来在 13 周内曾涨五成。首次达到五成前，只有 26 段曾比起点便宜一成，72 段曾从高点回落一成。这里按周收统计，上方原批回放按日收。'],
    entry:['错过第一次，后面还能等到吗？','1,887 次符合强市条件的首次突破，下个交易日开盘有 1,822 次能模拟成交。限定八周内等横盘再突破，只有 86 次仍符合条件且能成交。等首次回踩确认只有 27 次。直接参与也可能亏损，不能据此追高。'],
    hold:['为什么只试算，不默认分仓？','原名单两席历史模拟，照原规则的最大回撤为 20.42%，改成跌破十周线减半、二十周线清余仓，最大回撤反而增至 30.37%。留住一部分上涨，也可能多承受一段下跌。'],
    similar:['能拿历史中位数筛掉股票吗？','2020–2026 年按周抽样的 3,327 次完整查询中，后来 13 周末涨幅至少三成的有 387 次。若排除历史中位数为负的情形，会漏掉其中 331 次，也能避开 917 次跌幅至少两成中的 835 次。筛掉的机会和风险都很多。']
  }
  const item=text[tab==='watch'?'entry':tab]
  return item?`<details class="dg-study"><summary>历史检验 · ${item[0]}</summary><p>${item[1]}</p>
    <small>本版固定研究 · 数据截止 2026-12-25 · 与当前个股预测及实际成交无关。具体样本和方法见 5.41 研究说明。</small></details>`:''
}
