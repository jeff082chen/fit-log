// 飲食：每日合計、目標進度、餐別分組。全部是純函式。
// 營養素 null＝不知道（不是 0）；有未紀錄餐次（food_gaps）的日子，合計只是下限。

export const MEALS = ['早餐', '午餐', '晚餐', '點心', '飲料', '宵夜'] as const
export type Meal = (typeof MEALS)[number]
export const FOOD_SOURCES = ['標示', '官方', '估算'] as const
export type FoodSource = (typeof FOOD_SOURCES)[number]

/** 一列＝一餐中的一項食物（多半由 Claude 的 fit-log-food skill 寫入，App 可新增、修改、刪除）。營養素 null＝不知道（不是 0）。
 *  id：伺服器編號；App 新增、還沒同步的列為 "c:" + client_id */
export interface FoodLog {
  id: number | string
  date: string
  /** HH:MM（可能為 null） */
  time: string | null
  meal: Meal | null
  item: string
  amount: string | null
  kcal: number
  protein_g: number | null
  fat_g: number | null
  sat_fat_g: number | null
  carbs_g: number | null
  sugar_g: number | null
  fiber_g: number | null
  sodium_mg: number | null
  /** 其他營養素，例如 {"cholesterol_mg": 150, "calcium_mg": 200} */
  extra: Record<string, number | string>
  source: FoodSource | null
  note: string | null
}

/** 未紀錄餐次：某天某餐有吃但沒有記錄（meal 為 null＝不確定哪一餐）。該日合計不完整 */
export interface FoodGap {
  id: number | string
  date: string
  meal: Meal | null
  note: string | null
}

export const NUTRIENTS = [
  { key: 'protein_g', label: '蛋白質', unit: 'g' },
  { key: 'fat_g', label: '脂肪', unit: 'g' },
  { key: 'sat_fat_g', label: '飽和脂肪', unit: 'g' },
  { key: 'carbs_g', label: '碳水', unit: 'g' },
  { key: 'sugar_g', label: '糖', unit: 'g' },
  { key: 'fiber_g', label: '膳食纖維', unit: 'g' },
  { key: 'sodium_mg', label: '鈉', unit: 'mg' },
] as const
export type NutrientKey = (typeof NUTRIENTS)[number]['key']

export type GoalKey = 'kcal' | NutrientKey
/** 目標的性質：min＝至少；near＝接近（±10%）；max＝上限 */
export type GoalKind = 'min' | 'near' | 'max'
export const NUTRITION_GOALS: { key: GoalKey; label: string; unit: string; kind: GoalKind }[] = [
  { key: 'kcal', label: '熱量', unit: 'kcal', kind: 'near' },
  { key: 'protein_g', label: '蛋白質', unit: 'g', kind: 'min' },
  { key: 'fat_g', label: '脂肪', unit: 'g', kind: 'near' },
  { key: 'carbs_g', label: '碳水', unit: 'g', kind: 'near' },
  { key: 'fiber_g', label: '膳食纖維', unit: 'g', kind: 'min' },
  { key: 'sugar_g', label: '糖', unit: 'g', kind: 'max' },
  { key: 'sat_fat_g', label: '飽和脂肪', unit: 'g', kind: 'max' },
  { key: 'sodium_mg', label: '鈉', unit: 'mg', kind: 'max' },
]

/** 兩個 yyyy-mm-dd 相差的天數（b - a） */
function daysBetween(a: string, b: string): number {
  const t = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
  return Math.round((t(b) - t(a)) / 86400000)
}

/** 一天的營養合計。unknown[k]＝該營養素沒有資料的品項數（>0 時合計是下限） */
export interface DayNutrition {
  date: string
  count: number
  kcal: number
  sum: Record<NutrientKey, number>
  unknown: Record<NutrientKey, number>
  /** 標記為未紀錄的餐次（null＝不確定哪一餐）；有任何一筆＝這天的合計不完整 */
  gaps: (Meal | null)[]
}

/** 這天所有餐次都有記錄（沒有未紀錄餐次） */
export const isComplete = (d: Pick<DayNutrition, 'gaps'>): boolean => d.gaps.length === 0

const MEAL_ORDER: Record<string, number> = { 早餐: 0, 午餐: 1, 點心: 2, 飲料: 3, 晚餐: 4, 宵夜: 5 }
const mealOrder = (label: string | null) => MEAL_ORDER[label ?? ''] ?? 9
/** 未紀錄餐次的顯示名稱 */
export const gapLabel = (m: Meal | null): string => m ?? '某一餐'

const emptyNut = (): Record<NutrientKey, number> => Object.fromEntries(NUTRIENTS.map((n) => [n.key, 0])) as Record<NutrientKey, number>

