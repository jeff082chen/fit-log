// 調整重量時的次數估計：只作為參考，不儲存。
//
// 優先順序：
//   1. 自己的紀錄：這個動作在目標重量下最近一次的正式組（取該次最少的值，代表每組都做得到）。
//   2. Epley 換算（只用於計次）：以有效負重 L 計算，r′ = L × (30 + r) / L′ − 30。
//      r 取最近一次在目前計畫重量下各正式組的最小值；公式假設基準是力竭組，那次沒有勾力竭時只是下限。
//      L 很小（例如大量輔助的引體）或重量變化太大時公式不可靠，不給估計。
// 研究顯示不同動作在同一 %1RM 下能做的次數差很多，超過 10 下時誤差也明顯變大，所以只當起點。

import { sidesOf, valueOf } from './engine'
import { effectiveLoad } from './metrics'
import type { EntryLog, Exercise } from './types'

/** formula 的 atLeast：基準組沒有做到力竭，實際能做的次數可能更多，顯示為「至少約 N 下」 */
export type Estimate = { value: number; source: 'record'; date: string } | { value: number; source: 'formula'; atLeast: boolean }

/** 換算時允許的最大負重比例（L′ / L）；超過就不估計 */
const MAX_RATIO = 1.25

const minWorking = (log: EntryLog, kg: number | null, measure: Exercise['measure'], unilateral: boolean): number | null => {
  let min: number | null = null
  for (const side of sidesOf(unilateral))
    for (const s of log.sets)
      if (s.kind === 'working' && s.side === side && s.kg === kg) {
        const v = valueOf(s, measure)
        if (v !== null) min = min === null ? v : Math.min(min, v)
      }
  return min
}

/**
 * 估計在 targetKg 下每組大約能做幾下（或幾秒）。
 * history：這個動作的紀錄，由舊到新；fromKg：目前計畫重量；bodyWeight：用來算有效負重。
 */
export function estimateValue(
  ex: Pick<Exercise, 'measure' | 'bw_factor' | 'unilateral'>,
  history: EntryLog[],
  fromKg: number | null,
  targetKg: number | null,
  bodyWeight: number | null,
): Estimate | null {
  if (ex.measure === 'cardio' || targetKg === null) return null
  for (let i = history.length - 1; i >= 0; i--) {
    const v = minWorking(history[i], targetKg, ex.measure, ex.unilateral)
    if (v !== null) return { value: v, source: 'record', date: history[i].date }
  }
  if (ex.measure !== 'reps' || fromKg === null || fromKg === targetKg) return null
  let r: number | null = null
  let bw = bodyWeight
  let atLeast = true
  for (let i = history.length - 1; i >= 0 && r === null; i--) {
    r = minWorking(history[i], fromKg, ex.measure, ex.unilateral)
    bw = bodyWeight ?? history[i].body_weight
    atLeast = !history[i].sets.some((s) => s.kind === 'working' && s.kg === fromKg && s.failure === true)
  }
  if (r === null) return null
  const L = effectiveLoad(fromKg, ex.bw_factor, bw)
  const L2 = effectiveLoad(targetKg, ex.bw_factor, bw)
  if (L === null || L2 === null || L <= 0 || L2 <= 0) return null
  const ratio = L2 / L
  if (ratio > MAX_RATIO || ratio < 1 / MAX_RATIO) return null
  const value = Math.floor((L * (30 + r)) / L2 - 30)
  return value >= 1 ? { value, source: 'formula', atLeast } : null
}
