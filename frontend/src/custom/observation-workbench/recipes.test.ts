import { describe, expect, it } from 'vitest'
import { detectRecipe, RECIPES } from './recipes'

describe('formula recipes', () => {
  it.each(RECIPES)('round-trips $id with renamed inputs', recipe => {
    const names = recipe.inputs === 1 ? ['close_1'] : ['benchmark', 'close_1']
    expect(detectRecipe(recipe.build('close_1', 'benchmark').replaceAll(' ', '\n'), names))
      .toEqual({ id: recipe.id, period: recipe.period })
  })

  it.each([2, 37, 512])('parses period %i without matching digits in an input name', period => {
    expect(detectRecipe(`ts_mean(close_20, ${period})`, ['close_20'])).toEqual({ id: 'mean', period })
  })

  it('leaves unknown formulas, unmatched inputs and out-of-range periods to advanced editing', () => {
    expect(detectRecipe('a * 2', ['a'])).toBeNull()
    expect(detectRecipe('a / b', ['a'])).toBeNull()
    expect(detectRecipe('a', ['a', 'b'])).toBeNull()
    expect(detectRecipe('ts_mean(a, 513)', ['a'])).toBeNull()
  })

  it('keeps source units for raw and mean and uses percentage points for a percentage delta', () => {
    const units = (unit: string) => RECIPES.map(recipe => recipe.unit(unit))
    expect(units('%')).toEqual(['%', '%', '百分点', '%', 'Z', '倍', '%'])
    expect(units('点')).toEqual(['点', '%', '点', '点', 'Z', '倍', '%'])
  })
})
