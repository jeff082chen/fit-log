// 漸進加重引擎：純函式，不碰資料庫。
//
// 引擎只決定「什麼時候」，「調多少」由使用者決定。
// 每個動作處於兩個階段之一：
//   累積期（next_weight = null）：所有正式組用 W。
//   適應期（next_weight = W′）：第 1 組用 W（銜接組，可在設定關閉），其餘用 W′。
// 判斷只看計畫重量下的「前 S 組」正式組（適應期為前 N 組 W′：銜接開且 S>1 時 N＝S−1，否則 N＝S，見 newWeightSets），之後多做的組不影響判斷。
//   1. 累積期：S 組都在 W、都達到上限，且最後一組沒有力竭 → 已達標，由使用者填下一步（adjustPlan）。
//   2. 適應期：預定 W′ 組全數完成且皆達下限 → 適應完成，所有組改用 W′。
//   3. 適應期：連續兩次完整嘗試有 W′ 組低於下限 → 建議退回（需要確認）。未做滿、缺值或左右組序不符的嘗試不算，也不中斷連續。
//   4. 其他 → 維持。

import { planOf, type EntryLog, type EventKind, type Exercise, type Plan, type Side, type WorkSet } from './types'

export interface EngineOptions {
  failure_blocks_increase: boolean
  bridge_set: boolean
}

export type Verdict = { kind: 'achieved' } | { kind: 'adapted'; plan: Plan } | { kind: 'revert'; plan: Plan } | { kind: 'maintain' }

/** 這個動作是否參與判斷（有氧不判斷） */
export const progresses = (ex: Pick<Exercise, 'measure' | 'rep_hi'>): boolean => ex.measure !== 'cardio' && ex.rep_hi !== null

export interface PlanInput {
  /** 目標重量：累積期為 W，適應期為 W′ */
  weight: number | null
  sets: number
  rep_lo: number | null
  rep_hi: number | null
}

/** 計畫的目標重量：適應期為 W′，否則為 W */
export const targetWeight = (plan: Plan): number | null => plan.next_weight ?? plan.weight

/**
 * 使用者填的下一步 → 新計畫與事件類型。
 * 目標重量高於目前的 W → 適應期（W 保留作銜接組、W′ = 目標重量）；否則直接以目標重量為 W。
 * 事件：目標重量比原本高為 increase，其他為 adjust。沒有任何改變時回傳 null。
 */
export function adjustPlan(current: Plan, next: PlanInput): { plan: Plan; kind: EventKind } | null {
  const base = current.weight
  const raising = base !== null && next.weight !== null && next.weight > base
  const plan: Plan = raising ? { ...next, weight: base, next_weight: next.weight } : { ...next, next_weight: null }
  if (samePlan(current, plan)) return null
  const before = targetWeight(current)
  const kind: EventKind = before !== null && next.weight !== null && next.weight > before ? 'increase' : 'adjust'
  return { plan, kind }
}

/** 組的量測值：計秒動作看秒數，其餘看次數 */
export const valueOf = (s: Pick<WorkSet, 'reps' | 'seconds'>, measure: Exercise['measure']): number | null =>
  measure === 'seconds' ? s.seconds : s.reps

export const sidesOf = (unilateral: boolean): Side[] => (unilateral ? ['left', 'right'] : ['both'])

/** 適應期中，計畫給 W′ 的組數 */
export function newWeightSets(plan: Pick<Plan, 'sets'>, opt: Pick<EngineOptions, 'bridge_set'>): number {
  return opt.bridge_set && plan.sets > 1 ? plan.sets - 1 : plan.sets
}

/** 某一側、某個重量下的正式組（依組序），最多取 limit 組 */
function counted(sets: WorkSet[], side: Side, kg: number | null, limit: number): WorkSet[] {
  return sets
    .filter((s) => s.kind === 'working' && s.side === side && s.kg === kg)
    .sort((a, b) => a.idx - b.idx)
    .slice(0, limit)
}

export const samePlan = (a: Plan | null | undefined, b: Plan): boolean =>
  !!a && a.weight === b.weight && a.next_weight === b.next_weight && a.sets === b.sets && a.rep_lo === b.rep_lo && a.rep_hi === b.rep_hi

