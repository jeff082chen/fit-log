import { describe, expect, it } from 'vitest'
import { analyzeBody, ageAt } from './body'
import { addDays, avgDays, foodDays, gapLabel, goalProgress, groupMeals, isComplete, macroPct, rollingKcal, type FoodLog } from './nutrition'

const F = (id: number, date: string, kcal: number, p: number | null, f: number | null, c: number | null, extra: Partial<FoodLog> = {}): FoodLog => ({
  id, date, time: null, meal: null, item: `x${id}`, amount: null, kcal,
  protein_g: p, fat_g: f, sat_fat_g: null, carbs_g: c, sugar_g: null, fiber_g: null, sodium_mg: null,
  extra: {}, source: '估算', note: null, ...extra,
})

describe('身體組成', () => {
  it('年齡與 FFMI', () => {
    expect(ageAt('2002-08-02', '2026-08-01')).toBe(23)
    expect(ageAt('2002-08-02', '2026-08-02')).toBe(24)
    const [r] = analyzeBody([{ id: '1', date: '2026-11-24', weight: 66.6, body_fat_pct: 19.3, smm: 30.2 }], 172, '2002-08-02')
    expect(r.ffmi).toBeCloseTo(18.167, 2)
    expect(r.nffmi).toBeCloseTo(18.655, 2)
    expect(r.age).toBe(24)
    const [n] = analyzeBody([{ id: '1', date: 'd', weight: 66, body_fat_pct: 20, smm: null }], null, null)
    expect(n).toMatchObject({ age: null, ffmi: null })
    expect(n.ffm).toBeCloseTo(52.8)
  })
})

describe('飲食', () => {
  it('依日期加總；缺資料計數；占比', () => {
    const d = foodDays([F(1, '2026-12-02', 500, 30, 20, 50), F(2, '2026-12-01', 300, 10, null, 40), F(3, '2026-12-02', 200, 10, 0, 40)])
    expect(d.map((x) => x.date)).toEqual(['2026-12-01', '2026-12-02'])
    expect(d[1]).toMatchObject({ count: 2, kcal: 700 })
    expect(d[1].sum.protein_g).toBe(40)
    expect(d[0].unknown.fat_g).toBe(1)
    expect(macroPct(d[0])).toBeNull()
    const p = macroPct(d[1])!
    expect(p.p + p.f + p.c).toBeCloseTo(1)
    expect(p.f).toBeCloseTo(180 / (160 + 180 + 360))
  })
  it('平均只算有紀錄的日子；7 日移動平均跨過沒紀錄的日子', () => {
    const d = foodDays([F(1, '2026-12-01', 2000, 100, 60, 200), F(2, '2026-12-05', 1000, 50, 30, 100), F(3, '2026-12-09', 3000, 150, 90, 300)])
    expect(avgDays(d)!.kcal).toBe(2000)
    expect(avgDays([])).toBeNull()
    expect(rollingKcal(d).map((x) => x.y)).toEqual([2000, 1500, 2000])
  })
  it('餐別分組與排序；日期加減', () => {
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
  it('目標：min／near／max 判斷與缺資料', () => {
    const [d] = foodDays([
      F(1, 'd', 1900, 120, 80, 150, { sugar_g: 30, sodium_mg: 2500 }),
      F(2, 'd', 100, 5, null, 10),
    ])
    const g = goalProgress(d, { kcal: 2200, protein_g: 120, fat_g: 60, carbs_g: 0, fiber_g: 25, sugar_g: 25, sodium_mg: 2300 })
    const by = Object.fromEntries(g.map((x) => [x.key, x]))
    expect(g.map((x) => x.key)).toEqual(['kcal', 'protein_g', 'fat_g', 'fiber_g', 'sugar_g', 'sodium_mg'])
    expect(by.kcal).toMatchObject({ value: 2000, status: 'ok', partial: false })
    expect(by.protein_g).toMatchObject({ value: 125, status: 'ok' })
    expect(by.fat_g).toMatchObject({ value: 80, status: 'over', partial: true })
    expect(by.fiber_g).toMatchObject({ value: null, status: 'unknown', partial: false })
    expect(by.sugar_g).toMatchObject({ value: 30, status: 'over', partial: true })
    expect(by.sodium_mg).toMatchObject({ value: 2500, status: 'over' })
  })
  it('未紀錄餐次：日子標為不完整；目標只判斷確定的結果', () => {
    const d = foodDays([F(1, '2026-12-02', 800, 40, 20, 100)], [
      { id: 1, date: '2026-12-02', meal: '晚餐', note: null }, { id: 2, date: '2026-12-02', meal: '早餐', note: null }, { id: 3, date: '2026-12-01', meal: null, note: '聚餐' },
    ])
    expect(d.map((x) => [x.date, x.count, isComplete(x)])).toEqual([['2026-12-01', 0, false], ['2026-12-02', 1, false]])
    expect(d[1].gaps).toEqual(['早餐', '晚餐'])
    expect(gapLabel(null)).toBe('某一餐')
    const [e] = foodDays([F(1, 'd', 1500, 130, 20, 300)], [{ id: 1, date: 'd', meal: '晚餐', note: null }])
    const by = Object.fromEntries(goalProgress(e, { kcal: 2200, protein_g: 120, fat_g: 60, carbs_g: 250 }).map((x) => [x.key, x]))
    expect(by.kcal).toMatchObject({ status: 'unknown', partial: true })
    expect(by.protein_g).toMatchObject({ status: 'ok', partial: true })
    expect(by.fat_g.status).toBe('unknown')
    expect(by.carbs_g.status).toBe('over')
  })
})
