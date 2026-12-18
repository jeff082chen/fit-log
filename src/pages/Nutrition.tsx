import { Scene, feelings, useScenes } from '../ui/Scenes'
// 飲食：單日合計與目標進度、餐別明細（可新增、修改、刪除）、期間平均與趨勢

import { useMemo, useState } from 'react'
import MealTools from './MealTools'
import { resolveGap, deleteFood, saveFood, today as todayStr, type FoodInput } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { bodyWeightOn, daysBetween, weekStart } from '../domain/metrics'
import {
  addDays,
  avgDays,
  FOOD_SOURCES,
  foodDays,
  gapLabel,
  goalProgress,
  groupMeals,
  isComplete,
  macroPct,
  MEALS,
  NUTRIENTS,
  previousMonth,
  rollingKcal,
  type DayNutrition,
  type FoodLog,
  type GoalProgress,
  type Meal,
  type NutrientKey,
} from '../domain/nutrition'
import type { Settings } from '../domain/types'
import LineChart from '../ui/LineChart'
import { fmtDate, Sheet, toast } from '../ui/kit'

const RANGES = [
  { label: '7天', days: 7 },
  { label: '30天', days: 30 },
  { label: '90天', days: 90 },
  { label: '全部', days: Infinity },
  { label: '上週', days: 7 },
  { label: '上月', days: null },
]
const WEEK = ['日', '一', '二', '三', '四', '五', '六']
const COLOR = { kcal: '#2f6fd6', p: '#d6455d', f: '#e8892b', c: '#2a9d6f' }

const r0 = (v: number) => Math.round(v).toLocaleString()
const r1 = (v: number) => (Math.round(v * 10) / 10).toString()
const weekday = (d: string) => WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]

