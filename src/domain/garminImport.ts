import { BlobReader, ZipReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { readFitMessages, readFitUnsignedField, fitTimestampToUnixMilliseconds } from 'fit-file-parser/raw'
import { type Reading, type Metric, dayMetrics, keys, taipei } from './health'
import { addDays } from './nutrition'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const time = (s: unknown) => {
  if (typeof s === 'number' && s > 1e12) return s
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d[T ]/.test(s)) return NaN
  return Date.parse(s.replace(' ', 'T').replace(/(\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/, '$1Z'))
}
const day = (ms: number) => (Number.isFinite(ms) ? taipei(new Date(ms)) : '')
const span = (a: unknown, b: unknown) => num(time(b) - time(a))
const limits: Record<Metric | 'duration_ms', [number, number]> = {
  duration_ms: [1, 93600000],
  steps: [0, 500000],
  distance_m: [0, 2000000],
  moderate_min: [0, 1500],
  vigorous_min: [0, 1500],
  active_kcal: [0, 50000],
  total_kcal: [1, 50000],
  resting_hr: [1, 300],
  max_hr: [1, 300],
  stress_avg: [0, 100],
  bb_low: [0, 100],
  bb_high: [0, 100],
  resp_avg: [1, 150],
  sleep_s: [1, 90000],
  deep_s: [0, 90000],
  rem_s: [0, 90000],
  awake_s: [0, 90000],
  sleep_score: [0, 100],
  hrv_ms: [1, 1000],
  hrv_7d_ms: [1, 1000],
}
function clean(date: string, fields: Obj): Reading | undefined {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || addDays(date, 0) !== date) return
  const row: Reading = { date }
  for (const k of [...keys, 'duration_ms'] as const) {
    const n = num(fields[k])
    if (n == null || n < limits[k][0] || n > limits[k][1]) continue
    if (
      !Number.isInteger(n) &&
      !['distance_m', 'active_kcal', 'total_kcal', 'stress_avg', 'resp_avg', 'hrv_ms', 'hrv_7d_ms'].includes(k)
    )
      continue
    row[k] = n
  }
  if (!keys.some((k) => k in dayMetrics && row[k] != null)) delete row.duration_ms
  if (
    !keys.some((k) => row[k] != null) ||
    (row.active_kcal ?? 0) > (row.total_kcal ?? Infinity) ||
    (row.bb_low ?? 0) > (row.bb_high ?? 100)
  )
    return
  if (row.sleep_s != null && (row.deep_s ?? 0) + (row.rem_s ?? 0) > row.sleep_s) return
  return row
}

