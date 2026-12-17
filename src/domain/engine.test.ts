import { frequency, cycleLengths } from './frequency'
import { describe, expect, it } from 'vitest'
import { progressNote, adjustPlan, achievement, evaluate, plannedKg, prefill } from './engine'
import { estimateValue } from './estimate'
import { cycleStatuses, pendingCycles, routineDays } from './cycle'
import {
  bodyWeightOn,
  dayCategories,
  daysBetween,
  lastTrained,
  effectiveLoad,
  records,
  volume,
  weekStart,
  weeklySets,
  workingSetCount,
} from './metrics'
import { newExerciseFields } from './presets'
import { planOf, type EntryLog, type Exercise, type Side, type WorkSet } from './types'

const opt = { failure_blocks_increase: true, bridge_set: true }

const ex = (o: Partial<Exercise> = {}): Exercise => ({
  id: 'x',
  category_id: 'c',
  name: '臥推',
  measure: 'reps',
  unilateral: false,
  bw_factor: 0,
  weight: 24,
  next_weight: null,
  sets: 3,
  rep_lo: 9,
  rep_hi: 12,
  active: true,
  sort: 0,
  note: null,
  ...o,
})

let n = 0
/** sets：[kg, 次數, 力竭?, 側別?, 類型?] */
type S = [number | null, number | null, boolean?, Side?, WorkSet['kind']?]
const log = (e: Exercise, date: string, sets: S[], plan = planOf(e)): EntryLog => {
  const id = `e${++n}`
  const idxBySide: Record<string, number> = {}
  return {
    entry: { id, session_id: `s${n}`, exercise_id: e.id, position: 0, plan, note: null },
    date,
    body_weight: 70,
    sets: sets.map(([kg, reps, failure, side = 'both', kind = 'working']) => {
      idxBySide[side] = (idxBySide[side] ?? 0) + 1
      return {
        id: `${id}-${side}-${idxBySide[side]}`,
        entry_id: id,
        idx: idxBySide[side],
        side,
        kind,
        kg,
        reps,
        seconds: null,
        avg_hr: null,
        max_hr: null,
        failure: failure ?? null,
        done_at: null,
      }
    }),
  }
}

describe('累積期', () => {
  it('每組都到上限、最後一組沒有力竭 → 已達標', () => {
    const e = ex()
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [24, 12],
            [24, 12],
            [24, 12, false],
          ]),
        ],
        opt,
      ),
    ).toEqual({ kind: 'achieved' })
  })
  it('最後一組力竭 → 維持；關掉「力竭時不算達標」則達標', () => {
    const e = ex()
    const h = [
      log(e, 'd1', [
        [24, 12],
        [24, 12],
        [24, 12, true],
      ]),
    ]
    expect(evaluate(e, h, opt).kind).toBe('maintain')
    expect(evaluate(e, h, { ...opt, failure_blocks_increase: false }).kind).toBe('achieved')
  })
  it('有一組沒到上限、組數不足 → 維持', () => {
    const e = ex()
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [24, 12],
            [24, 11],
            [24, 12],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('maintain')
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [24, 12],
            [24, 12],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('maintain')
  })
  it('只看前 S 組：多做的第 4 組力竭或次數少，不影響達標', () => {
    const e = ex()
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [24, 12],
            [24, 12],
            [24, 12],
            [24, 6, true],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('achieved')
  })
  it('熱身組與其他重量的組不參與判斷', () => {
    const e = ex()
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [10, 15, false, 'both', 'warmup'],
            [24, 12],
            [24, 12],
            [24, 12],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('achieved')
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [20, 15],
            [24, 12],
            [24, 12],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('maintain')
  })
  it('單邊：兩側都要達標', () => {
    const e = ex({ unilateral: true, weight: 12, rep_hi: 10, rep_lo: 7 })
    const both: S[] = [
      [12, 10, false, 'left'],
      [12, 10, false, 'right'],
      [12, 10, false, 'left'],
      [12, 10, false, 'right'],
      [12, 10, false, 'left'],
      [12, 10, false, 'right'],
    ]
    expect(evaluate(e, [log(e, 'd1', both)], opt).kind).toBe('achieved')
    const weakRight = both.map((s, i) => (i === 5 ? ([12, 9, false, 'right'] as S) : s))
    expect(evaluate(e, [log(e, 'd1', weakRight)], opt).kind).toBe('maintain')
  })
  it('輔助引體照常判斷', () => {
    const e = ex({ weight: -60, rep_lo: 5, rep_hi: 8, bw_factor: 1 })
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [-60, 8],
            [-60, 8],
            [-60, 8],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('achieved')
  })
  it('計秒動作看秒數', () => {
    const e = ex({ measure: 'seconds', weight: 0, rep_lo: 45, rep_hi: 60 })
    const l = log(e, 'd1', [
      [0, null],
      [0, null],
      [0, null],
    ])
    l.sets.forEach((s) => (s.seconds = 60))
    expect(evaluate(e, [l], opt).kind).toBe('achieved')
    l.sets[2].seconds = 59
    expect(evaluate(e, [l], opt).kind).toBe('maintain')
  })
  it('紀錄的計畫和目前計畫不同時不判斷（同一筆不會重複加重）', () => {
    const e = ex()
    const l = log(e, 'd1', [
      [24, 12],
      [24, 12],
      [24, 12],
    ])
    expect(evaluate({ ...e, next_weight: 26 }, [l], opt).kind).toBe('maintain')
  })
  it('有氧不判斷', () => {
    const e = ex(newExerciseFields({ measure: 'cardio', bw_factor: 0, unilateral: false, weight: null }))
    expect(evaluate(e, [log(e, 'd1', [[null, null]])], opt).kind).toBe('maintain')
  })
})

