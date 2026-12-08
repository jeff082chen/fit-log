import { describe, expect, it } from 'vitest'
import { ageAt, analyzeBody, bestSets, analyzeWorkouts, assignCycles, cycleInfo, effectiveSets, setsSummary, workoutMetrics } from './logic'
import { DEFAULT_SETTINGS, RESET, type DailyLog, type Workout } from './types'

const W = (id: number, date: string, exercise: string, side: Workout['side'], sets: Workout['sets'], category: Workout['category'] = '腿', bw: number | null = null): Workout => ({
  id, date, category, exercise, side, sets, body_weight: bw, note: null,
})

describe('訓練計算（與 Excel 版結果一致）', () => {
  it('kg 留空沿用前一組', () => {
    expect(effectiveSets([{ kg: 12, reps: 10 }, { kg: null, reps: 8 }, { kg: 10, reps: 9 }, { kg: null, reps: null }])).toEqual([
      { kg: 12, reps: 10 }, { kg: 12, reps: 8 }, { kg: 10, reps: 9 },
    ])
  })
  it('訓練量、1RM（Excel 測試：306、16）', () => {
    const m = workoutMetrics(W(1, '2026-11-27', '保加利亞分腿蹲', '左', [{ kg: 12, reps: 10 }, { kg: null, reps: 8 }, { kg: 10, reps: 9 }]), null)
    expect(m.volume).toBe(306)
    expect(m.e1rm).toBe(16)
    expect(m.maxKg).toBe(12)
  })
  it('引體用體重＋負數（Excel：56.7）', () => {
    const m = workoutMetrics(W(1, 'x', '輔助反握引體', '雙', [{ kg: -18, reps: 5 }, { kg: null, reps: 4 }], '引體'), 66.6)
    expect(m.e1rm).toBe(56.7)
    expect(m.maxKg).toBe(-18)
  })
  it('核心與自重用總次數', () => {
    expect(workoutMetrics(W(1, 'x', '捲腹', '雙', [{ kg: null, reps: 25 }, { kg: null, reps: 20 }], '核心'), null).indicator).toBe(45)
    expect(workoutMetrics(W(1, 'x', '伏地挺身', '雙', [{ kg: null, reps: 15 }], '推'), null).indicator).toBe(15)
  })
  it('與上次比分側別', () => {
    const rows = analyzeWorkouts([
      W(1, '2026-11-24', '保加利亞分腿蹲', '左', [{ kg: 10, reps: 10 }]),
      W(2, '2026-11-24', '保加利亞分腿蹲', '右', [{ kg: 10, reps: 10 }]),
      W(3, '2026-11-27', '保加利亞分腿蹲', '左', [{ kg: 12, reps: 10 }]),
    ], null)
    expect(rows.map((r) => r.delta)).toEqual([null, null, 2.7])
  })
  it('摘要', () => {
    expect(setsSummary([{ kg: 16, reps: 10 }, { kg: null, reps: 10 }, { kg: 14, reps: 8 }])).toBe('16kg × 10/10，14kg × 8')
  })
})

describe('Cycle（與 Excel 測試相同情境）', () => {
  const items: [string, string][] = [
    ['2026-11-24', RESET], ['2026-11-24', '腿'], ['2026-11-24', '輔助引體'], ['2026-11-25', '推'], ['2026-11-25', '核心'],
    ['2026-11-26', '背'], ['2026-11-27', '腿'], ['2026-11-27', '輔助引體'], ['2026-11-28', '拉'], ['2026-11-28', '背'],
    ['2026-11-28', '核心'], ['2026-11-29', 'HIIT'], ['2026-11-30', '輔助引體'], ['2026-12-12', '爬山'], ['2026-12-13', '腿'],
    ['2026-12-15', RESET], ['2026-12-15', '推'], ['2026-12-16', '推'],
  ]
  const logs: DailyLog[] = items.map(([date, item], i) => ({ id: i + 1, date, item, note: null }))
  const t = DEFAULT_SETTINGS.cycle_targets
  const rows = assignCycles(logs, t)
  it('自動與手動換輪', () => {
    expect(rows.map((r) => r.cycle)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3, 3, 3])
  })
  it('輪次統計', () => {
    const c1 = cycleInfo(rows, t, 1, '2026-12-16', false)
    expect([c1.start, c1.lastDate, c1.days, c1.trainingDays, c1.complete]).toEqual(['2026-11-24', '2026-12-12', 19, 8, true])
    const c3 = cycleInfo(rows, t, 3, '2026-12-16', true)
    expect(c3.trainingDays).toBe(2)
    expect(c3.notStarted).toEqual(['腿', '拉', '背', '核心', 'HIIT', '輔助引體', '爬山'])
    expect(c3.completion).toBeCloseTo(1 / 13)
  })
})