// Account export: UDS, sleepData, HRV summaries. Never project profile, activity or GPS fields.
export function fromJson(v: unknown): Reading | undefined {
  const x = obj(v),
    scores = obj(x.sleepScores),
    battery = obj(x.bodyBatteryChargedValueAndDrainedValue)
  const c = obj(x.wellnessChronology),
    steps = obj(obj(x.movement).steps),
    calories = obj(x.calories),
    hr = obj(x.heartRate)
  const bb = obj(x.bodyBattery),
    intensity = obj(x.intensityMinutes)
  let date = typeof x.calendarDate === 'string' ? x.calendarDate : ''
  // Some older UDSFile versions wrap a local calendar day in {date: "Mar 15, 2022 12:00:00 AM"}.
  const legacy = obj(x.calendarDate).date
  if (!date && typeof legacy === 'string') {
    const match = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})(?: |$)/.exec(legacy)
    if (match) {
      const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(match[1]) + 1
      date = match[3] + '-' + String(month).padStart(2, '0') + '-' + match[2].padStart(2, '0')
    }
  }
  if (!date || x.isNap === true || x.nap === true || x.sleepWindowConfirmed === false || x.includesWellnessData === false)
    return
  const stages = [x.deepSleepSeconds, x.lightSleepSeconds, x.remSleepSeconds].map(num)
  const sleep = num(x.sleepTimeSeconds) ?? (stages.every((n) => n != null) ? stages.reduce((a, b) => a + b, 0) : undefined)
  const duration =
    num(c.totalDurationInMillis) ??
    num(x.durationInMilliseconds) ??
    num(x.durationInMillis) ??
    num(x.totalDurationInMillis) ??
    span(x.wellnessStartTimeGmt, x.wellnessEndTimeGmt) ??
    span(x.startTimestampGmt, x.endTimestampGmt) ??
    span(x.startTimestampGMT, x.endTimestampGMT) ??
    span(x.startTimestampLocal, x.endTimestampLocal)
  const stress = obj(x.allDayStress)
  const values = Array.isArray(stress.aggregatorList)
    ? stress.aggregatorList.map(obj).find((a) => a.type === 'TOTAL')
    : undefined
  const list = battery.bodyBatteryStatList ?? bb.bodyBatteryStatList
  const stats = Array.isArray(list) ? list.map(obj) : []
  const level = (key: string) => stats.find((a) => a.bodyBatteryStatType === key)?.statsValue
  return clean(date, {
    duration_ms: duration,
    steps: x.totalSteps ?? steps.value,
    distance_m: x.totalDistanceMeters ?? x.totalDistanceInMeters ?? steps.distanceInMeters,
    total_kcal: x.totalKilocalories ?? calories.burnedTotal,
    active_kcal: x.activeKilocalories ?? calories.burnedActive,
    resting_hr: x.restingHeartRate ?? hr.restingValue,
    max_hr: x.maxHeartRate ?? hr.maxValue,
    moderate_min: x.moderateIntensityMinutes ?? intensity.moderate,
    vigorous_min: x.vigorousIntensityMinutes ?? intensity.vigorous,
    resp_avg:
      x.avgWakingRespirationValue ??
      obj(x.respiration).avgValue ??
      obj(x.respiration).avgWakingRespirationValue ??
      x.respiration,
    stress_avg: x.averageStressLevel ?? stress.averageStressLevel ?? values?.averageStressLevel ?? obj(x.stress).avgLevel,
    bb_low: x.bodyBatteryLowestValue ?? battery.LOWEST ?? level('LOWEST') ?? bb.minValue,
    bb_high: x.bodyBatteryHighestValue ?? battery.HIGHEST ?? level('HIGHEST') ?? bb.maxValue,
    sleep_s: sleep,
    deep_s: sleep ? x.deepSleepSeconds : undefined,
    rem_s: sleep ? x.remSleepSeconds : undefined,
    awake_s: sleep ? x.awakeSleepSeconds : undefined,
    sleep_score: scores.overallScore ?? obj(scores.overall).value ?? x.overallSleepScore,
    hrv_ms: x.lastNightAvg ?? x.lastNightAverage ?? x.avgOvernightHrv,
    hrv_7d_ms: x.weeklyAvg ?? x.weeklyAverage,
  })
}

// A single-day wellness ZIP can contain many FITs. Only take explicit summaries.
// Raw RR, stress and step counters cannot reproduce Connect's daily rollups.
export function fromFit(bytes: Uint8Array) {
  const { messages } = readFitMessages(bytes, { messageNumbers: [0, 211, 275, 346, 370], maxInputBytes: 8 * 1024 * 1024 })
  const out: Reading[] = []
  const scores = messages.filter((m) => m.globalMessageNumber === 346)
  const levels = messages.filter((m) => m.globalMessageNumber === 275 && m.timestamp != null)
  for (const m of messages) {
    const field = (n: number, type = 2, size: 1 | 2 = 1) =>
      readFitUnsignedField(
        m.fields.find((f) => f.fieldNumber === n),
        type,
        size,
        m.littleEndian,
      )
    if (m.globalMessageNumber === 0 && field(0, 0) === 4) return []
    const t =
      m.timestamp ??
      (m.globalMessageNumber === 346 && scores.length === 1 && levels.length >= 2 ? levels.at(-1)?.timestamp : undefined)
    if (t == null) continue
    const date = day(fitTimestampToUnixMilliseconds(t))
    let r: Reading | undefined
    if (m.globalMessageNumber === 370)
      r = clean(date, { hrv_ms: (field(1, 132, 2) ?? 0) / 128, hrv_7d_ms: (field(0, 132, 2) ?? 0) / 128 })
    if (m.globalMessageNumber === 211) r = clean(date, { resting_hr: field(1) })
    if (m.globalMessageNumber === 346) r = clean(date, { sleep_score: field(6) })
    if (r) out.push(r)
  }
  return out
}

