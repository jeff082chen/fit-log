import { NUTRIENTS, NUTRITION_GOALS, RESET, type FoodGap, type FoodLog, type GoalKey, type Meal, type GoalKind, type NutrientKey, type BodyMetric, type CycleTarget, type CycleVersion, type DailyLog, type ExerciseTarget, type LogKey, type SetEntry, type Settings, type Workout } from './types'

// ---------- 日期 ----------
export function todayStr(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 兩個 yyyy-mm-dd 相差的天數（b - a） */
export function daysBetween(a: string, b: string): number {
  const t = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
  return Math.round((t(b) - t(a)) / 86400000)
}

export function ageAt(birth: string, date: string): number {
  const [by, bm, bd] = birth.split('-').map(Number)
  const [y, m, d] = date.split('-').map(Number)
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0)
}

export function fmtDate(s: string): string {
  return s.replaceAll('-', '/')
}

// ---------- 訓練計算 ----------
export interface EffSet {
  kg: number
  reps: number
}

/** 套用「kg 留空＝沿用前一組；第一組空白＝0」，只回傳有做的組 */
export function effectiveSets(sets: SetEntry[]): EffSet[] {
  let last = 0
  const out: EffSet[] = []
  for (const s of sets) {
    if (s.kg !== null && s.kg !== undefined && !Number.isNaN(s.kg)) last = s.kg
    if (s.reps !== null && s.reps !== undefined && s.reps > 0) out.push({ kg: last, reps: s.reps })
  }
  return out
}

export interface WorkoutMetrics {
  setCount: number
  totalReps: number
  maxKg: number | null
  volume: number
  e1rm: number | null
  indicator: number | null
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10
}

// ---------- 體重 ----------
/** 體重來源：固定值，或依日期查詢的函式 */
export type BWSource = number | null | ((date: string) => number | null)
const resolveBW = (src: BWSource, date: string) => (typeof src === 'function' ? src(date) : src)

/** 回傳「某天的體重」：當天或之前最近一次量測；更早的日期用最早一筆；沒有資料回傳 null */
export function bodyWeightLookup(ms: BodyMetric[]): (date: string) => number | null {
  const list = ms
    .filter((m) => m.weight !== null)
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
  return (date) => {
    if (!list.length) return null
    let found: BodyMetric | null = null
    for (const m of list) {
      if (m.date <= date) found = m
      else break
    }
    return (found ?? list[0]).weight
  }
}

/** 自重動作：引體類別一律是；其他類別看設定裡的自重動作清單 */
export function isBodyweight(category: string, exercise: string, bwExercises: readonly string[] = []): boolean {
  return category === '引體' || bwExercises.includes(exercise)
}

/** 自重動作的有效負重＝體重＋kg（輔助為負數） */
export function workoutMetrics(w: Pick<Workout, 'sets' | 'category'>, bodyWeight: number | null, bodyweightExercise = w.category === '引體'): WorkoutMetrics {
  const eff = effectiveSets(w.sets)
  if (eff.length === 0) return { setCount: 0, totalReps: 0, maxKg: null, volume: 0, e1rm: null, indicator: null }
  const bw = bodyweightExercise ? bodyWeight ?? 0 : 0
  const totalReps = eff.reduce((a, s) => a + s.reps, 0)
  const maxKg = Math.max(...eff.map((s) => s.kg))
  const volume = Math.round(eff.reduce((a, s) => a + (s.kg + bw) * s.reps, 0))
  let e1rm: number | null = null
  if (w.category !== '核心') {
    const best = Math.max(...eff.map((s) => (s.kg + bw) * (1 + s.reps / 30)))
    e1rm = best > 0 ? round1(best) : null
  }
  return { setCount: eff.length, totalReps, maxKg, volume, e1rm, indicator: e1rm ?? totalReps }
}

export interface WorkoutRow extends Workout {
  m: WorkoutMetrics
  delta: number | null // null＝首次
}

/** 依日期、建立順序排序，計算指標與「與上次比」 */
export function analyzeWorkouts(ws: Workout[], bwSource: BWSource, bwExercises: readonly string[] = []): WorkoutRow[] {
  const sorted = [...ws].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
  const lastInd = new Map<string, number>()
  return sorted.map((w) => {
    const m = workoutMetrics(w, w.body_weight ?? resolveBW(bwSource, w.date), isBodyweight(w.category, w.exercise, bwExercises))
    const key = `${w.exercise}|${w.side}`
    let delta: number | null = null
    if (m.indicator !== null) {
      const prev = lastInd.get(key)
      delta = prev === undefined ? null : round1(m.indicator - prev)
      lastInd.set(key, m.indicator)
    }
    return { ...w, m, delta }
  })
}

