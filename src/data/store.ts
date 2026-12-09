// 本機優先的資料層：所有資料都在記憶體與 IndexedDB 裡，畫面只讀本機狀態。
// 每次修改都是一個操作（Op）：先套用到本機狀態，再放進待送佇列，依序送到 Supabase。
// 沒有網路時操作留在佇列（存在 IndexedDB，關掉 App 也不會遺失），恢復連線後補送。
// 主鍵由前端產生，所以同一個操作重送也只會寫入一次。
// 從伺服器重新讀取時，會把仍在佇列中的操作重新套用在伺服器資料上，畫面不會倒退。

export type Row = { id: string | number } & Record<string, unknown>

export const TABLES = [
  'categories', 'exercises', 'routines', 'routine_items', 'cycle_credits', 'sessions', 'entries', 'sets', 'progression_events', 'cycles',
  'body_metrics', 'food_logs', 'food_gaps',
] as const
export type Table = (typeof TABLES)[number]

export type Tables = Record<Table, Map<string | number, Row>>

export interface DataState {
  settings: Record<string, unknown> | null
  tables: Tables
}

/** 刪除父列時，本機一併刪除的子列（資料庫端由外鍵 on delete cascade 處理） */
const CHILDREN: Partial<Record<Table, { table: Table; key: string }[]>> = {
  sessions: [{ table: 'entries', key: 'session_id' }],
  entries: [{ table: 'sets', key: 'entry_id' }],
  exercises: [{ table: 'progression_events', key: 'exercise_id' }, { table: 'routine_items', key: 'exercise_id' }],
  routines: [{ table: 'routine_items', key: 'routine_id' }, { table: 'cycle_credits', key: 'routine_id' }],
}

export type Op =
  | { op_id: string; kind: 'upsert'; table: Table; rows: Row[] }
  | { op_id: string; kind: 'update'; table: Table; id: string | number; patch: Record<string, unknown> }
  | { op_id: string; kind: 'delete'; table: Table; ids: (string | number)[] }
  | { op_id: string; kind: 'settings'; patch: Record<string, unknown> }
  | { op_id: string; kind: 'apply_plan'; exercise_id: string; plan: Record<string, unknown>; event: Row | null }

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
/** 還沒有 op_id 的操作（dispatch 時產生） */
export type NewOp = DistributiveOmit<Op, 'op_id'>

export function emptyState(): DataState {
  return { settings: null, tables: Object.fromEntries(TABLES.map((t) => [t, new Map()])) as Tables }
}

/** 套用一個操作到狀態上（不修改傳入的狀態） */
export function applyOp(state: DataState, op: Op): DataState {
  const tables = { ...state.tables }
  const edit = (t: Table) => (tables[t] = new Map(tables[t]))
  switch (op.kind) {
    case 'upsert': {
      const m = edit(op.table)
      for (const r of op.rows) m.set(r.id, { ...(m.get(r.id) ?? {}), ...r })
      return { ...state, tables }
    }
    case 'update': {
      const m = edit(op.table)
      const cur = m.get(op.id)
      if (cur) m.set(op.id, { ...cur, ...op.patch })
      return { ...state, tables }
    }
    case 'delete': {
      let ids = op.ids
      let table: Table = op.table
      const queue: [Table, (string | number)[]][] = [[table, ids]]
      while (queue.length) {
        ;[table, ids] = queue.shift()!
        const m = edit(table)
        for (const id of ids) m.delete(id)
        for (const c of CHILDREN[table] ?? []) {
          const kids = [...tables[c.table].values()].filter((r) => ids.includes(r[c.key] as string)).map((r) => r.id)
          if (kids.length) queue.push([c.table, kids])
        }
      }
      return { ...state, tables }
    }
    case 'settings':
      return { ...state, settings: { ...(state.settings ?? {}), ...op.patch } }
    case 'apply_plan': {
      const m = edit('exercises')
      const cur = m.get(op.exercise_id)
      if (cur) m.set(op.exercise_id, { ...cur, ...op.plan })
      if (op.event) edit('progression_events').set(op.event.id, op.event)
      return { ...state, tables }
    }
  }
}

/** 伺服器端的介面（正式環境是 Supabase；測試時用假的實作） */
export interface Backend {
  fetchAll(): Promise<DataState>
  send(op: Op): Promise<void>
}

