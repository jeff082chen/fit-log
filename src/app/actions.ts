// 所有修改資料的動作：產生操作（Op）交給 Store。畫面元件只呼叫這裡的函式。

import type { Store } from '../data/store'
import { LOCAL_FOOD_PREFIX } from '../data/supabase'
import { pendingCycles, routineDays } from '../domain/cycle'
import { adjustPlan, evaluate, type PlanInput } from '../domain/engine'
import { bodyWeightOn } from '../domain/metrics'
import type { FoodLog } from '../domain/nutrition'
import {
  planOf,
  type BodyMetric,
  type Category,
  type Entry,
  type EventKind,
  type Exercise,
  type Plan,
  type PlanSnapshot,
  type Settings,
  type WorkSet,
} from '../domain/types'
import type { DB } from './data'

export const newId = (): string => crypto.randomUUID()

/** 本地時間的今天（YYYY-MM-DD） */
export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const nowIso = () => new Date().toISOString()
const asRow = <T extends object>(r: T) => r as unknown as { id: string } & Record<string, unknown>

export const engineOptions = (s: Settings) => ({ failure_blocks_increase: s.failure_blocks_increase, bridge_set: s.bridge_set })

/** 僅新增紀錄時凍結判斷依據，舊資料不回填推測值。 */
export function snapshot(db: DB, ex: Exercise): PlanSnapshot {
  const routines = db.items
    .filter((i) => i.exercise_id === ex.id)
    .map((i) => ({
      id: i.routine_id,
      optional: !i.required,
      required: (db.routineItems.get(i.routine_id) ?? [])
        .filter((it) => it.required && db.exercise.get(it.exercise_id)?.active)
        .map((it) => it.exercise_id),
    }))
  return {
    ...planOf(ex),
    ...engineOptions(db.settings),
    unilateral: ex.unilateral,
    category_id: ex.category_id,
    category_name: db.category.get(ex.category_id)?.name,
    bw_factor: ex.bw_factor,
    routines,
  }
}

// ---------- 訓練 ----------

/** 進行中的訓練（沒有結束時間）；有多個時取最新的 */
export function openSession(db: DB) {
  return [...db.sessions].reverse().find((s) => !s.ended_at) ?? null
}

/** 開始一次訓練；有課表時依序帶入課表中啟用的動作 */
export function startSession(store: Store, db: DB, routineId: string | null, date = today()): string {
  const id = newId()
  const ops: Parameters<Store['dispatch']> = [
    {
      kind: 'upsert',
      table: 'sessions',
      rows: [asRow({ id, date, started_at: nowIso(), ended_at: null, body_weight: bodyWeightOn(db.body, date), note: null })],
    },
  ]
  if (routineId) {
    const entries = (db.routineItems.get(routineId) ?? [])
      .map((it) => db.exercise.get(it.exercise_id))
      .filter((e): e is Exercise => !!e && e.active)
      .map((e, i) =>
        asRow<Entry>({
          id: newId(),
          session_id: id,
          exercise_id: e.id,
          position: i + 1,
          plan: { ...snapshot(db, e), selected_routine_id: routineId },
          note: null,
        }),
      )
    if (entries.length) ops.push({ kind: 'upsert', table: 'entries', rows: entries })
  }
  store.dispatch(...ops)
  return id
}

export function addEntry(store: Store, db: DB, sessionId: string, ex: Exercise): string {
  const id = newId()
  const position = Math.max(0, ...(db.entriesBySession.get(sessionId) ?? []).map((e) => e.position)) + 1
  store.dispatch({
    kind: 'upsert',
    table: 'entries',
    rows: [asRow<Entry>({ id, session_id: sessionId, exercise_id: ex.id, position, plan: snapshot(db, ex), note: null })],
  })
  return id
}

export function removeEntry(store: Store, entryId: string) {
  store.dispatch({ kind: 'delete', table: 'entries', ids: [entryId] })
}

export function moveEntry(store: Store, db: DB, entry: Entry, dir: -1 | 1) {
  const list = db.entriesBySession.get(entry.session_id) ?? []
  const i = list.findIndex((e) => e.id === entry.id)
  const other = list[i + dir]
  if (!other) return
  store.dispatch(
    { kind: 'update', table: 'entries', id: entry.id, patch: { position: other.position } },
    { kind: 'update', table: 'entries', id: other.id, patch: { position: entry.position } },
  )
}

export function saveSet(store: Store, set: WorkSet) {
  store.dispatch({ kind: 'upsert', table: 'sets', rows: [asRow(set)] })
}

