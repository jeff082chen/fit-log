import { expect, it } from 'vitest'
import { available, changes, calorieDelta } from './assistant'
it('hides missing, static HTML or incompatible APIs', () => {
  for (const v of [null, '<html>', {}, { version: 1, available: false }, { version: 2, available: true }])
    expect(available(v)).toBe(false)
  expect(available({ version: 1, available: true })).toBe(true)
})
it('sums the energy change across the displayed items', () => {
  expect(calorieDelta([{before:{kcal:200},after:{kcal:130}},{before:{kcal:200},after:{kcal:120}}])).toBe(-150)
})
it('compares values including null, zero and extra', () => {
  expect(changes({ item: 'a', kcal: 10, sugar_g: null, extra: {} }, { item: 'a', kcal: 5, sugar_g: 0, extra: {} })).toEqual([
    'kcal',
    'sugar_g',
  ])
})
