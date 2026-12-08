import { createClient } from '@supabase/supabase-js'
import { DEFAULT_SETTINGS, NUTRIENTS, type BodyMetric, type DailyLog, type FoodGap, type FoodLog, type Settings, type Workout } from './types'

// 這兩個值是 Supabase 設計給前端使用的公開設定；資料由登入＋資料列權限（RLS）保護。
export const SUPABASE_URL = 'https://pagfhiqhoxschnzwnbak.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_ItD5M8TkCr1AXG52Oz83Gg_d1Vz9c2I'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
})

type Table = 'workouts' | 'daily_logs' | 'body_metrics'
type ReadTable = Table | 'food_logs' | 'food_gaps'

async function userId(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const id = data.session?.user.id
  if (!id) throw new Error('登入已過期，請重新登入')
  return id
}

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message)
}

/** 分頁抓取全部資料（Supabase 單次上限 1000 列） */
async function fetchAll<T>(table: ReadTable): Promise<T[]> {
  const out: T[] = []
  const page = 1000
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase.from(table).select('*').order('date').order('id').range(from, from + page - 1)
    fail(error)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < page) break
  }
  return out
}

const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v))

/** 飲食紀錄（資料表尚未建立時回傳空陣列，不影響其他頁面） */
async function loadFoods(): Promise<FoodLog[]> {
  try {
    const rows = await fetchAll<FoodLog>('food_logs')
    return rows.map((f) => ({
      ...f,
      time: f.time ? f.time.slice(0, 5) : null,
      kcal: Number(f.kcal),
      ...Object.fromEntries(NUTRIENTS.map((n) => [n.key, numOrNull(f[n.key])])),
      extra: f.extra && typeof f.extra === 'object' ? f.extra : {},
    }))
  } catch (e) {
    if (/food_logs/.test((e as Error).message)) return []
    throw e
  }
}

/** 未紀錄餐次（資料表尚未建立時回傳空陣列） */
async function loadGaps(): Promise<FoodGap[]> {
  try {
    return await fetchAll<FoodGap>('food_gaps')
  } catch (e) {
    if (/food_gaps/.test((e as Error).message)) return []
    throw e
  }
}

export async function loadAll(): Promise<{ workouts: Workout[]; logs: DailyLog[]; body: BodyMetric[]; foods: FoodLog[]; gaps: FoodGap[]; settings: Settings }> {
  const [workouts, logs, body, foods, gaps, settings] = await Promise.all([
    fetchAll<Workout>('workouts'),
    fetchAll<DailyLog>('daily_logs'),
    fetchAll<BodyMetric>('body_metrics'),
    loadFoods(),
    loadGaps(),
    loadSettings(),
  ])
  return {
    foods,
    gaps,
    workouts: workouts.map((w) => ({ ...w, body_weight: numOrNull(w.body_weight) })),
    logs,
    body: body.map((b) => ({ ...b, weight: numOrNull(b.weight), body_fat_pct: numOrNull(b.body_fat_pct), smm: numOrNull(b.smm) })),
    settings,
  }
}

export async function loadSettings(): Promise<Settings> {
  const { data, error } = await supabase.from('settings').select('*').maybeSingle()
  fail(error)
  if (!data) {
    // 第一次登入：建立預設設定（重複執行也不會出錯）
    const { error: e2 } = await supabase.from('settings').upsert({ user_id: await userId() }, { ignoreDuplicates: true })
    fail(e2)
    return DEFAULT_SETTINGS
  }
  return {
    height_cm: Number(data.height_cm),
    birth_date: data.birth_date,
    cycle_targets: data.cycle_targets,
    exercises: Object.fromEntries(
      Object.entries({ ...DEFAULT_SETTINGS.exercises, ...data.exercises }).filter(([k]) => !k.startsWith('_')),
    ) as Settings['exercises'],
    unilateral: Array.isArray(data.exercises?._unilateral) ? data.exercises._unilateral : DEFAULT_SETTINGS.unilateral,
    bodyweight: Array.isArray(data.exercises?._bodyweight) ? data.exercises._bodyweight : DEFAULT_SETTINGS.bodyweight,
    category_items: { ...DEFAULT_SETTINGS.category_items, ...(data.exercises?._category_items ?? {}) },
    targets: data.exercises?._targets && typeof data.exercises._targets === 'object' ? data.exercises._targets : {},
    cycle_versions: Array.isArray(data.exercises?._cycle_versions) ? data.exercises._cycle_versions : [],
    nutrition_targets: data.exercises?._nutrition_targets && typeof data.exercises._nutrition_targets === 'object' ? data.exercises._nutrition_targets : {},
  }
}

