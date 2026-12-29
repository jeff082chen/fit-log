import { CheckIn, Review, type Edition } from './Review'
import { useEffect, useState } from 'react'
import { supabase } from '../data/supabase'

type Stat = { avg: number | null; n: number }
type Metric = Stat & { target: number | null; hit: number | null; partial: { day: string; min: number }[] }
type Period = {
  start: string
  highlights: string[]
  end: string
  days: number
  training: {
    days: number
    sets: number
    weekly: number
    weeklySets: number
    strengthDays: number
    cardioDays: number
    minutes: number | null
    hr: Stat
    timed: number
    cardioEntries: number
    calendar: string[]
    categories: { name: string; days: number; sets: number }[]
    events: Record<string, number>
  }
  cycle: { name: string; target: number; done: number }[]
  last: { category: string; days_ago: number }[]
  food: {
    days: number
    missing: number
    gaps: number
    metrics: Record<string, Metric>
    perKg: Stat
    estimated: number | null
    sources: Record<string, number>
  }
  body: Record<string, Stat & { points: [string, number][] }>
  watch: {
    metrics: Record<string, Stat>
    valid: number
    partial: number
    latest: string | null
    unavailable: boolean
  }
  pairs: { energy: Stat; sleep_s: Stat[]; hrv_ms: Stat[]; kcal: Stat[]; protein_g: Stat[] }
}
type Analysis = Record<
  'summary' | 'review' | 'training' | 'food' | 'body' | 'cycle' | 'links' | 'limits' | 'watch',
  string
> & { actions: string[] }
type Report = {
  period: string
  generated_at: string
  kind: 'retro' | 'ai'
  snapshot: { version: number; periods: Period[] }
  analysis: Analysis | null
}
const foodNames: Record<string, string> = {
  kcal: '熱量 kcal',
  protein_g: '蛋白質 g',
  fat_g: '脂肪 g',
  carbs_g: '碳水 g',
  fiber_g: '纖維 g',
  sugar_g: '糖 g',
  sat_fat_g: '飽和脂肪 g',
  sodium_mg: '鈉 mg',
}
const watchNames: Record<string, string> = {
  sleep_s: '睡眠 h',
  sleep_score: '睡眠分數',
  hrv_ms: '夜間 HRV ms',
  resting_hr: '靜息心率 bpm',
  steps: '步數',
  distance_m: '距離 km',
  total_kcal: '總消耗 kcal',
  active_kcal: '活動消耗 kcal',
  moderate_min: '中強度 min',
  vigorous_min: '高強度 min',
  stress_avg: '壓力',
  bb_high: 'Body Battery 高點',
  bb_low: 'Body Battery 低點',
  deep_s: '深睡 min',
  rem_s: 'REM min',
  awake_s: '清醒 min',
  resp_avg: '呼吸 次/分',
}
const bodyNames: Record<string, string> = {
  weight: '體重 kg',
  smm: '骨骼肌 kg',
  body_fat_pct: '體脂率 %',
  ffmi: 'FFMI',
}
const num = (n: number | null) => (n == null ? '—' : n.toLocaleString('zh-TW', { maximumFractionDigits: 2 }))
const signed = (n: number) => (n > 0 ? '+' : '') + num(n)
const md = (d: string) => d.slice(5).replace('-', '/')
const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10)
const range = (d: string) =>
  d.replaceAll('-', '/') +
  ' – ' +
  (shift(d, 13).slice(0, 4) === d.slice(0, 4) ? md(shift(d, 13)) : shift(d, 13).replaceAll('-', '/'))
function Meter({ value, max }: { value: number; max: number }) {
  return (
    <span className="br-meter" aria-hidden>
      <i style={{ width: Math.min(100, (value * 100) / Math.max(1, max)) + '%' }} />
    </span>
  )
}
function Note({ text }: { text?: string }) {
  return text ? <p className="br-note">{text}</p> : null
}

