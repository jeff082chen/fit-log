import * as XLSX from 'xlsx'
import { analyzeBody, analyzeWorkouts, assignCyclesV, bodyWeightLookup, fmtKey, foodDays, gapLabel, isComplete, macroPct, parseKey, todayStr, versionsOf } from './logic'
import {
  CATEGORIES, DEFAULT_SETTINGS, SIDES,
  NUTRIENTS,
  FOOD_SOURCES, MEALS,
  type BodyMetric, type Category, type DailyLog, type FoodGap, type FoodLog, type SetEntry, type Settings, type Side, type Workout,
} from './types'

export interface Dataset {
  settings: Settings
  workouts: Omit<Workout, 'id'>[]
  daily_logs: Omit<DailyLog, 'id'>[]
  body_metrics: Omit<BodyMetric, 'id'>[]
  /** undefined＝檔案沒有飲食資料（取代匯入時保留現有飲食紀錄） */
  food_logs?: Omit<FoodLog, 'id'>[]
  /** undefined＝檔案沒有未紀錄餐次的資料（取代匯入時保留現有的） */
  food_gaps?: Omit<FoodGap, 'id'>[]
}

const AI_GUIDE: [string, string][] = [
  ['通用', '各資料頁第 1 列是標題、第 2 列是表頭、資料從第 3 列開始（pandas：header=1）。用欄位名稱辨識欄位。表頭標「(計算)」的欄位是匯出時算好的值。'],
  ['訓練頁', '腿／推／拉／引體／核心。一列＝某天一個動作；單邊動作（清單在「設定」頁）左右各一列。欄位：日期、動作、側別（雙／左／右）、體重(kg)、組N kg、組N 次數、備註。'],
  ['kg 留空', '有次數但 kg 空白＝沿用前一組重量；第一組也空白＝自重（0）。沒填次數＝沒做。'],
  ['重量記法', 'kg 一律是實際使用的總重量：兩顆啞鈴＝兩顆加總，一顆啞鈴＝那一顆，槓鈴＝含槓總重。單邊動作記該側使用的總重量。因此不同動作的訓練量（kg×次數）可以直接加總比較。'],
  ['自重動作', '引體類別的所有動作，以及「設定」頁列為「自重動作」的動作：kg 負數＝輔助公斤數（-20＝輔助 20 kg），0＝自重，正數＝加重。有效負重＝體重＋kg；體重(kg) 欄空白時，用當天或之前最近一次身體組成的體重（更早則用最早一筆）。'],
  ['核心', '每組做到力竭，看次數；俄羅斯轉體記左右合計次數。'],
  ['最後一組力竭', '「最後一組力竭」欄為「是」＝那次最後一組做到力竭。'],
  ['目標與轉換', '「設定」頁的目標重量／目標組數／目標次數＝該動作目前的訓練目標（目標重量為總重，自重動作輔助為負數）。某次每組都用目標重量（±0.5 kg）、每組次數 ≥ 目標次數、組數 ≥ 目標組數、且最後一組沒有力竭 → 進入「轉換中」，之後最後一組嘗試加重；最後一組比目標重量重、次數 ≥ 目標次數、沒有力竭 → 目標重量提升為該重量。目標起算日之前、取消轉換日（含）之前的紀錄不用來判斷。'],
  ['計算欄', '估算1RM＝max(有效重量×(1＋次數/30))；進步指標＝估算1RM，自重或核心則用總次數；與上次比＝和同動作、同側別的上一筆相比。'],
  ['名稱', '動作與 Cycle 項目若曾改名，紀錄中的名稱已一併更新；同一名稱即同一動作／項目。'],
  ['每日紀錄', '一列＝某天完成的一個項目；沒有紀錄的日期＝休息。「開始新 Cycle」是手動換輪標記。本輪各項目達到目標次數後，下一筆自動進入新的一輪。Cycle 欄是輪次（已依各輪當時的目標計算）。'],
  ['Cycle 目標版本', '「設定」頁的「Cycle版本」列是目標的歷史快照：from＝生效起點（日期#當天第幾筆，0 起算；null＝從頭），inclusive＝是否包含起點那一輪。每一輪在開始時採用起點在它之前（或相同且 inclusive）的最新版本，整輪都用該版本判斷是否完成。沒有版本列時，所有輪次都用「Cycle目標」。'],
  ['飲食明細', '一列＝一餐中的一項食物。欄位：日期、時間、餐別（早餐／午餐／點心／晚餐／宵夜）、食物、份量、熱量(kcal)、蛋白質／脂肪／飽和脂肪／碳水／糖／膳食纖維(g)、鈉(mg)、其他營養素（JSON）、來源、備註。營養素空白＝不知道（不是 0）。來源：標示＝包裝營養標示，官方＝店家公布資料，估算＝依照片與描述估計（誤差較大）。'],
  ['未紀錄餐次', '某天某餐有吃但沒有記錄。欄位：日期、餐別（空白＝不確定哪一餐）、備註。有未紀錄餐次的日子，飲食合計不完整（實際攝取較高），分析平均攝取時應排除，不可當成吃得很少。'],
  ['每日營養', '「飲食明細」依日期加總，列出有飲食紀錄或有未紀錄餐次的日子（沒有列＝沒記錄，不是沒吃）。「完整紀錄」為「否」的日子有餐次未紀錄，該日所有合計都只是下限，計算平均或趨勢時應排除。「不完整的營養素」列出當天有品項缺資料的營養素，這些營養素的合計為下限。熱量占比以蛋白質 4、脂肪 9、碳水 4 kcal/g 換算，占三者合計的比例。蛋白質(g/kg) 用當天或之前最近一次身體組成的體重。'],
  ['身體組成', '輸入：日期、體重、體脂率、骨骼肌量。計算：年齡、去脂體重＝體重×(1－體脂率)、FFMI＝去脂體重÷身高²、標準化 FFMI＝FFMI＋6.1×(1.8－身高 m)。身高與出生日期在「設定」頁。'],
]