export function deleteSet(store: Store, id: string) {
  store.dispatch({ kind: 'delete', table: 'sets', ids: [id] })
}

export function updateSession(store: Store, id: string, patch: Record<string, unknown>) {
  store.dispatch({ kind: 'update', table: 'sessions', id, patch })
}

export function deleteSession(store: Store, id: string) {
  store.dispatch({ kind: 'delete', table: 'sessions', ids: [id] })
}

/**
 * 有氧的一鍵記錄：有進行中的訓練就加到裡面，否則建立一筆已結束的當天訓練。
 * seconds、心率可以留空。
 */
export function logCardio(
  store: Store,
  db: DB,
  ex: Exercise,
  v: { seconds: number | null; avg_hr: number | null; max_hr: number | null },
  date = today(),
) {
  const open = openSession(db)
  const existing = open?.date === date ? db.entriesBySession.get(open.id)?.find((e) => e.exercise_id === ex.id) : undefined
  const separate = !!existing && !!db.setsByEntry.get(existing.id)?.length
  const sessionId = open && open.date === date && !separate ? open.id : newId()
  const ops: Parameters<Store['dispatch']> = []
  if (!open || open.date !== date || separate) {
    const t = nowIso()
    ops.push({
      kind: 'upsert',
      table: 'sessions',
      rows: [asRow({ id: sessionId, date, started_at: t, ended_at: t, body_weight: bodyWeightOn(db.body, date), note: null })],
    })
  }
  const entryId = !separate && existing ? existing.id : newId()
  const position = Math.max(0, ...(db.entriesBySession.get(sessionId) ?? []).map((e) => e.position)) + 1
  if (!existing || separate)
    ops.push({
      kind: 'upsert',
      table: 'entries',
      rows: [asRow<Entry>({ id: entryId, session_id: sessionId, exercise_id: ex.id, position, plan: snapshot(db, ex), note: null })],
    })
  ops.push({
    kind: 'upsert',
    table: 'sets',
    rows: [
      asRow<WorkSet>({
        id: newId(),
        entry_id: entryId,
        idx: 1,
        side: 'both',
        kind: 'working',
        kg: null,
        reps: null,
        seconds: v.seconds,
        avg_hr: v.avg_hr,
        max_hr: v.max_hr,
        failure: null,
        done_at: nowIso(),
      }),
    ],
  })
  store.dispatch(...ops)
}

// ---------- 計畫調整 ----------

function planEvent(ex: Exercise, kind: EventKind, after: Plan, date: string, entryId: string | null) {
  return { id: newId(), created_at: nowIso(), exercise_id: ex.id, date, kind, before: planOf(ex), after, entry_id: entryId, note: null }
}

/**
 * 使用者填下一步（或在詳細頁修改計畫）。進行中訓練裡這個動作尚未記任何組的紀錄，計畫快照一併更新。
 * 回傳是否有改變。
 */
export function applyAdjust(store: Store, db: DB, ex: Exercise, input: PlanInput, entryId: string | null = null, date = today()): boolean {
  const r = adjustPlan(planOf(ex), input)
  if (!r) return false
  const ops: Parameters<Store['dispatch']> = [
    { kind: 'apply_plan', exercise_id: ex.id, plan: { ...r.plan }, event: asRow(planEvent(ex, r.kind, r.plan, date, entryId)) },
  ]
  ops.push(...unstartedPlans(db, ex, r.plan))
  store.dispatch(...ops)
  return true
}

function unstartedPlans(db: DB, ex: Exercise, plan: Plan): Parameters<Store['dispatch']> {
  const open = openSession(db)
  if (!open) return []
  return (db.entriesBySession.get(open.id) ?? [])
    .filter((e) => e.exercise_id === ex.id && !db.setsByEntry.get(e.id)?.length)
    .map((e) => ({ kind: 'update', table: 'entries', id: e.id, patch: { plan: { ...(e.plan ?? snapshot(db, ex)), ...plan } } }))
}

/** 套用引擎的適應完成或退回 */
export function applyVerdict(
  store: Store,
  db: DB,
  ex: Exercise,
  kind: 'adapted' | 'revert',
  plan: Plan,
  entryId: string | null,
  date = today(),
) {
  store.dispatch(
    { kind: 'apply_plan', exercise_id: ex.id, plan: { ...plan }, event: asRow(planEvent(ex, kind, plan, date, entryId)) },
    ...unstartedPlans(db, ex, plan),
  )
}

/**
 * 結束訓練：寫入結束時間、移除沒有任何一組的動作，並自動套用「適應完成」（不需要確認）。
 * 「已達標」與「建議退回」留給使用者決定。
 */