/** 一次適應期紀錄的結果：none＝新重量組數、組序或數值不完整；ok＝都達到下限；fail＝有組低於下限 */
function adaptResult(ex: Exercise, log: EntryLog, plan: Plan, opt: EngineOptions): 'none' | 'ok' | 'fail' {
  const n = newWeightSets(plan, { bridge_set: log.entry.plan?.bridge_set ?? opt.bridge_set })
  const per = sidesOf(ex.unilateral).map((side) => counted(log.sets, side, plan.next_weight, n))
  if (per.some((ss) => ss.length < n || ss.some((s) => valueOf(s, ex.measure) == null))) return 'none'
  if (ex.unilateral && (per[0].length !== per[1].length || per[0].some((s, i) => s.idx !== per[1][i].idx))) return 'none'
  const lo = plan.rep_lo ?? 0
  return per.every((ss) => ss.every((s) => (valueOf(s, ex.measure) ?? 0) >= lo)) ? 'ok' : 'fail'
}

/**
 * 依最近一次紀錄判斷下一步。
 * history：這個動作的紀錄（依日期由舊到新），最後一筆是剛完成的那次。
 * 只有當最後一筆的計畫快照與動作目前的計畫相同時才判斷，所以同一筆紀錄重複判斷不會連續加重。
 */
export function evaluate(ex: Exercise, history: EntryLog[], opt: EngineOptions): Verdict {
  history = history.filter((h) => h.sets.some((s) => s.kind === 'working'))
  const last = history.at(-1)
  const plan = planOf(ex)
  if (!last || !progresses(ex) || !samePlan(last.entry.plan, plan)) return { kind: 'maintain' }

  if (last.entry.plan?.unilateral !== undefined && last.entry.plan.unilateral !== ex.unilateral) return { kind: 'maintain' }
  if (plan.next_weight === null) {
    const hi = plan.rep_hi!
    if (ex.unilateral) {
      const right = counted(last.sets, 'right', plan.weight, plan.sets)
      if (counted(last.sets, 'left', plan.weight, plan.sets).some((s, i) => s.idx !== right[i]?.idx)) return { kind: 'maintain' }
    }
    const ok = sidesOf(ex.unilateral).every((side) => {
      const ss = counted(last.sets, side, plan.weight, plan.sets)
      if (ss.length < plan.sets) return false
      if (!ss.every((s) => (valueOf(s, ex.measure) ?? 0) >= hi)) return false
      return !(opt.failure_blocks_increase && ss.at(-1)!.failure === true)
    })
    return ok ? { kind: 'achieved' } : { kind: 'maintain' }
  }

  const r = adaptResult(ex, last, plan, opt)
  if (r === 'ok') return { kind: 'adapted', plan: { ...plan, weight: plan.next_weight, next_weight: null } }
  if (r === 'fail') {
    // 往前找上一次「完成預定 W′ 組」的同計畫紀錄
    for (let i = history.length - 2; i >= 0; i--) {
      const h = history[i]
      if (!samePlan(h.entry.plan, plan) || (h.entry.plan?.unilateral ?? ex.unilateral) !== ex.unilateral) break
      const prev = adaptResult(ex, h, plan, opt)
      if (prev === 'none') continue
      if (prev === 'fail') return { kind: 'revert', plan: { ...plan, next_weight: null } }
      break
    }
  }
  return { kind: 'maintain' }
}

/** 計畫給某一組的重量：適應期第 1 組為 W（銜接組），其餘為 W′ */
export function plannedKg(plan: Plan, idx: number, opt: Pick<EngineOptions, 'bridge_set'>): number | null {
  if (plan.next_weight === null) return plan.weight
  return opt.bridge_set && plan.sets > 1 && idx === 1 ? plan.weight : plan.next_weight
}

export interface PrefillRow {
  idx: number
  side: Side
  kg: number | null
  value: number | null
}

/**
 * 預填今天的組：組數與重量來自計畫；次數或秒數取上次在同一重量、同一側、同一組序的數值，
 * 沒有的話取同一重量下任一組的數值，再沒有就取範圍下限。
 */
