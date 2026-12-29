import { it, expect } from 'vitest'
import { tabFor, accountScope } from './family'
it('family cannot restore stale workout links', () => {
  expect(tabFor(true, 'today', '')).toBe('body')
  expect(tabFor(true, 'progress', '#family')).toBe('body')
  expect(tabFor(true, 'food', '#reports')).toBe('health')
  expect(tabFor(false, 'progress', '')).toBe('progress')
  expect(tabFor(true, 'food', '')).toBe('food')
})
it('family scopes tabs to account, retains original primary preference', () => {
  expect(accountScope(false, 'a')).toBe('tab')
  expect(accountScope(true, 'a')).not.toBe(accountScope(true, 'b'))
})
