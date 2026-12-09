// 新增動作時的預設：只決定起始計畫，之後的調整都由使用者決定。

import type { Exercise, Measure } from './types'

/** 含多少體重：有效負重 L = kg + f × 體重 */
export const BODY_SHARES = [
  { f: 0, label: '不含體重', examples: '臥推、划船、捲腹' },
  { f: 0.65, label: '部分體重', examples: '伏地挺身' },
  { f: 1, label: '全身體重', examples: '引體、雙槓撐體' },
] as const

type NewFields = Pick<Exercise, 'measure' | 'bw_factor' | 'unilateral' | 'weight' | 'next_weight' | 'sets' | 'rep_lo' | 'rep_hi'>

/**
 * 起始計畫：計次 3 組，含全身體重 5–8 下、其他 9–12 下；計秒 3 組 45–60 秒；有氧 1 筆。
 * 取自目前資料庫中的設定（外部重量多為 12 下、引體 8 下），建立後可以直接用 ± 修改。
 */
export function newExerciseFields(o: { measure: Measure; bw_factor: number; unilateral: boolean; weight: number | null }): NewFields {
  const base = { measure: o.measure, bw_factor: o.bw_factor, unilateral: o.unilateral, next_weight: null }
  if (o.measure === 'cardio') return { ...base, bw_factor: 0, unilateral: false, weight: null, sets: 1, rep_lo: null, rep_hi: null }
  const weight = o.weight ?? 0
  if (o.measure === 'seconds') return { ...base, weight, sets: 3, rep_lo: 45, rep_hi: 60 }
  return o.bw_factor >= 1 ? { ...base, weight, sets: 3, rep_lo: 5, rep_hi: 8 } : { ...base, weight, sets: 3, rep_lo: 9, rep_hi: 12 }
}