export function prefill(ex: Exercise, history: EntryLog[], opt: Pick<EngineOptions, 'bridge_set'>): PrefillRow[] {
  const plan = planOf(ex)
  const last = [...history].reverse()
  const rows: PrefillRow[] = []
  for (let idx = 1; idx <= plan.sets; idx++) {
    const kg = plannedKg(plan, idx, opt)
    for (const side of sidesOf(ex.unilateral)) {
      let value: number | null = null
      for (const h of last) {
        const same = h.sets.filter((s) => s.kind === 'working' && s.side === side && s.kg === kg)
        const warm = new Set(h.sets.filter((s) => s.kind === 'warmup' && s.side === side).map((s) => s.idx))
        const hit = same.find((s) => s.idx - [...warm].filter((i) => i < s.idx).length === idx) ?? same.at(-1)
        if (hit) {
          value = valueOf(hit, ex.measure)
          break
        }
      }
      rows.push({ idx, side, kg, value: value ?? plan.rep_lo })
    }
  }
  return rows
}

/**
 * 達成度：計畫重量下前 S 組（適應期為 W′ 的組）的 min(值, 上限) 總和 ÷（組數 × 上限 × 側數）。
 * 沒有計畫快照或上限時回傳 null。
 */
export function achievement(
  ex: Pick<Exercise, 'unilateral' | 'measure'>,
  log: EntryLog,
  opt: Pick<EngineOptions, 'bridge_set'>,
): { got: number; max: number } | null {
  const plan = log.entry.plan
  if (!plan || plan.rep_hi === null) return null
  const kg = plan.next_weight ?? plan.weight
  const n = plan.next_weight === null ? plan.sets : newWeightSets(plan, { bridge_set: plan.bridge_set ?? opt.bridge_set })
  const hi = plan.rep_hi
  let got = 0
  const sides = sidesOf(plan.unilateral ?? ex.unilateral)
  for (const side of sides) for (const s of counted(log.sets, side, kg, n)) got += Math.min(valueOf(s, ex.measure) ?? 0, hi)
  return { got, max: n * hi * sides.length }
}

/** 目標次數比例與加重決定是不同的資訊，舊計畫不沿用到新目標。 */
export function progressNote(ex: Exercise, logs: EntryLog[], opt: EngineOptions): string {
  const last = logs.findLast((l) => l.sets.some((s) => s.kind === 'working'))
  if (!progresses(ex)) return ''
  if (!last) return '尚無正式組'
  if (!samePlan(last.entry.plan, ex) || (last.entry.plan?.unilateral ?? ex.unilateral) !== ex.unilateral) return '新計畫尚未記錄'
  const verdict = evaluate(ex, logs, opt)
  if (verdict.kind === 'achieved') return '已達標'
  if (verdict.kind === 'revert') return '建議退回'
  if (verdict.kind === 'adapted') return '新重量達下限'
  const adapting = ex.next_weight !== null
  const n = adapting ? newWeightSets(ex, { bridge_set: last.entry.plan?.bridge_set ?? opt.bridge_set }) : ex.sets
  const groups = sidesOf(ex.unilateral).map((side) => counted(last.sets, side, targetWeight(ex), n))
  if (ex.unilateral && (groups[0].length !== groups[1].length || groups[0].some((s, i) => s.idx !== groups[1][i].idx)))
    return '左右組數或組序不符'
  if (adapting) {
    if (groups[0].length < n) return '新重量 ' + groups[0].length + '/' + n + ' 組，維持適應'
    if (groups.flat().some((s) => valueOf(s, ex.measure) == null)) return '新重量紀錄不全'
    return '新重量未達下限'
  }
  if (groups[0].length < n) return '計畫重量 ' + groups[0].length + '/' + n + ' 組'
  const gap = groups.flat().reduce((sum, s) => sum + Math.max(0, ex.rep_hi! - (valueOf(s, ex.measure) ?? 0)), 0)
  if (gap) return '距上限差 ' + gap + (ex.measure === 'seconds' ? ' 秒' : ' 下') + (ex.unilateral ? '（雙側合計）' : '')
  return '末組力竭，維持'
}
