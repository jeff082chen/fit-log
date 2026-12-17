// 畫面讀取資料的入口：把 Store 的原始資料表整理成有型別、已排序、已建立索引的 DB。
// 每次資料變動只重算一次（以狀態物件為快取鍵）。

import { createContext, useContext, useSyncExternalStore } from 'react'
import type { DataState, Store, StoreStatus } from '../data/store'
import type { FoodGap, FoodLog } from '../domain/nutrition'
import type {
  BodyMetric,
  Category,
  Cycle,
  CycleCredit,
  Entry,
  EntryLog,
  Exercise,
  ProgressionEvent,
  Routine,
  RoutineItem,
  Session,
  Settings,
  WorkSet,
} from '../domain/types'

export const DEFAULT_SETTINGS: Settings = {
  height_cm: null,
  birth_date: null,
  nutrition_targets: {},
  failure_blocks_increase: true,
  bridge_set: true,
  routines_from: null,
}

export interface DB {
  settings: Settings
  categories: Category[]
  /** 依類別順序、動作順序排列（含停用） */
  exercises: Exercise[]
  exercise: Map<string, Exercise>
  category: Map<string, Category>
  routines: Routine[]
  /** routine_id → 依順序排列的動作 */
  routineItems: Map<string, RoutineItem[]>
  items: RoutineItem[]
  credits: CycleCredit[]
  cycles: Cycle[]
  /** 依日期、開始時間排列 */
  sessions: Session[]
  session: Map<string, Session>
  /** session_id → 依順序排列的動作紀錄 */
  entriesBySession: Map<string, Entry[]>
  entry: Map<string, Entry>
  /** entry_id → 依側別、組序排列的組 */
  setsByEntry: Map<string, WorkSet[]>
  /** 所有至少有一組的動作紀錄，依日期由舊到新（課表帶入但還沒做的動作不算紀錄） */
  logs: EntryLog[]
  /** exercise_id → 該動作的紀錄（由舊到新） */
  logsByExercise: Map<string, EntryLog[]>
  events: ProgressionEvent[]
  body: BodyMetric[]
  foods: FoodLog[]
  gaps: FoodGap[]
}

const rows = <T,>(s: DataState, t: keyof DataState['tables']) => [...s.tables[t].values()] as unknown as T[]
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

const cache = new WeakMap<DataState, DB>()

export function derive(s: DataState): DB {
  const hit = cache.get(s)
  if (hit) return hit
  const settings = { ...DEFAULT_SETTINGS, ...(s.settings as Partial<Settings> | null) }
  const categories = rows<Category>(s, 'categories').sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
  const category = new Map(categories.map((c) => [c.id, c]))
  const catSort = (id: string) => category.get(id)?.sort ?? 999
  const exercises = rows<Exercise>(s, 'exercises')
    .map((e) => ({ ...e, weight: num(e.weight), next_weight: num(e.next_weight), bw_factor: Number(e.bw_factor) }))
    .sort((a, b) => catSort(a.category_id) - catSort(b.category_id) || a.sort - b.sort || a.name.localeCompare(b.name))
  const exercise = new Map(exercises.map((e) => [e.id, e]))
  const routines = rows<Routine>(s, 'routines').sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
  const items = rows<RoutineItem>(s, 'routine_items').sort((a, b) => a.position - b.position)
  const routineItems = new Map<string, RoutineItem[]>()
  for (const it of items) routineItems.set(it.routine_id, [...(routineItems.get(it.routine_id) ?? []), it])
  const sessions = rows<Session>(s, 'sessions')
    .map((x) => ({ ...x, body_weight: num(x.body_weight) }))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.started_at ?? '').localeCompare(b.started_at ?? ''))
  const session = new Map(sessions.map((x) => [x.id, x]))
  const entries = rows<Entry>(s, 'entries').sort((a, b) => a.position - b.position)
  const entry = new Map(entries.map((e) => [e.id, e]))
  const entriesBySession = new Map<string, Entry[]>()
  for (const e of entries) entriesBySession.set(e.session_id, [...(entriesBySession.get(e.session_id) ?? []), e])
  const sideOrder = { both: 0, left: 1, right: 2 }
  const sets = rows<WorkSet>(s, 'sets')
    .map((x) => ({ ...x, kg: num(x.kg) }))
    .sort((a, b) => a.idx - b.idx || sideOrder[a.side] - sideOrder[b.side])
  const setsByEntry = new Map<string, WorkSet[]>()
  for (const x of sets) setsByEntry.set(x.entry_id, [...(setsByEntry.get(x.entry_id) ?? []), x])
  const logs: EntryLog[] = []
  for (const se of sessions)
    for (const e of entriesBySession.get(se.id) ?? []) {
      const ss = setsByEntry.get(e.id)
      if (ss?.length) logs.push({ entry: e, date: se.date, body_weight: se.body_weight, sets: ss })
    }
  const logsByExercise = new Map<string, EntryLog[]>()
  for (const l of logs) logsByExercise.set(l.entry.exercise_id, [...(logsByExercise.get(l.entry.exercise_id) ?? []), l])
  const db: DB = {
    settings,
    categories,
    category,
    exercises,
    exercise,
    routines,
    routineItems,
    items,
    credits: rows<CycleCredit>(s, 'cycle_credits'),
    cycles: rows<Cycle>(s, 'cycles').sort((a, b) => a.start_date.localeCompare(b.start_date)),
    sessions,
    session,
    entriesBySession,
    entry,
    setsByEntry,
    logs,
    logsByExercise,
    events: rows<ProgressionEvent>(s, 'progression_events').sort(
      (a, b) => a.date.localeCompare(b.date) || Date.parse(a.created_at ?? '') - Date.parse(b.created_at ?? ''),
    ),
    body: rows<BodyMetric>(s, 'body_metrics')
      .map((b) => ({ ...b, weight: num(b.weight), body_fat_pct: num(b.body_fat_pct), smm: num(b.smm) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    foods: rows<FoodLog>(s, 'food_logs').map((f) => ({ ...f, kcal: Number(f.kcal) })),
    gaps: rows<FoodGap>(s, 'food_gaps'),
  }
  cache.set(s, db)
  return db
}

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('StoreContext 未設定')
  return s
}

export function useDB(): DB {
  const store = useStore()
  const state = useSyncExternalStore(
    (fn) => store.subscribe(fn),
    () => store.state,
  )
  return derive(state)
}

export function useStatus(): StoreStatus {
  const store = useStore()
  return useSyncExternalStore(
    (fn) => store.subscribe(fn),
    () => store.status,
  )
}
