import { addDays, foodDays, isComplete, type FoodGap, type FoodLog } from './nutrition'

export const dayMetrics = {
  steps: ['步數', '步'],
  distance_m: ['距離', 'km'],
  total_kcal: ['總消耗', 'kcal'],
  active_kcal: ['活動消耗', 'kcal'],
  moderate_min: ['中等強度', '分'],
  vigorous_min: ['高強度', '分'],
  resting_hr: ['靜息心率', 'bpm'],
  max_hr: ['最高心率', 'bpm'],
  stress_avg: ['平均壓力', ''],
  bb_high: ['身體能量高點', ''],
  bb_low: ['身體能量低點', ''],
  resp_avg: ['呼吸頻率', '次/分'],
} as const
export const metrics = {
  ...dayMetrics,
  sleep_s: ['睡眠', ''],
  sleep_score: ['睡眠分數', '分'],
  deep_s: ['深睡', ''],
  rem_s: ['REM', ''],
  awake_s: ['清醒', ''],
  hrv_ms: ['夜間 HRV', 'ms'],
  hrv_7d_ms: ['HRV 七日均值', 'ms'],
} as const
export type Metric = keyof typeof metrics
export const keys = Object.keys(metrics) as Metric[]
export type Reading = { date: string; duration_ms?: number } & Partial<Record<Metric, number>>
export type Day = Reading & { day_ok: boolean; updated_at: string }
export function taipei(t = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(t)
  const get = (key: string) => parts.find((p) => p.type === key)?.value
  return get('year') + '-' + get('month') + '-' + get('day')
}
// Keep period boundaries identical for daytime, sleep, HRV and paired food metrics.
export function healthWindow(days: readonly Day[], today: string, length: number, offset = 0) {
  const yesterday = addDays(today, -1)
  const latest = days.reduce<Day | undefined>(
    (best, d) => (d.day_ok && d.date <= yesterday && (!best || d.date > best.date) ? d : best),
    undefined,
  )
  // Until the first full record, show a calendar for browsing only.
  const end = addDays(latest?.date ?? yesterday, -offset)
  const coverageEnd = addDays(yesterday, -offset)
  return { latest, end, dates: windowDates(end, length), coverageEnd, coverage: windowDates(coverageEnd, length) }
}

export function windowDates(end: string, length: number) {
  return Array.from({ length }, (_, i) => addDays(end, i + 1 - length))
}
export function reading(d: Day | undefined, k: Metric) {
  return d && (!(k in dayMetrics) || d.day_ok) ? d[k] : undefined
}
export function mean(ns: (number | undefined)[]) {
  const values = ns.filter((n): n is number => n != null)
  return { n: values.length, avg: values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined }
}
export function display(k: Metric, n?: number, unit = true) {
  if (n == null) return '—'
  if (k.endsWith('_s')) {
    const min = Math.round(n / 60)
    return min < 60 ? min + ' 分' : Math.floor(min / 60) + ' 時 ' + String(min % 60).padStart(2, '0') + ' 分'
  }
  const value = k === 'distance_m' ? (n / 1000).toFixed(2) : Math.round(n).toLocaleString('en-US')
  return value + (unit && metrics[k][1] ? ' ' + metrics[k][1] : '')
}
export function pairEnergy(days: Day[], foods: FoodLog[], gaps: FoodGap[]) {
  const meals = new Map(foodDays(foods, gaps).map((d) => [d.date, d]))
  const pairs = days.flatMap((d) => {
    const meal = meals.get(d.date)
    return d.day_ok && d.total_kcal != null && meal?.count && isComplete(meal)
      ? [{ date: d.date, intake: meal.kcal, burn: d.total_kcal }]
      : []
  })
  return { pairs, intake: mean(pairs.map((p) => p.intake)).avg, burn: mean(pairs.map((p) => p.burn)).avg }
}

export function gapsFor(row: Reading, current?: Day) {
  const longer = !!current && !current.day_ok && (row.duration_ms ?? 0) > (current.duration_ms ?? 0)
  const shorter = (row.duration_ms ?? 0) < (current?.duration_ms ?? 0)
  const changed = keys.filter(
    (k) => row[k] != null && (k in dayMetrics ? !shorter && (longer || current?.[k] == null) : current?.[k] == null),
  )
  return { row, changed, longer }
}
export function validateReadback(rows: Reading[], before: Day[], after: Day[]) {
  const byDate = new Map(after.map((d) => [d.date, d]))
  return rows.every((r) => {
    const saved = byDate.get(r.date)
    const { changed } = gapsFor(
      r,
      before.find((d) => d.date === r.date),
    )
    return saved && changed.every((k) => saved[k] === r[k]) && (saved.duration_ms ?? 0) >= (r.duration_ms ?? 0)
  })
}
