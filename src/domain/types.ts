// v2 的資料型別：與 supabase/schema.sql 的資料表一一對應（欄位同名）

export type Measure = 'reps' | 'seconds' | 'cardio'
export type Side = 'both' | 'left' | 'right'
export type SetKind = 'warmup' | 'working'

export interface Settings {
  height_cm: number | null
  birth_date: string | null
  /** 每日飲食目標；沒有的鍵＝不設目標 */
  nutrition_targets: Record<string, number>
  /** 最後一組力竭的那次不算達標（欄位名稱沿用 v2 初版） */
  failure_blocks_increase: boolean
  /** 加重後第一組先用原重量 */
  bridge_set: boolean
  /** 課表規則的生效日；之前的日子只看 cycle_credits */
  routines_from: string | null
}

/** 類別（部位）：新增動作時的分組與每週組數的統計單位 */
export interface Category {
  id: string
  name: string
  sort: number
}

/** 課表：固定的動作組合，也是 Cycle 計數的單位 */
export interface Routine {
  id: string
  name: string
  sort: number
  /** 下一輪 Cycle 的目標次數；0＝不列入 Cycle */
  cycle_target: number
  active: boolean
  note: string | null
}

/** 直接計入 Cycle 的課表完成紀錄（v1＝遷移時存下的舊規則結果；manual＝手動計入） */
export interface CycleCredit {
  id: string
  date: string
  routine_id: string
  source: 'v1' | 'manual'
  note: string | null
}

export interface RoutineItem {
  id: string
  routine_id: string
  exercise_id: string
  position: number
  /** 必做：當天每個必做動作都至少一組正式組才算完成課表 */
  required: boolean
}

/** 動作的計畫欄位（也是動作紀錄上的計畫快照） */
export interface Plan {
  /** 目前重量 W（輔助為負數）；不需要重量的動作為 null */
  weight: number | null
  /** 不為 null＝適應期：第 1 組 W（銜接組）、其餘 W′ */
  next_weight: number | null
  sets: number
  /** 次數（或秒數）範圍；有氧為 null */
  rep_lo: number | null
  rep_hi: number | null
}

export interface Exercise extends Plan {
  id: string
  category_id: string
  name: string
  measure: Measure
  unilateral: boolean
  /** 體重係數 f：有效負重 L = kg + f × 體重 */
  bw_factor: number
  active: boolean
  sort: number
  note: string | null
  created_at?: string
}

export interface Session {
  id: string
  date: string
  started_at: string | null
  ended_at: string | null
  body_weight: number | null
  note: string | null
}

export interface PlanSnapshot extends Plan {
  /** migrated＝由 v1 遷移時的設定推定 */
  source?: 'migrated'
  category_id?: string
  category_name?: string
  selected_routine_id?: string | null
  bw_factor?: number
  unilateral?: boolean
  bridge_set?: boolean
  failure_blocks_increase?: boolean
  /** 加入動作時所屬課表與其啟用中的必做項目。沒有快照的 v2.0 紀錄才回查現行課表。 */
  routines?: { id: string; required: string[]; optional: boolean }[]
}

export interface Entry {
  id: string
  session_id: string
  exercise_id: string
  position: number
  plan: PlanSnapshot | null
  note: string | null
}

export interface WorkSet {
  id: string
  entry_id: string
  idx: number
  side: Side
  kind: SetKind
  kg: number | null
  reps: number | null
  /** 計秒動作的秒數；有氧的總時間（秒） */
  seconds: number | null
  /** 有氧：平均心率、最大心率 */
  avg_hr: number | null
  max_hr: number | null
  /** 只在最後一組有意義：true 力竭、false 沒有、null 未記錄 */
  failure: boolean | null
  done_at: string | null
}

/** increase＝調高重量（進入適應期）；adjust＝其他計畫調整 */
export type EventKind = 'increase' | 'adjust' | 'adapted' | 'revert'

export interface ProgressionEvent {
  created_at?: string
  id: string
  exercise_id: string
  date: string
  kind: EventKind
  before: Partial<Plan>
  after: Partial<Plan>
  entry_id: string | null
  note: string | null
}

export interface Cycle {
  id: string
  start_date: string
  /** routine_id → 該輪目標次數 */
  targets: Record<string, number>
}

export interface BodyMetric {
  id: string
  date: string
  weight: number | null
  body_fat_pct: number | null
  smm: number | null
  fit_score?: number | null
}

/** 引擎與指標使用的組合：一筆動作紀錄加上它的組與日期 */
export interface EntryLog {
  entry: Entry
  date: string
  body_weight: number | null
  sets: WorkSet[]
}

export const planOf = (x: Plan): Plan => ({
  weight: x.weight,
  next_weight: x.next_weight,
  sets: x.sets,
  rep_lo: x.rep_lo,
  rep_hi: x.rep_hi,
})
