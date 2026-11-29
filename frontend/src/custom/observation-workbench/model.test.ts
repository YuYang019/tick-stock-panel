import { expect, it } from 'vitest'
import { changeUnit, commonBaseIndex, DEFAULT_VIEW, formatValue, panelError, previewRequest, readDraft, reading } from './model'

it('restores shared references in a research board and rejects malformed drafts', () => {
  expect(readDraft({ version: 3, view: DEFAULT_VIEW })).toEqual(DEFAULT_VIEW)
  expect(readDraft({ version: 1, view: { days: 60, lines: [] } })).toBe(DEFAULT_VIEW)
  const view = structuredClone(DEFAULT_VIEW)
  view.panels[1].series = view.panels[0].series
  expect(readDraft({ version: 3, view })).toEqual(view)
  const unsafe = { ...DEFAULT_VIEW, start: '2026-02-30' }
  expect(readDraft({ version: 3, view: unsafe })).toBe(DEFAULT_VIEW)
})

it('requires consistent units only on raw panels and excludes layout from the request', () => {
  const panel = DEFAULT_VIEW.panels[0]
  const curves = [DEFAULT_VIEW.series[0], { ...DEFAULT_VIEW.series[2], style: 'line' as const, unit: '倍', formula: 'a' }]
  expect(panelError(panel, curves)).toContain('请改为定基 100')
  expect(panelError({ ...panel, axis: 'base100' }, curves)).toBeUndefined()
  expect(previewRequest({ ...DEFAULT_VIEW, panels: [...DEFAULT_VIEW.panels].reverse() } as typeof DEFAULT_VIEW)).toEqual(previewRequest(DEFAULT_VIEW))
})

it('uses the first date where all rebased curves have strictly positive values', () => {
  expect(commonBaseIndex([[1, 0, -1, 5], [null, 7, 9, 3]], 4)).toBe(3)
  expect(commonBaseIndex([[1, null], [null, 4]], 2)).toBe(-1)
  expect(commonBaseIndex([], 10)).toBe(-1)
})

it('calculates day change and inclusive percentile without filling gaps', () => {
  const values = [null, ...Array.from({ length: 19 }, (_, index) => index), null, 18, 20]
  expect(reading(values, 21)).toEqual({ value: 18, change: null, percentile: expect.closeTo(20 / 21 * 100) })
  expect(reading(values, 22)).toEqual({ value: 20, change: 2, percentile: 100 })
  expect(reading(values, 20)).toEqual({ value: null, change: null, percentile: null })
  expect(reading([1, 2], 1)).toEqual({ value: 2, change: 1, percentile: null })
})

it('formats readings and day-over-day changes with sensible units', () => {
  expect(formatValue(82.6123, '%')).toBe('82.61%')
  expect(formatValue(0.012345)).toBe('0.0123')
  expect(formatValue(null)).toBe('暂无读数')
  expect(changeUnit('%')).toBe(' 百分点')
  expect(changeUnit('倍')).toBe('')
  expect(changeUnit('家')).toBe('家')
})