describe('身體組成', () => {
  it('年齡與 FFMI（Excel：18.15 / 18.64）', () => {
    expect(ageAt('2002-08-02', '2026-08-01')).toBe(23)
    expect(ageAt('2002-08-02', '2026-08-02')).toBe(24)
    const [r] = analyzeBody([{ id: 1, date: '2026-11-24', weight: 66.6, body_fat_pct: 19.3, smm: 30.2 }], 172, '2002-08-02')
    expect(r.ffmi).toBeCloseTo(18.167, 2)
    expect(r.nffmi).toBeCloseTo(18.655, 2)
    expect(r.age).toBe(24)
  })
})

describe('個人紀錄', () => {
  it('最重／最多次／最大容量', () => {
    const r = bestSets([
      W(1, '2026-11-20', '高腳杯深蹲', '雙', [{ kg: 18, reps: 15 }, { kg: null, reps: 12 }]),
      W(2, '2026-11-23', '高腳杯深蹲', '雙', [{ kg: 20, reps: 12 }, { kg: 22, reps: 8 }]),
    ], null)!
    expect([r.heaviest.kg, r.heaviest.reps, r.heaviest.date]).toEqual([22, 8, '2026-11-23'])
    expect([r.mostReps.kg, r.mostReps.reps]).toEqual([18, 15])
    expect([r.maxVolume!.kg, r.maxVolume!.reps, r.maxVolume!.volume]).toEqual([18, 15, 270])
  })
  it('引體輔助越少越重；自重動作沒有容量', () => {
    const r = bestSets([
      W(1, 'a', '輔助反握引體', '雙', [{ kg: -20, reps: 6 }], '引體'),
      W(2, 'b', '輔助反握引體', '雙', [{ kg: -15, reps: 4 }], '引體'),
    ], 66.6)!
    expect(r.heaviest.kg).toBe(-15)
    expect(r.mostReps.kg).toBe(-20)
    expect(bestSets([W(1, 'a', '伏地挺身', '雙', [{ kg: null, reps: 15 }], '推')], null)!.maxVolume).toBeNull()
  })
})

describe('單邊動作', () => {
  it('合併、摘要與左右差', async () => {
    const { sessionsOf, pairSummary, imbalance } = await import('./logic')
    const rows = analyzeWorkouts([
      W(1, '2026-11-24', '保加利亞分腿蹲', '左', [{ kg: 10, reps: 10 }, { kg: null, reps: 10 }, { kg: null, reps: 9 }]),
      W(2, '2026-11-24', '保加利亞分腿蹲', '右', [{ kg: 10, reps: 10 }, { kg: null, reps: 8 }, { kg: null, reps: 7 }]),
      W(3, '2026-11-27', '保加利亞分腿蹲', '左', [{ kg: 12, reps: 8 }]),
    ], null)
    const ss = sessionsOf(rows)
    expect(ss.length).toBe(2)
    expect(pairSummary(ss[0])).toBe('10kg × 左 10/10/9・右 10/8/7')
    expect(imbalance(ss[0])).toEqual({ weak: '右', pct: 14 })
    expect(imbalance(ss[1])).toBeNull()
    expect(pairSummary(ss[1])).toBe('左 12kg × 8')
  })
})