export function setsSummary(sets: SetEntry[]): string {
  const eff = effectiveSets(sets)
  if (!eff.length) return '—'
  const groups: { kg: number; reps: number[] }[] = []
  for (const s of eff) {
    const g = groups[groups.length - 1]
    if (g && g.kg === s.kg) g.reps.push(s.reps)
    else groups.push({ kg: s.kg, reps: [s.reps] })
  }
  const kg = (n: number) => (n < 0 ? `輔助${-n}kg × ` : n ? `${n}kg × ` : '')
  return groups.map((g) => `${kg(g.kg)}${g.reps.join('/')}`).join('，')
}

// ---------- Cycle ----------
export interface LogRow extends DailyLog {
  cycle: number
  key: LogKey
}

export function compareKey(a: LogKey, b: LogKey): number {
  return a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1
}

export function fmtKey(k: LogKey | null): string {
  return k ? `${k.date}#${k.seq}` : ''
}
export function parseKey(s: string | null | undefined): LogKey | null {
  const m = String(s ?? '').match(/^(\d{4}-\d{2}-\d{2})#(\d+)$/)
  return m ? { date: m[1], seq: +m[2] } : null
}

/** 實際使用的版本清單：沒有版本紀錄時，以最新目標作為「從頭適用」的唯一版本 */
export function versionsOf(s: Pick<Settings, 'cycle_targets' | 'cycle_versions'>): CycleVersion[] {
  return s.cycle_versions?.length ? s.cycle_versions : [{ from: null, inclusive: false, targets: s.cycle_targets }]
}

/** 起點為 start 的輪次適用的目標：所有適用版本中 from 最晚者（同一起點時以後加入者為準） */
export function targetsAt(versions: CycleVersion[], start: LogKey | null): CycleTarget[] {
  let best: { v: CycleVersion; i: number } | null = null
  versions.forEach((v, i) => {
    const ok = !v.from || (start !== null && (compareKey(start, v.from) > 0 || (v.inclusive && compareKey(start, v.from) === 0)))
    if (!ok) return
    if (!best || compareKey(v.from ?? { date: '', seq: -1 }, best.v.from ?? { date: '', seq: -1 }) >= 0) best = { v, i }
  })
  return (best as { v: CycleVersion } | null)?.v.targets ?? versions[versions.length - 1]?.targets ?? []
}

export interface CycleAssignment {
  rows: LogRow[]
  /** 各輪適用的目標（輪次 → 目標）；沒有紀錄時第 1 輪用最新版本 */
  targetsOf: (cycle: number) => CycleTarget[]
}

/**
 * 依日期與建立順序分配輪次。每一輪開始時依版本決定該輪的目標，整輪都用同一組目標判斷是否完成；
 * 本輪完成（所有目標次數 > 0 的項目都達標）後的下一筆，或「開始新 Cycle」，進入下一輪。
 */
export function assignCyclesV(logs: DailyLog[], versions: CycleVersion[]): CycleAssignment {
  const sorted = [...logs].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
  const perCycle = new Map<number, CycleTarget[]>()
  let cur = 0
  let counts = new Map<string, number>()
  let active: CycleTarget[] = []
  // 沒有任何目標時不會自動換輪（只能手動「開始新 Cycle」）
  const complete = () => active.length > 0 && active.every((t) => (counts.get(t.item) ?? 0) >= t.target)
  let seq = 0
  let prevDate = ''
  const rows = sorted.map((l) => {
    seq = l.date === prevDate ? seq + 1 : 0
    prevDate = l.date
    const key = { date: l.date, seq }
    if (cur === 0 || l.item === RESET || complete()) {
      cur += 1
      counts = new Map()
      const t = targetsAt(versions, key)
      perCycle.set(cur, t)
      active = t.filter((x) => x.item && x.target > 0)
    }
    if (l.item !== RESET) counts.set(l.item, (counts.get(l.item) ?? 0) + 1)
    return { ...l, cycle: cur, key }
  })
  const latest = versions.length ? targetsAt(versions, { date: '9999-12-31', seq: 0 }) : []
  return { rows, targetsOf: (c) => perCycle.get(c) ?? latest }
}

/** 相容用：只給一組目標時視為從頭適用 */
export function assignCycles(logs: DailyLog[], targets: CycleTarget[]): LogRow[] {
  return assignCyclesV(logs, [{ from: null, inclusive: false, targets }]).rows
}

/** 兩組目標是否相同（不看順序） */
export function sameTargets(a: CycleTarget[], b: CycleTarget[]): boolean {
  const norm = (x: CycleTarget[]) => JSON.stringify(x.filter((t) => t.item).map((t) => [t.item, t.target]).sort())
  return norm(a) === norm(b)
}

/**
 * 儲存新的 Cycle 目標時要寫入的版本清單。
 * scope＝'next'：從下一輪起；'current'：從目前這一輪（含）起。沒有任何紀錄時從頭適用。
 */
export function nextVersions(
  s: Pick<Settings, 'cycle_targets' | 'cycle_versions'>,
  logs: DailyLog[],
  newTargets: CycleTarget[],
  scope: 'next' | 'current',
): CycleVersion[] {
  const versions = versionsOf(s)
  if (sameTargets(versions[versions.length - 1].targets, newTargets) && s.cycle_versions?.length) return s.cycle_versions
  const { rows } = assignCyclesV(logs, versions)
  if (!rows.length) return [{ from: null, inclusive: false, targets: newTargets }]
  const cur = rows[rows.length - 1].cycle
  const start = rows.find((r) => r.cycle === cur)!.key
  return [...versions, { from: start, inclusive: scope === 'current', targets: newTargets }]
}

export interface ItemStatus {
  item: string
  target: number
  done: number
  lastDate: string | null
}

export interface CycleInfo {
  cycle: number
  start: string | null
  lastDate: string | null
  days: number | null
  trainingDays: number
  restDays: number | null
  items: ItemStatus[]
  completion: number
  complete: boolean
  notStarted: string[]
}

export function cycleInfo(rows: LogRow[], targets: CycleTarget[], cycle: number, today: string, isCurrent: boolean): CycleInfo {
  const inC = rows.filter((r) => r.cycle === cycle)
  const start = inC.length ? inC[0].date : null
  const lastDate = inC.length ? inC[inC.length - 1].date : null
  const end = isCurrent ? today : lastDate
  const days = start && end ? daysBetween(start, end) + 1 : null
  const trainingDays = new Set(inC.filter((r) => r.item !== RESET).map((r) => r.date)).size
  const items = targets
    .filter((t) => t.item)
    .map((t) => {
      const all = rows.filter((r) => r.item === t.item)
      return {
        item: t.item,
        target: t.target,
        done: inC.filter((r) => r.item === t.item).length,
        lastDate: all.length ? all.reduce((a, r) => (r.date > a ? r.date : a), all[0].date) : null,
      }
    })
  const totalT = items.reduce((a, i) => a + i.target, 0)
  const doneT = items.reduce((a, i) => a + Math.min(i.done, i.target), 0)
  return {
    cycle,
    start,
    lastDate,
    days,
    trainingDays,
    restDays: days === null ? null : Math.max(0, days - trainingDays),
    items,
    completion: totalT ? doneT / totalT : 0,
    complete: items.some((i) => i.target > 0) && items.every((i) => i.done >= i.target),
    notStarted: items.filter((i) => i.done === 0).map((i) => i.item),
  }
}

// ---------- 身體組成 ----------
export interface BodyRow extends BodyMetric {
  age: number
  ffm: number | null
  ffmi: number | null
  nffmi: number | null
}

export function analyzeBody(ms: BodyMetric[], heightCm: number, birth: string): BodyRow[] {
  const h = heightCm / 100
  return [...ms]
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
    .map((m) => {
      const ffm = m.weight !== null && m.body_fat_pct !== null ? m.weight * (1 - m.body_fat_pct / 100) : null
      const ffmi = ffm !== null && h > 0 ? ffm / (h * h) : null
      return { ...m, age: ageAt(birth, m.date), ffm, ffmi, nffmi: ffmi === null ? null : ffmi + 6.1 * (1.8 - h) }
    })
}

export function latestWeight(ms: BodyMetric[]): number | null {
  const rows = analyzeBody(ms, 170, '2000-01-01').filter((m) => m.weight !== null)
  return rows.length ? rows[rows.length - 1].weight : null
}

// ---------- 個人紀錄 ----------
export interface BestSet {
  date: string
  side: Workout['side']
  kg: number
  reps: number
  load: number // 自重動作＝體重＋kg，其他＝kg
  volume: number // load × reps
  e1rm: number | null // 這一組換算的估算 1RM（Epley）；核心或沒有負重時為 null
}

/** 歷史中重量最重、次數最多、容量（重量×次數）最大的一組 */
export function bestSets(
  rows: Pick<Workout, 'date' | 'side' | 'sets' | 'category' | 'exercise' | 'body_weight'>[],
  bwSource: BWSource,
  bwExercises: readonly string[] = [],
): { heaviest: BestSet; mostReps: BestSet; maxVolume: BestSet | null } | null {
  const all: BestSet[] = []
  for (const r of rows) {
    const bw = isBodyweight(r.category, r.exercise, bwExercises) ? r.body_weight ?? resolveBW(bwSource, r.date) ?? 0 : 0
    for (const s of effectiveSets(r.sets)) {
      const load = s.kg + bw
      const e1rm = r.category !== '核心' && load > 0 ? round1(load * (1 + s.reps / 30)) : null
      all.push({ date: r.date, side: r.side, kg: s.kg, reps: s.reps, load, volume: load * s.reps, e1rm })
    }
  }
  if (!all.length) return null
  const best = (score: (b: BestSet) => [number, number]) =>
    all.reduce((a, b) => {
      const [x1, x2] = score(a)
      const [y1, y2] = score(b)
      return y1 > x1 || (y1 === x1 && y2 > x2) ? b : a
    })
  const maxVolume = best((b) => [b.volume, b.load])
  return {
    heaviest: best((b) => [b.load, b.reps]),
    mostReps: best((b) => [b.reps, b.load]),
    maxVolume: maxVolume.volume > 0 ? maxVolume : null,
  }
}

// ---------- 單邊動作 ----------
export interface TrainingSession {
  date: string
  L?: WorkoutRow
  R?: WorkoutRow
  B?: WorkoutRow
}

/** 把同一動作的紀錄依日期合併（左右放在同一天） */
export function sessionsOf(rows: WorkoutRow[]): TrainingSession[] {
  const out: TrainingSession[] = []
  for (const r of rows) {
    let s = out[out.length - 1]
    if (!s || s.date !== r.date) out.push((s = { date: r.date }))
    s[r.side === '左' ? 'L' : r.side === '右' ? 'R' : 'B'] = r
  }
  return out
}

/** 一側的工作量：有重量用 重量×次數，自重用次數 */
export function workload(r: WorkoutRow): number {
  return r.m.volume > 0 ? r.m.volume : r.m.totalReps
}

/** 左右差：弱側比強側少多少（%），差距不到 1% 視為平衡 */
export function imbalance(s: TrainingSession): { weak: '左' | '右'; pct: number } | null {
  if (!s.L || !s.R) return null
  const l = workload(s.L)
  const r = workload(s.R)
  const hi = Math.max(l, r)
  if (hi <= 0) return null
  const pct = Math.round((Math.abs(l - r) / hi) * 100)
  return pct < 1 ? null : { weak: l < r ? '左' : '右', pct }
}

export const IMBALANCE_ALERT = 10

/** 左右合併成一行摘要 */
export function pairSummary(s: TrainingSession): string {
  if (s.B && !s.L && !s.R) return setsSummary(s.B.sets)
  const one = (r?: WorkoutRow) => (r ? effectiveSets(r.sets) : [])
  const l = one(s.L)
  const r = one(s.R)
  const kgs = new Set([...l, ...r].map((x) => x.kg))
  if (l.length && r.length && kgs.size === 1) {
    const kg = [...kgs][0]
    const k = kg < 0 ? `輔助${-kg}kg × ` : kg ? `${kg}kg × ` : ''
    return `${k}左 ${l.map((x) => x.reps).join('/')}・右 ${r.map((x) => x.reps).join('/')}`
  }
  return [s.L && `左 ${setsSummary(s.L.sets)}`, s.R && `右 ${setsSummary(s.R.sets)}`].filter(Boolean).join('・')
}

// ---------- 改名 ----------
const replaceIn = (list: string[], from: string, to: string) => [...new Set(list.map((x) => (x === from ? to : x)))]

/** 動作改名後的設定（新名稱已存在時＝合併） */
export function renameExerciseInSettings(s: Settings, from: string, to: string): Settings {
  const exercises = Object.fromEntries(
    Object.entries(s.exercises).map(([c, list]) => [c, replaceIn(list, from, to)]),
  ) as Settings['exercises']
  const targets = { ...s.targets }
  if (targets[from]) {
    if (!targets[to]) targets[to] = targets[from] // 合併時保留原本就有的目標
    delete targets[from]
  }
  return { ...s, exercises, unilateral: replaceIn(s.unilateral, from, to), bodyweight: replaceIn(s.bodyweight, from, to), targets }
}

/** Cycle 項目改名後的設定（新名稱已存在時＝合併，保留既有項目的目標次數） */
export function renameItemInSettings(s: Settings, from: string, to: string): Settings {
  const rename = (list: CycleTarget[]) =>
    list.some((t) => t.item === to) ? list.filter((t) => t.item !== from) : list.map((t) => (t.item === from ? { ...t, item: to } : t))
  const cycle_targets = rename(s.cycle_targets)
  const cycle_versions = (s.cycle_versions ?? []).map((v) => ({ ...v, targets: rename(v.targets) }))
  const category_items = Object.fromEntries(
    Object.entries(s.category_items).map(([c, it]) => [c, it === from ? to : it]),
  ) as Settings['category_items']
  return { ...s, cycle_targets, cycle_versions, category_items }
}

/** 新名稱檢查，回傳錯誤訊息或 null */
export function validateName(name: string): string | null {
  if (!name) return '名稱不能是空白'
  if (name === RESET) return `「${RESET}」是保留字`
  if (name.startsWith('_')) return '名稱不能以「_」開頭'
  return null
}

// ---------- 輸入表單 ----------
/**
 * 每組實際使用的 kg：自己有填就用填的；上面任一組有填過，就沿用上一組；
 * 否則用上次同一組的值（灰字）；都沒有就沿用上一組。
 */
export function cascadeKg(typed: (number | null)[], hints: (number | null)[]): (number | null)[] {
  const out: (number | null)[] = []
  let typedAbove = false
  for (let i = 0; i < typed.length; i++) {
    const prev = i > 0 ? out[i - 1] : null
    if (typed[i] !== null) {
      out.push(typed[i])
      typedAbove = true
    } else if (typedAbove) out.push(prev)
    else out.push(hints[i] ?? prev)
  }
  return out
}

// ---------- 漸進：目前重量／目標組數／目標次數 ----------
export const WEIGHT_TOLERANCE = 0.5

export function targetActive(t: ExerciseTarget | undefined): t is ExerciseTarget & { weight: number; sets: number; reps: number } {
  return !!t && t.weight !== null && !!t.sets && !!t.reps
}

/** 最後一組（有填次數的最後一組）是否標記力竭 */
export function lastSetFailure(sets: SetEntry[]): boolean {
  for (let i = sets.length - 1; i >= 0; i--) if (sets[i].reps !== null && sets[i].reps! > 0) return !!sets[i].failure
  return false
}

/** 一側的紀錄是否「每組都是目前重量、每組都達到目標次數、組數達標、最後一組沒有力竭」 */
export function sideQualifies(sets: SetEntry[], t: ExerciseTarget & { weight: number; sets: number; reps: number }): boolean {
  const eff = effectiveSets(sets)
  return (
    eff.length >= t.sets &&
    eff.every((s) => Math.abs(s.kg - t.weight) <= WEIGHT_TOLERANCE && s.reps >= t.reps) &&
    !lastSetFailure(sets)
  )
}

export interface ProgressState {
  active: boolean
  transition: boolean
  /** 進入轉換的那次紀錄日期 */
  since: string | null
}

/**
 * 動作目前的狀態：在「起算日之後（且晚於取消日）」只要有一次紀錄符合條件，就是「轉換中」，
 * 直到目前重量被提升（起算日更新）或手動取消。
 * rows：同一動作、依時間排序；單邊動作需左右兩側都符合。
 */
export function progressState(
  rows: Pick<Workout, 'date' | 'side' | 'sets'>[],
  t: ExerciseTarget | undefined,
  unilateral: boolean,
): ProgressState {
  if (!targetActive(t)) return { active: false, transition: false, since: null }
  const inRange = rows.filter((r) => (!t.since || r.date >= t.since) && (!t.cancelled || r.date > t.cancelled))
  const dates = [...new Set(inRange.map((r) => r.date))]
  for (const d of dates) {
    const day = inRange.filter((r) => r.date === d)
    const ok = unilateral
      ? (['左', '右'] as const).every((side) => day.some((r) => r.side === side && sideQualifies(r.sets, t)))
      : day.some((r) => r.side === '雙' && sideQualifies(r.sets, t))
    if (ok) return { active: true, transition: true, since: d }
  }
  return { active: true, transition: false, since: null }
}

/**
 * 轉換中的一次紀錄：每一側的最後一組「比目前重量重、達到目標次數、沒有力竭」→ 回傳新的目前重量（取各側最小值）。
 */
export function upgradeWeight(sides: SetEntry[][], t: ExerciseTarget | undefined): number | null {
  if (!targetActive(t) || !sides.length) return null
  const lasts: number[] = []
  for (const sets of sides) {
    const eff = effectiveSets(sets)
    const last = eff[eff.length - 1]
    if (!last || !(last.kg > t.weight + 1e-9) || last.reps < t.reps || lastSetFailure(sets)) return null
    lasts.push(last.kg)
  }
  return Math.min(...lasts)
}

// ---------- 顯示 ----------
export function fmtWeight(w: number | null, isBW: boolean): string {
  if (w === null) return '—'
  if (w < 0) return `輔助 ${-w} kg`
  if (w === 0 && isBW) return '自重'
  return `${isBW ? '+' : ''}${w} kg`
}
export function fmtTarget(t: ExerciseTarget, isBW: boolean): string {
  return `${fmtWeight(t.weight, isBW)}・${t.sets ?? '?'} 組 × ${t.reps ?? '?'} 下`
}

export function fmtTargetShort(t: ExerciseTarget, isBW: boolean): string {
  const w = t.weight === null ? '—' : t.weight < 0 ? `輔助${-t.weight}` : t.weight === 0 && isBW ? '自重' : `${isBW ? '+' : ''}${t.weight}kg`
  return `${w} ${t.sets ?? '?'}×${t.reps ?? '?'}`
}

// ---------- 飲食 ----------
/** 一天的營養合計。unknown[k]＝該營養素沒有資料的品項數（>0 時合計是下限） */
export interface DayNutrition {
  date: string
  count: number
  kcal: number
  sum: Record<NutrientKey, number>
  unknown: Record<NutrientKey, number>
  /** 標記為未紀錄的餐次（null＝不確定哪一餐）；有任何一筆＝這天的合計不完整 */
  gaps: (Meal | null)[]
}

/** 這天所有餐次都有記錄（沒有未紀錄餐次） */
export const isComplete = (d: Pick<DayNutrition, 'gaps'>): boolean => d.gaps.length === 0

const MEAL_ORDER: Record<string, number> = { 早餐: 0, 午餐: 1, 點心: 2, 晚餐: 3, 宵夜: 4 }
/** 未紀錄餐次的顯示名稱 */
export const gapLabel = (m: Meal | null): string => m ?? '某一餐'

const emptyNut = (): Record<NutrientKey, number> =>
  Object.fromEntries(NUTRIENTS.map((n) => [n.key, 0])) as Record<NutrientKey, number>

/** 依日期加總（有飲食紀錄或未紀錄餐次的日子，日期遞增） */
export function foodDays(foods: FoodLog[], gaps: FoodGap[] = []): DayNutrition[] {
  const map = new Map<string, DayNutrition>()
  const get = (date: string) => {
    let d = map.get(date)
    if (!d) map.set(date, (d = { date, count: 0, kcal: 0, sum: emptyNut(), unknown: emptyNut(), gaps: [] }))
    return d
  }
  for (const g of gaps) get(g.date).gaps.push(g.meal)
  for (const d of map.values()) d.gaps.sort((a, b) => (MEAL_ORDER[a ?? ''] ?? 9) - (MEAL_ORDER[b ?? ''] ?? 9))
  for (const f of foods) {
    const d = get(f.date)
    d.count++
    d.kcal += f.kcal
    for (const { key } of NUTRIENTS) {
      const v = f[key]
      if (v === null || v === undefined) d.unknown[key]++
      else d.sum[key] += v
    }
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
}

/** 三大營養素的熱量占比（以 4/9/4 kcal/g 換算，占三者合計的比例）；缺資料時回傳 null */
export function macroPct(d: Pick<DayNutrition, 'sum' | 'unknown'>): { p: number; f: number; c: number } | null {
  if (d.unknown.protein_g || d.unknown.fat_g || d.unknown.carbs_g) return null
  const p = d.sum.protein_g * 4
  const f = d.sum.fat_g * 9
  const c = d.sum.carbs_g * 4
  const t = p + f + c
  return t > 0 ? { p: p / t, f: f / t, c: c / t } : null
}

/** 這些日子的平均（呼叫端只傳入完整紀錄的日子；沒紀錄的日子不當成 0） */
export function avgDays(days: DayNutrition[]): { n: number; kcal: number; sum: Record<NutrientKey, number> } | null {
  if (!days.length) return null
  const sum = emptyNut()
  for (const d of days) for (const { key } of NUTRIENTS) sum[key] += d.sum[key] / days.length
  return { n: days.length, kcal: days.reduce((a, d) => a + d.kcal, 0) / days.length, sum }
}

/** 往前 window 天（含當天）內這些日子的平均熱量（呼叫端只傳入完整紀錄的日子） */
export function rollingKcal(days: DayNutrition[], window = 7): { x: string; y: number }[] {
  return days.map((d) => {
    const inWin = days.filter((e) => e.date <= d.date && daysBetween(e.date, d.date) < window)
    return { x: d.date, y: inWin.reduce((a, e) => a + e.kcal, 0) / inWin.length }
  })
}

/** 同一天的品項依餐別分組（早餐→午餐→點心→晚餐→宵夜→其他），組內依時間（沒填時間的排後面）、再依寫入順序 */
export function groupMeals(foods: FoodLog[]): { label: string; items: FoodLog[]; kcal: number }[] {
  const groups = new Map<string, { label: string; items: FoodLog[]; kcal: number }>()
  for (const f of foods) {
    const label = f.meal ?? '其他'
    const g = groups.get(label) ?? { label, items: [], kcal: 0 }
    groups.set(label, g)
    g.items.push(f)
    g.kcal += f.kcal
  }
  const out = [...groups.values()].sort((a, b) => (MEAL_ORDER[a.label] ?? 9) - (MEAL_ORDER[b.label] ?? 9))
  for (const g of out) g.items.sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99') || a.id - b.id)
  return out
}

/** yyyy-mm-dd 加減天數 */
export function addDays(s: string, n: number): string {
  const d = new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n))
  return d.toISOString().slice(0, 10)
}

