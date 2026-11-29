import type { ObservationCatalog, ObservationRecipeId, ObservationSeries, ObservationSource } from '@/lib/api'
import { newId, sourceLabel, sourceUnit } from './model'

interface Recipe {
  id: ObservationRecipeId
  label: string
  unit: (sourceUnit: string) => string
  period?: number
  inputs: 1 | 2
  build: (first: string, second?: string, period?: number) => string
}

const sourceUnitUnchanged = (unit: string) => unit
export const MIN_PERIOD = 2
export const MAX_PERIOD = 512

export const RECIPES: readonly Recipe[] = [
  { id: 'raw', label: '原值', unit: sourceUnitUnchanged, inputs: 1, build: first => first },
  { id: 'change', label: '变化率', unit: () => '%', period: 20, inputs: 1,
    build: (first, _second, period = 20) => `100 * (${first} / ts_delay(${first}, ${period}) - 1)` },
  { id: 'delta', label: '差值', unit: unit => unit === '%' ? '百分点' : unit, period: 20, inputs: 1,
    build: (first, _second, period = 20) => `ts_delta(${first}, ${period})` },
  { id: 'mean', label: '均线', unit: sourceUnitUnchanged, period: 20, inputs: 1,
    build: (first, _second, period = 20) => `ts_mean(${first}, ${period})` },
  { id: 'zscore', label: 'Z 分数', unit: () => 'Z', period: 60, inputs: 1,
    build: (first, _second, period = 60) => `ts_zscore(${first}, ${period})` },
  { id: 'ratio', label: '比值', unit: () => '倍', inputs: 2, build: (first, second) => `${first} / ${second}` },
  { id: 'relative', label: '相对强弱', unit: () => '%', period: 20, inputs: 2,
    build: (first, second, period = 20) => `100 * ((${first} / ${second}) / ts_delay(${first} / ${second}, ${period}) - 1)` },
]

export function recipeInputs(formula: string, inputs: readonly string[]) {
  return [...new Set(formula.match(/\b[a-z][a-z0-9_]*\b/g))].filter(name => inputs.includes(name))
}

export function detectRecipe(formula: string, inputs: readonly string[]): { id: ObservationRecipeId; period?: number } | null {
  const [first, second] = recipeInputs(formula, inputs)
  if (!first) return null
  const normalized = formula.replace(/\s+/g, '')
  const parsed = Number(normalized.match(/,(\d+)\)/)?.[1])
  for (const recipe of RECIPES) {
    if (recipe.inputs !== inputs.length || (recipe.inputs === 2 && !second)) continue
    if (recipe.period !== undefined && !(parsed >= MIN_PERIOD && parsed <= MAX_PERIOD)) continue
    const period = recipe.period === undefined ? undefined : parsed
    if (recipe.build(first, second, period).replace(/\s+/g, '') === normalized) return { id: recipe.id, period }
  }
  return null
}

export function lineFromSource(source: ObservationSource, catalog?: ObservationCatalog): Extract<ObservationSeries, { style: 'line' }> {
  return { id: newId(), name: sourceLabel(source, catalog).slice(0, 40), style: 'line',
    inputs: { a: source }, formula: 'a', unit: sourceUnit(source, catalog) }
}
