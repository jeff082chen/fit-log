// 飲食：單日合計與目標進度、餐別明細（可新增、修改、刪除）、期間平均與趨勢

import { useMemo, useState } from 'react'
import { deleteFood, saveFood, today as todayStr, type FoodInput } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { bodyWeightOn, daysBetween } from '../domain/metrics'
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
]
const WEEK = ['日', '一', '二', '三', '四', '五', '六']
const COLOR = { kcal: '#2f6fd6', p: '#d6455d', f: '#e8892b', c: '#2a9d6f' }

const r0 = (v: number) => Math.round(v).toLocaleString()
const r1 = (v: number) => (Math.round(v * 10) / 10).toString()
const weekday = (d: string) => WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]

export default function Nutrition() {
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
  const dayGaps = data.gaps.filter((x) => x.date === date)
  const bw = useMemo(() => (d: string) => bodyWeightOn(data.body, d), [data.body])
  const day = days.find((d) => d.date === date)
  const meals = useMemo(() => groupMeals(data.foods.filter((f) => f.date === date)), [data.foods, date])

  const inRange = (d: string) => d <= today && daysBetween(d, today) < RANGES[range].days
  const rDays = days.filter((d) => inRange(d.date))
  const rFull = rDays.filter((d) => isComplete(d) && d.date < today)
  const nGap = rDays.filter((d) => !isComplete(d)).length
  const avg = avgDays(rFull)
  const span = Number.isFinite(RANGES[range].days) ? RANGES[range].days : days.length ? daysBetween(days[0].date, today) + 1 : 0
  const partial = (k: NutrientKey) => rFull.some((d) => d.unknown[k] > 0)
  const ppk = rFull.map((d) => ({ d, w: bw(d.date) })).filter((x) => x.w)
  const avgPpk = ppk.length ? ppk.reduce((a, x) => a + x.d.sum.protein_g / (x.w as number), 0) / ppk.length : null

  if (!data.foods.length && !data.gaps.length)
    return (
      <div className="page">
        <section className="card">
          <h2>飲食</h2>
          <p className="muted">還沒有飲食紀錄。</p>
          <p className="muted small">把餐點的照片或文字描述傳給 Claude，它會判斷份量與營養成分後直接寫入；也可以在這裡手動新增。</p>
          <button className="ghost" onClick={() => setEditing('new')}>
            ＋ 新增一項
          </button>
        </section>
        {editing && <FoodEditor food={editing === 'new' ? null : editing} date={date} onClose={() => setEditing(null)} />}
      </div>
    )

  return (
    <div className="page">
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
        {dayGaps.length > 0 && (
          <div className="hint warn gap-note">
            <b>{day?.gaps.map(gapLabel).join('、')}未紀錄</b>：這天的合計不完整，實際攝取比顯示的多；不列入平均與趨勢圖。
            {dayGaps
              .filter((x) => x.note)
              .map((x) => (
                <div key={x.id} className="small">
                  {gapLabel(x.meal)}：{x.note}
                </div>
              ))}
          </div>
        )}
        {day && day.count > 0 ? (
          <DaySummary day={day} weight={bw(date)} goals={data.settings.nutrition_targets} />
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

      <button className="ghost" onClick={() => setEditing('new')}>
        ＋ 新增一項（{fmtDate(date)}）
      </button>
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
              {span} 天中有 {rFull.length} 天有紀錄且未標缺餐
              {nGap > 0 && `、${nGap} 天有餐次未紀錄（不列入平均與圖表）`}。今日尚未結束，不列入平均與趨勢。
              {NUTRIENTS.some((n) => partial(n.key)) ? '「≥」＝部分品項缺資料，數值為下限' : ''}
            </p>
            {avg ? (
              <>
                <div className="stats">
                  <Stat label="熱量" v={r0(avg.kcal)} unit="kcal" />
                  <Stat
                    label="蛋白質"
                    v={`${partial('protein_g') ? '≥' : ''}${r0(avg.sum.protein_g)}`}
                    unit="g"
                    sub={avgPpk !== null && !partial('protein_g') ? `${avgPpk.toFixed(2)} g/kg` : undefined}
                  />
                  <Stat label="脂肪" v={`${partial('fat_g') ? '≥' : ''}${r0(avg.sum.fat_g)}`} unit="g" />
                  <Stat label="碳水" v={`${partial('carbs_g') ? '≥' : ''}${r0(avg.sum.carbs_g)}`} unit="g" />
                </div>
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
          <p className="muted">這段期間沒有紀錄</p>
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
  const pct = macroPct(day)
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
              {k} {String(x)}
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

const NUM_FIELDS: { key: NutrientKey | 'kcal'; label: string; unit: string }[] = [{ key: 'kcal', label: '熱量', unit: 'kcal' }, ...NUTRIENTS]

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
    if (invalid) return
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
          <input type="date" value={v.date} onChange={(e) => e.target.value && set({ date: e.target.value })} />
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
      <button className="primary" disabled={invalid || !v.item.trim()} onClick={save}>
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
