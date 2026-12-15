// Page sections use the same public snapshot. No positions or decisions
// participate in eligibility, sorting or the export contract.
function weeklyScreens(ui, s) {
  const {
    ic,
    num,
    pct,
    ratio,
    ret,
    btn,
    link,
    tag,
    kv,
    bar,
    nav,
    routes,
    inks,
    marketNames,
    block,
    tabs,
    table,
    search,
    options
  } = weeklyUI
  const {
    view,
    mode,
    sec,
    stock,
    period,
    keyword,
    filter,
    ord,
    watches,
    more,
    source,
    canPreview,
    reportError
  } = ui
  let page = ui.page,
    uid = 0
  const day = s.day
  const warning = mode === 5
  const custom = mode === 1 && s.planReady && s.settings?.trend_weeks && s.settings.trend_weeks !== 13
  const personal = custom && filter === 'personal'
  const weeks = s.planReady && Number.isSafeInteger(s.settings?.alert_weeks) ? s.settings.alert_weeks : null
  const alerts = weeks && view === 1 ? Object.keys(s.stocks).filter((k) => weeklyAlert(s, s.stocks[k])) : []
  const maxGain = ui.rules?.maxGain ?? 0.5
  const overLimit = (r) => r.r13 > maxGain + 1e-12
  function notice(fallback) {
    if (reportError)
      return '<div class="hint amber">行业或背离资料暂不可用。' + btn('retry', '重试', '', 'link') + '</div>'
    return '<div class="hint">' + (!s.report ? '正在核对行业与背离…' : fallback) + '</div>'
  }
  function strategy() {
    const presets = ui.plans.map(
      (p) =>
        '<option value="' +
        esc(p.id) +
        '" ' +
        (p.id === ui.preset ? 'selected' : '') +
        '>' +
        esc(p.name) +
        '</option>'
    )
    return `<details class="wd-advanced" ${ui.preset || ui.advanced ? 'open' : ''}>
    <summary>叠加日线策略 · 按本周收盘日复核 ${ui.allow ? '（筛选中）' : ''}</summary>
    <div class="filterbox"><select class="select" id="preset" aria-label="选择策略库日线策略">
      <option value="">不叠加策略</option>${presets.join('')}</select>
      ${btn('apply', '筛选', 'filter')}${btn('clear', '清除')}
      <span class="sm">${esc(ui.planNote)}</span>
    </div></details>`
  }
  function evidence(k) {
    const row = s.model.index.get(k)
    const facts = row ? swingDetail(s.model, row) : phaseDetail(phasePublic(st(k).phase_v1, day))
    return facts
      ? `<details class="panel notes gap"><summary>展开完整证据 · 历史入选、周收与盘中前高、阶段风险</summary>${facts}</details>`
      : ''
  }
  const st = (k) => s.stocks[k] || { name: k },
    name = (k) => esc(st(k).name),
    code = (k) => k.slice(0, 6),
    rs = (k) => st(k).trend_rank,
    rev = (k) => st(k).reversal_rank,
    ld = (k) => st(k).lead?.rank,
    ids = (k) => [1, 2, 3].filter((i) => [0, rs(k), rev(k), ld(k)][i]),
    rts = (k, short = false) =>
      ids(k)
        .map((i) => tag((short ? ['', '趋势', '收复', '背离'] : routes)[i], inks[i]))
        .join(' '),
    diff = (k) => ratio(st(k).close, st(k).prev_close),
    pool = (i) => s.pool.filter((k) => !i || ids(k).includes(i)),
    extras = () => s.extra,
    isNew = (k) => st(k).first_trend === day || st(k).first_reversal === day
  const spark = (pts, color = 'var(--teal)', w = 130, h = 42, fill = true) => {
    const val = pts.filter((x) => Number.isFinite(x)),
      lo = Math.min(...val),
      hi = Math.max(...val),
      id = 'gr' + uid++
    if (val.length < 2) return '—'
    const path = val
      .map(
        (v, i) =>
          (i ? 'L' : 'M') +
          ((i * (w - 3)) / (val.length - 1) + 1).toFixed(1) +
          ' ' +
          (h - 4 - ((h - 9) * (v - lo)) / (hi - lo || 1)).toFixed(1)
      )
      .join('')
    return (
      '<svg class="spark" viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '"><defs><linearGradient id="' +
      id +
      '" x1="0" y1="0" x2="0" y2="1"><stop stop-color="' +
      color +
      '" stop-opacity=".24"/><stop offset="1" stop-color="' +
      color +
      '" stop-opacity=".01"/></linearGradient></defs>' +
      (fill ? '<path fill="url(#' + id + ')" d="' + path + ' L' + (w - 2) + ' ' + h + 'H0Z"/>' : '') +
      '<path fill="none" stroke-linejoin="round" stroke="' +
      color +
      '" stroke-width="1.65" d="' +
      path +
      '"/></svg>'
    )
  }
  const chart = (k) => '<div class="plot" data-mode="card" data-plot="' + k + '"></div>'
  const mini = (k) => '<span class="plot mini" data-mode="mini" data-plot="' + k + '"></span>'
  function market() {
    let m = s.market,
      [label, action] = marketNames[m.state]
    const stat = (x, v, y) =>
      '<div><div class="kicker">' +
      x +
      '</div><div class="big mvalue">' +
      v +
      '</div><small>' +
      y +
      '</small></div>'
    return (
      '<section class="panel market"><div><div class="kicker">' +
      ic('shield', 15) +
      '市场环境</div><div class="big mvalue ' +
      (m.state === 'up' ? 'teal' : 'amber') +
      '">' +
      label +
      '</div><span class="md secondary">' +
      action +
      '</span></div><div class="row"><div><div class="kicker">中证全指</div><div class="big mvalue">' +
      num(m.close) +
      '</div><small>近 4 周　' +
      ret(m.return4, 2) +
      '</small></div>' +
      spark(
        (m.weekly || []).map((v) => v[1]),
        m.return4 > 0 ? 'var(--red)' : 'var(--green)',
        144,
        54
      ) +
      '</div>' +
      stat('成交额比', num(m.volume_ratio, 2) + ' <span class="sm">倍</span>', '近 4 周 / 此前 20 周') +
      stat('站上十周线', pct(s.summary.above, 1, false), '上周 ' + pct(s.prev.above, 1, false)) +
      stat(
        '26 周新高 / 新低',
        '<span class="red">' +
          num(s.summary.highs, 0) +
          '</span><span class="quiet"> / </span><span class="green">' +
          num(s.summary.lows, 0) +
          '</span>',
        link('market', '查看判断依据')
      ) +
      '</section>'
    )
  }
  function topics(k, full=false) {
    const names = st(k).concepts || []
    const stamp = s.conceptDay
    if (!stamp || !names.length) {
      if (!full) return ''
      return '<div class="wd-topics">所属概念 · ' +
        (stamp ? '东财 ' + esc(stamp) + ' 未匹配标签' : '当时无可用概念快照') + '</div>'
    }
    if (full) return '<details class="wd-topics"><summary>所属概念 · ' +
      esc(names.slice(0,3).join(' / ')) + '　共 ' + names.length + ' 个</summary>' +
      '<small>东财 ' + esc(stamp) + ' · 分类仅供查证，无法确定涨跌原因。优先展示覆盖较少的题材，风格等标签靠后。</small>' +
      '<div class="flex wrap mt6">' + names.map(n => tag(esc(n),'blue')).join('') + '</div></details>'
    const hit = keyword && names.find(n => n.toLowerCase().includes(keyword.toLowerCase()))
    const shown = hit ? [hit,...names.filter(n => n !== hit)] : names
    return '<span class="wd-tags" title="' + esc('东财 ' + stamp + ' · ' + names.join(' / ')) +
      '">' + esc(shown.slice(0,2).join(' · ')) + (names.length>2?'　+'+(names.length-2):'') + '</span>'
  }
  function card(k, i, peer = false) {
    const r = st(k),
      cr = peer && !rs(k) && !rev(k),
      rc = peer && s.sec[sec]?.route === 'reclaim'
    const stat = (name, v) => '<div><label>' + name + '</label><b>' + v + '</b></div>'
    return (
      '<article role="button" tabindex="0" data-a="stk:' +
      k +
      '" class="panel card"><div class="row"><div class="flex">' +
      (peer
        ? tag(cr ? '仅行业' : rc ? '收复' : '突破', cr ? '' : rc ? 'blue' : 'teal')
        : '<span class="rank">' + String(i + 1).padStart(2, '0') + '</span>') +
      '<h3 class="clip">' +
      esc(r.name) +
      '</h3></div><b class="big">' +
      num(r.close) +
      '</b></div><div class="row mt6"><span class="sm">' +
      code(k) +
      '　' +
      esc(r.l3_name) +
      '</span><span class="md"><span class="quiet">本周　</span>' +
      ret(diff(k), 2) +
      '</span></div>' +
      topics(k) + chart(k) +
      '<div class="grid g4 cardstats">' +
      stat('13 周涨幅', ret(r.r13)) +
      stat('周量比', num(r.vol) + '×') +
      stat(cr ? 'RPS' : '强势周数', cr ? num(r.rps, 1) : num(r.strong_weeks, 0) + ' / 13') +
      (s.quality?.rows[k]?.rank && !peer
        ? stat('趋势质量',num(s.quality.rows[k].score,1))
        : stat(rc || rev(k) ? '距 24 周线' : '距前高', pct(ratio(r.close, rc || rev(k) ? r.m24 : r.h4), 1))) +
      '</div></article>'
    )
  }
  function changesList() {
    const labels = {
      lost: '跌回突破位',
      weak: '跌破十周线',
      confirmed: '连续两周线下',
      strong: '持续走强',
      breakout: '再次突破',
      held: '回踩企稳'
    }
    const all = Object.keys(s.track)
      .filter((k) => s.track[k].changed && s.stocks[k])
      .sort((a, b) => s.track[b].day.localeCompare(s.track[a].day))
    let used = []
    for (let key of ['breakout', 'held', 'confirmed', 'weak', 'strong', 'lost']) {
      const k = all.find(
        (k) =>
          s.track[k].events.includes(key) &&
          !used.includes(k) &&
          !(
            (key === 'held' || key === 'strong') &&
            s.track[k].events.some((x) => ['lost', 'weak', 'confirmed'].includes(x))
          )
      )
      if (k) used.push(k)
      if (used.length === 3) break
    }
    return used
      .map((k) => {
        let tr = s.track[k],
          ev = Object.keys(labels).find((key) => tr.events.includes(key)),
          weak = ['lost', 'weak', 'confirmed'].includes(ev)
        return (
          '<button class="listrow rrow" data-a="stk:' +
          k +
          '"><b>' +
          name(k) +
          '</b><div>' +
          tag(labels[ev], weak ? 'amber' : 'teal') +
          '</div>' +
          mini(k) +
          '<span class="end">' +
          ret(ratio(st(k).close, tr.close)) +
          '</span>' +
          ic('next', 14) +
          '</button>'
        )
      })
      .join('')
  }
  function home() {
    const groups = s.sec
      .map(
        (e, i) =>
          '<button class="listrow irow" data-a="ind:' +
          i +
          '"><b class="clip">' +
          esc(e.name) +
          '</b><span class="secondary">' +
          (e.route === 'trend' ? '突破' : '收复') +
          '　' +
          e.stocks.length +
          ' / ' +
          e.n +
          '</span><div class="flex"><div class="f1">' +
          bar(e.stocks.length / e.n) +
          '</div>' +
          pct(e.stocks.length / e.n, 1, false) +
          '</div><span class="end">' +
          ret(e.now?.median) +
          '</span>' +
          ic('next', 14) +
          '</button>'
      )
      .slice(0, 3)
      .join('')
    let ks = s.top.slice(),
      unified = ks.length > 1 && st(ks[0]).l1_name && ks.every((k) => st(k).l1_name === st(ks[0]).l1_name)
    if (more) ks.push(...extras())
    return (
      market() +
      '<div class="routes">' +
      [1, 2, 3, 0]
        .map((i) => {
          const list = pool(i),
            n = (i === 0 || i === 3) && !s.leadReady ? '—' : list.length
          return (
            '<button class="panel route flex" data-a="rt:' +
            i +
            '"><i class="' +
            (inks[i] || 'secondary') +
            '">' +
            ic(['list', 'trend', 'turn', 'lead'][i], 21) +
            '</i><b>' +
            routes[i] +
            '</b><strong class="big">' +
            n +
            '</strong><small class="f1 end">' +
            (i === 3
              ? s.model?.leadStatus === 'ready'
                ? '提前观察'
                : reportError
                  ? '缺数'
                  : '核对中'
              : !i
                ? s.leadReady ? '已去重' : '部分可查'
                : '首次 ' +
                  list.filter((k) => st(k)[i === 1 ? 'first_trend' : 'first_reversal'] === day).length) +
            '</small>' +
            ic('next', 14) +
            '</button>'
          )
        })
        .join('') +
      '</div>' +
      '<div class="row section"><div class="flex"><h2>本周研究重点</h2><span class="sm wide">趋势 · 持续强度排序</span>' +
      (unified ? tag(ic('shield', 14) + '同属' + esc(st(ks[0]).l1_name) + '，留意集中风险', 'amber') : '') +
      '</div><div class="klegend">近 26 周 · 周 K / 十周线 / 前高</div>' +
      (extras().length
        ? btn('more', (more ? '收起扩展' : '展开另 ' + extras().length + ' 只') + ic('down', 14), '', 'link')
        : '') +
      '</div>' +
      '<div class="grid g3">' +
      (ks.map((k, i) => card(k, i)).join('') || '<div class="empty">本周暂无符合条件的趋势重点</div>') +
      '</div>' + quality.home() + clues(true) + '<div class="grid bott gap"><section class="panel">' +
      block('行业共振', link('ind:0', '同行比较')) +
      '<div class="listrow irow titlerow"><span>申万三级</span><span>触发 / 成分</span><span>触发占比</span><span class="end">13 周中位</span></div>' +
      (groups || notice('本周没有新增共振行业')) +
      '</section>' +
      '<section class="panel">' +
      block('往期变化', link('mov', '查看变化')) +
      '<div class="listrow rrow titlerow"><span>标的</span><span>本周变化</span><span>近 18 周</span><span class="end">入选以来</span></div>' +
      (changesList() || notice('本周暂无代表性变化')) +
      '</section></div>'
    )
  }
  function pager(n, id = 'pg') {
    let count = Math.max(1, Math.ceil(n / 10))
    page = ui.page = Math.min(page, count - 1)
    return (
      '<div class="row control cuttop"><span class="sm">共 ' +
      n +
      ' 条记录</span><div class="flex">' +
      btn(id + ':' + Math.max(0, page - 1), '', 'prev', 'btn square', '上一页') +
      '<span class="secondary md">' +
      (page + 1) +
      ' / ' +
      count +
      '</span>' +
      btn(id + ':' + Math.min(count - 1, page + 1), '', 'next', 'btn square', '下一页') +
      '</div></div>'
    )
  }
  const titleCell = (k) =>
    '<td class="left"><b>' +
    name(k) +
    '</b><small>' +
    code(k) +
    ' · ' +
    esc(st(k).l3_name || '—') +
    '</small>' + topics(k) + rowClues(k) + '</td>'
  const star = (k) =>
    btn(
      'watch:' + k,
      '',
      'star',
      watches.has(k) ? 'teal' : 'quiet',
      (watches.has(k) ? '取消星标 ' : '加入星标 ') + name(k)
    )
  const quality = wdQualityView(ui,s,{spark,star,pager,st,matches,strategy,results})
  function clues(home = false) {
    const outside = home || ui.outside
    const keys = pool(1).filter(k => !outside || !s.top.includes(k))
    if (home && !keys.length) return ''
    const choice = (id,label,on,tally) =>
      '<button data-a="' + id + '" aria-pressed="' + !!on + '">' + label +
      (tally == null ? '' : ' <b>' + tally + '</b>') + '</button>'
    const all = home ? choice('beyond:all','精选三只之外',false,keys.length)
      : choice('outside','只看前三之外',outside) +
        choice('clue:all','全部线索',!ui.clue,keys.length)
    const buttons = trendClues.map(([id,title,hit]) => {
      const n = keys.filter(k => hit(s.context?.facts[k]) === true).length
      if (!n && (home || !s.context || (!keys.some(k => hit(s.context.facts[k]) != null) && ui.clue !== id))) return ''
      return choice((home ? 'beyond:' : 'clue:') + id,title,ui.clue === id,n)
    }).join('')
    const help = home ? '<span class="sm">' + link('rt:1','查看趋势全榜') + '</span>'
      : !s.context ? '<span class="sm">线索资料不足，原榜仍可查。</span>'
      : '<span class="sm">' + (outside ? '排除本周精选三只，保留原榜排名。' : '按趋势池计数，线索可重叠，仅供观察。') + '</span>'
    return '<div class="wd-clues' + (home ? ' overview' : '') + '">' + all + buttons + help + '</div>'
  }
  function rowClues(k) {
    if (mode !== 1 || personal) return ''
    const c = s.context?.facts[k]
    const labels = trendClues.filter(([, , check]) => check(c)).map(([,title]) => title)
    return labels.length ? '<small class="wd-signs">' + labels.join(' · ') + '</small>' : ''
  }
  function trendEvidence(k, facts) {
    const c = s.context?.facts[k]
    if (!c) return ''
    const {early, reentry:b, industry:g, rs_lead:rs} = c
    const lines = []
    if (early.on_turn) lines.push(early.recorded
      ? '大盘转强前已入池 · ' + esc(early.day) + '（' + (marketNames[early.state]?.[0] || '非强市') + '）'
      : early.recorded === false ? '本轮大盘转强前未入趋势池（最多回看 13 周）' : '转强前记录不足')
    if (b.seen) lines.push('<b>破位后重入</b> · ' + esc(b.prior_day) + ' 入池，' +
      esc(b.first_observed_break) + ' 周收 ' + num(b.break_close) + ' 低于十周线 ' + num(b.break_ma10) +
      '，本周重新突破。' + (b.complete ? '' : '期间有缺周。') + '不代表曾持仓或需回补。')
    else if (b.seen == null) lines.push('重入历史不完整')
    if (rs.seen) lines.push('<b>RS 领先</b> · ' + esc(rs.day) + ' 相对中证全指创 26 周新高，股价周收尚未创新高。')
    else lines.push(rs.seen == null ? '相对强度历史不足' : '此前四周未见 RS 领先。')
    lines.push(g.stronger == null ? '可用同行不足 5 家或缺少行业归属' :
      '<b>' + (g.stronger ? '同行较强' : '同行未强于市场') + '</b> · ' + num(g.above_ma10,0) +
      ' / ' + num(g.valid_peers,0) + ' 家站上十周线，比例 ' + pct(g.above_ma10/g.valid_peers,1,false) +
      '，全市场 ' + pct(g.market_share,1,false) + '。均剔除本股。')
    return facts('趋势线索 · 仅观察',lines.map(x => '<div class="mt6">'+x+'</div>').join(''),'lead','blue')
  }
  function matches(k) {
    const r = st(k)
    const fresh = warning
      ? r.alert_fresh === true
      : mode === 1
        ? r.first_trend === day
        : mode === 2
          ? r.first_reversal === day
          : isNew(k)
    return (
      (mode !== 1 || !ui.outside || !s.top.includes(k)) &&
      (mode !== 1 || !ui.clue || trendClues.some(([id,,hit]) => ui.clue === id && hit(s.context?.facts[k]) === true)) &&
      (!ui.allow || ui.allow.has(k)) &&
      (!warning || !ui.industry || r.l1_name === ui.industry) &&
      (!keyword ||
        [r.name, r.l3_name, k, r.l1_name, ...(r.concepts || [])].join(' ').toLowerCase().includes(keyword.toLowerCase())) &&
      (mode === 6 || filter === 'all' || personal ||
        (filter === 'fresh' && fresh) ||
        (filter === 'risk' && (r.danger || r.twice || r.risk || overLimit(r))) ||
        (filter === 'watch' && watches.has(k)))
    )
  }
  function listed() {
    if (mode === 6) return quality.keys()
    if (mode === 4 && ui.qSector) return quality.members()
    if (warning) {
      const metric = ord === 'vol' ? 'vol' : 'alert_rps'
      return alerts.filter(matches).sort((a, b) => st(b)[metric] - st(a)[metric] || a.localeCompare(b))
    }
    let keys = personal
      ? Object.keys(s.stocks).filter((k) => st(k).plan_trend && matches(k))
      : pool(mode).filter(matches)
    if (personal && ord === 'rank') return keys.sort((a,b) => st(b).plan_rps - st(a).plan_rps || a.localeCompare(b))
    if (ord === 'rank')
      keys.sort((a, b) =>
        mode
          ? [null, rs, rev, ld][mode](a) - [null, rs, rev, ld][mode](b)
          : s.pool.indexOf(a) - s.pool.indexOf(b)
      )
    else if (ord === 'cap') keys.sort((a, b) => (st(a).cap_rank ?? Infinity) - (st(b).cap_rank ?? Infinity))
    else keys.sort((a, b) => (st(b)[ord] ?? -Infinity) - (st(a)[ord] ?? -Infinity))
    return keys
  }
  function results() {
    const keys = listed()
    // A direct lookup never enters the candidate array, sort order or bulk export.
    const symbol = keyword && Object.keys(s.stocks).find(k =>
      k === keyword.toUpperCase() || code(k) === keyword || st(k).name === keyword)
    if (!symbol) return rowsFor(keys)
    const outside = !keys.includes(symbol)
    const route = ids(symbol).map(i => routes[i])
    if (weeklyAlert(s, st(symbol))) route.push(routes[5])
    const status = route.join(' · ') || (st(symbol).plan_trend ? '自设突破' : '未在已加载名单中')
    return '<div class="wd-lookup row wrap"><div>' + name(symbol) + '　' + esc(status) +
      (outside ? topics(symbol) : '') + '</div><div class="flex wrap">' +
      (outside ? btn('stk:'+symbol,'看本周证据','stock','link') : '') +
      btn('past:'+symbol,'查往期趋势','history','link') + '</div></div>' + rowsFor(keys)
  }
  function rowsFor(keys) {
    if (mode===6) return quality.rows(keys)
    if (warning && !weeks) return '<div class="hint amber">预警数据暂不可用，请重新扫描。</div>'
    if (warning && !alerts.length) return '<div class="empty">本周没有符合条件的启动预警。</div>'
    if (!keys.length && mode === 3 && !s.leadReady) return notice('本周无交集候选')
    if (!keys.length)
      return '<div class="empty">当前条件下暂无候选。' + btn('reset', '清空筛选', '', 'link') + '</div>'
    const pg = pager(keys.length)
    if (warning)
      return alertTable(weeks, keys.slice(page * 10, page * 10 + 10), st, titleCell, mini, star) + pg
    return (
      table(
        [
          '标的 / 行业 / 概念',
          personal ? s.settings.trend_weeks + ' 周 RPS' : mode ? '路线排名' : '来源',
          '近 18 周',
          '周收盘',
          '周涨幅',
          '13 周涨幅',
          '周量比',
          mode === 3 ? 'RS 低点变化' : '强势周数',
          mode === 3 ? '价格低点变化' : '首次入选',
          '研究状态',
          ''
        ],
        keys
          .slice(page * 10, page * 10 + 10)
          .map((k) => {
            let r = st(k),
              flag = personal ? tag('自设突破','teal') : s.top.includes(k)
                ? tag('研究重点', 'teal')
                : overLimit(r)
                  ? tag('涨幅过高', 'amber')
                  : r.twice || r.danger || r.risk
                    ? tag('复核风险', 'amber')
                    : r.lead && !r.trend_rank
                      ? tag('提前观察', 'purple')
                      : isNew(k)
                        ? tag('首次出现', 'blue')
                        : tag('持续跟踪')
            return (
              '<tr tabindex="0" data-a="stk:' +
              k +
              '">' +
              titleCell(k) +
              '<td class="left">' +
              (personal ? num(r.plan_rps,1) : mode
                ? '<b class="' + inks[mode] + '"># ' + [null, rs, rev, ld][mode](k) + '</b>'
                : rts(k, true)) +
              '</td><td><span class="tiny">' +
              mini(k) +
              '</span></td><td>' +
              num(r.close) +
              '</td><td>' +
              ret(diff(k), 2) +
              '</td><td>' +
              ret(r.r13) +
              '</td><td>' +
              num(r.vol) +
              '×</td><td>' +
              (mode === 3
                ? ret(r.lead.rs_change)
                : r.strong_weeks == null
                  ? '—'
                  : num(r.strong_weeks, 0) + ' / 13') +
              '</td><td>' +
              (mode === 3
                ? ret(r.lead.price_change)
                : mode === 2
                  ? r.first_reversal || '—'
                  : mode === 1
                    ? r.first_trend || '—'
                    : [rs(k) && r.first_trend, rev(k) && r.first_reversal].filter(Boolean).sort()[0] || '—') +
              '</td><td>' +
              flag +
              '</td><td>' +
              star(k) +
              '</td></tr>'
            )
          })
          .join(''),
        [0, 1]
      ) + pg
    )
  }
  function find() {
    const filters = warning
      ? [['fresh', '四周内新出现']]
      : [...(mode === 3 ? [] : [['fresh', '首次出现']]), ['risk', '有风险']]
    if (custom) filters.push(['personal', '自设 ' + s.settings.trend_weeks + ' 周突破'])
    const sorting = warning
      ? [
          ['rank', weeks ? '按 ' + weeks + ' 周 RPS' : '按短期 RPS'],
          ['vol', '按周量比']
        ]
      : [
          ['rank', personal ? '按自设强度' : mode ? '按路线排名' : '原名单顺序'],
          ['r13', '按 13 周涨幅'],
          ['vol', '按周量比'],
          ['strong_weeks', '按强势周数'],
          ['cap', '趋势市值排名']
        ]
    const captions = [
      '合并趋势、收复和背离三池，保留全部信号来源。启动预警单独展示。',
      '按强势周数排序，同分比较市值。行业去重和四周提醒间隔只影响研究重点。',
      '连续 12 周收在 24 周线下，本周放量收复。独立入池，单只触发也可见。',
      '价格低点未抬高、相对中证全指的强度低点抬高，同时行业轮动改善。仅作提前观察。',
      '同一行业至少有 3 只、且不少于 25% 的股票触发同一路线。个股入池无需满足行业门槛。'
    ]
    return (
      '<div class="row intro"><div class="flex"><h2 class="pageTitle">机会发现</h2>' +
      tag(marketNames[s.market.state][0], 'amber') +
      '</div>' +
      btn('export', '交给金融 Agent', 'agent', 'btn primary') +
      '</div>' +
      tabs(routes, mode, 'rt', [
        s.pool.length,
        pool(1).length,
        pool(2).length,
        s.leadReady ? pool(3).length : '—',
        s.report ? s.sec.length : '—',
        weeks ? alerts.length : '—',
        s.quality?.total ?? '—'
      ]) +
      (mode === 6 ? quality.list() : (warning
        ? weeks
          ? alertIntro(weeks)
          : ''
        : '<div class="flex secondary md gap mb">' + ic('help') + (personal ? '按个人强度窗口筛选。原有排名、首次入选和强势周数沿用正式名单。' : mode === 4 && ui.qSector ? '各行业中，质量排名前 10% 且结构完好的家数与占比。' : captions[mode]) + '</div>') +
      (warning && !weeks
        ? results()
        : mode === 4
          ? (s.quality ? '<div class="mb">'+options([['signal','信号共振'],['quality','趋势质量']],'qs',ui.qSector?'quality':'signal')+'</div>' : '') +
            (ui.qSector && s.quality ? quality.peers() : sector())
          : '<div class="panel found"><div class="row control wrap">' +
            search(keyword, '名称、代码、行业或概念') +
            options([['all', '全部'], ...filters, ['watch', '已关注']], 'filter', filter) +
            '<div class="flex">' +
            (warning ? alertIndustry(ui, alerts, st) : '') +
            '<select class="select" id="sort" aria-label="排列顺序">' +
            sorting
              .map(
                ([v, n]) =>
                  '<option value="' + v + '" ' + (ord === v ? 'selected' : '') + '>' + n + '</option>'
              )
              .join('') +
            '</select></div></div>' +
            '<div class="wd-source">' + (s.conceptDay ? '东财概念 · ' + esc(s.conceptDay) + ' 快照' : '当时无可用概念快照') +
            '　输入全名或完整代码可跨名单查个股</div>' +
            (mode === 1 && !personal ? clues() : '') +
            strategy() +
            '<div id="results">' +
            results() +
            '</div></div>'))
    )
  }
  function sector() {
    const e = s.sec[sec]
    if (!e) return notice('本周没有新增集中信号，仍可查看三条路线。')
    const stat = (a, b, c) =>
      '<div><small>' + a + '</small><div class="big mvalue">' + b + '</div><small>' + c + '</small></div>'
    return (
      '<div class="sectorBox gap"><section class="panel">' +
      block('本周集中触发', '<small>申万三级</small>') +
      s.sec
        .map(
          (e, i) =>
            '<button class="sectorBtn ' +
            (i === sec ? 'on' : '') +
            '" data-a="ind:' +
            i +
            '"><div class="row"><h3>' +
            esc(e.name) +
            '</h3>' +
            tag(e.route === 'trend' ? '趋势突破' : '放量收复', e.route === 'trend' ? 'teal' : 'blue') +
            '</div><div class="row mt md secondary"><span>' +
            e.stocks.length +
            ' / ' +
            e.n +
            ' 只</span>' +
            pct(e.stocks.length / e.n, 1, false) +
            '</div><div class="mt6">' +
            bar(e.stocks.length / e.n) +
            '</div></button>'
        )
        .join('') +
      '</section><div><section class="panel pad"><div class="row mb"><div class="flex"><h2>' +
      esc(e.name) +
      '</h2><span class="quiet">' +
      e.stocks.length +
      ' 只同时' +
      (e.route === 'trend' ? '突破' : '收复') +
      '</span></div>' +
      btn('event', ui.savedEvent ? '已加入研究' : '保存行业', 'book') +
      link('rt:' + (e.route === 'trend' ? 1 : 2), '查看整条路线') +
      '</div><div class="grid g4 deskStats">' +
      stat('13 周中位涨幅', ret(e.now?.median), '市场 ' + pct(s.summary.median)) +
      stat(
        '相对市场',
        num(Number.isFinite(e.now.relative) ? e.now.relative * 100 : null, 1) + ' <small>百分点</small>',
        '与市场中位数之差'
      ) +
      stat('站上十周线', pct(e.now.above, 1, false), '上周 ' + pct(e.prev?.above, 1, false)) +
      stat('成交额占全市场', pct(e.now.share, 2, false), '上周 ' + pct(e.prev?.share, 2, false)) +
      '</div></section><div class="grid g2 gap">' +
      e.stocks.map((k, i) => card(k, i, true)).join('') +
      '</div></div></div>'
    )
  }
  function brief(k) {
    let r = st(k),
      a = r.lead
    if (a)
      return [
        '低点背离，行业转强',
        a.low1_day.slice(5) +
          ' 和 ' +
          a.low2_day.slice(5) +
          ' 两个低点之间，股价未抬高，相对中证全指的强度更高。',
        '行业成交额占比从 ' + pct(a.prior_share4, 2, false) + ' 升至 ' + pct(a.share4, 2, false) + '。'
      ]
    if (rev(k))
      return [
        '放量收复 24 周线',
        '此前连续 12 周收在各自的 24 周线下。本周收盘 ' + num(r.close) + '，高于 24 周线 ' + num(r.m24) + '。',
        '本周日均成交量是此前 10 周均值的 ' + num(r.vol) + ' 倍，超过 1.50 倍门槛。'
      ]
    if (rs(k))
      return [
        '突破前四周盘中高点',
        '周收 ' +
          num(r.close) +
          '，高于前四周高点 ' +
          num(r.h4) +
          '。13 周相对强度排名分值 ' +
          num(r.rps, 1) +
          '。',
        '近 13 周有 ' + num(r.strong_weeks, 0) + ' 周位于市场前 20%。'
      ]
    return [
      '本周结构',
      '周收 ' + num(r.close) + '，十周线 ' + num(r.m10) + '。',
      '距三十周线 ' + pct(ratio(r.close, r.m30)) + '。'
    ]
  }
  function detail() {
    const k = stock,
      r = st(k),
      a = r.lead,
      alert = weeklyAlert(s, r),
      revOnly = (!!rev(k) || (view === 1 && mode === 4 && s.sec[sec]?.route === 'reclaim')) && !a,
      line = revOnly ? 24 : 30,
      first = revOnly ? r.first_reversal : r.first_trend,
      tr = s.track[k],
      m = marketNames[s.market.state],
      b = brief(k)
    const why =
      view === 1 && mode === 4 && !ids(k).length
        ? '同行集中触发，未满足个股候选池的附加条件。'
        : a
          ? '提前观察名单独立排序，尚未确认趋势突破。'
          : revOnly
            ? '放量收复独立入池，不参与趋势三只排序。'
            : s.top.includes(k)
              ? '通过行业去重与四周提醒间隔，进入本周前三。'
              : r.reason || '当前不在研究重点内。'
    const test = a
      ? '关注能否放量越过前四周盘中高点 ' + num(r.h4) + '。若相对强度再创新低，重查背离。'
      : revOnly
        ? '观察回踩后周收能否守住 24 周线 ' + num(r.m24) + '。若重新收在线下，复查收复是否失效。'
        : rs(k) || tr
          ? '跟踪原突破位 ' + num(tr?.h4 ?? r.h4) + ' 和十周线 ' + num(r.m10) + '。跌回前高下方，复查突破质量。'
          : s.quality?.rows[k]?.intact
            ? '趋势仍在延续，等待新突破。已有持仓按原规则复核。'
            : '检查周收能否收回十周线 ' + num(r.m10) + '，再核对相对强度。'
    const facts = (ti, txt, ico, c = 'teal') =>
      '<div class="insight"><h3><span class="' + c + '">' + ic(ico) + '</span>' + ti + '</h3>' + txt + '</div>'
    const early = a
      ? '<div class="hint mt">' +
        kv('价格低点', ret(a.price_change, 2)) +
        kv('相对强度低点', ret(a.rs_change, 2)) +
        '</div>'
      : ''
    function notes() {
      if (alert) return alertEvidence(weeks, r, facts) + (a ? facts('同时出现背离与轮动', early, 'lead') : '')
      return (
        (custom && r.plan_trend ? facts('自设突破', s.settings.trend_weeks + ' 周 RPS ' + num(r.plan_rps,1) + '，仓位另按账户复核。', 'trend') : '') +
        facts(b[0], b[1] + '<div class="mt6">' + b[2] + '</div>' + early, 'stock') +
        facts(
          '名单位置',
          ids(k)
            .map((i) => kv(routes[i], '第 ' + [null, rs, rev, ld][i](k) + ' / ' + pool(i).length + ' 只'))
            .join('') +
            (a
              ? kv('该路线首次入选', '暂无历史')
              : first
                ? kv('本路线首次入选', esc(first))
                : tr
                  ? kv('最近入选八只', tr.day)
                  : '') +
            '<div class="mt6">' +
            esc(why) +
            '</div>',
          'list',
          'blue'
        ) +
        facts(
          '风险与许可',
          '<b>' +
            m[0] +
            ' · ' +
            m[1] +
            '</b><div class="mt6">' +
            (rs(k) && overLimit(r)
              ? '近 13 周涨幅超过个人上限 ' + pct(maxGain, 0, false) + '，跳过趋势开仓复核。'
              : r.twice
                ? '连续两周收在十周线下，优先复核持仓。'
                : r.danger || r.risk
                  ? '有转弱信号，注意回落风险。'
                  : a
                    ? '背离可持续多周，尚无突破确认。'
                    : revOnly
                      ? '收复均线后仍可能回落，需等待后续验证。'
                      : '仍需核对持仓空位、回撤和成交额。') +
            '</div>' +
            (r.adv20 ? kv('近 20 日日均成交额的 1%', num(r.adv20 / 1e6, 1) + ' 万元') : ''),
          'shield',
          'amber'
        ) +
        trendEvidence(k, facts) +
        facts('下周复核', test, 'date')
      )
    }
    return (
      '<div class="row intro wrap"><div class="flex">' +
      btn('back', '返回' + (warning ? routes[5] : nav[view]), 'back') +
      '<span class="rule"></span>' +
      btn('switch:-1', '', 'prev', 'btn square', '上一只') +
      btn('switch:1', '', 'next', 'btn square', '下一只') +
      '<span class="sm">' +
      (source.indexOf(k) + 1) +
      ' / ' +
      source.length +
      '</span></div><div class="flex wrap">' +
      (canPreview ? btn('quote', '完整行情', 'stock') : '') +
      btn('watch:' + k, watches.has(k) ? '已星标' : '加入星标', watches.has(k) ? 'check' : 'star') +
      btn('export', '交给金融 Agent', 'agent', alert ? 'btn primary' : 'btn') +
      (alert ? '' : btn('edit:' + k, '记录判断', 'edit', 'btn primary')) +
      '</div></div>' +
      '<div class="grid details"><div><section class="panel"><div class="row cap cut wrap"><div class="flex wrap"><h2 class="pageTitle">' +
      esc(r.name) +
      '</h2><div class="md quiet">' +
      k +
      '　' +
      esc(r.l3_name) +
      '</div>' +
      (alert ? tag(routes[5], inks[5]) : '') +
      rts(k) +
      '</div><div class="flex"><b class="big">' +
      num(r.close) +
      '</b>' +
      ret(diff(k), 2) +
      '</div></div>' + topics(k,true) + '<div class="row cap wrap"><div class="legend flex"><span class="amber">MA10　' +
      num(r.m10) +
      '</span><span class="blue">MA' +
      line +
      '　' +
      num(r['m' + line]) +
      '</span><span class="quiet">周 K · 前复权</span></div>' +
      options(
        [
          [26, '26 周'],
          [52, '52 周']
        ],
        'period',
        period
      ) +
      btn('qlog','对数','','ch '+(ui.log?'on':'')) +
      '</div><div class="chartwrap">' +
      '<slot name="native-chart"></slot></div></section><section class="panel grid g4 deskStats pad gap">' +
      (alert
        ? [
            [weeks + ' 周涨幅', ret(r.alert_return)],
            [weeks + ' 周 RPS', num(r.alert_rps, 1)],
            ['周量比', num(r.vol) + '×'],
            ['13 周涨幅', ret(r.r13)]
          ]
        : [
            ['13 周涨幅', ret(r.r13)],
            ['周量比', num(r.vol) + '×'],
            ['距十周线', pct(ratio(r.close, r.m10))],
            ['距前四周高点', pct(ratio(r.close, r.h4))]
          ]
      )
        .map(([l, v]) => '<div><small>' + l + '</small><h2 class="mt6">' + v + '</h2></div>')
        .join('') +
      '</section></div>' +
      '<section class="panel">' +
      wdQualityDetail(s.quality?.rows[k],r) +
      block('本周证据', tag(day), 'cut') +
      notes() + '<div class="insight">' + btn('past:'+k,'查往期趋势','history','link') + '</div>' +
      '<div class="insight">' +
      (watches.has(k)
        ? link('v:2', '查看买卖与仓位建议')
        : '加入星标后，在「持仓与决策」查看买卖与仓位建议。') +
      '</div>' +
      '</section></div>' +
      evidence(k)
    )
  }
  return { home, find, detail, results, listed, market, card }
}
