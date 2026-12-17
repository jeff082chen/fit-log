// 追蹤指標：有效負重、個人紀錄、每週組數、每日完成的類別。全部是純函式。
import { completedIndices } from './cycle'

import { valueOf } from './engine'
import type { BodyMetric, EntryLog, Exercise, WorkSet } from './types'

/** 有效負重 L = kg + f × 體重；f > 0 卻不知道體重時為 null */
export function effectiveLoad(kg: number | null, bwFactor: number, bodyWeight: number | null): number | null {
  if (kg === null) return null
  if (bwFactor === 0) return kg
  return bodyWeight === null ? null : Math.round((kg + bwFactor * bodyWeight) * 10) / 10
}

/** 某天（含）之前最近一次的體重 */
export function bodyWeightOn(body: BodyMetric[], date: string): number | null {
  let best: BodyMetric | null = null
  for (const b of body) if (b.weight !== null && b.date <= date && (!best || b.date >= best.date)) best = b
  return best?.weight ?? null
}

/** 一次紀錄的訓練量 Σ L × 次數（只算正式組；有任何一組無法計算 L 時為 null） */
export function volume(ex: Pick<Exercise, 'bw_factor' | 'measure'>, log: EntryLog): number | null {
  if (ex.measure !== 'reps') return null
  let v = 0
  for (const s of log.sets) {
    if (s.kind !== 'working' || s.reps === null) continue
    const L = effectiveLoad(s.kg, log.entry.plan?.bw_factor ?? ex.bw_factor, log.body_weight)
    if (L === null) return null
    v += L * s.reps
  }
  return Math.round(v)
}

/** 正式組數：單邊動作的左右兩側算一組 */
export function workingSetCount(sets: WorkSet[]): number {
  return completedIndices({ sets }).size
}

export interface Records {
  /** 各重量的最佳次數（計秒動作為秒數） */
  bestByKg: { kg: number; value: number; date: string }[]
  /** 最重完成重量：曾在下限以上完成的最大 kg（輔助越少越重） */
  heaviest: { kg: number; date: string } | null
  /** 有氧：最長時間（秒） */
  longest: { seconds: number; date: string } | null
}

export function records(ex: Pick<Exercise, 'measure' | 'rep_lo'>, logs: EntryLog[]): Records {
  const best = new Map<number, { value: number; date: string }>()
  let heaviest: Records['heaviest'] = null
  let longest: Records['longest'] = null
  for (const log of logs) {
    for (const s of log.sets) {
      if (s.kind === 'warmup') continue
      if (ex.measure === 'cardio') {
        if (s.seconds !== null && (!longest || s.seconds > longest.seconds)) longest = { seconds: s.seconds, date: log.date }
        continue
      }
      const v = valueOf(s, ex.measure)
      if (s.kg === null || v === null) continue
      const cur = best.get(s.kg)
      if (!cur || v > cur.value) best.set(s.kg, { value: v, date: log.date })
      const lo = log.entry.plan ? log.entry.plan.rep_lo : ex.rep_lo
      if (lo !== null && v >= lo && (!heaviest || s.kg > heaviest.kg)) heaviest = { kg: s.kg, date: log.date }
    }
  }
  const bestByKg = [...best].map(([kg, b]) => ({ kg, ...b })).sort((a, b) => a.kg - b.kg)
  return { bestByKg, heaviest, longest }
}

/** ISO 週的星期一（YYYY-MM-DD） */
export function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const dow = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - dow)
  return d.toISOString().slice(0, 10)
}

/** 每週各類別的正式組數：week → category_id → 組數 */
export function weeklySets(logs: EntryLog[], categoryOf: (exerciseId: string) => string | undefined): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  for (const log of logs) {
    const cat = log.entry.plan?.category_id ?? categoryOf(log.entry.exercise_id)
    const n = workingSetCount(log.sets.filter((s) => s.reps != null || s.seconds != null))
    if (!cat || n === 0) continue
    const wk = weekStart(log.date)
    const m = out.get(wk) ?? new Map<string, number>()
    m.set(cat, (m.get(cat) ?? 0) + n)
    out.set(wk, m)
  }
  return out
}

/** 每天完成的類別：當天該類別任一動作至少完成一組正式組。date → category_id 集合 */
export function dayCategories(logs: EntryLog[], categoryOf: (exerciseId: string) => string | undefined): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const log of logs) {
    const cat = log.entry.plan?.category_id ?? categoryOf(log.entry.exercise_id)
    if (!cat || !log.sets.some((s) => s.kind === 'working')) continue
    const set = out.get(log.date) ?? new Set<string>()
    set.add(cat)
    out.set(log.date, set)
  }
  return out
}

/**
 * 各類別（部位）最近一次訓練的日期：以任何正式組為準（只做一半的課表也算），用來判斷休息是否足夠。
 * asOf 之後的紀錄不算。
 */
export function lastTrained(logs: EntryLog[], categoryOf: (exerciseId: string) => string | undefined, asOf: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const log of logs) {
    if (log.date > asOf || !log.sets.some((s) => s.kind === 'working')) continue
    const cat = log.entry.plan?.category_id ?? categoryOf(log.entry.exercise_id)
    if (cat && (out.get(cat) ?? '') < log.date) out.set(cat, log.date)
  }
  return out
}

/** 兩個日期（YYYY-MM-DD）相差幾天 */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
}