/** 依日期加總（有飲食紀錄或未紀錄餐次的日子，日期遞增） */
export function foodDays(foods: FoodLog[], gaps: FoodGap[] = []): DayNutrition[] {
  const map = new Map<string, DayNutrition>()
  const get = (date: string) => {
    let d = map.get(date)
    if (!d) map.set(date, (d = { date, count: 0, kcal: 0, sum: emptyNut(), unknown: emptyNut(), gaps: [] }))
    return d
  }
  for (const g of gaps) get(g.date).gaps.push(g.meal)
  for (const d of map.values()) d.gaps.sort((a, b) => mealOrder(a) - mealOrder(b))
  for (const f of foods) {
    const d = get(f.date)
    d.count++
    d.kcal += f.kcal
    for (const { key } of NUTRIENTS) {
      const v = f[key]
      if (v === null || v === undefined) d.unknown[key]++
      else d.sum[key] += v
    }
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
}

/** 三大營養素的熱量占比（以 4/9/4 kcal/g 換算，占三者合計的比例）；缺資料時回傳 null */
export function macroPct(d: Pick<DayNutrition, 'sum' | 'unknown'>): { p: number; f: number; c: number } | null {
  if (d.unknown.protein_g || d.unknown.fat_g || d.unknown.carbs_g) return null
  const p = d.sum.protein_g * 4
  const f = d.sum.fat_g * 9
  const c = d.sum.carbs_g * 4
  const t = p + f + c
  return t > 0 ? { p: p / t, f: f / t, c: c / t } : null
}

/** 這些日子的平均（呼叫端只傳入完整紀錄的日子；沒紀錄的日子不當成 0） */
export function avgDays(days: DayNutrition[]) {
  const valid = days.filter((d) => d.count > 0 && isComplete(d))
  if (!valid.length) return null
  const sum = {} as Record<NutrientKey, number | null>
  const known = emptyNut()
  for (const { key } of NUTRIENTS) {
    const available = valid.filter((d) => !d.unknown[key])
    known[key] = available.length
    sum[key] = available.length ? available.reduce((a, d) => a + d.sum[key], 0) / available.length : null
  }
  return { n: valid.length, kcal: valid.reduce((a, d) => a + d.kcal, 0) / valid.length, sum, known }
}

/** 往前 window 天（含當天）內這些日子的平均熱量（呼叫端只傳入完整紀錄的日子） */
export function rollingKcal(days: DayNutrition[], window = 7): { x: string; y: number }[] {
  return days.map((d) => {
    const inWin = days.filter((e) => e.date <= d.date && daysBetween(e.date, d.date) < window)
    return { x: d.date, y: inWin.reduce((a, e) => a + e.kcal, 0) / inWin.length }
  })
}

/** 同一天的品項依餐別分組，組內依時間（沒填時間的排後面）、再依寫入順序 */
export function groupMeals(foods: FoodLog[]): { label: string; items: FoodLog[]; kcal: number }[] {
  const groups = new Map<string, { label: string; items: FoodLog[]; kcal: number }>()
  for (const f of foods) {
    const label = f.meal ?? '其他'
    const g = groups.get(label) ?? { label, items: [], kcal: 0 }
    groups.set(label, g)
    g.items.push(f)
    g.kcal += f.kcal
  }
  const out = [...groups.values()].sort((a, b) => mealOrder(a.label) - mealOrder(b.label))
  for (const g of out) g.items.sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'))
  return out
}

/** yyyy-mm-dd 加減天數 */
export function addDays(s: string, n: number): string {
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n))
  return d.toISOString().slice(0, 10)
}

export interface GoalProgress {
  key: GoalKey
  label: string
  unit: string
  kind: GoalKind
  target: number
  /** 已知的合計；全部品項都缺資料時為 null */
  value: number | null
  /** value 只是下限：有品項缺這項資料，或這天有餐次未紀錄 */
  partial: boolean
  /** under＝未達；ok＝達成（near：±10% 內；max：未超過）；over＝超過（near 超過 10%、max 超過上限）；
   *  unknown＝資料不完整、無法判斷（只有下限時，只能確定「已達成至少」或「已超過」） */
  status: 'under' | 'ok' | 'over' | 'unknown'
}

/** 單日各項目標的進度（只列有設定目標的項目，依 NUTRITION_GOALS 順序） */
export function goalProgress(day: DayNutrition, goals: Partial<Record<GoalKey, number>>): GoalProgress[] {
  const out: GoalProgress[] = []
  for (const g of NUTRITION_GOALS) {
    const target = goals[g.key]
    if (!target || !(target > 0)) continue
    const unknown = g.key === 'kcal' ? 0 : day.unknown[g.key]
    const value = g.key === 'kcal' ? day.kcal : day.count > 0 && unknown >= day.count ? null : day.sum[g.key]
    const v = value ?? 0
    const lower = value === null || unknown > 0 || !isComplete(day)
    const exact: GoalProgress['status'] =
      g.kind === 'min'
        ? v >= target
          ? 'ok'
          : 'under'
        : g.kind === 'max'
          ? v > target
            ? 'over'
            : 'ok'
          : v < target * 0.9
            ? 'under'
            : v > target * 1.1
              ? 'over'
              : 'ok'
    // 只知道下限時：實際值可能更高，只有「至少已達成」與「已超過」是確定的
    const status = !lower ? exact : (g.kind === 'min' && exact === 'ok') || exact === 'over' ? exact : 'unknown'
    out.push({ ...g, target, value, partial: lower && value !== null, status })
  }
  return out
}

/** 上一完整曆月。until 是本月一日，不計入區間。 */
export function previousMonth(anchor: string) {
  const until = anchor.slice(0, 7) + '-01'
  const end = addDays(until, -1)
  const start = end.slice(0, 7) + '-01'
  return { start, end, until, days: daysBetween(start, until) }
}
