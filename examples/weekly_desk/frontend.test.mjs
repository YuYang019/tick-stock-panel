// Run with Node's built-in test runner, without installing the host frontend.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sources = await Promise.all(['weekly_desk', 'discovery'].map(
  name => readFile(new URL('./' + name + '.js', import.meta.url), 'utf8')
))
const code = sources.join('\n') + '\nexport {industries, weeks, reviewRows}'
const { industries, weeks, reviewRows } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

test('concentration uses all members, including missing prices, but never unclassified stocks', () => {
  const stocks = Array.from({length: 12}, (_, i) => ({
    l3_name: '样本', reclaim: i < 4, repeated: i === 3, r13: i === 0 ? 0 : null
  }))
  const [base] = industries({stocks}, 'l3_name', 'reclaim')
  assert.equal(base.ratio, .25)
  assert.equal(base.ret, 0)
  assert.equal(base.active, true)
  assert.equal(industries({stocks}, 'l3_name', 'reclaim', false, 4)[0].active, false)
  assert.equal(industries({stocks}, 'l3_name', 'reclaim', true, 4)[0].active, true)
  assert.equal(industries({stocks}, 'l2_name', 'reclaim')[0].active, false)
})

test('a midweek as-of date cannot reveal that week’s close', () => {
  const rows = ['2025-06-20','2025-06-26','2025-06-27'].map((date, i) => ({date, close: i+1, volume: 10}))
  assert.equal(weeks(rows, '2025-06-26').at(-1).c, 1)
  assert.equal(weeks(rows, '2025-06-27').at(-1).c, 3)
})

test('batch history preserves liquid names when a suspended name has older data', async () => {
  const day = i => new Date(Date.UTC(2023,0,2+i)).toISOString().slice(0,10)
  const bars = Array.from({length: 500}, (_, i) => ({date:day(i),close:i+1,volume:100}))
    .filter(row => ![0,6].includes(new Date(row.date).getUTCDay()))
  const end = day(470)
  const series = {A: bars, B: bars.filter(row => row.date < day(260) || row.date > day(420))}
  const api = { klineDailyBatch: async (names,n,_,{asOf}) => ({
    data: Object.fromEntries(names.map(key => [key,series[key].filter(row=>row.date<=asOf).slice(-n)]))
  })}
  const result = await reviewRows({api}, [{symbol:'B'}, {symbol:'A'}], end, new AbortController().signal)
  for (const r of result) assert.deepEqual(r.a, weeks(series[r.symbol], end))
})
