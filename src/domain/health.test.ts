import { describe, it, expect } from 'vitest'
import { FitEncoder } from 'fit-file-parser/encoder'
import { ZipWriter, Uint8ArrayReader, Uint8ArrayWriter, TextReader } from '@zip.js/zip.js'
import { fromJson, fromFit, combine, parseFiles } from './garminImport'
import {
  type Day,
  healthWindow,
  gapsFor,
  mean,
  reading,
  display,
  windowDates,
  taipei,
  pairEnergy,
  validateReadback,
} from './health'
import type { FoodLog, FoodGap } from './nutrition'

const date = '2026-12-17',
  today = '2026-12-19'
const partial: Day = { date, duration_ms: 10000, day_ok: false, updated_at: '', steps: 33, sleep_s: 14400, hrv_ms: 61 }
const full: Day = { ...partial, duration_ms: 86400000, day_ok: true, total_kcal: 2050, steps: 1000 }
const uds = {
  calendarDate: date,
  durationInMilliseconds: 86400000,
  totalSteps: 0,
  activeKilocalories: 0,
  totalKilocalories: 2000,
  allDayStress: { aggregatorList: [{ type: 'TOTAL', averageStressLevel: 26 }] },
  userProfilePK: 123456,
  deviceId: 'PRIVATE',
}
const sleep = {
  calendarDate: date,
  remSleepSeconds: 4200,
  deepSleepSeconds: 5400,
  lightSleepSeconds: 10800,
  awakeSleepSeconds: 1800,
  sleepScores: { overallScore: 79 },
}
function fit(type = 28) {
  const writer = new FitEncoder()
  const stamp = { number: 253, baseType: 134, size: 4, value: FitEncoder.toFitTimestamp(new Date('2026-12-16T22:30:00Z')) }
  writer.writeMessage(0, [{ number: 0, baseType: 0, size: 1, value: type }])
  writer.writeMessage(370, [
    stamp,
    { number: 0, baseType: 132, size: 2, value: 128 * 62 },
    { number: 1, baseType: 132, size: 2, value: 128 * 65 },
  ])
  writer.writeMessage(211, [stamp, { number: 1, baseType: 2, size: 1, value: 49 }])
  return writer.close()
}
async function archive(contents: [string, string | Uint8Array][]) {
  const z = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  for (const [name, v] of contents) await z.add(name, typeof v === 'string' ? new TextReader(v) : new Uint8ArrayReader(v))
  return new File([new Uint8Array(await z.close())], 'export.zip')
}

