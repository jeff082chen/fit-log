import { expect, it } from 'vitest'
import { buildBackup, inspectBackup } from './backup'
import { emptyState, TABLES } from '../data/store'

it('還原必須有設定與全部資料表，空陣列與缺表不同', () => {
  const backup = buildBackup(emptyState())
  expect(inspectBackup(backup).sets).toBe(0)
  for (const table of [...TABLES, 'settings']) {
    const copy = { ...backup }
    delete copy[table]
    expect(() => inspectBackup(copy)).toThrow()
  }
  expect(() => inspectBackup({ ...backup, sets: [null] })).toThrow()
  expect(() => inspectBackup({ ...backup, entries: [{ id: '1' }, { id: '1' }] })).toThrow()
})
