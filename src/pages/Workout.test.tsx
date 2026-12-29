import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { PlanSnapshot, WorkSet } from '../domain/types'
import { SetProgress } from './Workout'

const plan: PlanSnapshot = { weight: 20, next_weight: null, sets: 2, rep_lo: 8, rep_hi: 10 }
const entry = { id: 'e', session_id: 's', exercise_id: 'x', position: 0, plan, note: null }
const ex = { ...plan, measure: 'reps', unilateral: false, bw_factor: 0 } as const
const row = (idx: number, patch: Partial<WorkSet> = {}): WorkSet => ({
  id: String(idx),
  entry_id: 'e',
  idx,
  kind: 'working',
  side: 'both',
  kg: 20,
  reps: 10,
  seconds: null,
  avg_hr: null,
  max_hr: null,
  failure: false,
  done_at: null,
  ...patch,
})

it('混合重量：實做次數全計，計畫上限只計目標重量', () => {
  const sets = [row(1, { kg: 16 }), row(2)]
  const text = renderToStaticMarkup(<SetProgress ex={ex} entry={entry} sets={sets} bridge />)
  expect(text).toContain('正式組 2/2 · 共 20 下')
  expect(text).toContain('20 kg 上限 10/20 下（50%）')
})

it('暖身不計，超過上限和加做的組仍計入實做總數', () => {
  const sets = [row(1, { kind: 'warmup' }), row(2, { reps: 12 }), row(3), row(4, { reps: 6 })]
  const text = renderToStaticMarkup(<SetProgress ex={ex} entry={entry} sets={sets} bridge />)
  expect(text).toContain('正式組 3/2 · 共 28 下')
  expect(text).toContain('20 kg 上限 20/20 下（100%）')
})

it('適應期分左右計秒：一側未做完仍有實做秒數，銜接組不算新重量進度', () => {
  const next = { ...entry, plan: { ...plan, next_weight: 22, unilateral: true } }
  const sets = [row(1, { side: 'left', seconds: 9 }), row(1, { side: 'right', seconds: 9 }), row(2, { side: 'left', seconds: 7, kg: 22 })]
  const text = renderToStaticMarkup(<SetProgress ex={{ ...ex, measure: 'seconds' }} entry={next} sets={sets} bridge />)
  expect(text).toContain('正式組 1/2 · 左右合計 25 秒')
  expect(text).toContain('22 kg 上限 7/20 秒（35%）')
})

it('缺值不當零，沒有舊計畫快照不套用目前的目標', () => {
  const text = renderToStaticMarkup(<SetProgress ex={ex} entry={{ ...entry, plan: null }} sets={[row(1, { reps: null })]} bridge />)
  expect(text).toContain('紀錄不全')
  expect(text).not.toContain('上限')
})

it('小數秒加總不顯示浮點誤差', () => {
  const sets = [row(1, { seconds: 8.1 }), row(2, { seconds: 8.2 })]
  const text = renderToStaticMarkup(<SetProgress ex={{ ...ex, measure: 'seconds' }} entry={entry} sets={sets} bridge />)
  expect(text).toContain('共 16.3 秒')
  expect(text).toContain('上限 16.3/20 秒（82%）')
})
