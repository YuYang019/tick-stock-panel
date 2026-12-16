const weeklyUI = (() => {
  const num = (v, n = 2) => (v == null || !Number.isFinite(v) ? '—' : (+v).toFixed(n)),
    pct = (v, n = 1, sign = true) =>
      v == null || !Number.isFinite(v) ? '—' : (v > 0 && sign ? '+' : '') + num(100 * v, n) + '%',
    tone = (v) => (v > 0 ? 'red' : v < 0 ? 'green' : 'quiet'),
    ratio = (v, b) => (v != null && b ? v / b - 1 : null),
    ret = (v, n = 1) => {
      // A small change on a high-priced stock can round to a misleading signed zero.
      if (v && n === 2 && Math.abs(v) < .00005) n = 3
      const shown = Number.isFinite(v) && +num(100*v,n) === 0 ? 0 : v
      return '<span class="' + tone(shown) + '">' + pct(shown, n) + '</span>'
    }
  const icons = {
    gem: 'M7 4h10l5 6-10 11L2 10zM2 10h20M7 4l5 17 5-17',
    pullback: 'M3 19h5a4 4 0 004-4V5m-5 5 5-5 5 5',
    cycle: 'M20 10a8 8 0 10-1 7M20 4v6h-6',
    alert: 'M5 5a10 10 0 000 14M19 5a10 10 0 010 14M8 8a6 6 0 000 8M16 8a6 6 0 010 8M12 12h.01',
    trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
    caution: 'M12 3L2 21h20L12 3zM12 10v4m0 3h.01',
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    list: 'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
    stock: 'M5 3v4m0 9v5M3 7h4v9H3zM12 1v3m0 7v7M10 4h4v7h-4zM19 6v4m0 9v4M17 10h4v9h-4z',
    wallet: 'M3 6l14-3v4M5 7a2 2 0 010-4M3 5v14a2 2 0 002 2h15V7H5M21 12h-6a2 2 0 000 4h6z',
    history: 'M3 12a9 9 0 119 9 9 9 0 01-7-3M3 5v7h6M12 7v5l3 2',
    discover: 'M21 12a9 9 0 11-18 0 9 9 0 1118 0M16 8l-2.6 5.4L8 16l2.6-5.4z',
    trend: 'M3 18l6-7 4 4 8-10m-7 0h7v7',
    turn: 'M3 5l7 14 5-9 2.5 3L21 5m-6 1l6-1 1 6',
    lead: 'M3 10l5-4 5 4 8-7M3 15l5 3 5-3 8 6',
    prev: 'M15 6l-6 6 6 6',
    next: 'M9 6l6 6-6 6',
    down: 'M6 9l6 6 6-6',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    back: 'M20 12H4m6-6-6 6 6 6',
    date: 'M4 5h16v16H4zM8 3v5m8-5v5M4 11h16',
    filter: 'M2 4h20l-8 9v6l-4 2v-8z',
    search: 'M17 10a7 7 0 11-14 0 7 7 0 1114 0M15 15l6 6',
    star: 'M12 2l3 6.5L22 10l-5 5 1 7-6-3.5L6 22l1-7-5-5 7-1.5z',
    help: 'M22 12a10 10 0 11-20 0 10 10 0 1120 0M9 9a3 3 0 116 0c0 2-3 2-3 5M12 17h.01',
    shield: 'M12 2L4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5zM12 7v6m0 3h.01',
    edit: 'M13 6l5 5M3 21l5-1L21 7l-5-5L4 15z',
    plus: 'M5 12h14M12 5v14',
    close: 'M5 5l14 14M5 19 19 5',
    agent: 'M10 4c0 7 3 10 9 10-6 0-9 3-9 9 0-6-3-9-9-9 6 0 9-3 9-10zM19 1v7M15.5 4.5h7',
    download: 'M12 2v13m-5-5 5 5 5-5M4 15v6h16v-6',
    check: 'M4 12l5 5L20 6',
    box: 'M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
    dot: 'M6 12h.01M12 12h.01M18 12h.01',
    book: 'M5 3h14v18l-7-5-7 5z',
    bolt: 'M14 2 4 14h7l-1 8 10-12h-7z'
  }
  function ic(k, w = 16) {
    return (
      '<svg class="ico" width="' +
      w +
      '" height="' +
      w +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
      icons[k] +
      '"/></svg>'
    )
  }
  const btn = (a, t, i = '', cls = 'btn', title = '') =>
      '<button class="' +
      cls +
      '" data-a="' +
      a +
      '" ' +
      (title ? 'aria-label="' + title + '" title="' + title + '"' : '') +
      '>' +
      (i ? ic(i) : '') +
      t +
      '</button>',
    link = (a, t) => btn(a, t + ic('next', 14), '', 'link'),
    tag = (t, c = '') => '<span class="pill ' + c + '">' + t + '</span>',
    kv = (t, v) => '<div class="kv"><span>' + t + '</span><b>' + v + '</b></div>',
    bar = (x, color = 'var(--teal)') =>
      '<div class="bar"><i style="background:' + color + ';width:' + Math.min(100, x * 100) + '%"></i></div>'
  const nav = ['投资工作台', '机会发现', '我的投资', '投资复盘'],
    routes = ['全部候选', '趋势突破', '放量收复', '背离与轮动', '行业共振', '启动预警', '趋势质量'],
    inks = ['', 'teal', 'blue', 'purple', 'amber', 'purple'],
    marketNames = swingStates,
    idIcons = ['grid', 'discover', 'wallet', 'history']
  const block = (a, b = '', cl = '') => '<div class="row cap ' + cl + '"><h2>' + a + '</h2>' + b + '</div>'
  function tabs(titles, active, action, nums = []) {
    return (
      '<div class="tabs scroll">' +
      titles
        .map((t, i) =>
          btn(
            action + ':' + i,
            t + (nums[i] != null ? '<span class="num">' + nums[i] + '</span>' : ''),
            '',
            'tab ' + (active === i ? 'on' : '')
          )
        )
        .join('') +
      '</div>'
    )
  }
  function table(headers, body, align = [0]) {
    return (
      '<div class="scroll"><table><thead><tr>' +
      headers.map((v, i) => '<th class="' + (align.includes(i) ? 'left' : '') + '">' + v + '</th>').join('') +
      '</tr></thead><tbody>' +
      body +
      '</tbody></table></div>'
    )
  }
  const search = (value, placeholder = '股票名称、代码或行业') =>
    '<label class="search">' +
    ic('search') +
    '<input id="query" type="search" placeholder="' +
    placeholder +
    '" value="' +
    esc(value) +
    '"></label>'
  const options = (pairs, data, v) =>
    '<div class="btns">' +
    pairs.map(([id, t]) => btn(data + ':' + id, t, '', 'ch ' + (id === v ? 'on' : ''))).join('') +
    '</div>'
  return {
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
    idIcons,
    block,
    tabs,
    table,
    search,
    options
  }
})()