// ---------- 匯出 ----------
function toDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

type Cell = string | number | Date | null

function sheet(title: string, head: string[], rows: Cell[][]): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet([[title], head, ...rows], { cellDates: true, dateNF: 'yyyy/mm/dd' })
  ws['!cols'] = head.map((h, i) => ({ wch: i === 0 ? 11 : h === '動作' || h === '備註' ? 16 : 8 }))
  ws['!freeze'] = { xSplit: 0, ySplit: 2 }
  return ws
}

export function exportXlsx(data: { workouts: Workout[]; logs: DailyLog[]; body: BodyMetric[]; foods: FoodLog[]; gaps: FoodGap[]; settings: Settings }): void {
  const wb = XLSX.utils.book_new()
  const s = data.settings
  const rows = analyzeWorkouts(data.workouts, bodyWeightLookup(data.body), s.bodyweight)
  for (const cat of CATEGORIES) {
    const list = rows.filter((r) => r.category === cat)
    const n = Math.max(6, ...list.map((r) => r.sets.length))
    const head = ['日期', '動作', '側別']
    head.push('體重(kg)')
    for (let i = 1; i <= n; i++) head.push(`組${i} kg`, `組${i} 次數`)
    head.push('備註', '最後一組力竭', '組數(計算)', '總次數(計算)', '最大重量(計算)', '訓練量(計算)', '估算1RM(計算)', '進步指標(計算)', '與上次比(計算)')
    const data_ = list.map((r) => {
      const row: Cell[] = [toDate(r.date), r.exercise, r.side]
      row.push(r.body_weight)
      for (let i = 0; i < n; i++) row.push(r.sets[i]?.kg ?? null, r.sets[i]?.reps ?? null)
      row.push(r.note, r.sets.some((x) => x.failure) ? '是' : null, r.m.setCount, r.m.totalReps, r.m.maxKg, r.m.volume, r.m.e1rm, r.m.indicator, r.delta)
      return row
    })
    XLSX.utils.book_append_sheet(wb, sheet(`${cat}｜kg 記總重量（兩顆啞鈴請加總）；kg 留空＝同上一組`, head, data_), cat)
  }
  const logs = assignCyclesV(data.logs, versionsOf(s)).rows
  XLSX.utils.book_append_sheet(wb, sheet('每日紀錄', ['日期', '項目', '備註', 'Cycle(計算)'],
    logs.map((l) => [toDate(l.date), l.item, l.note, l.cycle])), '每日紀錄')
  const body = analyzeBody(data.body, s.height_cm, s.birth_date)
  const r1 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100)
  XLSX.utils.book_append_sheet(wb, sheet('身體組成', ['日期', '體重(kg)', '體脂率(%)', '骨骼肌量(kg)', '年齡(計算)', '去脂體重(計算)', 'FFMI(計算)', '標準化FFMI(計算)'],
    body.map((b) => [toDate(b.date), b.weight, b.body_fat_pct, b.smm, b.age, r1(b.ffm), r1(b.ffmi), r1(b.nffmi)])), '身體組成')
  const setRows: Cell[][] = [['身高(cm)', '', s.height_cm], ['出生日期', '', s.birth_date]]
  for (const t of s.cycle_targets) setRows.push(['Cycle目標', t.item, t.target])
  s.cycle_versions.forEach((v, i) =>
    setRows.push(['Cycle版本', `v${i + 1}`, JSON.stringify({ from: fmtKey(v.from) || null, inclusive: v.inclusive, targets: v.targets })]),
  )
  for (const c of CATEGORIES) for (const e of s.exercises[c]) setRows.push(['動作', c, e])
  for (const e of s.unilateral) setRows.push(['單邊動作', '', e])
  for (const e of s.bodyweight) setRows.push(['自重動作', '', e])
  for (const c of CATEGORIES) setRows.push(['類別對應', c, s.category_items[c]])
  for (const [name, t] of Object.entries(s.targets)) {
    setRows.push(['目標重量', name, t.weight], ['目標組數', name, t.sets], ['目標次數', name, t.reps])
    if (t.since) setRows.push(['目標起算日', name, t.since])
    if (t.cancelled) setRows.push(['取消轉換日', name, t.cancelled])
  }
  // 一律輸出飲食頁（即使沒有紀錄），讓檔案明確表示「飲食＝這些」，取代匯入時才會一致
  appendFoodSheets(wb, data.foods, data.gaps, bodyWeightLookup(data.body))
  XLSX.utils.book_append_sheet(wb, sheet('設定', ['類型', '名稱', '值'], setRows), '設定')
  XLSX.utils.book_append_sheet(wb, sheet('AI 解析說明', ['項目', '說明'], AI_GUIDE), 'AI解析說明')
  XLSX.writeFile(wb, `fit-log-${todayStr()}.xlsx`, { compression: true })
}