export function combine(inputs: Reading[], today: string) {
  const first = [addDays(today, -366), '2026-12-01'].sort().at(-1)!
  const rows = new Map<string, Reading>(),
    conflict = new Set<string>(),
    outside = new Set<string>()
  for (const r of inputs) {
    if (r.date < first || r.date >= today) {
      outside.add(r.date)
      continue
    }
    const prior = rows.get(r.date)
    if (prior && ([...keys, 'duration_ms'] as const).some((k) => prior[k] != null && r[k] != null && prior[k] !== r[k]))
      conflict.add(r.date)
    rows.set(r.date, { ...prior, ...r })
  }
  for (const [date, r] of rows)
    if (conflict.has(date) || !clean(date, r)) {
      rows.delete(date)
      conflict.add(date)
    }
  return {
    rows: [...rows.values()].sort((a, b) => b.date.localeCompare(a.date)),
    conflict: [...conflict],
    outside: outside.size,
  }
}
const archiveJson = /(^|\/)(UDSFile[^/]*|[^/]*_sleepData|[^/]*hrv(?:Status)?Summar(?:y|ies)[^/]*)\.json$/i
export async function parseFiles(files: File[], today: string) {
  const readings: Reading[] = [],
    accounts = new Set<string>()
  let size = 0,
    count = 0,
    failed = 0,
    fit = 0,
    entries = 0
  const check = (n: number) => {
    size += n
    if (++count > 500 || n > 16 * 1024 * 1024 || size > 96 * 1024 * 1024)
      throw Error('選取的摘要太多，請解壓後只選最近的 JSON 檔。')
  }
  function accept(bytes: Uint8Array, name: string) {
    try {
      if (/\.fit$/i.test(name)) {
        fit++
        readings.push(...fromFit(bytes))
        return
      }
      const json = JSON.parse(new TextDecoder().decode(bytes)),
        root = obj(json)
      const list = Array.isArray(json) ? json : (root.hrvSummaries ?? root.data ?? [root])
      if (!Array.isArray(list)) throw Error()
      for (const x of list) {
        const row = fromJson(x)
        if (row) {
          readings.push(row)
          const id = obj(x).userProfilePk ?? obj(x).userProfilePK
          if (id != null) accounts.add(String(id))
        }
      }
    } catch {
      failed++
    }
  }
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })
      try {
        const items = []
        let accountZip = false
        for await (const entry of reader.getEntriesGenerator()) {
          if (++entries > 50000) throw Error('壓縮檔項目過多，請改選 JSON 檔。')
          if (entry.directory || entry.filename.includes('__MACOSX')) continue
          if (/(^|\/)DI_CONNECT\//i.test(entry.filename) || archiveJson.test(entry.filename)) accountZip = true
          if (archiveJson.test(entry.filename) || (!accountZip && /\.fit$/i.test(entry.filename))) items.push(entry)
        }
        for (const entry of items) {
          if (accountZip && !archiveJson.test(entry.filename)) continue
          check(entry.uncompressedSize)
          try {
            const bytes = await entry.getData(new Uint8ArrayWriter(), {
              checkSignature: true,
              onprogress(n) {
                if (n > entry.uncompressedSize) throw Error()
              },
            })
            accept(bytes, entry.filename)
          } catch {
            failed++
          }
        }
      } finally {
        await reader.close()
      }
    } else if (/\.(json|fit)$/i.test(file.name)) {
      check(file.size)
      accept(new Uint8Array(await file.arrayBuffer()), file.name)
    } else throw Error('請選 Garmin 匯出的 ZIP、JSON 或健康 FIT。活動 CSV、GPX 和 TCX 沒有每日健康摘要。')
  }
  if (accounts.size > 1) throw Error('找到多個 Garmin 帳號，請只選你自己的資料。')
  return { ...combine(readings, today), fit, failed }
}
