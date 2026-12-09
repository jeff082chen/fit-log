// 把本機資料與待送佇列存在 IndexedDB：App 關掉、沒有網路時都不會遺失。
import { createStore, del, get, set } from 'idb-keyval'
import type { DataState, Op, Persist } from './store'

const db = typeof indexedDB === 'undefined' ? null : createStore('fit-log', 'kv')
const VERSION = 2

export function idbPersist(userId: string): Persist {
  const key = `state:${userId}`
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: { state: DataState; queue: Op[] } | null = null
  const write = async () => {
    timer = null
    if (!db || !pending) return
    const v = pending
    pending = null
    await set(key, { version: VERSION, ...v }, db)
  }
  return {
    async load() {
      if (!db) return null
      const v = (await get(key, db)) as { version: number; state: DataState; queue: Op[] } | undefined
      return v && v.version === VERSION ? { state: v.state, queue: v.queue } : null
    },
    async save(state, queue) {
      pending = { state, queue }
      // 佇列有變動時立即寫入，避免剛記的組在 App 被關掉時遺失；單純的讀取結果則合併寫入
      if (queue.length) await write()
      else if (!timer) timer = setTimeout(() => void write(), 500)
    },
    async clear() {
      if (db) await del(key, db)
    },
  }
}