// Subjective feedback is optional and private to this browser, never inferred from nutrition totals.
function MealScene({ userId, date, labels }: { userId: string; date: string; labels: string[] }) {
  const [choice, choose] = useState('')
  const meal = labels.includes(choice) ? choice : labels.at(-1)
  const id = 'fitlog.feeling.' + userId + '.' + date + '.' + meal
  const [values, update] = useState<Record<string, string>>({})
  let saved = values[id]
  if (saved === undefined) {
    try {
      saved = localStorage.getItem(id) ?? ''
    } catch {
      saved = ''
    }
  }
  const selected = feelings.find((v) => v === saved)
  const enabled = useScenes()
  if (!enabled) return null
  return (
    <section className="meal-scene">
      <Scene pose={selected ?? '吃飯'} className="paper-cover" />
      {meal && (
        <div className="meal-rating">
          <div className="row between">
            <label>
              <select aria-label="感受所屬餐別" value={meal} onChange={(e) => choose(e.target.value)}>
                {labels.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>{' '}
              餐後感受
            </label>
            <small className="muted">選填 · 僅存本機</small>
          </div>
          <div className="feelings">
            {feelings.map((v) => (
              <button
                key={v}
                aria-pressed={selected === v}
                onClick={() => {
                  const value = v === selected ? '' : v
                  update((prev) => ({ ...prev, [id]: value }))
                  try {
                    if (value) localStorage.setItem(id, value)
                    else localStorage.removeItem(id)
                  } catch {
                    toast('瀏覽器無法保存，這次只暫時顯示')
                  }
                }}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

export default function Nutrition({ userId }: { userId: string }) {
  const data = useDB()
  const store = useStore()
  const today = todayStr()
  const [editing, setEditing] = useState<FoodLog | 'new' | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const date = picked ?? today
  const pick = (d: string) => setPicked(!d || d === today ? null : d)
  const [range, setRange] = useState(1)

  const days = useMemo(() => foodDays(data.foods, data.gaps), [data.foods, data.gaps])
  // 有餐次未紀錄的日子合計偏低：不列入平均、移動平均與趨勢圖
  const rolling = useMemo(() => rollingKcal(days.filter((d) => isComplete(d) && d.date < today)), [days, today])
  const todaysFoods = data.foods.filter((f) => f.date === date)
  const dayGaps = data.gaps.filter((x) => x.date === date)
  const bw = useMemo(() => (d: string) => bodyWeightOn(data.body, d), [data.body])
  const day = days.find((d) => d.date === date)
  const meals = useMemo(() => groupMeals(data.foods.filter((f) => f.date === date)), [data.foods, date])

  // 往前 N 個已結束的日曆日；今日只在上方即時追蹤。
  const selected = RANGES[range]
  const month = previousMonth(today)
  const length = selected.days ?? month.days
  const span = Number.isFinite(length) ? length : days.length ? Math.max(0, daysBetween(days[0].date, today)) : 0
  const until = selected.label === '上月' ? month.until : selected.label === '上週' ? weekStart(today) : today
  const inRange = (d: string) => d < until && daysBetween(d, until) <= span
  const rDays = days.filter((d) => inRange(d.date))
  const rFull = rDays.filter((d) => isComplete(d) && d.count)
  const nGap = rDays.filter((d) => !isComplete(d)).length
  const avg = avgDays(rFull)
  const validDates = new Set(rFull.map((d) => d.date))
  const foods = data.foods.filter((f) => validDates.has(f.date))
  const estimated = foods.filter((f) => f.source === '估算')
  const total = foods.reduce((a, f) => a + f.kcal, 0)
  const estimatedKcal = estimated.reduce((a, f) => a + f.kcal, 0)
  const progress = rFull.map((d) => goalProgress(d, data.settings.nutrition_targets))
  const ppk = rFull
    .filter((d) => !d.unknown.protein_g)
    .map((d) => ({ d, w: bw(d.date) }))
    .filter((x) => x.w)
  const avgPpk = ppk.length ? ppk.reduce((a, x) => a + x.d.sum.protein_g / x.w!, 0) / ppk.length : null

  return (
    <div className="page meal-page">
      <MealScene key={date} date={date} userId={userId} labels={meals.map((m) => m.label)} />
      <section className="card">
        <div className="row between">
          <button className="ghost small-btn" aria-label="前一天" onClick={() => pick(addDays(date, -1))}>
            ◀
          </button>
          <input type="date" value={date} max={today} onChange={(e) => pick(e.target.value)} />
          <span className="muted small">週{weekday(date)}</span>
          <button className="ghost small-btn" aria-label="後一天" disabled={date >= today} onClick={() => pick(addDays(date, 1))}>
            ▶
          </button>
        </div>
        {date !== today && (
          <div className="row between not-today">
            <span>正在看 {fmtDate(date)}</span>
            <button type="button" className="ghost small-btn" onClick={() => setPicked(null)}>
              回到今天
            </button>
          </div>
        )}
        <MealTools key={date} date={date} onAdd={() => setEditing('new')} />
        {dayGaps.length > 0 && (
          <div className="hint warn gap-note">
            <b>{day?.gaps.map(gapLabel).join('、')}未紀錄</b>：這天的合計不完整，實際攝取比顯示的多；不列入平均與趨勢圖。
            {dayGaps.map((x) => (
              <div key={x.id} className="row between small">
                <span>
                  {gapLabel(x.meal)} {x.note}
                </span>
                <button
                  className="link-btn"
                  onClick={() => {
                    if (confirm('確認這餐已補齊或標記錯誤？解除後會重新納入統計。')) resolveGap(store, x.id)
                  }}
                >
                  解除標記
                </button>
              </div>
            ))}
          </div>
        )}
        {day && day.count > 0 ? (
          <>
            <DaySummary day={day} weight={bw(date)} goals={data.settings.nutrition_targets} />
            <p className="small muted">
              估算 {todaysFoods.filter((f) => f.source === '估算').length}/{day.count} 項
              {todaysFoods.some((f) => f.extra?.portion_confidence === '低') && ' · 有份量待確認，請展開品項核對'}
            </p>
          </>
        ) : (
          <p className="muted">這天沒有飲食紀錄</p>
        )}
      </section>

      {meals.map((g) => (
        <section className="card" key={g.label}>
          <div className="row between">
            <h3>{g.label}</h3>
            <span className="muted small">{r0(g.kcal)} kcal</span>
          </div>
          {g.items.map((f) => (
            <FoodRow key={f.id} f={f} onEdit={() => setEditing(f)} />
          ))}
        </section>
      ))}

      {editing && <FoodEditor food={editing === 'new' ? null : editing} date={date} onClose={() => setEditing(null)} />}

      <section className="card">
        <div className="seg small">
          {RANGES.map((r, i) => (
            <button key={r.label} className={i === range ? 'on' : ''} onClick={() => setRange(i)}>
              {r.label}
            </button>
          ))}
        </div>
        {rDays.length ? (
          <>
            <p className="muted small">
              {fmtDate(addDays(until, -span))} – {fmtDate(addDays(until, -1))} · 不含今天。{span} 天中，{rFull.length} 天有紀錄且未標漏記，
              {nGap} 天漏記，{span - rDays.length} 天無紀錄。
            </p>
            {avg ? (
              <>
                <div className="stats">
                  <Stat label="熱量" v={r0(avg.kcal)} unit="kcal" sub={avg.n + ' 天'} />
                  {(['protein_g', 'fat_g', 'carbs_g'] as const).map((k, i) => (
                    <Stat
                      key={k}
                      label={['蛋白質', '脂肪', '碳水'][i]}
                      v={avg.sum[k] === null ? '—' : r1(avg.sum[k])}
                      unit="g"
                      sub={avg.known[k] + ' 天'}
                    />
                  ))}
                </div>
                {avgPpk !== null && (
                  <p className="small muted">
                    平均蛋白質 {avgPpk.toFixed(2)} g/kg（{ppk.length} 天有可用體重與蛋白質資料）
                  </p>
                )}
                <p className="small muted">
                  採計 {foods.length} 項，估算 {estimated.length} 項
                  {total > 0 && '（占熱量 ' + Math.round((100 * estimatedKcal) / total) + '%）'}。未標漏記不保證整天記全。
                </p>
                <details className="nutrition-coverage">
                  <summary>營養素平均與目標達成天數</summary>
                  <p className="small muted">
                    標示 {foods.filter((f) => f.source === '標示').length} 項 · 官方 {foods.filter((f) => f.source === '官方').length} 項 ·
                    估算 {estimated.length} 項 · 未標 {foods.filter((f) => !f.source).length} 項
                  </p>
                  <p className="small muted">逐項排除有未知值的日子。達標天數以目前目標回看。</p>
                  {NUM_FIELDS.map(({ key, label, unit }) => {
                    const v = key === 'kcal' ? avg.kcal : avg.sum[key]
                    const count = key === 'kcal' ? avg.n : avg.known[key]
                    const ok = progress.filter(
                      (gs, i) => (key === 'kcal' || !rFull[i].unknown[key]) && gs.some((g) => g.key === key && g.status === 'ok'),
                    ).length
                    return (
                      <div className="coverage-row small" key={key}>
                        <span>{label}</span>
                        <b>{v === null ? '—' : r1(v) + ' ' + unit}</b>
                        <span>
                          {count && data.settings.nutrition_targets[key] > 0 ? '達標 ' + ok + '/' + count + ' 天' : count + ' 天可用'}
                        </span>
                      </div>
                    )
                  })}
                  {NUTRIENTS.some(({ key }) => avg.known[key] < avg.n) && (
                    <p className="muted small">0 天可用代表沒有整天的完整數字。點下方日期查看當日已知下限。</p>
                  )}
                </details>
                <h3>每日熱量</h3>
                <LineChart
                  series={[
                    { name: '每日', color: COLOR.kcal, points: rFull.map((d) => ({ x: d.date, y: d.kcal })), digits: 0 },
                    { name: '7 日平均', color: '#8aa4d6', points: rolling.filter((p) => inRange(p.x)), dashed: true },
                  ]}
                />
                <h3>三大營養素（g）</h3>
                <LineChart
                  series={[
                    {
                      name: '蛋白質',
                      color: COLOR.p,
                      points: rFull.filter((d) => !d.unknown.protein_g).map((d) => ({ x: d.date, y: d.sum.protein_g })),
                      digits: 0,
                    },
                    {
                      name: '脂肪',
                      color: COLOR.f,
                      points: rFull.filter((d) => !d.unknown.fat_g).map((d) => ({ x: d.date, y: d.sum.fat_g })),
                      digits: 0,
                    },
                    {
                      name: '碳水',
                      color: COLOR.c,
                      points: rFull.filter((d) => !d.unknown.carbs_g).map((d) => ({ x: d.date, y: d.sum.carbs_g })),
                      digits: 0,
                    },
                  ]}
                />
              </>
            ) : (
              <p className="muted">這段期間還沒有可計算平均的過往紀錄</p>
            )}
            <table className="tbl">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>熱量</th>
                  <th>蛋白</th>
                  <th>脂肪</th>
                  <th>碳水</th>
                  <th>項</th>
                </tr>
              </thead>
              <tbody>
                {[...rDays].reverse().map((d) => (
                  <tr
                    key={d.date}
                    className={`click ${d.date === date ? 'sel' : ''}`}
                    onClick={() => {
                      pick(d.date)
                      window.scrollTo(0, 0)
                    }}
                  >
                    <td>
                      {fmtDate(d.date)} {weekday(d.date)}
                      {!isComplete(d) && (
                        <span className="tag gap" title={`${d.gaps.map(gapLabel).join('、')}未紀錄`}>
                          缺
                        </span>
                      )}
                    </td>
                    <td>{d.count === 0 ? '—' : `${isComplete(d) ? '' : '≥'}${r0(d.kcal)}`}</td>
                    <td>{g(d, 'protein_g')}</td>
                    <td>{g(d, 'fat_g')}</td>
                    <td>{g(d, 'carbs_g')}</td>
                    <td>{d.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {nGap > 0 && <p className="muted small">「缺」＝這天有餐次未紀錄，合計偏低</p>}
          </>
        ) : (
          <p className="muted">{span > 0 && `${fmtDate(addDays(until, -span))} – ${fmtDate(addDays(until, -1))} · `}這段期間沒有紀錄</p>
        )}
      </section>
    </div>
  )
}

/** 合計值；有品項缺資料或有餐次未紀錄時加「≥」，全部品項都缺（或沒有品項）時顯示「—」 */
function g(d: DayNutrition, k: NutrientKey): string {
  if (d.unknown[k] >= d.count) return '—'
  return `${d.unknown[k] || !isComplete(d) ? '≥' : ''}${r0(d.sum[k])}`
}

function DaySummary({ day, weight, goals }: { day: DayNutrition; weight: number | null; goals: Settings['nutrition_targets'] }) {
  const pct = isComplete(day) ? macroPct(day) : null
  const progress = goalProgress(day, goals)
  const anyUnknown = NUTRIENTS.some((n) => day.unknown[n.key] > 0)
  return (
    <>
      <div className="kcal-big">
        {isComplete(day) ? '' : '≥'}
        {r0(day.kcal)}
        <small>kcal</small>
        <span className="muted small">・{day.count} 項</span>
      </div>
      {pct && (
        <div className="macro-bar" aria-hidden>
          <i style={{ width: `${pct.p * 100}%`, background: COLOR.p }} />
          <i style={{ width: `${pct.f * 100}%`, background: COLOR.f }} />
          <i style={{ width: `${pct.c * 100}%`, background: COLOR.c }} />
        </div>
      )}
      <div className="stats three">
        <Stat
          label="蛋白質"
          v={g(day, 'protein_g')}
          unit="g"
          color={COLOR.p}
          sub={[
            pct && `${Math.round(pct.p * 100)}%`,
            weight && isComplete(day) && !day.unknown.protein_g && `${(day.sum.protein_g / weight).toFixed(2)} g/kg`,
          ]
            .filter(Boolean)
            .join('・')}
        />
        <Stat label="脂肪" v={g(day, 'fat_g')} unit="g" color={COLOR.f} sub={pct ? `${Math.round(pct.f * 100)}%` : undefined} />
        <Stat label="碳水" v={g(day, 'carbs_g')} unit="g" color={COLOR.c} sub={pct ? `${Math.round(pct.c * 100)}%` : undefined} />
      </div>
      <div className="nut-grid small">
        {NUTRIENTS.filter((n) => !['protein_g', 'fat_g', 'carbs_g'].includes(n.key)).map((n) => (
          <span key={n.key}>
            <span className="muted">{n.label}</span> {g(day, n.key)} {n.unit}
          </span>
        ))}
      </div>
      {(anyUnknown || !isComplete(day)) && (
        <p className="muted small">「≥」＝{isComplete(day) ? '有品項缺這項資料' : '有餐次未紀錄或品項缺資料'}，合計為下限</p>
      )}
      {progress.length ? (
        <div className="goals">
          {progress.map((p) => (
            <Goal key={p.key} p={p} why={isComplete(day) ? '部分缺資料' : '有餐未紀錄'} />
          ))}
        </div>
      ) : (
        <p className="muted small">可在「設定」頁填入每日目標，這裡會顯示進度。</p>
      )}
    </>
  )
}

function Goal({ p, why }: { p: GoalProgress; why: string }) {
  const fmt = (v: number) => (p.unit === 'g' ? r1(v) : r0(v))
  const v = p.value ?? 0
  const diff = Math.abs(p.target - v)
  const st =
    p.value === null
      ? '沒有資料'
      : p.status === 'unknown'
        ? '資料不完整'
        : p.status === 'over'
          ? `超過 ${fmt(v - p.target)}`
          : p.kind === 'max'
            ? `剩 ${fmt(diff)}`
            : p.status === 'ok'
              ? '達成'
              : `還差 ${fmt(diff)}`
  return (
    <div className={`goal ${p.status} ${p.kind}`}>
      <div className="row between">
        <span>
          {p.label}
          <span className="muted small">
            {' '}
            {p.value === null ? '—' : `${p.partial ? '≥' : ''}${fmt(v)}`} / {fmt(p.target)} {p.unit}
          </span>
        </span>
        <span className="st">
          {st}
          {p.partial && <span className="muted">・{why}</span>}
        </span>
      </div>
      <div className="bar">
        <i style={{ width: `${Math.min(100, (v / p.target) * 100)}%` }} />
      </div>
    </div>
  )
}

function FoodRow({ f, onEdit }: { f: FoodLog; onEdit: () => void }) {
  const [open, setOpen] = useState(false)
  const v = (x: number | null, unit = 'g') => (x === null ? '—' : `${r1(x)} ${unit}`)
  return (
    <div className="food" onClick={() => setOpen(!open)}>
      <div className="row between">
        <span className="grow">
          {f.time && <span className="muted small">{f.time} </span>}
          {f.item}
          {f.amount && <span className="muted small">（{f.amount}）</span>}
          {f.source && <span className={`tag src ${f.source === '估算' ? 'est' : ''}`}>{f.source}</span>}
        </span>
        <b>{r0(f.kcal)}</b>
      </div>
      <div className="muted small">
        蛋白 {v(f.protein_g)}・脂肪 {v(f.fat_g)}・碳水 {v(f.carbs_g)}
      </div>
      {open && (
        <div className="food-detail small">
          {NUTRIENTS.filter((n) => !['protein_g', 'fat_g', 'carbs_g'].includes(n.key)).map((n) => (
            <span key={n.key}>
              {n.label} {v(f[n.key], n.unit)}
            </span>
          ))}
          {Object.entries(f.extra).map(([k, x]) => (
            <span key={k}>
              {k === 'portion_confidence' ? '份量把握度' : k === 'origin' ? '紀錄方式' : k} {String(x)}
            </span>
          ))}
          {f.note && <p className="muted">{f.note}</p>}
          <button
            className="link-btn"
            onClick={(e) => {
              e.stopPropagation()
              onEdit()
            }}
          >
            修改或刪除
          </button>
        </div>
      )}
    </div>
  )
}

function Stat({ label, v, unit, sub, color }: { label: string; v: string; unit?: string; sub?: string; color?: string }) {
  return (
    <div className="stat">
      <div className="muted small" style={color ? { color } : undefined}>
        {label}
      </div>
      <div className="big">
        {v}
        {unit && <small>{unit}</small>}
      </div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  )
}

const NUM_FIELDS: { key: NutrientKey | 'kcal'; label: string; unit: string }[] = [
  { key: 'kcal', label: '熱量', unit: 'kcal' },
  ...NUTRIENTS,
]

/** 新增或修改一項食物；營養素留空＝不知道（不是 0） */
function FoodEditor({ food, date, onClose }: { food: FoodLog | null; date: string; onClose: () => void }) {
  const store = useStore()
  const [v, setV] = useState<FoodInput>(
    food ?? {
      date,
      time: null,
      meal: null,
      item: '',
      amount: null,
      kcal: 0,
      protein_g: null,
      fat_g: null,
      sat_fat_g: null,
      carbs_g: null,
      sugar_g: null,
      fiber_g: null,
      sodium_mg: null,
      source: '估算',
      note: null,
    },
  )
  const set = (patch: Partial<FoodInput>) => setV({ ...v, ...patch })
  const [numbers, setNumbers] = useState(() => Object.fromEntries(NUM_FIELDS.map(({ key }) => [key, String(food?.[key] ?? '')])))
  const parse = (t: string) => (t.trim() === '' ? null : Number(t.trim().replace(',', '.')))
  const invalid = NUM_FIELDS.some(({ key }) => {
    const n = parse(numbers[key])
    return n === null ? key === 'kcal' : !Number.isFinite(n) || n < 0
  })
  const save = () => {
    if (invalid || v.date > todayStr() || !v.item.trim()) return
    const values = Object.fromEntries(NUM_FIELDS.map(({ key }) => [key, parse(numbers[key])]))
    const { item, date, time, meal, amount, source, note } = v
    saveFood(store, { item: item.trim(), date, time, meal, amount, source, note, ...values, id: food?.id } as FoodInput & {
      id?: string | number
    })
    toast(food ? '已更新' : '已新增')
    onClose()
  }
  return (
    <Sheet title={food ? '修改食物' : '新增食物'} onClose={onClose}>
      <label>
        品項
        <input value={v.item} onChange={(e) => set({ item: e.target.value })} />
      </label>
      <div className="grid3">
        <label>
          日期
          <input type="date" max={todayStr()} value={v.date} onChange={(e) => e.target.value && set({ date: e.target.value })} />
        </label>
        <label>
          時間
          <input type="time" value={v.time ?? ''} onChange={(e) => set({ time: e.target.value || null })} />
        </label>
        <label>
          餐別
          <select value={v.meal ?? ''} onChange={(e) => set({ meal: (e.target.value || null) as Meal | null })}>
            <option value="">未指定</option>
            {MEALS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        份量
        <input value={v.amount ?? ''} onChange={(e) => set({ amount: e.target.value || null })} />
      </label>
      <div className="grid2">
        {NUM_FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}（{f.unit}）
            <input
              inputMode="decimal"
              value={numbers[f.key]}
              placeholder={f.key === 'kcal' ? '必填' : '不知道'}
              onChange={(e) => setNumbers({ ...numbers, [f.key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <label>
        來源
        <select value={v.source ?? ''} onChange={(e) => set({ source: (e.target.value || null) as FoodInput['source'] })}>
          <option value="">未指定</option>
          {FOOD_SOURCES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label>
        備註
        <input value={v.note ?? ''} onChange={(e) => set({ note: e.target.value || null })} />
      </label>
      <button className="primary" disabled={invalid || !v.item.trim() || v.date > todayStr()} onClick={save}>
        {food ? '儲存' : '新增'}
      </button>
      {food && (
        <button
          className="danger"
          onClick={() => {
            deleteFood(store, food.id)
            toast('已刪除', () => saveFood(store, { ...food, id: undefined }))
            onClose()
          }}
        >
          刪除
        </button>
      )}
    </Sheet>
  )
}
