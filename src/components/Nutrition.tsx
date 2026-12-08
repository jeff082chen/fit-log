import { useMemo, useState } from 'react'
import type { PageProps } from '../App'
import { useToday } from '../hooks'
import { addDays, avgDays, bodyWeightLookup, daysBetween, fmtDate, foodDays, gapLabel, goalProgress, groupMeals, isComplete, macroPct, rollingKcal, type DayNutrition, type GoalProgress } from '../logic'
import { NUTRIENTS, type FoodLog, type NutrientKey, type Settings } from '../types'
import LineChart from './LineChart'

// xlsx 套件較大，只在匯出時才載入
const io = () => import('../io')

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
const weekday = (d: string) => WEEK[new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay()]

export default function Nutrition({ data }: PageProps) {
  const today = useToday()
  const [picked, setPicked] = useState<string | null>(null)
  const date = picked ?? today
  const pick = (d: string) => setPicked(!d || d === today ? null : d)
  const [range, setRange] = useState(1)
  const [busy, setBusy] = useState(false)

  const days = useMemo(() => foodDays(data.foods, data.gaps), [data.foods, data.gaps])
  // 有餐次未紀錄的日子合計偏低：不列入平均、移動平均與趨勢圖
  const rolling = useMemo(() => rollingKcal(days.filter(isComplete)), [days])
  const dayGaps = data.gaps.filter((x) => x.date === date)
  const bw = useMemo(() => bodyWeightLookup(data.body), [data.body])
  const day = days.find((d) => d.date === date)
  const meals = useMemo(() => groupMeals(data.foods.filter((f) => f.date === date)), [data.foods, date])

  const inRange = (d: string) => d <= today && daysBetween(d, today) < RANGES[range].days
  const rDays = days.filter((d) => inRange(d.date))
  const rFull = rDays.filter(isComplete)
  const nGap = rDays.length - rFull.length
  const avg = avgDays(rFull)
  const span = Number.isFinite(RANGES[range].days) ? RANGES[range].days : days.length ? daysBetween(days[0].date, today) + 1 : 0
  const partial = (k: NutrientKey) => rFull.some((d) => d.unknown[k] > 0)
  const ppk = rFull.map((d) => ({ d, w: bw(d.date) })).filter((x) => x.w)
  const avgPpk = ppk.length ? ppk.reduce((a, x) => a + x.d.sum.protein_g / (x.w as number), 0) / ppk.length : null

  const exportFood = async () => {
    setBusy(true)
    try {
      ;(await io()).exportFoodXlsx(data.foods, data.gaps, bw)
    } catch (e) {
      alert(`匯出失敗：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  if (!data.foods.length && !data.gaps.length)
    return (
      <div className="page">
        <section className="card">
          <h2>飲食</h2>
          <p className="muted">還沒有飲食紀錄。</p>
          <p className="muted small">把餐點的照片或文字描述傳給 Claude，它會判斷份量與營養成分後直接寫入；這一頁負責查詢、趨勢與匯出。</p>
        </section>
      </div>
    )

  return (
    <div className="page">
      <section className="card">
        <div className="row between">
          <button className="ghost small-btn" aria-label="前一天" onClick={() => pick(addDays(date, -1))}>◀</button>
          <input type="date" value={date} max={today} onChange={(e) => pick(e.target.value)} />
          <span className="muted small">週{weekday(date)}</span>
          <button className="ghost small-btn" aria-label="後一天" disabled={date >= today} onClick={() => pick(addDays(date, 1))}>▶</button>
        </div>
        {date !== today && (
          <div className="row between not-today">
            <span>正在看 {fmtDate(date)}</span>
            <button type="button" className="ghost small-btn" onClick={() => setPicked(null)}>回到今天</button>
          </div>
        )}
        {dayGaps.length > 0 && (
          <div className="hint warn gap-note">
            <b>{day?.gaps.map(gapLabel).join('、')}未紀錄</b>：這天的合計不完整，實際攝取比顯示的多；不列入平均與趨勢圖。
            {dayGaps.filter((x) => x.note).map((x) => (
              <div key={x.id} className="small">{gapLabel(x.meal)}：{x.note}</div>
            ))}
          </div>
        )}
        {day && day.count > 0 ? <DaySummary day={day} weight={bw(date)} goals={data.settings.nutrition_targets} /> : <p className="muted">這天沒有飲食紀錄</p>}
      </section>

      {meals.map((g) => (
        <section className="card" key={g.label}>
          <div className="row between">
            <h3>{g.label}</h3>
            <span className="muted small">{r0(g.kcal)} kcal</span>
          </div>
          {g.items.map((f) => (
            <FoodRow key={f.id} f={f} />
          ))}
        </section>
      ))}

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
              {span} 天中有 {rFull.length} 天完整紀錄
              {nGap > 0 && `、${nGap} 天有餐次未紀錄（不列入平均與圖表）`}；平均只算完整紀錄的日子
              {NUTRIENTS.some((n) => partial(n.key)) ? '。「≥」＝部分品項缺資料，數值為下限' : ''}
            </p>
            {avg ? (<>
            <div className="stats">
              <Stat label="熱量" v={r0(avg.kcal)} unit="kcal" />
              <Stat label="蛋白質" v={`${partial('protein_g') ? '≥' : ''}${r0(avg.sum.protein_g)}`} unit="g" sub={avgPpk !== null ? `${avgPpk.toFixed(2)} g/kg` : undefined} />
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
                { name: '蛋白質', color: COLOR.p, points: rFull.map((d) => ({ x: d.date, y: d.sum.protein_g })), digits: 0 },
                { name: '脂肪', color: COLOR.f, points: rFull.map((d) => ({ x: d.date, y: d.sum.fat_g })), digits: 0 },
                { name: '碳水', color: COLOR.c, points: rFull.map((d) => ({ x: d.date, y: d.sum.carbs_g })), digits: 0 },
              ]}
            />
            </>) : <p className="muted">這段期間沒有完整紀錄的日子</p>}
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
                  <tr key={d.date} className={`click ${d.date === date ? 'sel' : ''}`} onClick={() => { pick(d.date); window.scrollTo(0, 0) }}>
                    <td>
                      {fmtDate(d.date).slice(5)} {weekday(d.date)}
                      {!isComplete(d) && <span className="tag gap" title={`${d.gaps.map(gapLabel).join('、')}未紀錄`}>缺</span>}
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

      <section className="card">
        <h2>匯出</h2>
        <p className="muted small">飲食 {data.foods.length} 筆、未紀錄餐次 {data.gaps.length} 筆。Excel 含「飲食明細」「每日營養」「未紀錄餐次」三頁。</p>
        <button className="primary full" disabled={busy} onClick={exportFood}>
          {busy ? '產生中…' : '匯出飲食 Excel'}
        </button>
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
        <Stat label="蛋白質" v={g(day, 'protein_g')} unit="g" color={COLOR.p}
          sub={[pct && `${Math.round(pct.p * 100)}%`, weight && !day.unknown.protein_g && `${(day.sum.protein_g / weight).toFixed(2)} g/kg`].filter(Boolean).join('・')} />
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
        <p className="muted small">可在「資料」頁的設定填入每日目標，這裡會顯示進度。</p>
      )}
    </>
  )
}

function Goal({ p, why }: { p: GoalProgress; why: string }) {
  const fmt = (v: number) => (p.unit === 'g' ? r1(v) : r0(v))
  const v = p.value ?? 0
  const diff = Math.abs(p.target - v)
  const st =
    p.value === null ? '沒有資料'
    : p.status === 'unknown' ? '資料不完整'
    : p.status === 'over' ? `超過 ${fmt(v - p.target)}`
    : p.kind === 'max' ? `剩 ${fmt(diff)}`
    : p.status === 'ok' ? '達成'
    : `還差 ${fmt(diff)}`
  return (
    <div className={`goal ${p.status} ${p.kind}`}>
      <div className="row between">
        <span>
          {p.label}
          <span className="muted small">
            {' '}{p.value === null ? '—' : `${p.partial ? '≥' : ''}${fmt(v)}`} / {fmt(p.target)} {p.unit}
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

function FoodRow({ f }: { f: FoodLog }) {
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
        </div>
      )}
    </div>
  )
}

function Stat({ label, v, unit, sub, color }: { label: string; v: string; unit?: string; sub?: string; color?: string }) {
  return (
    <div className="stat">
      <div className="muted small" style={color ? { color } : undefined}>{label}</div>
      <div className="big">
        {v}
        {unit && <small>{unit}</small>}
      </div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  )
}
