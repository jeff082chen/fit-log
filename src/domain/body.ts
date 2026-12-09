// 身體組成：年齡、除脂體重、FFMI。

import type { BodyMetric } from './types'

export function ageAt(birth: string, date: string): number {
  const [by, bm, bd] = birth.split('-').map(Number)
  const [y, m, d] = date.split('-').map(Number)
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0)
}

export interface BodyRow extends BodyMetric {
  age: number | null
  /** 除脂體重（kg） */
  ffm: number | null
  /** FFMI＝除脂體重 ÷ 身高²；nffmi 為依身高校正（+6.1 ×（1.8 − 身高 m）） */
  ffmi: number | null
  nffmi: number | null
}

/** 依日期排序並計算衍生值；身高或生日未設定時對應欄位為 null */
export function analyzeBody(ms: BodyMetric[], heightCm: number | null, birth: string | null): BodyRow[] {
  const h = heightCm ? heightCm / 100 : null
  return [...ms]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m) => {
      const ffm = m.weight !== null && m.body_fat_pct !== null ? m.weight * (1 - m.body_fat_pct / 100) : null
      const ffmi = ffm !== null && h ? ffm / (h * h) : null
      return { ...m, age: birth ? ageAt(birth, m.date) : null, ffm, ffmi, nffmi: ffmi === null || !h ? null : ffmi + 6.1 * (1.8 - h) }
    })
}
