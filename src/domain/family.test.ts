import { it, expect } from 'vitest'
import { tabFor, accountScope, siteFor, legacyFamilyLink } from './family'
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

it('主站和家人站使用不同登入狀態，只有入口與帳號相符才能開啟', () => {
  const main = siteFor('/fit-log/')
  const family = siteFor('/family/')
  expect(main.storageKey).toBeUndefined()
  expect(family.storageKey).toBe('fitlog-family-auth')
  expect(main.accepts(true)).toBe(false)
  expect(main.accepts(false)).toBe(true)
  expect(family.accepts(true)).toBe(true)
  expect(family.accepts(false)).toBe(false)
  expect(siteFor('/other/').accepts(false)).toBe(false)
})

it('舊家人書籤只遷移一次，不能讓主站切換身分或攔截報告', () => {
  expect(legacyFamilyLink('/fit-log/', '#family')).toBe('/family/')
  expect(legacyFamilyLink('/fit-log/', '#reports')).toBeNull()
  expect(legacyFamilyLink('/family/', '#family')).toBeNull()
})
