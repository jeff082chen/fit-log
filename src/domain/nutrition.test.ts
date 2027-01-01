import { copyDraft, parseDraft, scaleDraft, prepareMeal, draftIssues, recentFoods, photoPrompt } from './foodDraft'
import instructions from '../../.claude/fit-log-instructions.txt?raw'
import foodSkill from '../../.claude/skills/fit-log-food/SKILL.md?raw'
import { describe, expect, it } from 'vitest'
import { analyzeBody, ageAt } from './body'
import { addDays, avgDays, foodDays, gapLabel, goalProgress, groupMeals, isComplete, macroPct, rollingKcal, type FoodLog } from './nutrition'

const F = (
  id: number,
  date: string,
  kcal: number,
  p: number | null,
  f: number | null,
  c: number | null,
  extra: Partial<FoodLog> = {},
): FoodLog => ({
  id,
  date,
  time: null,
  meal: null,
  item: `x${id}`,
  amount: null,
  kcal,
  protein_g: p,
  fat_g: f,
  sat_fat_g: null,
  carbs_g: c,
  sugar_g: null,
  fiber_g: null,
  sodium_mg: null,
  extra: {},
  source: '估算',
  note: null,
  ...extra,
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
      F(5, 'd', 0, 0, 0, 0, { meal: '飲料' }),
    ])
    expect(g.map((x) => x.label)).toEqual(['早餐', '飲料', '晚餐', '其他'])
    expect(g[0].items.map((x) => x.id)).toEqual([3, 2])
    expect(g[0].kcal).toBe(500)
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('目標：min／near／max 判斷與缺資料', () => {
    const [d] = foodDays([F(1, 'd', 1900, 120, 80, 150, { sugar_g: 30, sodium_mg: 2500 }), F(2, 'd', 100, 5, null, 10)])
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
    const d = foodDays(
      [F(1, '2026-12-02', 800, 40, 20, 100)],
      [
        { id: 1, date: '2026-12-02', meal: '晚餐', note: null },
        { id: 2, date: '2026-12-02', meal: '早餐', note: null },
        { id: 3, date: '2026-12-01', meal: null, note: '聚餐' },
      ],
    )
    expect(d.map((x) => [x.date, x.count, isComplete(x)])).toEqual([
      ['2026-12-01', 0, false],
      ['2026-12-02', 1, false],
    ])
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

describe('飲食資料品質', () => {
  it('補記指示帶入所選日期，公開指示與複製內容不含私人 UUID', () => {
    const prompt = photoPrompt('2026-12-11')
    expect(prompt).toContain('2026-12-11')
    expect(instructions).toContain('fit-log-food/SKILL.md')
    expect(prompt).not.toMatch(/execute_sql|INSERT|Supabase|user_id/)
    expect(prompt).toContain('逐項補齊')
    for (const source of [instructions, foodSkill, prompt]) {
      expect(source).not.toMatch(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i)
      if (source !== prompt) expect(source).toContain('入帳狀態待確認')
    }
    expect(prompt).toContain('只輸出一個 JSON 陣列')
    expect(prompt).not.toMatch(/直接入帳|回讀|回查|寫入前|入帳狀態待確認|extra\.|```|client_id/)
    for (const rule of ['不讀寫', '剩食', '標示', '官方', '估算', '50,000', '1–40', '確定沒有才填 0']) {
      expect(prompt).toContain(rule)
    }
  })
  it('飲食 skill 與網站手動匯入的範例一致且可匯入', () => {
    const example = (source: string) => source.split('\n').find((line) => line.startsWith('[{')) ?? ''
    const raw = example(foodSkill)
    expect(raw.length).toBeGreaterThan(0)
    expect(example(photoPrompt('2026-12-11'))).toBe(raw)
    const [f] = parseDraft('```json\n' + raw + '\n```')
    expect(draftIssues(f)).toEqual([])
    expect(f).toMatchObject({ fiber_g: 0, sodium_mg: null, extra: { portion_confidence: '中' } })
  })
  it('空陣列不產生餐點，提示補充資料', () => {
    expect(() => parseDraft('[]')).toThrow('沒有可新增的品項')
  })
  it('按營養素分開使用有效日，保留真正的零，漏記日全排除', () => {
    const days = foodDays(
      [F(1, 'd1', 520, 50, null, 40), F(2, 'd1', 100, null, 1, 10), F(3, 'd2', 200, 0, null, 20), F(4, 'd3', 250, 80, 12, 40)],
      [{ id: 1, date: 'd3', meal: null, note: null }],
    )
    expect(avgDays(days)).toMatchObject({
      n: 2,
      kcal: 410,
      known: { protein_g: 1, carbs_g: 2, fat_g: 0 },
      sum: { protein_g: 0, carbs_g: 35, fat_g: null },
    })
  })
  const row = {
    item: ' 豆漿 ',
    amount: '400 ml',
    source: '標示',
    kcal: 200,
    protein_g: 16,
    fat_g: 6,
    carbs_g: 18,
    confidence: '高',
    id: 7,
    user_id: 'skip',
  }
  it('草稿只接受白名單，保留未知值，不帶入帳號和主鍵', () => {
    const x = parseDraft('```json\n' + JSON.stringify([row]) + '\n```')[0]
    expect(x).toMatchObject({ item: '豆漿', fiber_g: null, extra: { portion_confidence: '高' } })
    expect(x).not.toHaveProperty('user_id')
    expect(x).not.toHaveProperty('id')
    expect(prepareMeal([x], 'd1', '早餐', null)[0].meal).toBe('早餐')
    expect(prepareMeal([x], 'd1', '飲料', null)[0].meal).toBe('飲料')
    expect(draftIssues(x)).toEqual([])
  })
  it('來源、數字與份量不合法時整批拒絕', () => {
    for (const bad of [{ source: 'AI' }, { kcal: null }, { protein_g: -1 }, { kcal: '200 kcal' }, { amount: '' }]) {
      expect(() => parseDraft(JSON.stringify([row, { ...row, ...bad }]))).toThrow()
    }
    expect(() => parseDraft('非 JSON')).toThrow()
  })
  it('調整份量不改原值，額外營養素同步換算；低信心與熱量異常提示', () => {
    const f = F(1, 'd1', 200, 12, 4, 10, { extra: { calcium_mg: 300, portion_confidence: '低' } })
    const v = scaleDraft(copyDraft(f), 0.5)
    expect(v).toMatchObject({ kcal: 100, protein_g: 6, fiber_g: null, extra: { calcium_mg: 150 } })
    expect(f.extra.calcium_mg).toBe(300)
    expect(draftIssues({ ...v, kcal: 500 })).toHaveLength(2)
    expect(() => scaleDraft(v, 0)).toThrow()
    expect(recentFoods([f, { ...f, date: 'd2' }])[0].date).toBe('d2')
  })
})
