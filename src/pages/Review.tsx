import { AccountId } from '../app/audience'
import { useContext, useEffect, useState, useRef } from 'react'
import { Scene } from '../ui/Scenes'
import { supabase } from '../data/supabase'
import { measure, splitDays, type Day } from '../domain/review'

type Interview = {
  period: string
  stage: string
  questions: string[]
  habit: string
  answers: string[] | null
  deadline: string
}
type Finding = {
  id: string
  title: string
  take: string
  detail: string
  keys: string[]
  chart: 'period' | 'daily' | 'strength' | 'rest' | 'sleep'
}
type Metric = {
  label: string
  rank: number
  group: string
  unit: string
  value: number | null
  n: number
  mode: string
  goal: number | null
  hit: number | null
}
type Catalog = Record<string, Metric>
type Period = {
  start: string
  end: string
  catalog: Catalog
  series: Day[]
  sodium: Record<string, [string, number][]>
  food: {
    days: number
    gaps: number
    sources: Record<string, number>
    metrics: Record<string, { partial: { day: string; min: number }[] }>
  }
  moves: [string, string, number, string, number | null, number | null, number | null, boolean][]
  cycle: { name: string; done: number; target: number }[]
  last: { category: string; last_date: string }[]
  watch: { unavailable: boolean; valid: number; partial: number }
  training: { minutes: number | null; hr: { avg: number | null }; timed: number; cardioEntries: number }
}
export type Edition = {
  period: string
  generated_at: string
  history: { period: string; catalog: Catalog | null }[]
  snapshot: { version: 2; periods: Period[]; context?: Interview; retrospective: boolean }
  analysis: {
    title: string
    summary: string
    review: string
    limits: string
    actions: string[]
    groups: Record<string, string>
    findings: Finding[]
  }
}
const fmt = (v?: number | null) => (v == null ? '—' : v.toLocaleString('zh-TW', { maximumFractionDigits: 2 }))
const day = (p: string, i: number) => new Date(Date.parse(p) + 86400000 * i).toISOString().slice(0, 10)
const md = (d: string) => d.slice(5).replace('-', '/')
const span = (d: string) => d.replaceAll('-', '/') + ' – ' + md(day(d, 13))
const rules: Record<string, string> = {
  訓練: '不計熱身。單側要左右都做完才計完整組。力竭按組序去重。沒有紀錄不等於休息。',
  體態: '同日先取平均，再按量測日平均。脂肪量、除脂體重與 FFMI 來自同一組量測，不能當成獨立證據。',
  營養: '排除已標記缺餐的日子。單項營養素要所有品項都有值才計入日均；估算占比用整期熱量加權。',
  餐次: '只算有記該餐且蛋白質完整的日子。各餐分母不同，日均不能直接相加。',
  活動: '日摘要至少涵蓋 23 小時。總消耗已含活動；熱量差只配對同日完整攝取和總消耗。',
  睡眠: '按 Garmin 歸屬日，獨立於日摘要。6 小時是比較用的切點。',
  恢復: '夜間 HRV 不要求同日有完整日摘要。單次讀數無法判定生病或康復。',
}
function goal(k: string, m: Metric) {
  return m.goal == null
    ? ''
    : (k === 'protein_g' || k === 'fiber_g' ? '≥ ' : ['kcal', 'carbs_g', 'fat_g'].includes(k) ? '' : '≤ ') +
        fmt(m.goal) +
        ' ' +
        m.unit +
        (['kcal', 'carbs_g', 'fat_g'].includes(k) ? ' ±10%' : '')
}
export function CheckIn() {
  const owner = useContext(AccountId)
  const [form, set] = useState<Interview | null>(null),
    [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const { data, error } = await supabase.rpc('fit_questions')
        if (error) throw Error()
        if (active) {
          set(data)
          fail('')
        }
      } catch {
        if (active) fail('無法確認是否有待回覆的問題。')
      }
    }
    load()
    return () => {
      active = false
    }
  }, [attempt])
  if (!form)
    return error ? (
      <div role="alert">
        {error}
        <button onClick={() => retry(attempt + 1)}>重新查詢</button>
      </div>
    ) : null
  const f = form
  if (f.stage !== 'waiting')
    return (
      <section className="card">
        {span(f.period)} · {f.stage === 'expired' ? '回覆時間已結束' : '已收到回覆'}，等待下一次整點後 10
        分產報。<button onClick={() => location.reload()}>查看最新狀態</button>
      </section>
    )
  async function submit(fd: FormData, skip: boolean) {
    if (busy) return
    lock(true)
    fail('')
    const answers = f.questions.map((_, i) => (skip ? '' : String(fd.get('q' + i) || '').trim())),
      habit = skip ? f.habit : String(fd.get('habit') || '').trim()
    try {
      if ((await supabase.auth.getSession()).data.session?.user.id !== owner) throw Error()
      const sent = await supabase.rpc('fit_answer', {
        p_period: f.period,
        p_answers: answers,
        p_habit: habit,
      })
      const { data, error } = await supabase.rpc('fit_questions')
      if (
        error ||
        data?.period !== f.period ||
        data.stage !== 'answered' ||
        JSON.stringify(data.answers) !== JSON.stringify(answers) ||
        data.habit !== habit
      )
        throw Error(sent.error?.message)
      set(data)
    } catch {
      fail('未能確認結果，回覆可能已送出。請重新查詢後再試。')
    } finally {
      lock(false)
    }
  }
  return (
    <form
      className="card rv-ask"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        void submit(new FormData(e.currentTarget), false)
      }}
    >
      <small>{span(f.period)}</small>
      <h2>出報告前，想先問你</h2>
      <p>只答想答的。台北時間 {f.deadline} 前若沒送出，就用現有紀錄分析。</p>
      {f.questions.map((q, i) => (
        <label key={i}>
          {i + 1}. {q}
          <textarea name={'q' + i} maxLength={600} rows={2} placeholder="可略過，僅限本期" />
        </label>
      ))}
      <label>
        固定習慣 · 下期沿用
        <textarea name="habit" defaultValue={f.habit} rows={2} maxLength={500} />
      </label>
      <small>清空後送出可停止沿用。回覆會和報告一起保存，送出後不能改。跳過不更新固定習慣。</small>
      <div className="br-line">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (confirm('略過本期所有答案，直接排入產報？')) void submit(new FormData(), true)
          }}
        >
          全部跳過
        </button>
        <button className="rv-main" disabled={busy}>
          {busy ? '確認中…' : '送出並排入產報'}
        </button>
      </div>
      {error && (
        <div role="alert">
          {error}
          <button type="button" onClick={() => retry(attempt + 1)}>
            重新查詢
          </button>
        </div>
      )}
    </form>
  )
}
function Bars({
  values,
  pick,
  selected,
  start,
}: {
  values: (number | undefined)[]
  pick?: (i: number) => void
  selected?: number
  start: string
}) {
  const vs = values.filter((x): x is number => x != null),
    lo = Math.min(...vs),
    hi = Math.max(...vs),
    signed = lo < 0
  return (
    <span className={'rv-bars' + (pick ? ' large' : '')} aria-hidden={!pick}>
      {values.map((x, i) => {
        const h =
          x == null
            ? 0
            : signed
              ? (Math.abs(x) / Math.max(-lo, hi)) * 48
              : lo === hi
                ? 50
                : 12 + (84 * (x - lo)) / (hi - lo)
        const mark = (
          <>
            <i
              className={x == null ? 'missing' : x < 0 ? 'negative' : ''}
              style={{
                height: x == null ? 2 : Math.max(2, h) + '%',
                bottom: signed ? (x != null && x < 0 ? 50 - h : 50) + '%' : '0',
              }}
            />
          </>
        )
        return pick ? (
          <button
            key={i}
            aria-label={md(day(start, i)) + ' ' + fmt(x)}
            aria-pressed={selected === i}
            onClick={() => pick(i)}
          >
            {mark}
          </button>
        ) : (
          <span key={i}>{mark}</span>
        )
      })}
    </span>
  )
}
function Plot({
  f,
  p,
  prev,
  open,
}: {
  f: Finding
  p: Period
  prev: Period
  open: (key: string, selected?: number) => void
}) {
  const [k, set] = useState(f.keys[0]),
    [i, choose] = useState(
      Math.max(
        0,
        p.series.findIndex((d) => d[k] != null),
      ),
    ),
    m = p.catalog[k]
  if (f.chart === 'daily')
    return (
      <div className="rv-plot">
        <div className="rv-tabs">
          {f.keys.map((x) => (
            <button
              key={x}
              aria-pressed={x === k}
              onClick={() => {
                set(x)
                choose(
                  Math.max(
                    0,
                    p.series.findIndex((d) => d[x] != null),
                  ),
                )
              }}
            >
              {p.catalog[x].label}
            </button>
          ))}
        </div>
        <Bars start={p.start} values={p.series.map((d) => d[k])} selected={i} pick={choose} />
        <div className="br-line">
          <small>{md(p.start)}</small>
          <button onClick={() => open(k, i)}>
            {md(day(p.start, i))}　{fmt(p.series[i][k])} {m.unit} ›
          </button>
          <small>{md(p.end)}</small>
        </div>
      </div>
    )
  const [a, b] = f.chart === 'period' ? [prev.series, p.series] : splitDays(p.series, f.chart)
  const labels = {
    period: ['前期', '本期'],
    strength: ['有重訓', '未記重訓'],
    rest: ['到最後重訓日', '其後'],
    sleep: ['不到 6 小時', '至少 6 小時'],
  }[f.chart]
  return (
    <div className="rv-plot">
      <div className="rv-pair">
        <small>數值 · 天數</small>
        {labels.map((x) => (
          <small key={x}>{x}</small>
        ))}
      </div>
      {f.keys.map((x) => {
        const metric = p.catalog[x]
        return (
          <button key={x} className="rv-pair" onClick={() => open(x)}>
            <span>
              {metric.label} <small>{metric.unit}</small>
            </span>
            {[a, b].map((arr, j) => {
              const [val, n] = measure(arr, x, metric.mode)
              return (
                <b key={j}>
                  {fmt(val)} <small>· {n}</small>
                </b>
              )
            })}
          </button>
        )
      })}
    </div>
  )
}
function Detail({
  selected,
  p,
  k,
  history,
  close,
  why,
}: {
  p: Period
  k: string
  selected?: number
  history: Edition['history']
  close: () => void
  why: string
}) {
  const ref = useRef<HTMLDialogElement>(null),
    m = p.catalog[k],
    partial = p.food.metrics[k]?.partial || []
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    d.querySelector('.selected')?.scrollIntoView({ block: 'center' })
    return () => d.close()
  }, [])
  const vals = p.series.map((d, i) => d[k] ?? partial.find((x) => x.day === day(p.start, i))?.min),
    max = Math.max(1, ...vals.map((x) => Math.abs(x ?? 0)))
  return (
    <dialog className="rv-dialog" ref={ref} aria-label={m.label} onCancel={close}>
      <header className="br-line">
        <h2>{m.label}</h2>
        <button onClick={close}>關閉</button>
      </header>
      <small>
        {span(p.start)} · {m.n} 天
      </small>
      <h2>
        {m.mode} {fmt(m.value)} {m.unit}
      </h2>
      <p>{why}</p>
      <p>
        <small>
          {rules[m.group]} {goal(k, m) && '目標 ' + goal(k, m)}{' '}
          {partial.length > 0 && '「部分」只加總已知品項，不列入平均。'}
          {k === 'sodium_mg' && ' 列當日已填鈉含量最高的三項（mg）。'}
        </small>
      </p>
      {vals.map((v, i) => {
        const d = day(p.start, i),
          width = (Math.abs(v ?? 0) / max) * (k === 'balance' ? 50 : 100)
        return (
          <div key={d} className={selected === i ? 'rv-day selected' : 'rv-day'}>
            <span>{md(d)}</span>
            <div>
              <i
                style={{
                  width: width + '%',
                  marginLeft: k === 'balance' ? 50 - ((v ?? 0) < 0 ? width : 0) + '%' : 0,
                  background: (v ?? 0) < 0 ? '#b86d39' : undefined,
                }}
              />
            </div>
            <b>
              {v != null && p.series[i][k] == null ? '部分 ' : ''}
              {fmt(v)} {m.unit}
            </b>
            {k === 'sodium_mg' && p.sodium[d] && (
              <small>{p.sodium[d].map(([food, n]) => food + ' ' + fmt(n)).join(' · ')}</small>
            )}
          </div>
        )
      })}
      <h3>歷期對照</h3>
      {history.map((h) => (
        <div className="br-line rv-older" key={h.period}>
          <span>{span(h.period)}</span>
          <b>
            {fmt(h.catalog?.[k]?.value)} {m.unit}
          </b>
          <small>{h.catalog?.[k]?.n ?? 0} 天</small>
        </div>
      ))}
      <button onClick={close}>回到報告</button>
    </dialog>
  )
}