describe('體重依日期、自重動作', () => {
  it('取當天或之前最近一次體重，更早用最早一筆', async () => {
    const { bodyWeightLookup } = await import('./logic')
    const f = bodyWeightLookup([
      { id: 1, date: '2026-10-01', weight: 67.2, body_fat_pct: null, smm: null },
      { id: 2, date: '2026-11-24', weight: 66.6, body_fat_pct: null, smm: null },
      { id: 3, date: '2026-11-10', weight: null, body_fat_pct: null, smm: null },
    ])
    expect([f('2026-09-01'), f('2026-10-01'), f('2026-11-23'), f('2026-11-24'), f('2027-01-01')]).toEqual([67.2, 67.2, 67.2, 66.6, 66.6])
    expect(bodyWeightLookup([])('2026-01-01')).toBeNull()
  })
  it('引體用當天體重；有填體重以填的為準', async () => {
    const { bodyWeightLookup } = await import('./logic')
    const f = bodyWeightLookup([
      { id: 1, date: '2026-10-01', weight: 70, body_fat_pct: null, smm: null },
      { id: 2, date: '2026-11-24', weight: 60, body_fat_pct: null, smm: null },
    ])
    const rows = analyzeWorkouts([
      W(1, '2026-10-05', '輔助反握引體', '雙', [{ kg: -20, reps: 5 }], '引體'),
      W(2, '2026-11-25', '輔助反握引體', '雙', [{ kg: -20, reps: 5 }], '引體'),
      W(3, '2026-11-26', '輔助反握引體', '雙', [{ kg: -20, reps: 5 }], '引體', 65),
    ], f)
    expect(rows.map((r) => r.m.e1rm)).toEqual([58.3, 46.7, 52.5])
  })
  it('標記為自重動作的伏地挺身改用含體重 1RM，未標記維持總次數', () => {
    const w = [W(1, '2026-11-24', '伏地挺身', '雙', [{ kg: null, reps: 15 }, { kg: null, reps: 12 }], '推')]
    expect(analyzeWorkouts(w, 66.6)[0].m.indicator).toBe(27)
    expect(analyzeWorkouts(w, 66.6, ['伏地挺身'])[0].m.e1rm).toBe(99.9)
    expect(bestSets(w, 66.6, ['伏地挺身'])!.maxVolume!.volume).toBeCloseTo(999)
    expect(bestSets(w, 66.6)!.maxVolume).toBeNull()
  })
})

describe('改名', () => {
  it('動作改名與合併', async () => {
    const { renameExerciseInSettings } = await import('./logic')
    const s = { ...DEFAULT_SETTINGS, unilateral: ['保加利亞分腿蹲'], bodyweight: ['伏地挺身'] }
    const a = renameExerciseInSettings(s, '保加利亞分腿蹲', '分腿蹲')
    expect(a.exercises['腿']).toEqual(['高腳杯深蹲', '分腿蹲', '槓鈴硬舉', '槓鈴臀橋', '小腿提踵'])
    expect(a.unilateral).toEqual(['分腿蹲'])
    const b = renameExerciseInSettings(s, '高腳杯深蹲', '槓鈴硬舉')
    expect(b.exercises['腿']).toEqual(['槓鈴硬舉', '保加利亞分腿蹲', '槓鈴臀橋', '小腿提踵'])
  })
  it('Cycle 項目改名、合併與類別對應', async () => {
    const { renameItemInSettings, validateName } = await import('./logic')
    const a = renameItemInSettings(DEFAULT_SETTINGS, '輔助引體', '引體')
    expect(a.cycle_targets.find((t) => t.item === '引體')!.target).toBe(3)
    expect(a.category_items['引體']).toBe('引體')
    const b = renameItemInSettings(DEFAULT_SETTINGS, '背', '核心')
    expect(b.cycle_targets.map((t) => t.item)).toEqual(['腿', '推', '拉', '核心', 'HIIT', '輔助引體', '爬山'])
    expect(b.cycle_targets.find((t) => t.item === '核心')!.target).toBe(2)
    expect([validateName(''), validateName(RESET), validateName('_x'), validateName('ok')].map(Boolean)).toEqual([true, true, true, false])
  })
})

describe('表單 kg 推算', () => {
  it('改了上面的組，下面留空的組跟著改；都沒改用上次的值', async () => {
    const { cascadeKg } = await import('./logic')
    expect(cascadeKg([null, null, null], [20, 22, 24])).toEqual([20, 22, 24])
    expect(cascadeKg([22, null, null], [20, 20, 20])).toEqual([22, 22, 22])
    expect(cascadeKg([null, 25, null], [20, 22, 24])).toEqual([20, 25, 25])
    expect(cascadeKg([null, null, null, null], [20, 20])).toEqual([20, 20, 20, 20])
    expect(cascadeKg([null, null], [null, null])).toEqual([null, null])
  })
  it('沒有目標時不會自動換輪', () => {
    const logs = [{ id: 1, date: '2026-11-01', item: '腿', note: null }, { id: 2, date: '2026-11-02', item: '腿', note: null }]
    expect(assignCycles(logs, []).map((r) => r.cycle)).toEqual([1, 1])
    expect(assignCycles(logs, [{ item: '腿', target: 0 }]).map((r) => r.cycle)).toEqual([1, 1])
    expect(cycleInfo(assignCycles(logs, []), [], 1, '2026-11-02', true).complete).toBe(false)
  })
})

