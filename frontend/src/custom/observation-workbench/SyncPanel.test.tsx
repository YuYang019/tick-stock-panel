// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { api, type ObservationSyncStatus } from '@/lib/api'
import { DatasetHistory, DatasetPanel } from './SyncPanel'

it('shows stale data and failed attempts without fetching or subscribing on mount', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('div')
  const root = createRoot(host)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const run = { id: 1, key: 'margin', provider: 'fixture', trigger: 'scheduled', outcome: 'failed', message: '来源未返回记录',
    started: '2026-11-25T18:00:00+08:00', finished: '2026-11-25T18:00:01+08:00', due: null }
  const result: ObservationSyncStatus = { history: [run], next_tick: null, items: [{
    key: 'margin', title: '沪深融资', provider: 'fixture', sources: ['fixture'], owners: ['fixture'], enabled: false, latest: '2026-11-24',
    target: '2026-11-25', expected: 60, missing: 1, freshness: 'behind', gaps: ['2026-11-25'], generation: '1', last: run, last_success: null }] }
  const read = vi.spyOn(api, 'observationSyncStatus').mockImplementation(async () => result)
  const check = vi.spyOn(api, 'checkObservationDataset').mockResolvedValue({})
  const subscribe = vi.spyOn(api, 'subscribeObservation').mockResolvedValue({ enabled: true })
  const batch = vi.spyOn(api, 'saveObservationSubscriptions').mockResolvedValue({ saved: ['margin'] })
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><DatasetPanel /><DatasetHistory /></QueryClientProvider>))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect(read).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role=dialog]')).toBeNull()
    expect(host.textContent).toContain('查看本地数据')
    expect(host.textContent).toContain('自动 · 检查失败')
    expect(check).not.toHaveBeenCalled()
    expect(subscribe).not.toHaveBeenCalled()
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="观测数据订阅管理"]')!.click())
    expect(host.textContent).toContain('保存后生效')
    await act(async () => host.querySelector<HTMLInputElement>('fieldset input[type=checkbox]')!.click())
    expect(batch).not.toHaveBeenCalled()
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭"]')!.click())
    expect(batch).not.toHaveBeenCalled()
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="观测数据订阅管理"]')!.click())
    expect(host.querySelector<HTMLInputElement>('fieldset input[type=checkbox]')!.checked).toBe(false)
    await act(async () => host.querySelector<HTMLInputElement>('fieldset input[type=checkbox]')!.click())
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === '保存 · 1 项更改')!.click())
    expect(batch).toHaveBeenCalledWith({ margin: true })
    expect(check).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
    client.clear()
    vi.restoreAllMocks()
  }
})

