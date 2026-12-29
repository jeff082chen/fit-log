import { expect, it } from 'vitest'
import { splitDays, measure } from './review'
it('compares the days after the last strength session without assuming logged rest', () => {
  const days = [{}, { strength: 1, a: 0 }, { a: 3 }, {}]
  const [a, b] = splitDays(days, 'rest')
  expect(a.length).toBe(2)
  expect(measure(a, 'a', '日均')).toEqual([0, 1])
  expect(measure(b, 'a', '合計')).toEqual([3, 1])
  expect(measure(b, 'x', '日均')).toEqual([null, 0])
})
it('excludes nights without a record and keeps the six-hour boundary', () => {
  const [a, b] = splitDays([{}, { sleep_s: 6 }, { sleep_s: 5 }], 'sleep')
  expect([a.length, b.length]).toEqual([1, 1])
})