function TrainingDetail({ p }: { p: Period }) {
  return (
    <>
      <h3>這輪課表</h3>
      {p.cycle.length ? (
        p.cycle.map((c, i) => {
          const last = p.last.find((x) => x.category === c.name)
          return (
            <div key={i} className="br-line">
              <span>
                {c.name}　{Math.min(c.done, c.target)} / {c.target}
              </span>
              <small>{last ? '上次 ' + md(last.last_date) : '—'}</small>
            </div>
          )
        })
      ) : (
        <small>尚無課表紀錄</small>
      )}
      <small>
        有氧 {p.training.cardioEntries} 筆，填時長 {p.training.timed} 筆 · 合計 {fmt(p.training.minutes)} 分 ·
        平均心率 {fmt(p.training.hr.avg)}
      </small>
      {p.moves.length > 0 && (
        <details>
          <summary>逐組紀錄 · 不含熱身</summary>
          <small>＊代表有標註力竭，單邊分列。負重量依原紀錄。</small>
          {p.moves.map(([d, name, index, side, kg, reps, sec, fail], i) => (
            <div className="rv-set" key={i}>
              <small>{md(d)}</small>
              <span>
                {name} · {index}
                {side === 'left' ? '左' : side === 'right' ? '右' : ''}
              </span>
              <b>
                {kg != null ? kg + ' kg × ' : ''}
                {reps ?? sec}
                {reps != null ? ' 次' : ' 秒'}
                {fail ? '＊' : ''}
              </b>
            </div>
          ))}
        </details>
      )}
    </>
  )
}
export function Review({ report }: { report: Edition }) {
  const { analysis: a, snapshot: s } = report,
    ctx = s.context,
    [, prev, p] = s.periods
  const groups = [
    ...new Set(
      Object.values(p.catalog)
        .sort((a, b) => a.rank - b.rank)
        .map((m) => m.group),
    ),
  ]
  const [filter, select] = useState('全部'),
    [key, setKey] = useState(''),
    [selected, setSelected] = useState<number>(),
    [active, mark] = useState('focus')
  function open(metric: string, i?: number) {
    setKey(metric)
    setSelected(i)
  }
  const jump = (id: string) => document.getElementById('rv-' + id)?.scrollIntoView({ block: 'start' })
  useEffect(() => {
    function scroll() {
      mark(
        ['metrics', 'plan', 'focus'].find(
          (x) => (document.getElementById('rv-' + x)?.getBoundingClientRect().top ?? 9999) < 112,
        ) || 'focus',
      )
    }
    scroll()
    window.addEventListener('scroll', scroll, { passive: true })
    return () => window.removeEventListener('scroll', scroll)
  }, [])
  return (
    <>
      <section className="card rv-lead">
        <div>
          <small>
            {s.retrospective ? '歷史補寫' : '雙週回顧'} · {md(p.start)} – {md(p.end)}
          </small>
          <h1>{a.title}</h1>
          <p>{a.summary}</p>
        </div>
        <Scene pose="寫日誌" />
      </section>
      <nav className="rv-jump">
        {[
          ['focus', '本期發現'],
          ['plan', '下期安排'],
          ['metrics', `全部 ${Object.keys(p.catalog).length} 項`],
          ['archive', '歷史紀錄'],
        ].map(([k, v]) => (
          <button
            key={k}
            aria-current={active === k ? 'location' : undefined}
            onClick={() => {
              if (k === 'metrics') select('全部')
              jump(k)
              if (k === 'archive')
                document
                  .querySelector<HTMLSelectElement>('#rv-archive select')
                  ?.focus({ preventScroll: true })
            }}
          >
            {v}
          </button>
        ))}
      </nav>
      <section className="card rv-chapter" id="rv-focus">
        {a.findings.map((f, i) => (
          <article key={f.id}>
            <h2>
              <small>0{i + 1}</small> {f.title}
            </h2>
            <p>{f.take}</p>
            <Plot f={f} p={p} prev={prev} open={open} />
            <details>
              <summary>詳細分析</summary>
              <p>{f.detail}</p>
              <div className="rv-tabs">
                {f.keys.map((k) => (
                  <button key={k} onClick={() => open(k)}>
                    {p.catalog[k].label} ›
                  </button>
                ))}
              </div>
            </details>
          </article>
        ))}
      </section>
      <section className="card" id="rv-plan">
        <h2>{s.retrospective ? '當時值得追蹤的事' : '接下來兩週'}</h2>
        {a.actions.map((x, i) => (
          <div className="br-action" key={i}>
            <b>{i + 1}</b>
            <span>{x}</span>
          </div>
        ))}
        <details>
          <summary>上期追蹤與判斷限制</summary>
          <p>{a.review}</p>
          <p>{a.limits}</p>
        </details>
        {ctx && (
          <details>
            <summary>
              本期補充 ·{' '}
              {ctx.stage === 'expired' ? '未回覆' : ctx.answers?.some(Boolean) ? '已回覆' : '已略過'}
            </summary>
            {ctx.questions.map((q, i) => (
              <div key={i}>
                <small>{q}</small>
                <p>{ctx.answers?.[i] || '未填'}</p>
              </div>
            ))}
            {ctx.habit && <p>固定習慣：{ctx.habit}</p>}
          </details>
        )}
      </section>
      <section id="rv-metrics">
        <h2>全部指標 · {Object.keys(p.catalog).length}</h2>
        <small>點選看逐日與歷期比較。每列獨立縮放，灰線代表未記錄。天數只計入有效值。</small>
        <div className="rv-tabs">
          {['全部', ...groups].map((g) => (
            <button key={g} aria-pressed={filter === g} onClick={() => select(g)}>
              {g}
            </button>
          ))}
        </div>
      </section>
      {groups
        .filter((g) => filter === '全部' || filter === g)
        .map((g) => (
          <section className="card rv-group" key={g}>
            <h2>{g}</h2>
            <p>{a.groups[g]}</p>
            <div className="rv-row">
              <small>項目</small>
              <small>本期</small>
              <small>每日起伏</small>
              <small>有效</small>
            </div>
            {Object.entries(p.catalog)
              .filter(([, m]) => m.group === g)
              .sort(([, a], [, b]) => a.rank - b.rank)
              .map(([k, m]) => (
                <button key={k} data-stat={k} className="rv-row" onClick={() => open(k)}>
                  <span>
                    {m.label}
                    <small>{goal(k, m) || m.mode}</small>
                  </span>
                  <span>
                    <b>{fmt(m.value)}</b> {m.unit}
                    <small>
                      {m.goal != null && m.n
                        ? `達標 ${m.hit}/${m.n} 天`
                        : '上期 ' + fmt(prev.catalog[k]?.value)}
                    </small>
                  </span>
                  <Bars values={p.series.map((d) => d[k])} start={p.start} />
                  <small>{m.n} 天 ›</small>
                </button>
              ))}
            {g === '訓練' && <TrainingDetail p={p} />}
            {g === '營養' && (
              <small>
                有紀錄 {p.food.days} 天 · 缺餐 {p.food.gaps} 天 ·{' '}
                {Object.entries(p.food.sources)
                  .map(([n, v]) => n + ' ' + v + ' 筆')
                  .join('、')}
              </small>
            )}
            {g === '活動' && (
              <small>
                {p.watch.unavailable
                  ? '無法讀取 Garmin'
                  : `完整日 ${p.watch.valid} 天 · 不足 23 小時 ${p.watch.partial} 天`}
              </small>
            )}
          </section>
        ))}
      <small>
        台北時間 {new Date(report.generated_at).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })} 產生
        · 截至 {p.end}。{s.retrospective ? '補寫不代表當時曾收到建議。' : ''}
      </small>
      <button onClick={() => jump('archive')}>回到日期選單 ↑</button>
      {key && (
        <Detail
          selected={selected}
          p={p}
          k={key}
          history={report.history}
          close={() => open('')}
          why={[
            a.groups[p.catalog[key].group],
            ...a.findings.filter((x) => x.keys.includes(key)).map((f) => f.detail),
          ].join('\n')}
        />
      )}
    </>
  )
}