/** 送出失敗的分類：network＝稍後重試；rejected＝伺服器拒絕（資料有誤），重試也不會成功 */
export class SendError extends Error {
  constructor(message: string, readonly reason: 'network' | 'rejected') {
    super(message)
  }
}

export interface Persist {
  load(): Promise<{ state: DataState; queue: Op[] } | null>
  save(state: DataState, queue: Op[]): Promise<void>
  clear(): Promise<void>
}

export interface StoreStatus {
  /** 尚未送出的操作數 */
  pending: number
  syncing: boolean
  /** 最近一次成功與伺服器同步（讀取或送完佇列）的時間 */
  lastSync: number | null
  /** 最近一次被伺服器拒絕的操作與原因 */
  error: string | null
  offline: boolean
}

type Listener = () => void

export class Store {
  private server: DataState = emptyState()
  private local: DataState = emptyState()
  private queue: Op[] = []
  private listeners = new Set<Listener>()
  private flushing: Promise<void> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryDelay = 2000
  status: StoreStatus = { pending: 0, syncing: false, lastSync: null, error: null, offline: false }
  /** 本機狀態是否已就緒（從 IndexedDB 或伺服器讀到資料） */
  ready = false

  constructor(private backend: Backend, private persist: Persist, private newId: () => string) {}

  get state(): DataState {
    return this.local
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit() {
    this.status = { ...this.status, pending: this.queue.length }
    for (const fn of this.listeners) fn()
  }

  private rebuild() {
    this.local = this.queue.reduce(applyOp, this.server)
  }

  private save() {
    void this.persist.save(this.server, this.queue).catch(() => {})
  }

  /** 啟動：先顯示 IndexedDB 裡上次的資料，再到伺服器讀取最新資料並補送佇列 */
  async start(): Promise<void> {
    const saved = await this.persist.load().catch(() => null)
    if (saved) {
      this.server = saved.state
      this.queue = saved.queue
      this.rebuild()
      this.ready = true
      this.emit()
    }
    await this.sync()
  }

  /** 修改資料：立即反映在畫面上，並排入待送佇列 */
  dispatch(...ops: NewOp[]): void {
    for (const o of ops) {
      const op = { ...o, op_id: this.newId() } as Op
      this.queue.push(op)
      this.local = applyOp(this.local, op)
    }
    this.save()
    this.emit()
    void this.flush()
  }

  /** 送出佇列，再從伺服器重新讀取 */
  async sync(): Promise<void> {
    await this.flush()
    if (this.queue.length && this.status.offline) return
    try {
      this.status = { ...this.status, syncing: true }
      this.emit()
      const fresh = await this.backend.fetchAll()
      this.server = fresh
      this.rebuild()
      this.ready = true
      this.status = { ...this.status, syncing: false, offline: false, lastSync: Date.now() }
      this.save()
    } catch (e) {
      this.status = { ...this.status, syncing: false, offline: e instanceof SendError ? e.reason === 'network' : true }
    }
    this.emit()
  }

  /** 依序送出佇列中的操作；網路錯誤時停下並稍後重試 */
  flush(): Promise<void> {
    if (!this.flushing) {
      this.flushing = this.runFlush().finally(() => (this.flushing = null))
    }
    return this.flushing
  }

  private async runFlush() {
    let rejected = false
    while (this.queue.length) {
      const op = this.queue[0]
      try {
        await this.backend.send(op)
        this.queue.shift()
        this.server = applyOp(this.server, op)
        this.status = { ...this.status, offline: false }
        this.retryDelay = 2000
      } catch (e) {
        if (e instanceof SendError && e.reason === 'rejected') {
          // 伺服器拒絕：丟掉這個操作，稍後以伺服器資料為準
          this.queue.shift()
          rejected = true
          this.status = { ...this.status, error: e.message }
        } else {
          this.status = { ...this.status, offline: true }
          this.scheduleRetry()
          break
        }
      }
      this.save()
      this.emit()
    }
    if (rejected) {
      this.rebuild()
      this.emit()
      void this.sync()
    }
  }

  private scheduleRetry() {
    if (this.retryTimer) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.flush()
    }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, 60_000)
  }

  clearError() {
    this.status = { ...this.status, error: null }
    this.emit()
  }

  /** 登出：清掉本機資料 */
  async reset(): Promise<void> {
    this.server = emptyState()
    this.local = emptyState()
    this.queue = []
    this.ready = false
    await this.persist.clear().catch(() => {})
    this.emit()
  }
}
