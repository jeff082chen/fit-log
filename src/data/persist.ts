// 把本機資料與待送佇列存在 IndexedDB：App 關掉、沒有網路時都不會遺失。
import { createStore, del, get, set } from 'idb-keyval'
import type { DataState, Op, Persist } from './store'

const db = typeof indexedDB === 'undefined' ? null : createStore('fit-log', 'kv')
const VERSION = 2

export function idbPersist(userId: string): Persist {
  const key = `state:${userId}`
  return {
    async load() {
      if (!db) return null
      const v = (await get(key, db)) as { version: number; state: DataState; queue: Op[] } | undefined
      return v && v.version === VERSION ? { state: v.state, queue: v.queue } : null
    },
    async save(state, queue) {
      if (!db) throw new Error('無法使用本機儲存')
      await set(key, { version: VERSION, state, queue }, db)
    },
    async clear() {
      if (db) await del(key, db)
    },
  }
}
