import { describe, expect, it, vi } from 'vitest'
import { applyOp, emptyState, SendError, Store, type Backend, type DataState, type Op, type Persist } from './store'

function fakeBackend() {
  let server = emptyState()
  const b = {
    online: true,
    reject: new Set<string>(),
    sent: [] as Op[],
    async fetchAll(): Promise<DataState> {
      if (!b.online) throw new SendError('offline', 'network')
      return server
    },
    async send(op: Op) {
      if (!b.online) throw new SendError('offline', 'network')
      if (op.kind === 'upsert' && op.rows.some((r) => b.reject.has(String(r.id)))) throw new SendError('違反限制', 'rejected')
      b.sent.push(op)
      server = applyOp(server, op)
    },
    edit(fn: (s: DataState) => DataState) {
      server = fn(server)
    },
  }
  return b satisfies Backend & Record<string, unknown>
}

function memPersist() {
  let saved: { state: DataState; queue: Op[] } | null = null
  const p: Persist & { saved: () => typeof saved } = {
    load: async () => saved,
    save: async (state, queue) => void (saved = { state, queue: [...queue] }),
    clear: async () => void (saved = null),
    saved: () => saved,
  }
  return p
}

let n = 0
const newId = () => `op${++n}`
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('Store', () => {
  it('修改立即反映在本機，並送到伺服器', async () => {
    const b = fakeBackend()
    const s = new Store(b, memPersist(), newId)
    await s.start()
    s.dispatch({ kind: 'upsert', table: 'sessions', rows: [{ id: 's1', date: '2026-12-09' }] })
    expect(s.state.tables.sessions.get('s1')).toMatchObject({ date: '2026-12-09' })
    await s.flush()
    expect(b.sent).toHaveLength(1)
    expect(s.status.pending).toBe(0)
  })

  it('離線時排隊，恢復後依序補送；佇列會存起來', async () => {
    const b = fakeBackend()
    const persist = memPersist()
    const s = new Store(b, persist, newId)
    await s.start()
    b.online = false
    s.dispatch({ kind: 'upsert', table: 'sessions', rows: [{ id: 's1', date: '2026-12-09' }] })
    s.dispatch({ kind: 'upsert', table: 'entries', rows: [{ id: 'e1', session_id: 's1' }] })
    await s.flush()
    expect(s.status).toMatchObject({ pending: 2, offline: true })
    expect(persist.saved()!.queue).toHaveLength(2)

    // App 重新開啟：從儲存的佇列恢復
    b.online = true
    const s2 = new Store(b, persist, newId)
    await s2.start()
    expect(b.sent.map((o) => o.kind === 'upsert' && o.table)).toEqual(['sessions', 'entries'])
    expect(s2.status.pending).toBe(0)
    expect(s2.state.tables.entries.get('e1')).toBeTruthy()
  })

  it('重新讀取時保留尚未送出的修改，並帶入伺服器端的新資料', async () => {
    const b = fakeBackend()
    const s = new Store(b, memPersist(), newId)
    await s.start()
    b.edit((st) => applyOp(st, { op_id: 'x', kind: 'upsert', table: 'food_logs', rows: [{ id: 1, item: 'Claude 寫入的便當' }] }))
    b.online = false
    s.dispatch({ kind: 'upsert', table: 'sessions', rows: [{ id: 's1', date: '2026-12-09' }] })
    b.online = true
    vi.spyOn(b, 'send').mockRejectedValueOnce(new SendError('timeout', 'network'))
    await s.sync()
    // 第一次送出失敗，所以這次 sync 不會讀取；下一次就會
    await s.flush()
    await s.sync()
    expect(s.state.tables.food_logs.get(1)).toMatchObject({ item: 'Claude 寫入的便當' })
    expect(s.state.tables.sessions.get('s1')).toBeTruthy()
  })

  it('伺服器拒絕的操作會被丟棄並回報，畫面以伺服器資料為準', async () => {
    const b = fakeBackend()
    const s = new Store(b, memPersist(), newId)
    await s.start()
    b.reject.add('bad')
    s.dispatch({ kind: 'upsert', table: 'sessions', rows: [{ id: 'bad', date: 'x' }] })
    s.dispatch({ kind: 'upsert', table: 'sessions', rows: [{ id: 'ok', date: '2026-12-09' }] })
    await s.flush()
    await tick()
    await s.sync()
    expect(s.status.error).toBe('違反限制')
    expect(s.state.tables.sessions.has('bad')).toBe(false)
    expect(s.state.tables.sessions.has('ok')).toBe(true)
  })

  it('刪除場次時本機一併刪除動作紀錄與組', () => {
    let st = emptyState()
    st = applyOp(st, { op_id: '1', kind: 'upsert', table: 'sessions', rows: [{ id: 's1' }] })
    st = applyOp(st, {
      op_id: '2',
      kind: 'upsert',
      table: 'entries',
      rows: [
        { id: 'e1', session_id: 's1' },
        { id: 'e2', session_id: 's2' },
      ],
    })
    st = applyOp(st, {
      op_id: '3',
      kind: 'upsert',
      table: 'sets',
      rows: [
        { id: 'x1', entry_id: 'e1' },
        { id: 'x2', entry_id: 'e2' },
      ],
    })
    st = applyOp(st, { op_id: '4', kind: 'delete', table: 'sessions', ids: ['s1'] })
    expect([...st.tables.entries.keys()]).toEqual(['e2'])
    expect([...st.tables.sets.keys()]).toEqual(['x2'])
  })

  it('apply_plan 同時更新動作與加入事件', () => {
    let st = emptyState()
    st = applyOp(st, { op_id: '1', kind: 'upsert', table: 'exercises', rows: [{ id: 'x', weight: 24, next_weight: null }] })
    st = applyOp(st, { op_id: '2', kind: 'apply_plan', exercise_id: 'x', plan: { next_weight: 26 }, event: { id: 'ev', kind: 'increase' } })
    expect(st.tables.exercises.get('x')).toMatchObject({ weight: 24, next_weight: 26 })
    expect(st.tables.progression_events.has('ev')).toBe(true)
  })
})