describe('個人紀錄的估算 1RM', () => {
  it('每一組換算 1RM；引體含體重；核心與無負重不顯示', () => {
    const r = bestSets([W(1, '2026-11-20', '高腳杯深蹲', '雙', [{ kg: 20, reps: 12 }, { kg: 24, reps: 6 }])], null)!
    expect(r.heaviest.e1rm).toBe(28.8) // 24 × (1 + 6/30)
    expect(r.mostReps.e1rm).toBe(28) // 20 × (1 + 12/30)
    const p = bestSets([W(1, 'a', '輔助反握引體', '雙', [{ kg: -18, reps: 5 }], '引體')], 66.6)!
    expect(p.heaviest.e1rm).toBe(56.7)
    expect(bestSets([W(1, 'a', '捲腹', '雙', [{ kg: null, reps: 25 }], '核心')], null)!.mostReps.e1rm).toBeNull()
    expect(bestSets([W(1, 'a', '伏地挺身', '雙', [{ kg: null, reps: 15 }], '推')], null)!.mostReps.e1rm).toBeNull()
  })
})

describe('漸進：轉換中與提升重量', () => {
  const T = (weight: number | null, sets = 3, reps = 10, since: string | null = null, cancelled: string | null = null) => ({ weight, sets, reps, since, cancelled })
  const R = (date: string, side: '雙' | '左' | '右', sets: [number | null, number, boolean?][]) => ({
    date, side, sets: sets.map(([kg, reps, failure]) => (failure ? { kg, reps, failure } : { kg, reps })),
  })
  it('每組目前重量、達目標次數、組數達標、最後一組沒力竭 → 轉換中', async () => {
    const { progressState } = await import('./logic')
    expect(progressState([R('11-01', '雙', [[20, 10], [null, 10], [null, 12]])], T(20), false)).toEqual({ active: true, transition: true, since: '11-01' })
    expect(progressState([R('11-01', '雙', [[20, 10], [null, 10], [null, 12, true]])], T(20), false).transition).toBe(false) // 力竭
    expect(progressState([R('11-01', '雙', [[20, 10], [null, 9], [null, 12]])], T(20), false).transition).toBe(false) // 次數不足
    expect(progressState([R('11-01', '雙', [[20, 10], [null, 10]])], T(20), false).transition).toBe(false) // 組數不足
    expect(progressState([R('11-01', '雙', [[20, 10], [null, 10], [18, 12]])], T(20), false).transition).toBe(false) // 重量不同
    expect(progressState([R('11-01', '雙', [[20.5, 10], [null, 10], [null, 10]])], T(20), false).transition).toBe(true) // 容許 0.5
    expect(progressState([R('11-01', '雙', [[20, 10], [null, 10], [null, 10]])], T(null), false).active).toBe(false)
  })
  it('起算日、取消日；轉換中遇到狀況不好的一天仍維持', async () => {
    const { progressState } = await import('./logic')
    const rows = [R('11-01', '雙', [[20, 10], [null, 10], [null, 10]]), R('11-04', '雙', [[16, 8], [null, 8], [null, 6]])]
    expect(progressState(rows, T(20), false).transition).toBe(true)
    expect(progressState(rows, T(20, 3, 10, '11-02'), false).transition).toBe(false)
    expect(progressState(rows, T(20, 3, 10, null, '11-01'), false).transition).toBe(false)
  })
  it('單邊兩側都要符合', async () => {
    const { progressState } = await import('./logic')
    const ok: [number | null, number][] = [[20, 10], [null, 10], [null, 10]]
    expect(progressState([R('a', '左', ok), R('a', '右', ok)], T(20), true).transition).toBe(true)
    expect(progressState([R('a', '左', ok), R('a', '右', [[20, 10], [null, 10], [null, 9]])], T(20), true).transition).toBe(false)
    expect(progressState([R('a', '左', ok)], T(20), true).transition).toBe(false)
  })
  it('提升重量：最後一組較重、達目標次數、沒力竭', async () => {
    const { upgradeWeight } = await import('./logic')
    const s = (...sets: [number | null, number, boolean?][]) => sets.map(([kg, reps, failure]) => (failure ? { kg, reps, failure } : { kg, reps }))
    expect(upgradeWeight([s([20, 10], [null, 10], [22, 10])], T(20))).toBe(22)
    expect(upgradeWeight([s([20, 10], [null, 10], [22, 10, true])], T(20))).toBeNull()
    expect(upgradeWeight([s([20, 10], [null, 10], [22, 9])], T(20))).toBeNull()
    expect(upgradeWeight([s([20, 10], [null, 10], [null, 10])], T(20))).toBeNull()
    expect(upgradeWeight([s([20, 10], [22, 10]), s([20, 10], [21, 10])], T(20))).toBe(21) // 單邊取較小
    expect(upgradeWeight([s([-20, 5], [-18, 5])], T(-20, 2, 5))).toBe(-18) // 輔助變少
  })
  it('改名時目標跟著搬；合併時保留原有目標', async () => {
    const { renameExerciseInSettings } = await import('./logic')
    const st = { ...DEFAULT_SETTINGS, targets: { 臥推: T(20), 上斜臥推: T(16) } }
    expect(renameExerciseInSettings(st, '臥推', '平板臥推').targets).toEqual({ 平板臥推: T(20), 上斜臥推: T(16) })
    expect(renameExerciseInSettings(st, '臥推', '上斜臥推').targets).toEqual({ 上斜臥推: T(16) })
  })
})