export function exportJson(data: { workouts: Workout[]; logs: DailyLog[]; body: BodyMetric[]; foods: FoodLog[]; gaps: FoodGap[]; settings: Settings }): void {
  const strip = <T extends { id: number }>(r: T) => {
    const { id: _id, ...rest } = r as T & { user_id?: string; created_at?: string }
    delete (rest as { user_id?: string }).user_id
    delete (rest as { created_at?: string }).created_at
    return rest
  }
  const out = {
    format: 'fit-log', version: 1, exported_at: new Date().toISOString(),
    // 每日飲食目標只用於網頁顯示，不匯出
    settings: (({ nutrition_targets: _nt, ...rest }) => rest)(data.settings),
    workouts: data.workouts.map(strip),
    daily_logs: data.logs.map(strip),
    body_metrics: data.body.map(strip),
    food_logs: data.foods.map(strip),
    food_gaps: data.gaps.map(strip),
  }
  const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `fit-log-${todayStr()}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

// ---------- 飲食 ----------
function appendFoodSheets(wb: XLSX.WorkBook, foods: FoodLog[], gaps: FoodGap[], bw: (date: string) => number | null): void {
  const sorted = [...foods].sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99') || a.id - b.id)
  const nutHead = NUTRIENTS.map((n) => `${n.label}(${n.unit})`)
  const detail = sheet('飲食明細｜營養素空白＝不知道（不是 0）', ['日期', '時間', '餐別', '食物', '份量', '熱量(kcal)', ...nutHead, '其他營養素', '來源', '備註'],
    sorted.map((f) => [toDate(f.date), f.time, f.meal, f.item, f.amount, f.kcal, ...NUTRIENTS.map((n) => f[n.key]),
      Object.keys(f.extra).length ? JSON.stringify(f.extra) : null, f.source, f.note]))
  detail['!cols'] = [{ wch: 11 }, { wch: 6 }, { wch: 5 }, { wch: 18 }, { wch: 10 }, ...Array(NUTRIENTS.length + 1).fill({ wch: 8 }), { wch: 14 }, { wch: 5 }, { wch: 24 }]
  XLSX.utils.book_append_sheet(wb, detail, '飲食明細')
  const r = (v: number) => Math.round(v * 10) / 10
  const pct = (v: number | undefined) => (v === undefined ? null : Math.round(v * 1000) / 10)
  XLSX.utils.book_append_sheet(wb, sheet('每日營養｜「完整紀錄」為否＝有餐次未紀錄，合計偏低，分析平均時請排除',
    ['日期', '完整紀錄', '未紀錄餐次', '品項數', '熱量(kcal)', ...nutHead, '不完整的營養素', '蛋白質占比%(計算)', '脂肪占比%(計算)', '碳水占比%(計算)', '體重(kg)', '蛋白質g/kg(計算)'],
    foodDays(foods, gaps).map((d) => {
      const p = macroPct(d)
      const w = bw(d.date)
      return [toDate(d.date), isComplete(d) ? '是' : '否', d.gaps.map(gapLabel).join('、') || null, d.count, r(d.kcal), ...NUTRIENTS.map((n) => r(d.sum[n.key])),
        NUTRIENTS.filter((n) => d.unknown[n.key] > 0).map((n) => n.label).join('、') || null,
        pct(p?.p), pct(p?.f), pct(p?.c), w, w && !d.unknown.protein_g ? Math.round((d.sum.protein_g / w) * 100) / 100 : null]
    })), '每日營養')
  const sg = [...gaps].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
  XLSX.utils.book_append_sheet(wb, sheet('未紀錄餐次｜有吃但沒記錄；餐別空白＝不確定哪一餐', ['日期', '餐別', '備註'],
    sg.map((x) => [toDate(x.date), x.meal, x.note])), '未紀錄餐次')
}

/** 只匯出飲食（飲食明細＋每日營養＋未紀錄餐次＋說明） */
export function exportFoodXlsx(foods: FoodLog[], gaps: FoodGap[], bw: (date: string) => number | null): void {
  const wb = XLSX.utils.book_new()
  appendFoodSheets(wb, foods, gaps, bw)
  XLSX.utils.book_append_sheet(wb, sheet('AI 解析說明', ['項目', '說明'], AI_GUIDE.filter(([k]) => ['通用', '飲食明細', '每日營養', '未紀錄餐次'].includes(k))), 'AI解析說明')
  XLSX.writeFile(wb, `fit-log-飲食-${todayStr()}.xlsx`, { compression: true })
}

// ---------- 匯入 ----------
/** 飲食明細的欄位 → 欄名（去空白後） */
const FOOD_COLS: [string, string][] = [
  ['date', '日期'], ['time', '時間'], ['meal', '餐別'], ['item', '食物'], ['amount', '份量'], ['kcal', '熱量(kcal)'],
  ...NUTRIENTS.map((n): [string, string] => [n.key, `${n.label}(${n.unit})`]),
  ['extra', '其他營養素'], ['source', '來源'], ['note', '備註'],
]

/** 時間：'12:40'、'12:40:00'、Excel 的一天比例（0.5＝12:00）→ 'HH:MM' */
function parseTime(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  const p = (n: number) => String(n).padStart(2, '0')
  if (typeof v === 'number' && v >= 0 && v < 1) {
    const m = Math.round(v * 1440)
    return `${p(Math.floor(m / 60) % 24)}:${p(m % 60)}`
  }
  if (v instanceof Date) return `${p(v.getHours())}:${p(v.getMinutes())}`
  const m = String(v).trim().match(/^(\d{1,2}):(\d{2})/)
  return m && +m[1] < 24 && +m[2] < 60 ? `${p(+m[1])}:${m[2]}` : null
}

/** 一筆未紀錄餐次；缺日期時回傳 null。餐別不在允許值內時視為「不確定哪一餐」 */
function normGap(r: Record<string, unknown>): Omit<FoodGap, 'id'> | null {
  const date = parseDate(r.date)
  if (!date) return null
  const meal = str(r.meal)
  return { date, meal: (MEALS as readonly string[]).includes(meal ?? '') ? (meal as FoodGap['meal']) : null, note: str(r.note) }
}

/** 一筆飲食紀錄的欄位檢查與整理；缺日期、食物或熱量時回傳 null */
function normFood(r: Record<string, unknown>): Omit<FoodLog, 'id'> | null {
  const date = parseDate(r.date)
  const item = str(r.item)
  const kcal = num(r.kcal)
  if (!date || !item || kcal === null || kcal < 0) return null
  const nonNeg = (v: unknown) => { const n = num(v); return n !== null && n >= 0 ? n : null }
  const meal = str(r.meal)
  const source = str(r.source)
  const extra = r.extra && typeof r.extra === 'object' && !Array.isArray(r.extra) ? (r.extra as FoodLog['extra']) : {}
  return {
    date, time: parseTime(r.time),
    meal: (MEALS as readonly string[]).includes(meal ?? '') ? (meal as FoodLog['meal']) : null,
    item, amount: str(r.amount), kcal,
    protein_g: nonNeg(r.protein_g), fat_g: nonNeg(r.fat_g), sat_fat_g: nonNeg(r.sat_fat_g), carbs_g: nonNeg(r.carbs_g),
    sugar_g: nonNeg(r.sugar_g), fiber_g: nonNeg(r.fiber_g), sodium_mg: nonNeg(r.sodium_mg),
    extra,
    source: (FOOD_SOURCES as readonly string[]).includes(source ?? '') ? (source as FoodLog['source']) : null,
    note: str(r.note),
  }
}
const norm = (v: unknown) => String(v ?? '').replace(/\s|\(計算\)/g, '')

function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  const p = (n: number) => String(n).padStart(2, '0')
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v)
    return d ? `${d.y}-${p(d.m)}-${p(d.d)}` : null
  }
  if (v instanceof Date) return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`
  const m = String(v).trim().match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/)
  return m ? `${m[1]}-${p(+m[2])}-${p(+m[3])}` : null
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