export interface GoalProgress {
  key: GoalKey
  label: string
  unit: string
  kind: GoalKind
  target: number
  /** 已知的合計；全部品項都缺資料時為 null */
  value: number | null
  /** value 只是下限：有品項缺這項資料，或這天有餐次未紀錄 */
  partial: boolean
  /** under＝未達；ok＝達成（near：±10% 內；max：未超過）；over＝超過（near 超過 10%、max 超過上限）；
   *  unknown＝資料不完整、無法判斷（只有下限時，只能確定「已達成至少」或「已超過」） */
  status: 'under' | 'ok' | 'over' | 'unknown'
}

/** 單日各項目標的進度（只列有設定目標的項目，依 NUTRITION_GOALS 順序） */
export function goalProgress(day: DayNutrition, goals: Partial<Record<GoalKey, number>>): GoalProgress[] {
  const out: GoalProgress[] = []
  for (const g of NUTRITION_GOALS) {
    const target = goals[g.key]
    if (!target || !(target > 0)) continue
    const unknown = g.key === 'kcal' ? 0 : day.unknown[g.key]
    const value = g.key === 'kcal' ? day.kcal : day.count > 0 && unknown >= day.count ? null : day.sum[g.key]
    const v = value ?? 0
    const lower = value === null || unknown > 0 || !isComplete(day)
    const exact: GoalProgress['status'] =
      g.kind === 'min' ? (v >= target ? 'ok' : 'under')
      : g.kind === 'max' ? (v > target ? 'over' : 'ok')
      : v < target * 0.9 ? 'under' : v > target * 1.1 ? 'over' : 'ok'
    // 只知道下限時：實際值可能更高，只有「至少已達成」與「已超過」是確定的
    const status = !lower ? exact : (g.kind === 'min' && exact === 'ok') || exact === 'over' ? exact : 'unknown'
    out.push({ ...g, target, value, partial: lower && value !== null, status })
  }
  return out
}