export function endSession(store: Store, db: DB, sessionId: string) {
  const s = db.session.get(sessionId)
  if (!s || s.ended_at) return
  const ops: Parameters<Store['dispatch']> = [{ kind: 'update', table: 'sessions', id: sessionId, patch: { ended_at: nowIso() } }]
  const opt = engineOptions(db.settings)
  const empty: string[] = []
  for (const e of db.entriesBySession.get(sessionId) ?? []) {
    const ex = db.exercise.get(e.exercise_id)
    if (!(db.setsByEntry.get(e.id) ?? []).length) {
      // 課表帶入但沒有做的動作：移除，免得蓋掉上一次的判斷結果（例如「已達標」）
      empty.push(e.id)
      continue
    }
    if (!ex) continue
    const logs = (db.logsByExercise.get(ex.id) ?? []).filter((l) => l.sets.some((x) => x.kind === 'working'))
    if (logs.at(-1)?.entry.id !== e.id) continue
    const v = evaluate(ex, logs, opt)
    if (v.kind === 'adapted')
      ops.push({
        kind: 'apply_plan',
        exercise_id: ex.id,
        plan: { ...v.plan },
        event: asRow(planEvent(ex, 'adapted', v.plan, s.date, e.id)),
      })
  }
  if (empty.length) ops.push({ kind: 'delete', table: 'entries', ids: empty })
  store.dispatch(...ops)
}

// ---------- 動作、類別、課表 ----------

export function createExercise(store: Store, db: DB, fields: Omit<Exercise, 'id' | 'active' | 'sort' | 'note'>): Exercise {
  const sort = Math.max(0, ...db.exercises.filter((e) => e.category_id === fields.category_id).map((e) => e.sort)) + 1
  const ex: Exercise = { ...fields, id: newId(), active: true, sort, note: null }
  store.dispatch({ kind: 'upsert', table: 'exercises', rows: [asRow(ex)] })
  return ex
}

export function updateExercise(store: Store, id: string, patch: Partial<Exercise>) {
  store.dispatch({ kind: 'update', table: 'exercises', id, patch })
}

/** 只有沒有任何紀錄的動作可以刪除（例如名字建錯）；有紀錄的動作請停用 */
export function deleteExercise(store: Store, db: DB, id: string): boolean {
  if ([...db.entry.values()].some((e) => e.exercise_id === id)) return false
  store.dispatch({ kind: 'delete', table: 'exercises', ids: [id] })
  return true
}

export function createCategory(store: Store, db: DB, name: string): string {
  const id = newId()
  const sort = Math.max(0, ...db.categories.map((c) => c.sort)) + 1
  store.dispatch({ kind: 'upsert', table: 'categories', rows: [asRow({ id, name, sort })] })
  return id
}

export function updateCategory(store: Store, id: string, patch: Record<string, unknown>) {
  store.dispatch({ kind: 'update', table: 'categories', id, patch })
}

export function deleteCategory(store: Store, id: string) {
  store.dispatch({ kind: 'delete', table: 'categories', ids: [id] })
}

/** 復原刪除的類別：以原 id、名稱與排序重新寫入。期間已新增同名類別時不復原（類別名稱不可重複），回傳 false。 */
export function restoreCategory(store: Store, c: Category): boolean {
  const others = [...store.state.tables.categories.values()] as unknown as Category[]
  if (others.some((x) => x.id !== c.id && x.name === c.name)) return false
  store.dispatch({ kind: 'upsert', table: 'categories', rows: [asRow({ id: c.id, name: c.name, sort: c.sort })] })
  return true
}

export function createRoutine(store: Store, db: DB, name: string): string {
  const id = newId()
  const sort = Math.max(0, ...db.routines.map((r) => r.sort)) + 1
  store.dispatch({ kind: 'upsert', table: 'routines', rows: [asRow({ id, name, sort, cycle_target: 1, active: true, note: null })] })
  return id
}

export function updateRoutine(store: Store, id: string, patch: Record<string, unknown>) {
  store.dispatch({ kind: 'update', table: 'routines', id, patch })
}

export function deleteRoutine(store: Store, id: string) {
  store.dispatch({ kind: 'delete', table: 'routines', ids: [id] })
}

export function addRoutineItem(store: Store, db: DB, routineId: string, exerciseId: string) {
  const list = db.routineItems.get(routineId) ?? []
  if (list.some((i) => i.exercise_id === exerciseId)) return
  const position = Math.max(0, ...list.map((i) => i.position)) + 1
  store.dispatch({
    kind: 'upsert',
    table: 'routine_items',
    rows: [asRow({ id: newId(), routine_id: routineId, exercise_id: exerciseId, position, required: true })],
  })
}