const str = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim())

/** 找出表頭列並回傳 {欄名: index} 與資料列 */
function table(ws: XLSX.WorkSheet | undefined, required: string[]): { col: Map<string, number>; rows: unknown[][] } | null {
  if (!ws) return null
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null })
  for (let i = 0; i < Math.min(6, aoa.length); i++) {
    const names = (aoa[i] ?? []).map(norm)
    if (required.every((r) => names.includes(r))) {
      const col = new Map<string, number>()
      names.forEach((n, j) => { if (n && !col.has(n)) col.set(n, j) })
      return { col, rows: aoa.slice(i + 1) }
    }
  }
  return null
}

export interface ImportResult {
  data: Dataset
  skippedRef: number
  settingsFound: boolean
  /** 檔案裡有的設定（匯入時只覆蓋這些欄位，其他保留目前設定） */
  settingsPatch: Partial<Settings>
}

export function parseXlsx(buf: ArrayBuffer): ImportResult {
  const wb = XLSX.read(buf, { type: 'array' })
  const out: Dataset = { settings: structuredClone(DEFAULT_SETTINGS), workouts: [], daily_logs: [], body_metrics: [] }
  let skippedRef = 0
  let settingsFound = false
  const patch: Partial<Settings> = {}

  for (const cat of CATEGORIES) {
    const t = table(wb.Sheets[cat], ['日期', '動作'])
    if (!t) continue
    const get = (r: unknown[], k: string) => (t.col.has(k) ? r[t.col.get(k)!] : null)
    for (const r of t.rows) {
      const date = parseDate(get(r, '日期'))
      const exercise = str(get(r, '動作'))
      if (!date || !exercise) continue
      const note = str(get(r, '備註'))
      if (note?.includes('參考值')) { skippedRef++; continue }
      const sets: SetEntry[] = []
      for (let i = 1; t.col.has(`組${i}次數`); i++) {
        const kg = num(get(r, `組${i}kg`))
        const reps = num(get(r, `組${i}次數`))
        if (kg !== null || reps !== null) sets.push({ kg, reps })
      }
      while (sets.length && sets[sets.length - 1].reps === null) sets.pop()
      const fail = str(get(r, '最後一組力竭'))
      if (sets.length && (fail === '是' || fail === 'true' || fail === 'TRUE')) sets[sets.length - 1].failure = true
      const side = str(get(r, '側別'))
      out.workouts.push({
        date, category: cat as Category, exercise,
        side: (SIDES as readonly string[]).includes(side ?? '') ? (side as Side) : '雙',
        body_weight: num(get(r, '體重(kg)')), sets, note,
      })
    }
  }

  const lt = table(wb.Sheets['每日紀錄'], ['日期', '項目'])
  if (lt) {
    for (const r of lt.rows) {
      const date = parseDate(r[lt.col.get('日期')!])
      const item = str(r[lt.col.get('項目')!])
      if (date && item) out.daily_logs.push({ date, item, note: lt.col.has('備註') ? str(r[lt.col.get('備註')!]) : null })
    }
  }

  const bt = table(wb.Sheets['身體組成'], ['日期', '體重(kg)'])
  if (bt) {
    const pick = (r: unknown[], ...ks: string[]) => { for (const k of ks) if (bt.col.has(k)) return num(r[bt.col.get(k)!]); return null }
    for (const r of bt.rows) {
      const date = parseDate(r[bt.col.get('日期')!])
      const weight = pick(r, '體重(kg)')
      if (!date || weight === null) continue
      out.body_metrics.push({ date, weight, body_fat_pct: pick(r, '體脂率(%)', '體脂肪率(%)'), smm: pick(r, '骨骼肌量(kg)') })
    }
  }

  const ft = table(wb.Sheets['飲食明細'], ['日期', '食物', '熱量(kcal)'])
  if (ft) {
    out.food_logs = []
    for (const r of ft.rows) {
      const o: Record<string, unknown> = {}
      for (const [k, h] of FOOD_COLS) if (ft.col.has(h)) o[k] = r[ft.col.get(h)!]
      if (typeof o.extra === 'string') {
        try { o.extra = JSON.parse(o.extra) } catch { o.extra = {} }
      }
      const f = normFood(o)
      if (f) out.food_logs.push(f)
    }
  }
  const gt = table(wb.Sheets['未紀錄餐次'], ['日期', '餐別'])
  if (gt) {
    out.food_gaps = []
    for (const r of gt.rows) {
      const g = normGap({ date: r[gt.col.get('日期')!], meal: r[gt.col.get('餐別')!], note: gt.col.has('備註') ? r[gt.col.get('備註')!] : null })
      if (g) out.food_gaps.push(g)
    }
  }

  // 設定：網頁匯出的「設定」頁，或原始 Excel 的「使用說明／Cycle看板／動作清單」
  const st = table(wb.Sheets['設定'], ['類型', '名稱', '值'])
  if (st) {
    settingsFound = true
    const targets: Settings['cycle_targets'] = []
    const ex: Record<string, string[]> = {}
    const uni: string[] = []
    const bwl: string[] = []
    const versions: Settings['cycle_versions'] = []
    for (const r of st.rows) {
      const [k, name, val] = [str(r[0]), str(r[1]), r[2]]
      if (k === '身高(cm)' && num(val)) out.settings.height_cm = num(val)!
      if (k === '出生日期' && parseDate(val)) out.settings.birth_date = parseDate(val)!
      if (k === 'Cycle目標' && name) targets.push({ item: name, target: num(val) ?? 0 })
      if (k === '動作' && name && str(val)) (ex[name] ??= []).push(str(val)!)
      if (k === '單邊動作' && str(val)) uni.push(str(val)!)
      if (k === '自重動作' && str(val)) bwl.push(str(val)!)
      if (k === 'Cycle版本' && str(val)) {
        try {
          const v = JSON.parse(str(val)!)
          if (Array.isArray(v.targets)) versions.push({ from: parseKey(v.from), inclusive: !!v.inclusive, targets: v.targets })
        } catch {
          /* 格式錯誤的版本列略過 */
        }
      }
      if (name && ['目標重量', '目標組數', '目標次數', '目標起算日', '取消轉換日'].includes(k ?? '')) {
        const t = (out.settings.targets[name] ??= { weight: null, sets: null, reps: null, since: null, cancelled: null })
        if (k === '目標重量') t.weight = num(val)
        if (k === '目標組數') t.sets = num(val)
        if (k === '目標次數') t.reps = num(val)
        if (k === '目標起算日') t.since = parseDate(val)
        if (k === '取消轉換日') t.cancelled = parseDate(val)
      }
      if (k === '類別對應' && name && str(val) && (CATEGORIES as readonly string[]).includes(name)) out.settings.category_items[name as Category] = str(val)!
    }
    out.settings.unilateral = uni
    out.settings.bodyweight = bwl
    out.settings.cycle_versions = versions
    if (targets.length) out.settings.cycle_targets = targets
    for (const c of CATEGORIES) out.settings.exercises[c] = ex[c] ?? []
    // 網頁匯出的設定頁是完整設定
    Object.assign(patch, out.settings)
  } else {
    const guide = wb.Sheets['使用說明']
    if (guide) {
      const h = num(guide['C5']?.v)
      const b = parseDate(guide['C6']?.v)
      if (h) { patch.height_cm = h; settingsFound = true }
      if (b) patch.birth_date = b
    }
    const board = wb.Sheets['Cycle看板']
    if (board) {
      const targets: Settings['cycle_targets'] = []
      for (let r = 14; r <= 25; r++) {
        const item = str(board[`B${r}`]?.v)
        if (item) targets.push({ item, target: num(board[`C${r}`]?.v) ?? 0 })
      }
      if (targets.length) { patch.cycle_targets = targets; settingsFound = true }
    }
    const list = wb.Sheets['動作清單']
    if (list) {
      const exercises = { ...DEFAULT_SETTINGS.exercises }
      let found = false
      CATEGORIES.forEach((c, i) => {
        const colL = String.fromCharCode(65 + i)
        if (str(list[`${colL}1`]?.v) !== c) return
        const names: string[] = []
        for (let r = 2; r <= 13; r++) { const v = str(list[`${colL}${r}`]?.v); if (v) names.push(v) }
        if (names.length) { exercises[c] = names; found = true }
      })
      if (found) { patch.exercises = exercises; settingsFound = true }
    }
  }
  return { data: out, skippedRef, settingsFound, settingsPatch: patch }
}

