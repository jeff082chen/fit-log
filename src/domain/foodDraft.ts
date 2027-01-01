import { FOOD_SOURCES, NUTRIENTS, type FoodLog, type Meal } from './nutrition'
import mealPrompt from './meal-prompt.txt?raw'

export type Draft = Omit<FoodLog, 'id' | 'date' | 'meal' | 'time'>
export function photoPrompt(date: string): string {
  return mealPrompt.replace('{date}', date).trim()
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
export function parseDraft(raw: string): Draft[] {
  if (raw.length > 50000) throw Error('請一次匯入一餐')
  const s = raw
    .trim()
    .replace(/^\x60{3}(?:json)?\s*/i, '')
    .replace(/\s*\x60{3}$/, '')
  let data: unknown
  try {
    data = JSON.parse(s)
  } catch {
    throw Error('請貼上完整的 JSON 陣列')
  }
  if (Array.isArray(data) && !data.length) throw Error('沒有可新增的品項。請補充餐點或份量後再辨識；已記錄的餐點請修改原紀錄。')
  if (!Array.isArray(data) || data.length > 40) throw Error('每餐需有 1 到 40 項')
  return data.map((x, i) => {
    const fail = (what: string): never => {
      throw Error('第 ' + (i + 1) + ' 項的' + what + '需要確認')
    }
    if (!x || typeof x !== 'object' || !text(x.item) || !text(x.amount)) fail('品名和份量')
    if (!FOOD_SOURCES.includes(x.source)) fail('來源')
    const value = (k: string) => {
      const v = x[k]
      if (v == null && k !== 'kcal') return null
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > Number.MAX_SAFE_INTEGER / 10000) fail(k)
      return v as number
    }
    const nutrients = Object.fromEntries(NUTRIENTS.map(({ key }) => [key, value(key)])) as Pick<FoodLog, (typeof NUTRIENTS)[number]['key']>
    return {
      item: text(x.item),
      amount: text(x.amount),
      kcal: value('kcal')!,
      ...nutrients,
      source: x.source,
      note: text(x.note) || null,
      extra: { portion_confidence: ['高', '中', '低'].includes(x.confidence) ? x.confidence : '未評', origin: 'AI 草稿' },
    }
  })
}

export function draftIssues(x: Draft): string[] {
  const issues: string[] = []
  if (x.source === '官方' && !x.note) issues.push('官方來源缺少依據')
  if (x.extra.portion_confidence === '低' || x.extra.portion_confidence === '未評') issues.push('請核對份量')
  if (x.protein_g != null && x.fat_g != null && x.carbs_g != null) {
    const est = 4 * (x.protein_g + x.carbs_g) + 9 * x.fat_g
    if (Math.abs(est - x.kcal) > Math.max(20, 0.15 * x.kcal)) issues.push('熱量與三大營養素換算有落差')
  }
  if (x.sat_fat_g != null && x.fat_g != null && x.sat_fat_g > x.fat_g) issues.push('飽和脂肪高於總脂肪')
  if (x.sugar_g != null && x.carbs_g != null && x.sugar_g > x.carbs_g) issues.push('糖高於碳水')
  return issues
}

export function copyDraft(f: FoodLog): Draft {
  const nutrients = Object.fromEntries(NUTRIENTS.map(({ key }) => [key, f[key]])) as Pick<FoodLog, (typeof NUTRIENTS)[number]['key']>
  return { item: f.item, amount: f.amount, kcal: f.kcal, ...nutrients, extra: { ...f.extra }, note: f.note, source: f.source }
}
export function scaleDraft(x: Draft, ratio: number): Draft {
  if (!Number.isFinite(ratio) || ratio <= 0) throw Error('份量必須大於零')
  if (ratio === 1) return x
  const out = { ...x, amount: (x.amount || '原份量') + ' × ' + ratio, kcal: Math.round(x.kcal * ratio), extra: { ...x.extra } }
  for (const { key } of NUTRIENTS) if (x[key] != null) out[key] = Math.round(x[key] * ratio * 10) / 10
  for (const [k, v] of Object.entries(out.extra))
    if (typeof v === 'number' && /_(g|mg|mcg|ug|kcal)$/.test(k)) out.extra[k] = Math.round(v * ratio * 100) / 100
  return out
}

export const foodName = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
export function recentFoods(foods: FoodLog[]) {
  const seen = new Set<string>()
  return [...foods]
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((f) => {
      const k = foodName(f.item) + '|' + foodName(f.amount ?? '')
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
}
export function prepareMeal(rows: Draft[], date: string, meal: Meal | null, time: string | null) {
  return rows.map((x) => ({ ...x, date, meal, time }))
}