describe('健康統計', () => {
  it('台北跨日，跨年日期連續', () => {
    expect(taipei(new Date('2026-12-31T16:00:00Z'))).toBe('2027-01-01')
    expect(windowDates('2027-01-01', 2)).toEqual(['2026-12-31', '2027-01-01'])
  })
  it('日間指標與睡眠 HRV 有獨立分母', () => {
    expect(reading(partial, 'steps')).toBeUndefined()
    expect(reading(partial, 'sleep_s')).toBe(14400)
    expect(reading(partial, 'hrv_ms')).toBe(61)
    expect(mean([undefined, 0, 6])).toEqual({ n: 2, avg: 3 })
    expect(mean([]).avg).toBeUndefined()
    expect(display('sleep_s', 3599)).toBe('1 時 00 分')
  })
  it('飲食按日彙總，不重算活動消耗，排除漏記或不完整摘要', () => {
    const foods = [
      { date, kcal: 1200 },
      { date, kcal: 750 },
    ] as FoodLog[]
    expect(pairEnergy([full], foods, [])).toMatchObject({ burn: 2050, intake: 1950 })
    expect(pairEnergy([partial], foods, []).pairs).toHaveLength(0)
    expect(pairEnergy([full], foods, [{ date, meal: '早餐' }] as FoodGap[]).pairs).toHaveLength(0)
  })
  it('已存在不更新，長摘要可更新部分日間資料', () => {
    expect(gapsFor(full, partial).changed).toEqual(['steps', 'total_kcal'])
    expect(gapsFor(partial, full).changed).toEqual([])
    expect(gapsFor({ ...full, steps: 5 }, full).changed).toEqual([])
    expect(gapsFor({ date, resting_hr: 55 }, full).changed).toEqual([])
    expect(gapsFor({ date, hrv_ms: 60 }, undefined).changed).toEqual(['hrv_ms'])
    expect(validateReadback([full], [partial], [full])).toBe(true)
    expect(validateReadback([full], [partial], [partial])).toBe(false)
  })
})
describe('Garmin 匯入', () => {
  it('每日摘要投影白名單欄位，保留真正的零', () => {
    expect(fromJson(uds)).toEqual({
      date,
      duration_ms: 86400000,
      steps: 0,
      active_kcal: 0,
      total_kcal: 2000,
      stress_avg: 26,
    })
  })
  it('相容舊版日期、能量及呼吸欄位', () => {
    expect(
      fromJson({
        ...uds,
        calendarDate: { date: 'Dec 17, 2026 12:00:00 AM' },
        bodyBattery: { bodyBatteryStatList: [{ bodyBatteryStatType: 'LOWEST', statsValue: 10 }] },
        respiration: { avgWakingRespirationValue: 13 },
      }),
    ).toMatchObject({ date, bb_low: 10, resp_avg: 13 })
  })
  it('只用主睡眠階段，不計清醒及小睡，不補空值', () => {
    expect(fromJson(sleep)).toMatchObject({ sleep_s: 20400, sleep_score: 79 })
    expect(fromJson({ ...sleep, isNap: true })).toBeUndefined()
    expect(fromJson({ ...sleep, sleepWindowConfirmed: false })).toBeUndefined()
    expect(fromJson({ ...sleep, lightSleepSeconds: null })?.sleep_s).toBeUndefined()
    expect(fromJson({ calendarDate: date, weeklyAvg: 71 })?.hrv_ms).toBeUndefined()
  })
  it('篩掉無效日期、錯誤值和無日期空列', () => {
    expect(fromJson({ ...uds, calendarDate: '2026-02-30' })).toBeUndefined()
    expect(fromJson({ calendarDate: date, averageStressLevel: -1 })).toBeUndefined()
    expect(fromJson({ retro: false })).toBeUndefined()
    expect(fromJson({ ...uds, includesWellnessData: false })).toBeUndefined()
    expect(fromJson({ calendarDate: date, totalSteps: 100 })?.duration_ms).toBeUndefined()
  })
  it('跨來源按日期合併，忽略執行中日期與衝突', () => {
    const rows = [
      { date, steps: 220 },
      { date, hrv_ms: 80 },
      { date: today, steps: 4 },
    ]
    expect(combine(rows, today)).toMatchObject({ rows: [{ date, steps: 220, hrv_ms: 80 }], outside: 1 })
    expect(combine([...rows, { date, steps: 30 }], today)).toMatchObject({ rows: [], conflict: [date] })
  })
  it('二進位 FIT 讀取 Garmin HRV 比例與台北日期，排除活動並驗 CRC', () => {
    expect(combine(fromFit(fit()), today).rows).toEqual([{ date, hrv_ms: 65, hrv_7d_ms: 62, resting_hr: 49 }])
    expect(fromFit(fit(4))).toEqual([])
    const corrupt = fit()
    corrupt[corrupt.length - 1] ^= 1
    expect(() => fromFit(corrupt)).toThrow()
  })
  it('單日 ZIP 僅用可驗證的 FIT 欄位', async () => {
    const file = await archive([
      ['wellness.fit', fit()],
      ['a.fit', fit(4)],
    ])
    const parsed = await parseFiles([file], today)
    expect(parsed.rows[0].hrv_ms).toBe(65)
    expect(parsed.fit).toBe(2)
  })
  it('只開指定帳號 ZIP 路徑，排除私人檔案，即使包含格式正確的紀錄', async () => {
    const file = await archive([
      ['DI_CONNECT/DI-Connect-Aggregator/UDSFile_2026.json', JSON.stringify([uds])],
      ['DI_CONNECT/DI-Connect-Wellness/2026_sleepData.json', JSON.stringify([sleep])],
      ['DI_CONNECT/personal.json', JSON.stringify([{ calendarDate: date, totalSteps: 500 }])],
      ['DI_CONNECT/activities/x.fit', fit()],
    ])
    const result = await parseFiles([file], today)
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({ date, steps: 0, sleep_s: 20400 })
    expect(result.fit).toBe(0)
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it('帳號混用、格式不符、檔案損壞皆不寫入', async () => {
    const mixed = new File([JSON.stringify([uds, { ...uds, userProfilePK: 987654 }])], 'uds.json')
    await expect(parseFiles([mixed], today)).rejects.toThrow(/多個/)
    await expect(parseFiles([new File(['foo'], 'run.csv')], today)).rejects.toThrow(/CSV/)
    expect(await parseFiles([new File(['!'], 'bad.json')], today)).toMatchObject({ rows: [], failed: 1 })
  })
})

it('健康頁補匯涵蓋 Fit Log 最早的十月紀錄', () => {
  const rows = [
    { date: '2026-10-01', steps: 80 },
    { date: '2026-11-30', steps: 90 },
  ]
  expect(combine(rows, today).rows).toEqual([...rows].reverse())
})

describe('健康頁統計區間', () => {
  const anchor = { ...full, date: '2026-12-16' }
  it.each([7, 14, 30])('最近 %i 天跳過尾端部分摘要和缺日，保留區間內缺日', (n) => {
    const days = [partial, anchor, { ...full, date: today }]
    const current = healthWindow(days, today, n)
    expect(current.coverage).toEqual(windowDates('2026-12-18', n))
    expect(healthWindow(days, today, n, n).coverageEnd).toBe(windowDates(today, n + 2)[0])
    expect(current.end).toBe(anchor.date)
    expect(current.dates).toHaveLength(n)
    expect(current.dates.at(-1)).toBe(anchor.date)
    expect(healthWindow(days, today, n, n).end).toBe(windowDates(anchor.date, n + 1)[0])
  })
  it('補齊時自動前移，只有部分資料時沒有可用終點', () => {
    expect(healthWindow([partial], today, 7).latest).toBeUndefined()
    expect(healthWindow([anchor, full], today, 7).end).toBe(full.date)
    expect(healthWindow([{ ...full, date: '2026-12-18' }], today, 7).end).toBe('2026-12-18')
  })
})