describe('同步期間的操作', () => {
  it('讀取期間有組別送達，不讓較舊快照覆蓋', async () => {
    const b = fakeBackend(),
      s = new Store(b, memPersist(), newId)
    await s.start()
    let release!: (st: DataState) => void
    vi.spyOn(b, 'fetchAll').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    const old = s.sync()
    await tick()
    s.dispatch({ kind: 'upsert', table: 'sets', rows: [{ id: 'x' }] })
    await s.flush()
    release(emptyState())
    await old
    expect(s.state.tables.sets.has('x')).toBe(true)
    expect(s.status.pending).toBe(0)
  })
  it('登出後晚到的讀取不會把資料寫回本機', async () => {
    const b = fakeBackend(),
      p = memPersist(),
      s = new Store(b, p, newId)
    await s.start()
    let release!: (st: DataState) => void
    vi.spyOn(b, 'fetchAll').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    const old = s.sync()
    await tick()
    await s.reset()
    release(emptyState())
    await old
    expect(p.saved()).toBeNull()
    expect(s.ready).toBe(false)
  })
  it('離線重新開啟後整批補送，遭拒時不保留半筆訓練', async () => {
    const b = fakeBackend(),
      p = memPersist()
    const sendGroup = vi.fn(async (_ops: Op[]) => {
      throw new SendError('offline', 'network')
    })
    const backend = Object.assign(b, { sendGroup })
    const s = new Store(backend, p, newId)
    await s.start()
    s.dispatch({ kind: 'upsert', table: 'sessions', rows: [{ id: 's' }] }, { kind: 'upsert', table: 'entries', rows: [{ id: 'e' }] })
    await s.flush()
    expect(p.saved()?.queue[0].batchSize).toBe(2)
    sendGroup.mockRejectedValueOnce(new SendError('rejected', 'rejected'))
    const s2 = new Store(backend, p, newId)
    await s2.start()
    expect(sendGroup.mock.calls[1][0]).toHaveLength(2)
    expect(s2.state.tables.sessions.size + s2.state.tables.entries.size).toBe(0)
    expect(s2.status.pending).toBe(0)
    await s.reset()
  })
  it('本機空間不足會顯示警告，恢復後清除', async () => {
    const p = memPersist(),
      s = new Store(fakeBackend(), p, newId)
    vi.spyOn(p, 'save').mockRejectedValueOnce(new Error('quota'))
    await s.start()
    await tick()
    expect(s.status.storageError).toBe(true)
    await s.sync()
    await tick()
    expect(s.status.storageError).toBe(false)
  })
})
