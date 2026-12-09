// 漸進加重引擎：純函式，不碰資料庫。
//
// 每個動作處於兩個階段之一：
//   累積期（next_weight = null）：所有正式組用 W。
//   適應期（next_weight = W′）：第 1 組用 W（銜接組，可在設定關閉），其餘用 W′。
// 判斷只看計畫重量下的「前 S 組」正式組（適應期為前 S − 1 組 W′），之後多做的組不影響判斷。
//   1. 累積期達標：S 組都在 W、都達到上限，且最後一組沒有力竭 →
//      a. 有設定範圍上移、且上移後不超過封頂 → 整個範圍上移 rep_step（重量不變）；
//      b. 否則有設定加重幅度 → 加重（W′ = W + step），進入適應期，範圍回到 rep_hi_base；
//      兩種都可行時以 a 為建議、b 為替代選項，結束訓練時可以當次改選。
//   2. 適應期：W′ 的組都達到下限 → 適應完成，所有組改用 W′。
//   3. 適應期：連續兩次有 W′ 的組低於下限 → 建議退回（需要確認）。沒有做 W′ 組的那次不算。
//   4. 其他 → 維持。

import { planOf, type EntryLog, type Exercise, type Plan, type Side, type WorkSet } from './types'

export interface EngineOptions {
  failure_blocks_increase: boolean
  bridge_set: boolean
}

export type Step = { kind: 'increase' | 'range_up'; plan: Plan }

export type Verdict =
  | (Step & { alt: Step | null })
  | { kind: 'adapted'; plan: Plan }
  | { kind: 'revert'; plan: Plan }
  | { kind: 'maintain' }

type Rules = Pick<Exercise, 'step' | 'rep_step' | 'rep_cap' | 'rep_hi_base'>

/** 這個動作是否會產生加重或範圍上移的建議 */
export const progresses = (ex: Pick<Exercise, 'measure'> & Rules): boolean =>
  ex.measure !== 'cardio' && (ex.step !== null || ex.rep_step !== null)

/** 累積期達標後可走的兩條路：範圍上移（未到封頂時）與加重（範圍回到起始值） */
export function nextSteps(ex: Rules, plan: Plan): { rangeUp: Step | null; increase: Step | null } {
  const lo = plan.rep_lo
  const hi = plan.rep_hi
  let rangeUp: Step | null = null
  if (ex.rep_step !== null && hi !== null && (ex.rep_cap === null || hi + ex.rep_step <= ex.rep_cap)) {
    rangeUp = { kind: 'range_up', plan: { ...plan, rep_lo: lo === null ? null : lo + ex.rep_step, rep_hi: hi + ex.rep_step } }
  }
  let increase: Step | null = null
  if (ex.step !== null) {
    const base = ex.rep_hi_base ?? hi
    const width = lo !== null && hi !== null ? hi - lo : null
    increase = {
      kind: 'increase',
      plan: {
        ...plan,
        next_weight: round((plan.weight ?? 0) + ex.step),
        rep_hi: base,
        rep_lo: base !== null && width !== null ? Math.max(1, base - width) : lo,
      },
    }
  }
  return { rangeUp, increase }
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
  !!a &&
  a.weight === b.weight &&
  a.next_weight === b.next_weight &&
  a.sets === b.sets &&
  a.rep_lo === b.rep_lo &&
  a.rep_hi === b.rep_hi

/** 一次適應期紀錄的結果：none＝沒有做 W′ 的組；ok＝都達到下限；fail＝有組低於下限 */
function adaptResult(ex: Exercise, log: EntryLog, plan: Plan, opt: EngineOptions): 'none' | 'ok' | 'fail' {
  const n = newWeightSets(plan, opt)
  const per = sidesOf(ex.unilateral).map((side) => counted(log.sets, side, plan.next_weight, n))
  if (per.every((ss) => ss.length === 0)) return 'none'
  if (per.some((ss) => ss.length === 0)) return 'fail' // 單邊只做了一側
  const lo = plan.rep_lo ?? 0
  return per.every((ss) => ss.every((s) => (valueOf(s, ex.measure) ?? 0) >= lo)) ? 'ok' : 'fail'
}

/**
 * 依最近一次紀錄判斷下一步。
 * history：這個動作的紀錄（依日期由舊到新），最後一筆是剛完成的那次。
 * 只有當最後一筆的計畫快照與動作目前的計畫相同時才判斷，所以同一筆紀錄重複判斷不會連續加重。
 */
export function evaluate(ex: Exercise, history: EntryLog[], opt: EngineOptions): Verdict {
  const last = history.at(-1)
  const plan = planOf(ex)
  if (!last || !progresses(ex) || ex.rep_hi === null || !samePlan(last.entry.plan, plan)) return { kind: 'maintain' }

  if (plan.next_weight === null) {
    const hi = plan.rep_hi!
    const ok = sidesOf(ex.unilateral).every((side) => {
      const ss = counted(last.sets, side, plan.weight, plan.sets)
      if (ss.length < plan.sets) return false
      if (!ss.every((s) => (valueOf(s, ex.measure) ?? 0) >= hi)) return false
      return !(opt.failure_blocks_increase && ss.at(-1)!.failure === true)
    })
    if (!ok) return { kind: 'maintain' }
    const { rangeUp, increase } = nextSteps(ex, plan)
    if (rangeUp) return { ...rangeUp, alt: increase }
    if (increase) return { ...increase, alt: null }
    return { kind: 'maintain' }
  }

  const r = adaptResult(ex, last, plan, opt)
  if (r === 'ok') return { kind: 'adapted', plan: { ...plan, weight: plan.next_weight, next_weight: null } }
  if (r === 'fail') {
    // 往前找上一次「有做 W′ 組」的同計畫紀錄
    for (let i = history.length - 2; i >= 0; i--) {
      const h = history[i]
      if (!samePlan(h.entry.plan, plan)) break
      const prev = adaptResult(ex, h, plan, opt)
      if (prev === 'none') continue
      if (prev === 'fail') return { kind: 'revert', plan: { ...plan, next_weight: null } }
      break
    }
  }
  return { kind: 'maintain' }
}

const round = (x: number) => Math.round(x * 100) / 100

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
        const hit = same.find((s) => s.idx === idx) ?? same.at(-1)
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
export function achievement(ex: Pick<Exercise, 'unilateral' | 'measure'>, log: EntryLog, opt: Pick<EngineOptions, 'bridge_set'>): { got: number; max: number } | null {
  const plan = log.entry.plan
  if (!plan || plan.rep_hi === null) return null
  const kg = plan.next_weight ?? plan.weight
  const n = plan.next_weight === null ? plan.sets : newWeightSets(plan, opt)
  const hi = plan.rep_hi
  let got = 0
  const sides = sidesOf(ex.unilateral)
  for (const side of sides) for (const s of counted(log.sets, side, kg, n)) got += Math.min(valueOf(s, ex.measure) ?? 0, hi)
  return { got, max: n * hi * sides.length }
}