describe('適應期', () => {
  const e = ex({ next_weight: 26 })
  it('銜接組不算，W′ 的組都到下限 → 適應完成', () => {
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [24, 12],
            [26, 10],
            [26, 9],
          ]),
        ],
        opt,
      ),
    ).toEqual({
      kind: 'adapted',
      plan: { ...planOf(e), weight: 26, next_weight: null },
    })
  })
  it('預定兩組 W′ 只做一組，不完成適應', () => {
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [24, 12],
            [26, 9],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('maintain')
  })
  it('連續兩次 W′ 低於下限 → 建議退回；中間全做 W 的那次不打斷也不累積', () => {
    const h1 = log(e, 'd1', [
      [24, 12],
      [26, 8],
      [26, 7],
    ])
    expect(evaluate(e, [h1], opt).kind).toBe('maintain')
    const h2 = log(e, 'd2', [
      [24, 12],
      [24, 12],
      [24, 11],
    ])
    expect(evaluate(e, [h1, h2], opt).kind).toBe('maintain')
    const h3 = log(e, 'd3', [
      [24, 12],
      [26, 9],
      [26, 8],
    ])
    expect(evaluate(e, [h1, h2, h3], opt)).toMatchObject({ kind: 'revert', plan: { weight: 24, next_weight: null } })
  })
  it('失敗之間有一次成功則重新計算', () => {
    const h1 = log(e, 'd1', [
      [24, 12],
      [26, 8],
      [26, 8],
    ])
    const h2 = log(e, 'd2', [
      [24, 12],
      [26, 9],
      [26, 8],
    ])
    expect(evaluate(e, [h1, h2], opt).kind).toBe('revert')
  })
  it('關閉銜接組：所有組都用 W′', () => {
    const o = { ...opt, bridge_set: false }
    expect(plannedKg(planOf(e), 1, o)).toBe(26)
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [26, 9],
            [26, 9],
            [26, 8],
          ]),
        ],
        o,
      ).kind,
    ).toBe('maintain')
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [26, 9],
            [26, 9],
            [26, 9],
          ]),
        ],
        o,
      ).kind,
    ).toBe('adapted')
  })
  it('單邊只做了一側 → 不算完成', () => {
    const u = ex({ unilateral: true, weight: 12, next_weight: 14, rep_lo: 7, rep_hi: 10 })
    expect(
      evaluate(
        u,
        [
          log(u, 'd1', [
            [12, 10, false, 'left'],
            [12, 10, false, 'right'],
            [14, 8, false, 'left'],
            [14, 8, false, 'left'],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('maintain')
  })
  it('單邊只做一側兩次 → 不累積退回', () => {
    const u = ex({ unilateral: true, weight: 12, next_weight: 14, rep_lo: 7, rep_hi: 10 })
    const one = (d: string) =>
      log(u, d, [
        [12, 10, false, 'left'],
        [12, 10, false, 'right'],
        [14, 8, false, 'left'],
        [14, 8, false, 'left'],
      ])
    expect(evaluate(u, [one('d1'), one('d2')], opt).kind).toBe('maintain')
  })
  it('組數 1 的動作沒有銜接組', () => {
    const one = ex({ sets: 1, next_weight: 26 })
    expect(plannedKg(planOf(one), 1, opt)).toBe(26)
  })
})

describe('屬性組合：計量 × 體重比例 × 單邊', () => {
  const secs = (l: EntryLog, v: number[]) => (l.sets.forEach((s, i) => ((s.seconds = v[i]), (s.reps = null))), l)
  it('伏地挺身負重：照常進入適應期與銜接組', () => {
    const a = ex({ bw_factor: 0.65, weight: 0, next_weight: 2.5 })
    expect(prefill(a, [], opt).map((r) => r.kg)).toEqual([0, 2.5, 2.5])
  })
  it('負重棒式：計秒＋適應期', () => {
    const a = ex({ measure: 'seconds', weight: 5, next_weight: 7, rep_lo: 45, rep_hi: 60 })
    expect(
      evaluate(
        a,
        [
          secs(
            log(a, 'd1', [
              [5, null],
              [7, null],
              [7, null],
            ]),
            [60, 50, 44],
          ),
        ],
        opt,
      ).kind,
    ).toBe('maintain')
    expect(
      achievement(
        a,
        secs(
          log(a, 'd1', [
            [5, null],
            [7, null],
            [7, null],
          ]),
          [60, 50, 44],
        ),
        opt,
      ),
    ).toEqual({ got: 94, max: 120 })
  })
  it('單邊計秒：兩側都到上限才達標', () => {
    const e = ex({ measure: 'seconds', unilateral: true, weight: 0, sets: 1, rep_lo: 30, rep_hi: 45 })
    const l = secs(
      log(e, 'd1', [
        [0, null, false, 'left'],
        [0, null, false, 'right'],
      ]),
      [45, 44],
    )
    expect(evaluate(e, [l], opt).kind).toBe('maintain')
    expect(evaluate(e, [secs(l, [45, 45])], opt).kind).toBe('achieved')
  })
  it('單邊輔助引體：銜接組與 W′ 判斷兩側分開', () => {
    const e = ex({ unilateral: true, bw_factor: 1, weight: -30, next_weight: -25, sets: 2, rep_lo: 5, rep_hi: 8 })
    expect(prefill(e, [], opt).map((r) => `${r.side}:${r.kg}`)).toEqual(['left:-30', 'right:-30', 'left:-25', 'right:-25'])
    expect(
      evaluate(
        e,
        [
          log(e, 'd1', [
            [-30, 8, false, 'left'],
            [-30, 8, false, 'right'],
            [-25, 5, false, 'left'],
            [-25, 5, false, 'right'],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('adapted')
  })
})

describe('使用者填下一步', () => {
  const p = planOf(ex())
  it('調高重量 → 適應期，W 保留作銜接組；範圍可以同時調低', () => {
    expect(adjustPlan(p, { weight: 26, sets: 3, rep_lo: 7, rep_hi: 10 })).toEqual({
      kind: 'increase',
      plan: { weight: 24, next_weight: 26, sets: 3, rep_lo: 7, rep_hi: 10 },
    })
  })
  it('只改範圍或組數 → 直接套用，不進入適應期', () => {
    expect(adjustPlan(p, { weight: 24, sets: 3, rep_lo: 11, rep_hi: 14 })).toEqual({
      kind: 'adjust',
      plan: { weight: 24, next_weight: null, sets: 3, rep_lo: 11, rep_hi: 14 },
    })
  })
  it('調低重量 → 直接套用；輔助減少算調高', () => {
    expect(adjustPlan(p, { weight: 22, sets: 3, rep_lo: 9, rep_hi: 12 })).toMatchObject({
      kind: 'adjust',
      plan: { weight: 22, next_weight: null },
    })
    const pull = planOf(ex({ weight: -60, rep_lo: 5, rep_hi: 8 }))
    expect(adjustPlan(pull, { weight: -55, sets: 3, rep_lo: 5, rep_hi: 8 })).toMatchObject({
      kind: 'increase',
      plan: { weight: -60, next_weight: -55 },
    })
    expect(adjustPlan(pull, { weight: -65, sets: 3, rep_lo: 5, rep_hi: 8 })).toMatchObject({
      kind: 'adjust',
      plan: { weight: -65, next_weight: null },
    })
  })
  it('適應期中：只改範圍保留適應期；目標改回 W 就結束適應期', () => {
    const a = planOf(ex({ next_weight: 26 }))
    expect(adjustPlan(a, { weight: 26, sets: 3, rep_lo: 8, rep_hi: 12 })).toEqual({
      kind: 'adjust',
      plan: { weight: 24, next_weight: 26, sets: 3, rep_lo: 8, rep_hi: 12 },
    })
    expect(adjustPlan(a, { weight: 24, sets: 3, rep_lo: 9, rep_hi: 12 })).toMatchObject({
      kind: 'adjust',
      plan: { weight: 24, next_weight: null },
    })
    expect(adjustPlan(a, { weight: 28, sets: 3, rep_lo: 9, rep_hi: 12 })).toMatchObject({
      kind: 'increase',
      plan: { weight: 24, next_weight: 28 },
    })
  })
  it('沒有改變 → null', () => {
    expect(adjustPlan(p, { weight: 24, sets: 3, rep_lo: 9, rep_hi: 12 })).toBeNull()
  })
})

describe('次數估計', () => {
  it('優先用自己在目標重量的最近紀錄（取該次最少的值）', () => {
    const e = ex()
    const h = [
      log(e, 'd1', [
        [26, 9],
        [26, 8],
      ]),
      log(e, 'd2', [
        [24, 12],
        [24, 12],
        [24, 12],
      ]),
    ]
    expect(estimateValue(e, h, 24, 26, 70)).toEqual({ value: 8, source: 'record', date: 'd1' })
  })
  it('沒有紀錄時用 Epley 在有效負重上換算', () => {
    const e = ex()
    // 24 × 42 / 26 − 30 = 8.77 → 8
    expect(
      estimateValue(
        e,
        [
          log(e, 'd1', [
            [24, 12],
            [24, 12],
            [24, 13, true],
          ]),
        ],
        24,
        26,
        null,
      ),
    ).toEqual({ value: 8, source: 'formula', atLeast: false })
    const push = ex({ bw_factor: 0.65, weight: 0, rep_lo: 17, rep_hi: 20 })
    // L = 45.5 → 47.5：45.5 × 50 / 47.5 − 30 = 17.9 → 17
    expect(
      estimateValue(
        push,
        [
          log(push, 'd1', [
            [0, 20],
            [0, 20],
            [0, 20],
          ]),
        ],
        0,
        2,
        70,
      ),
    ).toEqual({ value: 17, source: 'formula', atLeast: true })
  })
  it('大量輔助（L 變化太大）、計秒沒有紀錄時不估計', () => {
    const pull = ex({ bw_factor: 1, weight: -60, rep_lo: 5, rep_hi: 8 })
    expect(
      estimateValue(
        pull,
        [
          log(pull, 'd1', [
            [-60, 8],
            [-60, 8],
          ]),
        ],
        -60,
        -55,
        66,
      ),
    ).toBeNull()
    expect(estimateValue(ex({ measure: 'seconds' }), [], 0, 5, 70)).toBeNull()
  })
})

describe('預填與達成度', () => {
  it('適應期預填：第 1 組 W，其餘 W′；次數沿用同重量的上次數值，沒有則取下限', () => {
    const e = ex()
    const h = [
      log(e, 'd1', [
        [24, 12],
        [24, 11],
        [24, 10],
      ]),
    ]
    expect(prefill(e, h, opt).map((r) => [r.kg, r.value])).toEqual([
      [24, 12],
      [24, 11],
      [24, 10],
    ])
    const a = ex({ next_weight: 26 })
    expect(prefill(a, h, opt).map((r) => [r.kg, r.value])).toEqual([
      [24, 12],
      [26, 9],
      [26, 9],
    ])
  })
  it('單邊預填左右兩列', () => {
    const u = ex({ unilateral: true, sets: 2 })
    expect(prefill(u, [], opt).map((r) => `${r.idx}${r.side}`)).toEqual(['1left', '1right', '2left', '2right'])
  })
  it('達成度：累積期 S 組；適應期只算 W′ 的組', () => {
    const e = ex()
    expect(
      achievement(
        e,
        log(e, 'd1', [
          [24, 12],
          [24, 11],
          [24, 13],
          [24, 5],
        ]),
        opt,
      ),
    ).toEqual({ got: 35, max: 36 })
    const a = ex({ next_weight: 26 })
    expect(
      achievement(
        a,
        log(a, 'd1', [
          [24, 12],
          [26, 10],
          [26, 9],
        ]),
        opt,
      ),
    ).toEqual({ got: 19, max: 24 })
  })
})

describe('指標', () => {
  it('有效負重', () => {
    expect(effectiveLoad(-60, 1, 66)).toBe(6)
    expect(effectiveLoad(0, 0.65, 70)).toBe(45.5)
    expect(effectiveLoad(24, 0, null)).toBe(24)
    expect(effectiveLoad(0, 1, null)).toBeNull()
  })
  it('體重取當天或之前最近一次', () => {
    const body = [
      { id: '1', date: '2026-11-24', weight: 66.6, body_fat_pct: null, smm: null },
      { id: '2', date: '2026-11-30', weight: 66, body_fat_pct: null, smm: null },
    ]
    expect(bodyWeightOn(body, '2026-11-29')).toBe(66.6)
    expect(bodyWeightOn(body, '2026-11-30')).toBe(66)
    expect(bodyWeightOn(body, '2026-11-01')).toBeNull()
  })
  it('訓練量與正式組數（單邊左右算一組、熱身不算）', () => {
    const e = ex({ bw_factor: 1, weight: -60 })
    const l = log(e, 'd1', [
      [-60, 5],
      [-60, 5, false, 'both', 'warmup'],
    ])
    expect(volume(e, l)).toBe(50)
    const u = ex({ unilateral: true })
    expect(
      workingSetCount(
        log(u, 'd1', [
          [12, 10, false, 'left'],
          [12, 10, false, 'right'],
          [12, 9, false, 'left'],
          [12, 9, false, 'right'],
        ]).sets,
      ),
    ).toBe(2)
  })
  it('個人紀錄：各重量最佳次數、最重完成重量（需達到下限）', () => {
    const e = ex()
    const r = records(e, [
      log(e, 'd1', [
        [24, 12],
        [26, 8],
      ]),
      log(e, 'd2', [
        [24, 13],
        [26, 9],
        [28, 5],
      ]),
    ])
    expect(r.bestByKg).toEqual([
      { kg: 24, value: 13, date: 'd2' },
      { kg: 26, value: 9, date: 'd2' },
      { kg: 28, value: 5, date: 'd2' },
    ])
    expect(r.heaviest).toEqual({ kg: 26, date: 'd2' })
  })
  it('個人紀錄：計秒看秒數、有氧看最長時間', () => {
    const t = ex({ measure: 'seconds', rep_lo: 45 })
    const l = log(t, 'd1', [
      [0, null],
      [5, null],
    ])
    l.sets[0].seconds = 70
    l.sets[1].seconds = 50
    expect(records(t, [l])).toMatchObject({
      bestByKg: [
        { kg: 0, value: 70 },
        { kg: 5, value: 50 },
      ],
      heaviest: { kg: 5 },
    })
    const c = ex({ measure: 'cardio', rep_lo: null, rep_hi: null })
    const cl = log(c, 'd2', [[null, null]])
    cl.sets[0].seconds = 1800
    expect(records(c, [cl])).toMatchObject({ bestByKg: [], heaviest: null, longest: { seconds: 1800, date: 'd2' } })
    expect(volume(c, cl)).toBeNull()
    expect(workingSetCount(cl.sets)).toBe(1)
  })
  it('各部位上次訓練：任何正式組都算，熱身不算，不看未來的紀錄', () => {
    const a = ex({ id: 'a' }),
      b = ex({ id: 'b' })
    const cat = (id: string) => (id === 'a' ? 'push' : 'legs')
    const logs = [
      log(a, '2026-12-03', [[24, 12]]),
      log(a, '2026-12-01', [[24, 12]]),
      log(b, '2026-12-06', [[10, 10, false, 'both', 'warmup']]),
      log(b, '2026-12-01', [[10, 10]]),
      log(a, '2026-12-10', [[24, 12]]),
    ]
    expect(Object.fromEntries(lastTrained(logs, cat, '2026-12-09'))).toEqual({ push: '2026-12-03', legs: '2026-12-01' })
    expect(daysBetween('2026-12-03', '2026-12-09')).toBe(6)
  })
  it('週的起點是星期一', () => {
    expect(weekStart('2026-12-09')).toBe('2026-12-07')
    expect(weekStart('2026-12-06')).toBe('2026-11-30')
  })
  it('每週組數與每日類別', () => {
    const a = ex({ id: 'a', category_id: 'push' })
    const b = ex({ id: 'b', category_id: 'legs' })
    const logs = [
      log(a, '2026-12-07', [
        [24, 12],
        [24, 12],
      ]),
      log(b, '2026-12-08', [[10, 10, false, 'both', 'warmup']]),
      log(b, '2026-12-09', [[10, 10]]),
    ]
    const cat = (id: string) => (id === 'a' ? 'push' : 'legs')
    expect([...weeklySets(logs, cat).get('2026-12-07')!]).toEqual([
      ['push', 2],
      ['legs', 1],
    ])
    expect([...dayCategories(logs, cat).keys()]).toEqual(['2026-12-07', '2026-12-09'])
  })
})

describe('Cycle', () => {
  const days = new Map<string, Set<string>>([
    ['2026-11-25', new Set(['push'])],
    ['2026-11-26', new Set(['legs'])],
    ['2026-11-27', new Set(['legs', 'push'])],
    ['2026-11-28', new Set(['push'])],
    ['2026-11-30', new Set(['legs'])],
  ])
  const cats = [
    { id: 'legs', cycle_target: 2, active: true },
    { id: 'push', cycle_target: 1, active: true },
    { id: 'off', cycle_target: 5, active: false },
  ]
  const c1 = { id: 'c1', start_date: '2026-11-24', targets: { legs: 2, push: 1 } }
  it('同一天同類別只算一次；完成日', () => {
    const [s] = cycleStatuses([c1], days)
    expect(s.counts).toEqual({ push: 3, legs: 3 })
    expect(s.completedOn).toBe('2026-11-27')
  })
  it('完成後下一個有紀錄的日子自動開新一輪，可連續推進', () => {
    const p = pendingCycles([c1], days, cats)
    expect(p.map((c) => c.start_date)).toEqual(['2026-11-28'])
    expect(pendingCycles([c1, { id: 'c2', ...p[0] }], days, cats)).toEqual([])
  })
  it('課表完成：必做都至少一組正式組；可同時完成多個課表；熱身組不算', () => {
    const a = ex({ id: 'a' }),
      b = ex({ id: 'b' }),
      c = ex({ id: 'c' })
    const items = [
      { routine_id: 'push', exercise_id: 'a', required: true },
      { routine_id: 'push', exercise_id: 'b', required: false },
      { routine_id: 'core', exercise_id: 'c', required: true },
      { routine_id: 'opt', exercise_id: 'b', required: false },
      { routine_id: 'opt', exercise_id: 'c', required: false },
    ]
    const logs = [
      log(a, 'd1', [[24, 12]]),
      log(c, 'd1', [[0, 20]]),
      log(b, 'd2', [[10, 10]]),
      log(a, 'd3', [[10, 10, false, 'both', 'warmup']]),
      log(c, 'd3', [[0, 20]]),
    ]
    const days = routineDays(logs, items)
    expect([...days.get('d1')!].sort()).toEqual(['core', 'opt', 'push'])
    expect([...days.get('d2')!]).toEqual(['opt'])
    expect([...days.get('d3')!].sort()).toEqual(['core', 'opt'])
  })
  it('不溯及既往：生效日之前只看固定下來的舊規則結果，之後由紀錄推算，兩者合併', () => {
    const a = ex({ id: 'a' }),
      c = ex({ id: 'c' })
    const items = [
      { routine_id: 'push', exercise_id: 'a', required: true },
      { routine_id: 'core', exercise_id: 'c', required: true },
    ]
    const logs = [log(a, '2026-12-01', [[24, 12]]), log(c, '2026-12-10', [[0, 20]])]
    const credits = [
      { date: '2026-12-01', routine_id: 'legs' },
      { date: '2026-12-10', routine_id: 'push' },
    ]
    const days = routineDays(logs, items, credits, '2026-12-09')
    expect([...days.get('2026-12-01')!]).toEqual(['legs'])
    expect([...days.get('2026-12-10')!].sort()).toEqual(['core', 'push'])
  })
  it('手動開的新一輪會截斷上一輪', () => {
    const s = cycleStatuses([c1, { id: 'c2', start_date: '2026-11-26', targets: { legs: 5 } }], days)
    expect(s[0]).toMatchObject({ end: '2026-11-25', counts: { push: 1 }, completedOn: null })
    expect(s[1].counts).toEqual({ legs: 3, push: 2 })
  })
})

describe('新增動作的起始計畫', () => {
  it('依計量與體重比例帶入', () => {
    expect(newExerciseFields({ measure: 'reps', bw_factor: 0, unilateral: false, weight: 20 })).toMatchObject({
      weight: 20,
      sets: 3,
      rep_lo: 9,
      rep_hi: 12,
    })
    expect(newExerciseFields({ measure: 'reps', bw_factor: 1, unilateral: false, weight: -60 })).toMatchObject({
      weight: -60,
      rep_lo: 5,
      rep_hi: 8,
    })
    expect(newExerciseFields({ measure: 'reps', bw_factor: 0.65, unilateral: false, weight: null })).toMatchObject({
      weight: 0,
      bw_factor: 0.65,
    })
    expect(newExerciseFields({ measure: 'seconds', bw_factor: 0, unilateral: true, weight: 0 })).toMatchObject({
      rep_lo: 45,
      rep_hi: 60,
      unilateral: true,
    })
    expect(newExerciseFields({ measure: 'cardio', bw_factor: 1, unilateral: true, weight: 5 })).toMatchObject({
      weight: null,
      bw_factor: 0,
      unilateral: false,
      rep_hi: null,
    })
  })
})

describe('計畫與實績分離', () => {
  it('舊計畫做滿不當成新重量的成果，熱身也不清除結果', () => {
    const e = ex()
    const h = [
      log(e, 'd1', [
        [24, 12],
        [24, 12],
        [24, 12],
      ]),
      log(e, 'd2', [[10, 5, false, 'both', 'warmup']]),
    ]
    expect(progressNote(e, h, opt)).toBe('已達標')
    expect(progressNote(ex({ next_weight: 26 }), h, opt)).toBe('新計畫尚未記錄')
    h[0].sets[2].failure = true
    expect(progressNote(e, h, opt)).toBe('末組力竭，維持')
    h[0].sets[1].reps = 9
    expect(progressNote(e, h, opt)).toBe('距上限差 3 下')
  })
  it('適應期依原銜接設定計算，第一組為舊重量也能正確預填', () => {
    const e = ex({ next_weight: 26 })
    const h = log(e, 'd1', [
      [24, 12],
      [26, 10],
      [26, 9],
    ])
    h.entry.plan!.bridge_set = true
    expect(achievement(e, h, { bridge_set: false })).toEqual({ got: 19, max: 24 })
    expect(prefill(e, [h], opt).map((x) => x.value)).toEqual([12, 10, 9])
  })
  it('單邊兩側組序不合不計完成，仍保留最近訓練日', () => {
    const e = ex({ unilateral: true, sets: 1 })
    const h = log(e, '2026-12-02', [
      [24, 12, false, 'left'],
      [24, 12, false, 'right'],
    ])
    h.sets[1].idx = 2
    expect(evaluate(e, [h], opt).kind).toBe('maintain')
    expect(workingSetCount(h.sets)).toBe(0)
    expect(lastTrained([h], () => e.category_id, h.date).get('c')).toBe(h.date)
    const a = ex({ ...e, next_weight: 26 })
    h.entry.plan = planOf(a)
    h.sets.forEach((s) => (s.kg = 26))
    expect(evaluate(a, [h], opt).kind).toBe('maintain')
    h.sets[1].idx = 1
    expect(evaluate(a, [h], opt).kind).toBe('adapted')
  })
  it('課表新增必做動作不抹去既有快照，完成後只做部分也開新一輪', () => {
    const h = log(ex(), '2026-12-01', [[24, 12]])
    h.entry.plan!.routines = [{ id: 'r', required: ['x'], optional: false }]
    const days = routineDays(
      [h, log(ex(), '2026-12-02', [[24, 9]])],
      ['x', 'y'].map((exercise_id) => ({ exercise_id, routine_id: 'r', required: true })),
    )
    expect(days.get(h.date)?.has('r')).toBe(true)
    expect(days.get('2026-12-02')?.size).toBe(0)
    expect(pendingCycles([{ id: 'c', start_date: h.date, targets: { r: 1 } }], days, [{ id: 'r', active: true, cycle_target: 2 }])).toEqual([
      { start_date: '2026-12-02', targets: { r: 2 } },
    ])
  })
  it('舊組的體重係數、分類、下限保留，單側資料不拿來估計雙側', () => {
    const e = ex({ rep_lo: 12 })
    const h = log(e, '2026-12-01', [[24, 10]])
    Object.assign(h.entry.plan!, { bw_factor: 0.5, category_id: 'old', rep_lo: 9 })
    expect(volume(e, h)).toBe(590)
    expect(records(e, [h]).heaviest?.kg).toBe(24)
    expect(
      weeklySets([h], () => e.category_id)
        .get('2026-11-30')
        ?.get('old'),
    ).toBe(1)
    expect(estimateValue(e, [h], 24, 26, 70)).toBeNull()
    const u = ex({ unilateral: true })
    expect(estimateValue(u, [log(u, 'd1', [[26, 10, false, 'left']])], 24, 26, 70)).toBeNull()
  })
})

describe('嚴格適應模式', () => {
  const e = ex({ next_weight: 26 })
  const full = log(e, 'd1', [
    [24, 12],
    [26, 8],
    [26, 10],
  ])
  it('少做、熱身或未知值都不累積也不中斷失敗', () => {
    for (const partial of [
      log(e, 'd2', [
        [24, 12],
        [26, 7],
      ]),
      log(e, 'd2', [
        [26, 12, false, 'both', 'warmup'],
        [26, 9],
      ]),
      log(e, 'd2', [
        [26, null],
        [26, 11],
      ]),
    ]) {
      expect(evaluate(e, [full, partial], opt).kind).toBe('maintain')
      expect(evaluate(e, [partial, full], opt).kind).toBe('maintain')
      expect(evaluate(e, [full, partial, full], opt).kind).toBe('revert')
    }
  })
  it('完整成功才中斷失敗，附加組不參與', () => {
    const success = log(e, 'd2', [
      [24, 10],
      [26, 9],
      [26, 10],
      [26, 6],
    ])
    expect(evaluate(e, [full, success], opt).kind).toBe('adapted')
    expect(evaluate(e, [full, success, full], opt).kind).toBe('maintain')
  })
  it('按當次銜接設定計算，關閉時全部組都要做滿', () => {
    const h = log(e, 'd1', [
      [26, 11],
      [26, 10],
    ])
    h.entry.plan!.bridge_set = false
    expect(progressNote(e, [h], opt)).toContain('2/3')
    expect(evaluate(e, [h], opt).kind).toBe('maintain')
    h.entry.plan!.bridge_set = true
    expect(evaluate(e, [h], { ...opt, bridge_set: false }).kind).toBe('adapted')
  })
  it('兩側都只做完一組不算兩組', () => {
    const u = ex({ unilateral: true, next_weight: 26 })
    expect(
      evaluate(
        u,
        [
          log(u, 'd1', [
            [26, 11, false, 'left'],
            [26, 11, false, 'right'],
          ]),
        ],
        opt,
      ).kind,
    ).toBe('maintain')
  })
})

describe('滾動訓練頻率', () => {
  it('窗口含首尾，單日多場和有氧去重，缺數值只保留出席', () => {
    const e = ex(),
      c = ex({ id: 'cardio', measure: 'cardio' }),
      map = new Map([
        [e.id, e],
        [c.id, c],
      ])
    const logs = [
      log(e, '2026-12-03', [[24, 12]]),
      log(e, '2026-12-04', [[24, 11]]),
      log(e, '2026-12-04', [[24, 10]]),
      log(c, '2026-12-04', [[null, null]]),
      log(e, '2026-12-10', [[20, 10, false, 'both', 'warmup']]),
      log(e, '2026-12-16', [[null, null]]),
      log(e, '2026-12-17', [[12, 12, false, 'left']]),
      log(e, '2026-12-18', [[24, 12]]),
    ]
    const { current, previous } = frequency(logs, map, '2026-12-17', 14)
    expect(current).toMatchObject({ days: 3, strength: 3, cardio: 1, sets: 2, placeholders: 1, from: '2026-12-04' })
    expect(previous).toMatchObject({ days: 1, sets: 1, to: '2026-12-03' })
    expect(current.byCategory.get('c')?.days.size).toBe(3)
    expect(frequency(logs, map, '2026-12-17', 7).current.days).toBe(2)
    expect(frequency(logs, map, '2026-12-17', 28).current.sets).toBe(3)
  })
  it('上月跨年按曆月比較，排除本月與更早的紀錄', () => {
    const e = ex()
    const logs = ['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01']
      .map((date) => log(e, date, [[24, 10]]))
    const { current, previous } = frequency(logs, new Map([[e.id, e]]), '2027-01-01', 'month')
    expect(current).toMatchObject({ from: '2026-12-01', to: '2026-12-31', span: 31, days: 2, sets: 2 })
    expect(previous).toMatchObject({ from: '2026-11-01', to: '2026-11-30', span: 30, days: 2, sets: 2 })
  })
  it.each([[2027, 28], [2028, 29]])('以 %i 年二月實際日數換算頻率', (year, span) => {
    const { current, previous } = frequency([], new Map(), `${year}-03-31`, 'month')
    expect(current).toMatchObject({ from: `${year}-02-01`, to: `${year}-02-${span}`, span })
    expect(previous.span).toBe(31)
  })
  it('輪長包含首尾日，未達標或手動中止的輪不納入平均', () => {
    const statuses = cycleStatuses(
      ['01', '04', '05'].map((d) => ({ id: d, start_date: '2026-12-' + d, targets: { r: 1 } })),
      new Map([['2026-12-03', new Set(['r'])]]),
    )
    expect(cycleLengths(statuses, '2026-12-09')).toEqual({ mean: 3, n: 1, elapsed: 5 })
  })
})
