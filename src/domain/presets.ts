// 新增動作時的類型預設：除了類別、單邊與起始重量以外的屬性都由這裡帶入。

import type { Exercise } from './types'

export type PresetKey = 'external' | 'bodyweight' | 'partial' | 'calisthenics' | 'timed' | 'cardio'

type PresetFields = Pick<Exercise, 'measure' | 'bw_factor' | 'progression' | 'sets' | 'rep_lo' | 'rep_hi' | 'step' | 'weight'>

export interface Preset {
  key: PresetKey
  label: string
  examples: string
  /** 建立時是否詢問起始重量 */
  asksWeight: boolean
  fields: PresetFields
}

export const PRESETS: Preset[] = [
  { key: 'external', label: '外部重量', examples: '臥推、划船、啞鈴動作', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 0, progression: 'weight', sets: 3, rep_lo: 9, rep_hi: 12, step: 2, weight: null } },
  { key: 'bodyweight', label: '全身自重', examples: '引體、雙槓撐體', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 1, progression: 'weight', sets: 3, rep_lo: 5, rep_hi: 8, step: 2, weight: 0 } },
  { key: 'partial', label: '部分自重', examples: '伏地挺身', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 0.65, progression: 'range', sets: 3, rep_lo: 9, rep_hi: 12, step: 2, weight: 0 } },
  { key: 'calisthenics', label: '徒手計次', examples: '捲腹、抬腿、俄羅斯轉體', asksWeight: true,
    fields: { measure: 'reps', bw_factor: 0, progression: 'range', sets: 3, rep_lo: 17, rep_hi: 20, step: 2, weight: 0 } },
  { key: 'timed', label: '計時', examples: '棒式', asksWeight: false,
    fields: { measure: 'seconds', bw_factor: 0, progression: 'range', sets: 3, rep_lo: 45, rep_hi: 60, step: 5, weight: 0 } },
  { key: 'cardio', label: '有氧', examples: 'HIIT、爬山、跑步機', asksWeight: false,
    fields: { measure: 'cardio', bw_factor: 0, progression: 'none', sets: 1, rep_lo: null, rep_hi: null, step: 1, weight: null } },
]

/**
 * 依類型建立動作的屬性。
 * - 部分自重、徒手計次：起始負重為 0 時達到上限改為增加次數（範圍上移），大於 0 時加重。
 * - 加重幅度未指定時：全身自重用輔助（負數）為 5 kg；徒手且範圍上移時為 2 下；其餘照類型預設。
 */
export function fromPreset(key: PresetKey, weight: number | null, step?: number | null): PresetFields {
  const p = PRESETS.find((x) => x.key === key)!
  const fields = { ...p.fields }
  if (p.asksWeight) fields.weight = weight ?? fields.weight ?? 0
  if ((key === 'partial' || key === 'calisthenics') && (fields.weight ?? 0) > 0) fields.progression = 'weight'
  if (key === 'bodyweight' && (fields.weight ?? 0) < 0) fields.step = 5
  if (step != null && step > 0) fields.step = step
  return fields
}
