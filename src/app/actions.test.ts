import { describe, expect, it } from 'vitest'
import { emptyState, Store, type Backend, type DataState, type Op, type Persist } from '../data/store'
import { deleteBody, deleteCategory, markGap, resolveGap, restoreCategory, saveBody } from './actions'

const backend: Backend = {
  fetchAll: async (): Promise<DataState> => emptyState(),
  send: async (_op: Op) => {},
}
const persist: Persist = { load: async () => null, save: async () => {}, clear: async () => {} }
let n = 0
const store = () => new Store(backend, persist, () => `op${++n}`)

describe('可復原的刪除', () => {
  it('刪除類別後可用原 id 復原', () => {
    const s = store()
    const c = { id: 'c1', name: '胸', sort: 1 }
    s.dispatch({ kind: 'upsert', table: 'categories', rows: [c] })
    deleteCategory(s, 'c1')
    expect(s.state.tables.categories.has('c1')).toBe(false)
    expect(restoreCategory(s, c)).toBe(true)
    expect(s.state.tables.categories.get('c1')).toMatchObject(c)
  })

  it('期間已新增同名類別時不復原', () => {
    const s = store()
    const c = { id: 'c1', name: '胸', sort: 1 }
    s.dispatch({ kind: 'upsert', table: 'categories', rows: [c] })
    deleteCategory(s, 'c1')
    s.dispatch({ kind: 'upsert', table: 'categories', rows: [{ id: 'c2', name: '胸', sort: 1 }] })
    expect(restoreCategory(s, c)).toBe(false)
    expect(s.state.tables.categories.has('c1')).toBe(false)
  })

  it('解除漏記標記後復原會帶回原備註', () => {
    const s = store()
    s.dispatch({ kind: 'upsert', table: 'food_gaps', rows: [{ id: 7, date: '2026-12-17', meal: '午餐', note: '聚餐' }] })
    resolveGap(s, 7)
    expect(s.state.tables.food_gaps.size).toBe(0)
    markGap(s, '2026-12-17', '午餐', '聚餐')
    expect([...s.state.tables.food_gaps.values()]).toEqual([
      expect.objectContaining({ date: '2026-12-17', meal: '午餐', note: '聚餐' }),
    ])
  })
})

it('編輯與撤銷刪除時保留 FitScore', () => {
  const s = store()
  const row = { id: 'b1', date: '2024-05-03', weight: 68, smm: 30, body_fat_pct: 21, fit_score: 715 }
  saveBody(s, row)
  deleteBody(s, row.id)
  expect(s.state.tables.body_metrics.has(row.id)).toBe(false)
  saveBody(s, row)
  expect(s.state.tables.body_metrics.get(row.id)).toMatchObject(row)
  saveBody(s, { ...row, weight: 69 })
  expect(s.state.tables.body_metrics.get(row.id)?.fit_score).toBe(715)
})