describe('Cycle 目標版本（快照）', () => {
  const T = (push: number, pull: number) => [{ item: '推', target: push }, { item: '拉', target: pull }]
  const logs = (items: [string, string][]) => items.map(([date, item], i) => ({ id: i + 1, date, item, note: null }))
  // 三輪「推 1、拉 1」，第 4 輪進行中
  const base = logs([
    ['2026-11-01', '推'], ['2026-11-02', '拉'],
    ['2026-11-03', '推'], ['2026-11-04', '拉'],
    ['2026-11-05', '推'], ['2026-11-06', '拉'],
    ['2026-11-07', '推'],
  ])
  it('修改目標（下一輪起）不會改寫已開始的輪次', async () => {
    const { assignCyclesV, nextVersions } = await import('./logic')
    const s = { cycle_targets: T(1, 1), cycle_versions: [] }
    const before = assignCyclesV(base, nextVersions(s, [], T(1, 1), 'next')).rows.map((r) => r.cycle)
    expect(before).toEqual([1, 1, 2, 2, 3, 3, 4])
    const v = nextVersions(s, base, T(2, 1), 'next')
    expect(v).toHaveLength(2)
    expect(v[1].from).toEqual({ date: '2026-11-07', seq: 0 })
    // 目前第 4 輪仍用舊目標：再記一次拉 → 第 4 輪完成；之後新的一輪用新目標
    const more = [...base, ...logs([['2026-11-08', '拉'], ['2026-11-09', '推'], ['2026-11-10', '拉'], ['2026-11-11', '推']]).map((l, i) => ({ ...l, id: 100 + i }))]
    const a = assignCyclesV(more, v)
    expect(a.rows.map((r) => r.cycle)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5])
    expect(a.targetsOf(4)).toEqual(T(1, 1))
    expect(a.targetsOf(5)).toEqual(T(2, 1))
    // 若直接用新目標重算全部歷史，結果會不同（這就是要避免的情況）
    expect(assignCyclesV(more, [{ from: null, inclusive: false, targets: T(2, 1) }]).rows.map((r) => r.cycle)).not.toEqual(a.rows.map((r) => r.cycle))
  })
  it('從這一輪起套用', async () => {
    const { assignCyclesV, nextVersions } = await import('./logic')
    const v = nextVersions({ cycle_targets: T(1, 1), cycle_versions: [] }, base, T(2, 1), 'current')
    const a = assignCyclesV([...base, { id: 50, date: '2026-11-08', item: '拉', note: null }], v)
    expect(a.rows.map((r) => r.cycle)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]) // 第 4 輪需推 2，尚未完成
    expect(a.targetsOf(3)).toEqual(T(1, 1))
    expect(a.targetsOf(4)).toEqual(T(2, 1))
  })
  it('補記過去日期仍用當時的目標；同一天以順序區分', async () => {
    const { assignCyclesV, nextVersions } = await import('./logic')
    const v = nextVersions({ cycle_targets: T(1, 1), cycle_versions: [] }, base, T(2, 1), 'next')
    const back = [...base, { id: 99, date: '2026-11-02', item: '推', note: null }] // 補記到第 1 輪
    const a = assignCyclesV(back, v)
    expect(a.targetsOf(1)).toEqual(T(1, 1))
    expect(a.rows.find((r) => r.id === 99)!.key).toEqual({ date: '2026-11-02', seq: 1 })
  })
  it('目標沒變時不新增版本；沒有紀錄時從頭適用；改名同步所有版本', async () => {
    const { nextVersions, renameItemInSettings } = await import('./logic')
    const s1 = { cycle_targets: T(1, 1), cycle_versions: [{ from: null, inclusive: false, targets: T(1, 1) }] }
    expect(nextVersions(s1, base, [...T(1, 1)].reverse(), 'next')).toBe(s1.cycle_versions)
    expect(nextVersions({ cycle_targets: T(1, 1), cycle_versions: [] }, [], T(3, 3), 'next')).toEqual([{ from: null, inclusive: false, targets: T(3, 3) }])
    const s2 = { ...DEFAULT_SETTINGS, cycle_targets: T(2, 1), cycle_versions: [{ from: null, inclusive: false, targets: T(1, 1) }, { from: { date: '2026-11-07', seq: 0 }, inclusive: false, targets: T(2, 1) }] }
    const r = renameItemInSettings(s2, '推', '胸')
    expect(r.cycle_versions.map((v) => v.targets.map((t) => t.item))).toEqual([['胸', '拉'], ['胸', '拉']])
  })
})