export function parseJson(text: string): ImportResult {
  const j = JSON.parse(text)
  if (j.format !== 'fit-log') throw new Error('不是 fit-log 匯出的 JSON 檔')
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    ...j.settings,
    unilateral: j.settings?.unilateral ?? DEFAULT_SETTINGS.unilateral,
    bodyweight: j.settings?.bodyweight ?? DEFAULT_SETTINGS.bodyweight,
    category_items: { ...DEFAULT_SETTINGS.category_items, ...(j.settings?.category_items ?? {}) },
    targets: j.settings?.targets && typeof j.settings.targets === 'object' ? j.settings.targets : {},
    cycle_versions: Array.isArray(j.settings?.cycle_versions) ? j.settings.cycle_versions : [],
  }
  type R = Record<string, unknown>
  // 只取需要的欄位（不帶 id／user_id，避免和資料庫衝突）
  const workouts = ((j.workouts ?? []) as R[]).map((w) => ({
    date: String(w.date), category: w.category as Category, exercise: String(w.exercise),
    side: (SIDES as readonly string[]).includes(String(w.side)) ? (w.side as Side) : '雙',
    body_weight: num(w.body_weight), sets: Array.isArray(w.sets) ? (w.sets as SetEntry[]) : [], note: str(w.note),
  }))
  const daily_logs = ((j.daily_logs ?? []) as R[]).map((l) => ({ date: String(l.date), item: String(l.item), note: str(l.note) }))
  const body_metrics = ((j.body_metrics ?? []) as R[]).map((b) => ({
    date: String(b.date), weight: num(b.weight), body_fat_pct: num(b.body_fat_pct), smm: num(b.smm),
  }))
  const food_logs = Array.isArray(j.food_logs)
    ? (j.food_logs as R[]).map(normFood).filter((f): f is Omit<FoodLog, 'id'> => f !== null)
    : undefined
  const food_gaps = Array.isArray(j.food_gaps)
    ? (j.food_gaps as R[]).map(normGap).filter((g): g is Omit<FoodGap, 'id'> => g !== null)
    : undefined
  return {
    data: { settings, workouts, daily_logs, body_metrics, ...(food_logs ? { food_logs } : {}), ...(food_gaps ? { food_gaps } : {}) },
    skippedRef: 0,
    settingsFound: !!j.settings,
    settingsPatch: j.settings ? settings : {},
  }
}