const trends: Record<string, (p: Period) => Stat> = {
  訓練日: (p) => ({ n: p.training.days, avg: p.training.days || null }),
  完整組: (p) => ({ n: p.training.strengthDays, avg: p.training.strengthDays ? p.training.sets : null }),
  ...Object.fromEntries(Object.entries(bodyNames).map(([k, name]) => [name, (p: Period) => p.body[k]])),
  ...Object.fromEntries(
    Object.entries(foodNames).map(([k, name]) => [name, (p: Period) => p.food.metrics[k]]),
  ),
  ...Object.fromEntries(
    Object.entries(watchNames).map(([k, name]) => [name, (p: Period) => p.watch.metrics[k]]),
  ),
}
function Trends({ all }: { all: Period[] }) {
  const [metric, set] = useState(Object.keys(trends).find((k) => trends[k](all[2]).n > 0) || '訓練日')
  const values = all.map(trends[metric])
  const max = Math.max(...values.map((v) => v.avg ?? 0))
  const a = values[1],
    b = values[2]
  return (
    <section className="card">
      <div className="br-line">
        <h2>近三期比較</h2>
        <select aria-label="比較指標" value={metric} onChange={(e) => set(e.target.value)}>
          {Object.keys(trends).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      {all.map((p, i) => (
        <div key={p.start} className={'br-bar ' + (i === 2 ? 'br-now' : '')}>
          <span>
            {md(p.start)}–{md(p.end)}
          </span>
          <Meter value={values[i].avg ?? 0} max={max} />
          <b>{num(values[i].avg)}</b>
          <small>{values[i].n ? values[i].n + ' 天' : '無資料'}</small>
        </div>
      ))}
      <small>
        {a.avg != null && b.avg != null
          ? `較上期 ${signed(b.avg - a.avg)}${metric === '體脂率 %' ? ' 個百分點' : ''}。`
          : ''}
        訓練列總數，其餘為有效日均值。樣本天數不同時，差值不代表趨勢。
      </small>
    </section>
  )
}
function Training({ r, a }: { r: Period; a: Analysis | null }) {
  const t = r.training
  const max = Math.max(1, ...t.categories.map((c) => c.sets))
  const target = r.cycle.reduce((n, c) => n + c.target, 0)
  const done = r.cycle.reduce((n, c) => n + Math.min(c.done, c.target), 0)
  return (
    <section className="card">
      <h2>訓練節奏</h2>
      {t.days ? (
        <>
          <div className="br-calendar">
            {Array.from({ length: 14 }, (_, i) => {
              const d = shift(r.start, i),
                on = t.calendar.includes(d)
              return (
                <span key={d} className={on ? 'trained' : ''} aria-label={d + (on ? ' 有訓練' : ' 無紀錄')}>
                  {i < 7 && <small>{'一二三四五六日'[i]}</small>}
                  <b>{Number(d.slice(8))}</b>
                </span>
              )
            })}
          </div>
          <small>
            深色為訓練日。每週 {t.weekly} 天、{t.weeklySets} 組；重訓 {t.strengthDays} 天，有氧 {t.cardioDays}{' '}
            天，可能重疊。
          </small>
          {t.categories.map((c) => (
            <div key={c.name} className="br-bar">
              <span>{c.name}</span>
              <Meter value={c.sets} max={max} />
              <b>{c.sets} 組</b>
              <small>{c.days} 天</small>
            </div>
          ))}
          {t.cardioDays > 0 && (
            <p>
              有氧 {num(t.minutes)} 分鐘（有時長 {t.timed}/{t.cardioEntries} 筆） · 平均心率 {num(t.hr.avg)}{' '}
              bpm（
              {t.hr.n} 筆）
            </p>
          )}
          <small>
            加重 {t.events.increase || 0} 次 · 適應完成 {t.events.adapted || 0} 次 · 調整{' '}
            {t.events.adjust || 0} 次
          </small>
        </>
      ) : (
        <small>本期無正式組紀錄。</small>
      )}
      <Note text={a?.training} />
      {target > 0 && (
        <>
          <div className="br-line">
            <b>期末 Cycle</b>
            <strong>
              {done} / {target}
            </strong>
          </div>
          <Meter value={done} max={target} />
          {r.cycle.map((c) => (
            <div className="br-line" key={c.name}>
              <span>{c.name}</span>
              <b>
                {c.done} / {c.target}
              </b>
            </div>
          ))}
          <small>各課表先按配額封頂，再合計。輪次不一定從本期開始。</small>
        </>
      )}
      {r.last.length > 0 && (
        <details>
          <summary>截至期末，距上次訓練</summary>
          {r.last.map((s) => (
            <div className="br-line" key={s.category}>
              {s.category}
              <b>{s.days_ago} 天</b>
            </div>
          ))}
        </details>
      )}
      <Note text={a?.cycle} />
    </section>
  )
}
function Food({ f, a }: { f: Period['food']; a: Analysis | null }) {
  return (
    <section className="card">
      <h2>飲食與目標</h2>
      <small>
        有記且未標漏記 {f.days} 天 · 漏記 {f.gaps} 天 · 空白 {f.missing} 天
      </small>
      {f.days > 0 && (
        <>
          <div className="br-row">
            <small>營養素</small>
            <small>日均</small>
            <small>目標</small>
            <small>達標/有效</small>
          </div>
          {Object.entries(foodNames).map(([k, name]) => {
            const v = f.metrics[k]
            return (
              <div key={k}>
                <div className="br-row">
                  <span>{name}</span>
                  <b>{num(v.avg)}</b>
                  <span>{num(v.target)}</span>
                  <span>{v.hit != null && v.n ? `${v.hit}/${v.n}` : `—/${v.n}`}</span>
                </div>
                {v.hit != null && v.n > 0 && <Meter value={v.hit} max={v.n} />}
                {v.partial.length > 0 && (
                  <details>
                    <summary>另有 {v.partial.length} 天僅知下限</summary>
                    {v.partial.map((x) => (
                      <small key={x.day}>
                        {md(x.day)} ≥ {num(x.min)}　
                      </small>
                    ))}
                  </details>
                )}
              </div>
            )
          })}
          <small>
            達標以產生報告時的目標計算：熱量、脂肪和碳水
            ±10%，蛋白質及纖維至少，其餘至多。品項缺值只排除當天該營養素。
          </small>
          <p>
            蛋白質 {num(f.perKg.avg)} g/kg（{f.perKg.n} 天） · 估算占已知熱量 {num(f.estimated)}%
          </p>
          <small>
            {Object.entries(f.sources)
              .map(([k, v]) => `${k} ${v} 筆`)
              .join(' · ')}
            。未標漏記不代表完整。
          </small>
        </>
      )}
      <Note text={a?.food} />
    </section>
  )
}
function Body({ r, a }: { r: Period; a: Analysis | null }) {
  return (
    <section className="card">
      <h2>體組成</h2>
      {Object.entries(bodyNames).map(([k, name]) => {
        const v = r.body[k]
        const start = v.points[0],
          end = v.points.at(-1)
        return (
          <div key={k}>
            <div className="br-line">
              <span>{name}</span>
              <b>
                {num(v.avg)} <small>／ {v.n} 天</small>
              </b>
            </div>
            {v.n > 1 && end && (
              <small>
                {md(start[0])} {num(start[1])} → {md(end[0])} {num(end[1])}（{signed(end[1] - start[1])}
                {k === 'body_fat_pct' ? ' 個百分點' : ''}）
              </small>
            )}
          </div>
        )
      })}
      <small>粗體為期內平均。水分及量測時間會影響體組成，首末差不是增肌或減脂的證明。</small>
      <Note text={a?.body} />
    </section>
  )
}
function Recovery({ r, a }: { r: Period; a: Analysis | null }) {
  const w = r.watch
  const e = r.pairs.energy
  return (
    <>
      <section className="card">
        <h2>活動與恢復</h2>
        <small>
          {w.unavailable
            ? 'Garmin 查詢失敗，無法判斷覆蓋率。'
            : `有效 ${w.valid} 天 · 部分 ${w.partial} 天 · 缺 ${r.days - w.valid - w.partial} 天${w.latest ? ' · 最近有效 ' + md(w.latest) : ''}`}
        </small>
        {w.partial + w.valid > 0 && (
          <>
            <div className="br-grid">
              {Object.entries(watchNames).map(([k, label]) => {
                const v = w.metrics[k]
                return (
                  <div key={k}>
                    <small>{label}</small>
                    <div>
                      <b>{num(v.avg)}</b> <small>／ {v.n} 天</small>
                    </div>
                  </div>
                )
              })}
            </div>
            <small>日均只採摘要達 23 小時的有效日，不保證全程配戴。睡眠與夜間 HRV 獨立計算。</small>
          </>
        )}
        <Note text={a?.watch} />
      </section>
      <section className="card">
        <h2>交叉觀察</h2>
        <div className="br-line">
          <span>攝取 − 估算總消耗</span>
          <b>{e.avg != null ? signed(e.avg) + ' kcal' : '—'}</b>
        </div>
        <small>同日皆有效 {e.n} 天的平均差，不代表真實熱量赤字。總消耗已含活動。</small>
        {(['sleep_s', 'hrv_ms', 'kcal', 'protein_g'] as const).map((k, i) => {
          const [l, h] = r.pairs[k]
          const valid = l.n >= 4 && h.n >= 4 && l.avg != null && h.avg != null
          return (
            <div className="br-pair" key={k}>
              <div className="br-line">
                <b>{['次日睡眠 h', '次日 HRV ms', '熱量 kcal', '蛋白質 g'][i]}</b>
                <small>{valid ? '差 ' + signed(l.avg! - h.avg!) : '樣本不足'}</small>
              </div>
              <div className="br-line">
                {[l, h].map((x, j) => (
                  <span key={j}>
                    {(i < 2 ? ['訓練後', '未記訓練後'] : ['平日', '週末'])[j]} <b>{num(x.avg)}</b>{' '}
                    <small>({x.n} 天)</small>
                  </span>
                ))}
              </div>
            </div>
          )
        })}
        <small>
          兩組各達 4 天才列差值。睡眠與 HRV 配對同一期的前一日，未記訓練不等於休息。差異不代表因果。
        </small>
        <Note text={a?.links} />
      </section>
    </>
  )
}
function ReportView({ report }: { report: Report }) {
  const all = report.snapshot.periods
  const r = all[2],
    a = report.analysis,
    t = r.training
  const tiles = [
    ['訓練日', t.days || null, '天'],
    ['完整重訓', t.strengthDays ? t.sets : null, '組'],
    ['日均攝取', r.food.metrics.kcal.avg, 'kcal'],
    ['平均睡眠', r.watch.metrics.sleep_s.avg, '小時'],
  ] as const
  return (
    <>
      <section className="card br-hero">
        <div className="br-line">
          <b>{a ? 'AI 雙週報' : '歷史回算'}</b>
          <small>
            {new Date(report.generated_at).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })} 產生
          </small>
        </div>
        {a ? (
          <p>{a.summary}</p>
        ) : (
          <>
            <small>依當期紀錄回算，沒有當時的 AI 評語。</small>
            {r.highlights?.map((x, i) => (
              <p key={i}>{x}</p>
            ))}
          </>
        )}
        <div className="br-grid">
          {tiles.map(([name, v, unit]) => (
            <div key={name}>
              <small>{name}</small>
              <div>
                <strong>{num(v)}</strong> <small>{unit}</small>
              </div>
            </div>
          ))}
        </div>
        <small>
          飲食採計 {r.food.days} 天 · 睡眠 {r.watch.metrics.sleep_s.n} 天 · 「—」代表缺資料，不是零。
        </small>
      </section>
      {a && (
        <section className="card">
          <h2>接下來兩週</h2>
          {a.actions.map((x, i) => (
            <div key={i} className="br-action">
              <b>{i + 1}</b>
              <span>{x}</span>
            </div>
          ))}
          <h3>上期回顧</h3>
          <p>{a.review}</p>
        </section>
      )}
      <Trends all={all} />
      <Training r={r} a={a} />
      <Food f={r.food} a={a} />
      <Body r={r} a={a} />
      <Recovery r={r} a={a} />
      {a && (
        <section className="card">
          <h2>判讀限制</h2>
          <p>{a.limits}</p>
        </section>
      )}
      <small>台北時間，每期 14 天。報告為產生時的快照，不隨後續補登或目標調整而重算。</small>
    </>
  )
}
export default function Biweekly() {
  const [dates, setDates] = useState<string[] | null>(null)
  const [date, setDate] = useState('')
  const [report, setReport] = useState<Report | Edition | null>(null)
  const [failed, error] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      error(false)
      if (!dates) {
        const list = await supabase.rpc('fit_periods')
        if (!active) return
        if (
          list.error ||
          !Array.isArray(list.data) ||
          list.data.some((d) => typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d))
        )
          throw Error()
        setDates(list.data)
        setDate(list.data[0] || '')
        return
      }
      if (!date) return
      const res = await supabase.rpc('fit_period', { p_period: date })
      if (!active) return
      const row = res.data as Report | Edition
      if (
        res.error ||
        row?.period !== date ||
        ![1, 2].includes(row.snapshot?.version) ||
        row.snapshot.periods?.length !== 3 ||
        row.snapshot.periods[2]?.start !== date
      )
        throw Error()
      setReport(row)
    }
    load().catch(() => {
      if (active) error(true)
    })
    return () => {
      active = false
    }
  }, [date, dates, attempt])
  const index = dates?.indexOf(date) ?? -1
  return (
    <div className="page br">
      <CheckIn />
      {dates && date && (
        <div id="rv-archive" className="br-line br-nav">
          <button disabled={index >= dates.length - 1} onClick={() => setDate(dates[index + 1])}>
            上期
          </button>
          <select aria-label="選擇雙週報期間" value={date} onChange={(e) => setDate(e.target.value)}>
            {dates.map((d) => (
              <option key={d} value={d}>
                {range(d)}
              </option>
            ))}
          </select>
          <button disabled={index <= 0} onClick={() => setDate(dates[index - 1])}>
            下期
          </button>
        </div>
      )}
      {failed ? (
        <div className="card" role="alert">
          無法載入雙週報，請確認連線和登入狀態。<button onClick={() => retry((n) => n + 1)}>重試</button>
        </div>
      ) : dates?.length === 0 ? (
        <section className="card">尚未產生雙週報。每兩週結束後，報告會出現在這裡。</section>
      ) : report?.period === date ? (
        report.snapshot.version === 2 ? (
          <Review key={date} report={report as Edition} />
        ) : (
          <ReportView key={date} report={report as Report} />
        )
      ) : (
        <div role="status">讀取雙週報中…</div>
      )}
    </div>
  )
}