describe('飲食', () => {
  const F = (id: number, date: string, kcal: number, p: number | null, f: number | null, c: number | null, extra: Partial<import('./types').FoodLog> = {}): import('./types').FoodLog => ({
    id, date, time: null, meal: null, item: `x${id}`, amount: null, kcal,
    protein_g: p, fat_g: f, sat_fat_g: null, carbs_g: c, sugar_g: null, fiber_g: null, sodium_mg: null,
    extra: {}, source: '估算', note: null, ...extra,
  })
  it('依日期加總；缺資料計數；占比', async () => {
    const { foodDays, macroPct } = await import('./logic')
    const d = foodDays([F(1, '2026-12-02', 500, 30, 20, 50), F(2, '2026-12-01', 300, 10, null, 40), F(3, '2026-12-02', 200, 10, 0, 40)])
    expect(d.map((x) => x.date)).toEqual(['2026-12-01', '2026-12-02'])
    expect(d[1]).toMatchObject({ count: 2, kcal: 700 })
    expect(d[1].sum.protein_g).toBe(40)
    expect(d[0].unknown.fat_g).toBe(1)
    expect(macroPct(d[0])).toBeNull() // 脂肪缺資料 → 不算占比
    const p = macroPct(d[1])!
    expect(p.p + p.f + p.c).toBeCloseTo(1)
    expect(p.f).toBeCloseTo(180 / (160 + 180 + 360))
  })
  it('平均只算有紀錄的日子；7 日移動平均跨過沒紀錄的日子', async () => {
    const { foodDays, avgDays, rollingKcal } = await import('./logic')
    const d = foodDays([F(1, '2026-12-01', 2000, 100, 60, 200), F(2, '2026-12-05', 1000, 50, 30, 100), F(3, '2026-12-09', 3000, 150, 90, 300)])
    expect(avgDays(d)!.kcal).toBe(2000)
    expect(avgDays([])).toBeNull()
    expect(rollingKcal(d).map((x) => x.y)).toEqual([2000, 1500, 2000]) // 12/09：12/03~12/09 內只有 12/05、12/09
  })
  it('餐別分組與排序；日期加減', async () => {
    const { groupMeals, addDays } = await import('./logic')
    const g = groupMeals([
      F(1, 'd', 100, 1, 1, 1, { meal: '晚餐', time: '19:00' }),
      F(2, 'd', 200, 1, 1, 1, { meal: '早餐' }),
      F(3, 'd', 300, 1, 1, 1, { meal: '早餐', time: '08:00' }),
      F(4, 'd', 50, 1, 1, 1),
    ])
    expect(g.map((x) => x.label)).toEqual(['早餐', '晚餐', '其他'])
    expect(g[0].items.map((x) => x.id)).toEqual([3, 2])
    expect(g[0].kcal).toBe(500)
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('飲食目標進度', () => {
  it('min／near／max 判斷與缺資料', async () => {
    const { foodDays, goalProgress } = await import('./logic')
    const base = { time: null, meal: null, amount: null, sat_fat_g: null, fiber_g: null, extra: {}, source: null, note: null }
    const [d] = foodDays([
      { ...base, id: 1, date: 'd', item: 'a', kcal: 1900, protein_g: 120, fat_g: 80, carbs_g: 150, sugar_g: 30, sodium_mg: 2500 },
      { ...base, id: 2, date: 'd', item: 'b', kcal: 100, protein_g: 5, fat_g: null, carbs_g: 10, sugar_g: null, sodium_mg: null },
    ])
    const g = goalProgress(d, { kcal: 2200, protein_g: 120, fat_g: 60, carbs_g: 0, fiber_g: 25, sugar_g: 25, sodium_mg: 2300 })
    const by = Object.fromEntries(g.map((x) => [x.key, x]))
    expect(g.map((x) => x.key)).toEqual(['kcal', 'protein_g', 'fat_g', 'fiber_g', 'sugar_g', 'sodium_mg']) // carbs 0＝未設定
    expect(by.kcal).toMatchObject({ value: 2000, status: 'ok', partial: false }) // 2000 ≥ 2200×0.9
    expect(by.protein_g).toMatchObject({ value: 125, status: 'ok' })
    expect(by.fat_g).toMatchObject({ value: 80, status: 'over', partial: true })
    expect(by.fiber_g).toMatchObject({ value: null, status: 'unknown', partial: false })
    expect(by.sugar_g).toMatchObject({ value: 30, status: 'over', partial: true })
    expect(by.sodium_mg).toMatchObject({ value: 2500, status: 'over' })
  })
})

describe('未紀錄餐次', () => {
  const base = { time: null, meal: null, amount: null, sat_fat_g: null, sugar_g: null, fiber_g: null, sodium_mg: null, extra: {}, source: null, note: null }
  it('有未紀錄餐次的日子標為不完整；只有未紀錄餐次的日子也列出', async () => {
    const { foodDays, isComplete, gapLabel } = await import('./logic')
    const d = foodDays(
      [{ ...base, id: 1, date: '2026-12-02', item: 'a', kcal: 800, protein_g: 40, fat_g: 20, carbs_g: 100 }],
      [{ id: 1, date: '2026-12-02', meal: '晚餐', note: null }, { id: 2, date: '2026-12-02', meal: '早餐', note: null }, { id: 3, date: '2026-12-01', meal: null, note: '聚餐' }],
    )
    expect(d.map((x) => [x.date, x.count, isComplete(x)])).toEqual([['2026-12-01', 0, false], ['2026-12-02', 1, false]])
    expect(d[1].gaps).toEqual(['早餐', '晚餐'])
    expect(gapLabel(null)).toBe('某一餐')
  })
  it('不完整的日子：只有下限，目標只判斷確定的結果', async () => {
    const { foodDays, goalProgress } = await import('./logic')
    const [d] = foodDays([{ ...base, id: 1, date: 'd', item: 'a', kcal: 1500, protein_g: 130, fat_g: 20, carbs_g: 300 }], [{ id: 1, date: 'd', meal: '晚餐', note: null }])
    const by = Object.fromEntries(goalProgress(d, { kcal: 2200, protein_g: 120, fat_g: 60, carbs_g: 250 }).map((x) => [x.key, x]))
    expect(by.kcal).toMatchObject({ status: 'unknown', partial: true }) // 1500 < 2200，但晚餐沒記，無法判斷
    expect(by.protein_g).toMatchObject({ status: 'ok', partial: true }) // 已知就已達成
    expect(by.fat_g.status).toBe('unknown')
    expect(by.carbs_g.status).toBe('over') // 已知就超過 110%
  })
})