it('summarizes subscribed gaps and opens a hidden card directly to an unsubscribed pack', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const base = { key: 'margin', title: '沪深融资', provider: 'fixture', sources: ['fixture'], owners: ['fixture'], enabled: true,
    latest: '2026-11-23', target: '2026-11-25', expected: 60, missing: 2, freshness: 'behind', gaps: ['2026-11-24', '2026-11-25'], generation: '1', last: null, last_success: null }
  const upcoming = new Date(Date.now() + 60 * 60 * 1000).toISOString()
  const coverage = { ...base, latest: base.target, missing: 0, freshness: 'covered', gaps: [],
    last: { id: 1, key: 'valuation', provider: 'fixture', trigger: 'scheduled', outcome: 'success', message: '本地检查范围无缺口',
      started: '2026-11-25T18:00:00+08:00', finished: '2026-11-25T18:00:01+08:00', due: upcoming } }
  let items: ObservationSyncStatus['items'] = [base, { ...coverage, key: 'valuation', title: '估值' },
    { ...base, key: 'shibor', title: '利率', enabled: false }]
  let memoryBlock: string | null = '可用内存不足（当前 512 MiB，至少需要 1024 MiB），释放内存后可继续检查'
  const status = vi.spyOn(api, 'observationSyncStatus').mockImplementation(async () => ({
    items, history: [], next_tick: '2026-11-26T01:51:42+08:00', memory_block: memoryBlock,
  }))
  const check = vi.spyOn(api, 'checkObservationDataset').mockImplementation(async () => {
    items = items.map(item => ({ ...item, latest: item.target, missing: 0, freshness: 'covered' }))
    return {}
  })
  const backfill = vi.spyOn(api, 'observationSyncPack').mockResolvedValue({ rows: 120, sessions: 120, latest: base.target })
  const render = async (visible: boolean) => act(async () => root.render(<QueryClientProvider client={client}><DatasetPanel visible={visible} /></QueryClientProvider>))
  const button = (label: string) => [...host.querySelectorAll('button')].find(element => element.textContent?.includes(label))!
  try {
    await render(true)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect(host.textContent).toContain('2 项已订阅 · 1 项待补')
    await act(async () => button('查看本地数据').click())
    expect(host.querySelector('li')?.id).toBe('dataset-margin')
    expect(host.querySelector('#dataset-shibor')).not.toBeNull()
    const dialog = host.querySelector('[role=dialog]')!
    const margin = dialog.querySelector<HTMLDetailsElement>('#dataset-margin > details')!
    const gapDetails = margin.querySelector<HTMLDetailsElement>('details')!
    expect(dialog.querySelector('[role=status]')?.textContent).toContain('可用内存不足')
    expect(margin.textContent).toContain('等待内存恢复')
    expect(margin.textContent).not.toContain('可自动检查')
    expect(dialog.querySelector('#dataset-valuation')?.textContent).toContain('可自动检查')
    expect(gapDetails.querySelector('summary')?.textContent).toBe('2 个交易日待补 · 2026-11-24 至 2026-11-25')
    expect(gapDetails.open).toBe(false)
    expect(gapDetails.querySelectorAll('li')).toHaveLength(2)
    memoryBlock = null
    await act(async () => button('检查缺口').click())
    expect(check).toHaveBeenCalledWith('margin')
    memoryBlock = '可用内存不足（当前 208 MiB，至少需要 1024 MiB），释放内存后可继续检查'
    items = items.map(item => item.key === 'margin' ? { ...coverage, last: { ...coverage.last, key: item.key } } : item)
    await act(async () => { await client.invalidateQueries() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect(host.textContent).toContain('已订阅数据覆盖完整')
    expect(host.textContent).not.toContain('可用内存不足')
    check.mockRejectedValueOnce(new Error(memoryBlock))
    await act(async () => button('检查缺口').click())
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect(margin.querySelector('[role=alert]')?.textContent).toBe(memoryBlock)
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭"]')!.click())
    await render(false)
    await act(async () => { window.location.hash = 'dataset-shibor'; window.dispatchEvent(new Event('hashchange')) })
    expect(host.querySelector('section[aria-label="观测数据"]')).toBeNull()
    expect(document.activeElement?.id).toBe('dataset-shibor')
    const row = host.querySelector('#dataset-shibor')!
    const select = row.querySelector('details select') as HTMLSelectElement
    await act(async () => { select.value = '120'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    await act(async () => [...row.querySelectorAll('button')].find(element => element.textContent === '补历史')!.click())
    expect(backfill).toHaveBeenCalledWith('shibor', 120)
    items = items.map(item => ({ ...item, rate_limit_until: '2026-11-26T00:00:00+08:00' }))
    await act(async () => { await client.invalidateQueries() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect([...row.querySelectorAll('button')].find(element => element.textContent === '检查缺口')?.disabled).toBe(true)
    status.mockRejectedValueOnce(new Error('离线'))
    await act(async () => { await client.invalidateQueries() })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
    expect(host.textContent).toContain('状态暂不可读')
    await act(async () => button('重试').click())
    expect(check).toHaveBeenCalledTimes(2)
    expect(backfill).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
    window.history.replaceState(null, '', '/')
    host.remove(); client.clear(); vi.restoreAllMocks()
  }
})