export function updateRoutineItem(store: Store, id: string, patch: Record<string, unknown>) {
  store.dispatch({ kind: 'update', table: 'routine_items', id, patch })
}

export function removeRoutineItem(store: Store, id: string) {
  store.dispatch({ kind: 'delete', table: 'routine_items', ids: [id] })
}

export function swapPositions<T extends { id: string; position?: number; sort?: number }>(
  store: Store,
  table: 'routine_items' | 'routines' | 'categories' | 'exercises',
  list: T[],
  index: number,
  dir: -1 | 1,
) {
  const a = list[index]
  const b = list[index + dir]
  if (!a || !b) return
  const key = 'position' in a && a.position !== undefined ? 'position' : 'sort'
  const av = (a as Record<string, unknown>)[key]
  const bv = (b as Record<string, unknown>)[key]
  store.dispatch(
    { kind: 'update', table, id: a.id, patch: { [key]: bv === av ? (bv as number) + dir : bv } },
    { kind: 'update', table, id: b.id, patch: { [key]: av } },
  )
}

// ---------- Cycle ----------

/** 依紀錄自動補上新的一輪（本輪完成後，下一個有紀錄的日子開始） */
export function ensureCycles(store: Store, db: DB) {
  if (!db.cycles.length) return
  const days = routineDays(
    db.logs,
    db.items.filter((i) => db.exercise.get(i.exercise_id)?.active),
    db.credits,
    db.settings.routines_from,
  )
  const pending = pendingCycles(db.cycles, days, db.routines)
  if (pending.length) store.dispatch({ kind: 'upsert', table: 'cycles', rows: pending.map((c) => asRow({ id: newId(), ...c })) })
}

/** 手動開始新的一輪（今天起） */
export function startCycle(store: Store, db: DB, date = today()) {
  const targets = Object.fromEntries(db.routines.filter((r) => r.active && r.cycle_target > 0).map((r) => [r.id, r.cycle_target]))
  const existing = db.cycles.find((c) => c.start_date === date)
  if (existing) store.dispatch({ kind: 'update', table: 'cycles', id: existing.id, patch: { targets } })
  else store.dispatch({ kind: 'upsert', table: 'cycles', rows: [asRow({ id: newId(), start_date: date, targets })] })
}

// ---------- 身體、飲食、設定 ----------

export function saveBody(store: Store, row: Omit<BodyMetric, 'id'> & { id?: string }) {
  store.dispatch({
    kind: 'upsert',
    table: 'body_metrics',
    rows: [asRow({ date: row.date, weight: row.weight, body_fat_pct: row.body_fat_pct, smm: row.smm, ...(row.fit_score === undefined ? {} : { fit_score: row.fit_score }), id: row.id ?? newId() })],
  })
}

export function deleteBody(store: Store, id: string) {
  store.dispatch({ kind: 'delete', table: 'body_metrics', ids: [id] })
}

export type FoodInput = Omit<FoodLog, 'id' | 'extra'> & { extra?: FoodLog['extra'] }

export function saveFood(store: Store, food: FoodInput & { id?: number | string }) {
  if (food.id === undefined) {
    store.dispatch({ kind: 'upsert', table: 'food_logs', rows: [{ ...food, extra: food.extra ?? {}, id: LOCAL_FOOD_PREFIX + newId() }] })
  } else {
    const { id, ...patch } = food
    store.dispatch({ kind: 'update', table: 'food_logs', id, patch })
  }
}

export function deleteFood(store: Store, id: number | string) {
  store.dispatch({ kind: 'delete', table: 'food_logs', ids: [id] })
}

export function saveSettings(store: Store, patch: Partial<Settings>) {
  store.dispatch({ kind: 'settings', patch })
}

/** 一餐以單次多列寫入，各列有獨立 client_id 可安全重送。 */
export function saveMeal(store: Store, foods: FoodInput[]) {
  if (!foods.length) return
  store.dispatch({
    kind: 'upsert',
    table: 'food_logs',
    rows: foods.map((f) => ({ ...f, extra: f.extra ?? {}, id: LOCAL_FOOD_PREFIX + newId() })),
  })
}

export function markGap(store: Store, date: string, meal: FoodLog['meal'], note: string | null = null) {
  store.dispatch({ kind: 'upsert', table: 'food_gaps', rows: [{ id: 'gap:' + date + ':' + (meal ?? ''), date, meal, note }] })
}
export function resolveGap(store: Store, id: string | number) {
  store.dispatch({ kind: 'delete', table: 'food_gaps', ids: [id] })
}