/** 設定轉成資料表的欄位：擴充設定存在 exercises 欄位以 _ 開頭的鍵（不需要改資料表結構） */
export function settingsRow(s: Settings) {
  const { unilateral, bodyweight, category_items, targets, cycle_versions, nutrition_targets, height_cm, birth_date, cycle_targets, exercises } = s
  return {
    height_cm,
    birth_date,
    cycle_targets,
    exercises: { ...exercises, _unilateral: unilateral, _bodyweight: bodyweight, _category_items: category_items, _targets: targets, _cycle_versions: cycle_versions, _nutrition_targets: nutrition_targets },
  }
}

export async function saveSettings(s: Settings): Promise<void> {
  const { error } = await supabase.from('settings').upsert({ user_id: await userId(), ...settingsRow(s), updated_at: new Date().toISOString() })
  fail(error)
}

// ---------- 交易式操作（資料庫函式，見 supabase/schema.sql） ----------
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message))
      throw new Error('資料庫尚未更新：請先在 Supabase 的 SQL Editor 執行最新的 supabase/schema.sql')
    if (/payload too large|request entity too large/i.test(error.message)) throw new Error('檔案太大，無法一次匯入')
    throw new Error(error.message)
  }
  return data as T
}

/** food_logs：資料庫更新前的舊匯入紀錄沒有這個鍵 */
export type Counts = { workouts: number; daily_logs: number; body_metrics: number; food_logs?: number; food_gaps?: number }
export const total = (c: Partial<Counts> | undefined): number =>
  c ? (c.workouts ?? 0) + (c.daily_logs ?? 0) + (c.body_metrics ?? 0) + (c.food_logs ?? 0) + (c.food_gaps ?? 0) : 0
export interface ImportSummary {
  batch: string
  inserted: Counts
  skipped: Counts
  deleted: Counts
}

/** 匯入（單一交易）：追加或取代；追加時可略過與現有資料完全相同的紀錄。
 *  data 沒有 food_logs 時，取代模式保留現有飲食紀錄 */
export function importDataset(
  data: { workouts: object[]; daily_logs: object[]; body_metrics: object[]; food_logs?: object[]; food_gaps?: object[] },
  mode: 'append' | 'replace',
  skipDuplicates: boolean,
  settings: Settings | null,
  fileName: string,
): Promise<ImportSummary> {
  return rpc('import_dataset', {
    p_data: data,
    p_mode: mode,
    p_skip_duplicates: skipDuplicates,
    p_settings: settings ? settingsRow(settings) : null,
    p_file_name: fileName,
  })
}

export interface ImportBatch {
  id: string
  created_at: string
  mode: 'append' | 'replace'
  file_name: string | null
  counts: Partial<ImportSummary>
  undone_at: string | null
}

export async function listImportBatches(limit = 3): Promise<ImportBatch[]> {
  const { data, error } = await supabase.from('import_batches').select('*').order('created_at', { ascending: false }).limit(limit)
  if (error) {
    if (/import_batches/.test(error.message) && /(does not exist|could not find)/i.test(error.message)) return []
    fail(error)
  }
  return (data ?? []) as ImportBatch[]
}

/** 復原某次追加匯入（單一交易） */
export function undoImport(batch: string): Promise<Counts> {
  return rpc('undo_import', { p_batch: batch })
}

/** 改名或合併（單一交易）：更新所有紀錄中的名稱並寫入新設定 */
export function renameEntity(kind: 'exercise' | 'item', from: string, to: string, settings: Settings): Promise<number> {
  return rpc('rename_entity', { p_kind: kind, p_from: from, p_to: to, p_settings: settingsRow(settings) })
}

export async function insertRows<T extends object>(table: Table, rows: T[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from(table).insert(rows.slice(i, i + 500))
    fail(error)
  }
}

export async function updateRow<T extends object>(table: Table, id: number, patch: T): Promise<void> {
  const { error } = await supabase.from(table).update(patch).eq('id', id)
  fail(error)
}

export async function deleteRow(table: Table, id: number): Promise<void> {
  const { error } = await supabase.from(table).delete().eq('id', id)
  fail(error)
}
