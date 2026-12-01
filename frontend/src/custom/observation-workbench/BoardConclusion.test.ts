import { describe, expect, it } from 'vitest'
import type { ObservationPreview } from '@/lib/api'
import { compareBoardReadings, concludeBoard, weeklyChanges } from './BoardConclusion'
import { reorderPanels } from './PanelOrder'
import { HEALTH } from './presets'

const days = Array.from({ length: 22 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
const sample = (id: string, first: number, last: number | null) => ({ id, status: 'ok' as const,
  values: [first, ...Array<number | null>(19).fill(null), last, 1000] })
const data: ObservationPreview = { dates: days, series: [sample('width', 20, 31), sample('activity', 1.3, 1), sample('limit', 0.2, 0.23)] }

describe('workbench review', () => {
  it('shows mixed evidence on the selected date without reading future or interpolating missing values', () => {
    const result = concludeBoard(HEALTH, data, days[20])
    expect(result?.headline).toBe('看板证据分化')
    expect(result?.baseline).toBe(days[0])
    expect(result?.facts.map(item => item.sign)).toEqual([1, -1, 0])
    expect(concludeBoard(HEALTH, { dates: days.slice(0, 21), series: data.series.map(item => ({...item, values: item.values.slice(0, 21) })) }, days[20])).toEqual(result)
    expect(concludeBoard(HEALTH, data, days[21])).toBeNull()
  })
  it('does not turn missing series or charts outside the board into evidence', () => {
    expect(concludeBoard(HEALTH, { ...data, series: [sample('width', 20, 31), sample('activity', 1.3, null)] }, days[20])).toBeNull()
    const panels = HEALTH.panels.filter(panel => panel.series.includes('width'))
    expect(concludeBoard({ ...HEALTH, panels }, data, days[20])).toBeNull()
  })
  it('compares custom-board readings without averaging different units or giving them a market direction', () => {
    const view = { ...HEALTH, panels: HEALTH.panels.filter(panel => ['participation', 'turnover'].includes(panel.id)) }
    const comparison = compareBoardReadings(view, data, days[20])
    expect(comparison?.headline).toBe('本看板读数有升有降')
    expect(comparison?.counts).toBe('上升 1 项，下降 1 项，持平 0 项')
    expect(comparison?.readings.map(item => item.unit)).toEqual(['%', '倍'])
    expect(compareBoardReadings(view, data, days[21])).toBeNull()
  })
  it('ranks weekly moves against an identical earlier window and skips missing readings', () => {
    const dates = Array.from({ length: 67 }, (_, index) => new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10))
    const recent = (id: string, last: number | null, scale = 1) => ({ id, status: 'ok' as const, values: [
      ...Array.from({ length: 60 }, (_, index) => index * scale), 30 * scale, null, null, null, null, last, 1000,
    ] })
    const data = { dates, series: [recent('width', 45), recent('activity', 59_000, 1000), recent('limit', null)] }
    const changes = weeklyChanges(HEALTH, data, dates[65])
    expect(changes.map(item => item.id)).toEqual(['activity', 'width'])
    expect(weeklyChanges(HEALTH, { dates: dates.slice(0, 66), series: data.series.map(item => ({ ...item, values: item.values.slice(0, 66) })) }, dates[65])).toEqual(changes)
  })
  it('reorders the board without changing chart identities or reacting to an invalid drop', () => {
    const panels = HEALTH.panels
    const moved = reorderPanels(panels, panels[0].id, panels[2].id)
    expect(moved.slice(0, 3)).toEqual([panels[1], panels[2], panels[0]])
    expect(moved[2]).toBe(panels[0])
    expect(reorderPanels(panels, panels[0].id, 'missing')).toBe(panels)
  })
})
