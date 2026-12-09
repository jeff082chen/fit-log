// 新增動作時的類型預設：除了類別、單邊與起始重量以外的屬性都由這裡帶入。

import type { Exercise } from './types'

export type PresetKey = 'external' | 'bodyweight' | 'partial' | 'calisthenics' | 'timed' | 'cardio'

type PresetFields = Pick<Exercise, 'measure' | 'bw_factor' | 'sets' | 'rep_lo' | 'rep_hi' | 'step' | 'rep_step' | 'rep_cap' | 'rep_hi_base' | 'weight'>

export interface Preset {
  key: PresetKey
  label: string
  examples: string
  /** 建立時是否詢問起始重量 */
  asksWeight: boolean
  fields: PresetFields
}

const reps = (lo: number, hi: number) => ({ rep_lo: lo, rep_hi: hi, rep_hi_base: hi })

export const PRESETS: Preset[] = [
  { key: 'external', label: '外部重量', examples: '臥推、划船、啞鈴動作', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 0, sets: 3, ...reps(9, 12), step: 2, rep_step: null, rep_cap: null, weight: null } },
  { key: 'bodyweight', label: '全身自重', examples: '引體、雙槓撐體', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 1, sets: 3, ...reps(5, 8), step: 2, rep_step: null, rep_cap: null, weight: 0 } },
  { key: 'partial', label: '部分自重', examples: '伏地挺身', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 0.65, sets: 3, ...reps(9, 12), step: 2, rep_step: 2, rep_cap: 20, weight: 0 } },
  { key: 'calisthenics', label: '徒手計次', examples: '捲腹、抬腿、俄羅斯轉體', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 0, sets: 3, ...reps(17, 20), step: 2, rep_step: 2, rep_cap: 30, weight: 0 } },
  { key: 'timed', label: '計時', examples: '棒式', asksWeight: true,
    fields: { measure: 'seconds', bw_factor: 0, sets: 3, rep_lo: 45, rep_hi: 60, rep_hi_base: 60, step: 2, rep_step: 5, rep_cap: 120, weight: 0 } },
  { key: 'cardio', label: '有氧', examples: 'HIIT、爬山、跑步機', asksWeight: false,
    fields: { measure: 'cardio', bw_factor: 0, sets: 1, rep_lo: null, rep_hi: null, rep_hi_base: null, step: null, rep_step: null, rep_cap: null, weight: null } },
]

/**
 * 依類型建立動作的屬性；step、rep_step 由建立面板帶入使用者填的值（null＝不使用這條路）。
 * 全身自重的起始重量為負數（輔助）時，預設加重幅度為 5 kg。
 */
export function fromPreset(key: PresetKey, weight: number | null, over: Partial<Pick<PresetFields, 'step' | 'rep_step' | 'rep_cap'>> = {}): PresetFields {
  const p = PRESETS.find((x) => x.key === key)!
  const fields = { ...p.fields }
  if (p.asksWeight) fields.weight = weight ?? fields.weight ?? 0
  if (key === 'bodyweight' && (fields.weight ?? 0) < 0) fields.step = 5
  return { ...fields, ...over }
}
