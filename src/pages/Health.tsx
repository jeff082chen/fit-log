import { Family } from '../app/audience'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useDB } from '../app/data'
import { supabase } from '../data/supabase'
import { addDays } from '../domain/nutrition'
import {
  type Day,
  type Metric,
  display,
  healthWindow,
  keys,
  mean,
  metrics,
  pairEnergy,
  reading,
  taipei,
  windowDates,
} from '../domain/health'
import { Scene, useScenes } from '../ui/Scenes'
import { Sheet, fmtDate, weekday } from '../ui/kit'
import Icon from '../ui/Icon'
import HealthImport from './HealthImport'
import Biweekly from './Biweekly'

const groups = [
  { title: '總覽', pose: '查看手錶', items: ['steps', 'sleep_s', 'hrv_ms', 'resting_hr'] },
  { title: '睡眠', pose: '安睡', items: ['sleep_s', 'sleep_score', 'deep_s', 'rem_s', 'awake_s'] },
  {
    title: '活動',
    pose: '海邊散步',
    items: ['steps', 'distance_m', 'total_kcal', 'active_kcal', 'moderate_min', 'vigorous_min'],
  },
  { title: '恢復', pose: '靜坐', items: ['hrv_ms', 'resting_hr', 'stress_avg', 'resp_avg', 'bb_high', 'bb_low'] },
] as const
const toShort = (d: string) => d.slice(5).replace('-', '/')
const ranges = [7, 14, 30]
const before = (d: string, n: number) => addDays(d, -n)
function when(s: string) {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(s))
}
export default function Health() {
  const [reports, setReports] = useState(location.hash === '#reports')
  function show(value: boolean) {
    setReports(value)
    history.replaceState(history.state, '', location.pathname + location.search + (value ? '#reports' : ''))
  }
  return <>
    <div className="seg report-switch">
      <button className={!reports ? 'on' : ''} aria-pressed={!reports} onClick={() => show(false)}>健康概覽</button>
      <button className={reports ? 'on' : ''} aria-pressed={reports} onClick={() => show(true)}>雙週報</button>
    </div>
    {reports ? <Biweekly /> : <Overview />}
  </>
}

function Overview() {
  const db = useDB()
  const [days, setDays] = useState<Day[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(taipei)
  const [upload, setUpload] = useState(false)
  const [detail, setDetail] = useState('')
  const [which, setWhich] = useState(0)
  const [metric, setMetric] = useState<Metric>('steps')
  const [range, setRange] = useState(7)
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState('')
  const [talk, setTalk] = useState(false)
  const scenes = useScenes()
  const family = useContext(Family)
  const token = useRef(0)
  const refresh = useCallback(async () => {
    const seq = ++token.current
    setBusy(true)
    setNow(taipei())
    try {
      const { data, error } = await supabase.rpc('garmin_days')
      if (error || !Array.isArray(data)) throw Error()
      if (seq === token.current) {
        setDays(data)
        setError('')
      }
    } catch {
      if (seq === token.current) setError('讀不到 Garmin 紀錄。請確認網路和登入狀態。')
    } finally {
      if (seq === token.current) setBusy(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const sync = () => {
      if (!document.hidden && !upload) void refresh()
    }
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    return () => {
      token.current++
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
    }
  }, [refresh, upload])
  const yesterday = before(now, 1)
  const { latest, end, dates, coverageEnd, coverage } = healthWindow(days ?? [], now, range, offset)
  const start = dates[0]
  const group = groups[which]
  const records = new Map(days?.map((d) => [d.date, d]))
  const training = useMemo(
    () => new Set(db.logs.filter((l) => l.sets.some((s) => s.kind === 'working')).map((l) => l.date)),
    [db.logs],
  )
  const subset = (days ?? []).filter((d) => d.date >= start && d.date <= end)
  const covered = coverage.filter((d) => records.has(d))
  const valid = covered.filter((d) => records.get(d)?.day_ok)
  const pair = useMemo(
    () =>
      pairEnergy(
        (days ?? []).filter((d) => d.date >= start && d.date <= end),
        db.foods,
        db.gaps,
      ),
    [days, start, end, db.foods, db.gaps],
  )
  const stats = (k: Metric) => mean(latest ? subset.map((d) => reading(d, k)) : [])
  const { avg, n } = stats(metric)
  const prev = mean(windowDates(before(start, 1), range).map((d) => reading(records.get(d), metric)))
  const data = dates.map((d) => reading(records.get(d), metric))
  const last = days?.at(-1)
  const updated = days
    ?.map((d) => d.updated_at)
    .sort()
    .at(-1)
  const focus = dates.includes(selected) ? selected : (dates.findLast((d) => reading(records.get(d), metric) != null) ?? end)
  const chosen = records.get(focus)
  const row = records.get(detail)
  const earliest = before(now, 366) > '2026-10-01' ? before(now, 366) : '2026-10-01'
  const summary = !latest ? '尚無全天摘要' : latest.date === yesterday ? '已涵蓋昨天' : '全天摘要至 ' + fmtDate(latest.date)
  const nights = (latest ? dates : []).filter((d) => training.has(before(d, 1))).map((d) => records.get(d)?.sleep_s)
  const afterTraining = mean(nights)
  const tip =
    afterTraining.n >= 2
      ? '前一天有訓練的 ' + afterTraining.n + ' 晚，平均睡了 ' + display('sleep_s', afterTraining.avg) + '。'
      : '主睡眠按 Garmin 標記的日期歸檔，小睡另外計算。'
  const hint = [
    '這段期間有 ' + dates.filter((d) => training.has(d)).length + ' 天記了訓練。橘點標出訓練日，點一下就能看當天的數值。',
    tip,
    pair.pairs.length
      ? '有 ' + pair.pairs.length + ' 天可對照飲食與消耗，往下看兩邊的平均。'
      : '總消耗已經包含活動熱量，不用再加一遍。',
    '夜間 HRV 適合和自己過去的數值比較。點日期可以看當晚與七日平均。',
  ][which]
  function select(k: Metric) {
    setMetric(k)
    setTalk(false)
    setSelected('')
  }
  function move(o: number) {
    setOffset(o)
    setSelected('')
    setTalk(false)
  }
  const comparable = prev.avg != null && avg != null && Math.min(n, prev.n) >= Math.ceil(range / 2)
  const comparison = comparable
    ? '前 ' + range + ' 天平均 ' + display(metric, prev.avg, false)
    : '可用 ' + n + ' / ' + range + ' 天'
  return (
    <div className="page health-page" data-group={which}>
      <div className="health-link">
        <button className="health-sync" onClick={refresh} disabled={busy} aria-label="重新讀取健康紀錄">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M20 11A8 8 0 1 0 18 17M20 4v7h-7" />
          </svg>
          <span>
            <b>Garmin</b>　{busy ? '讀取中…' : error ? '讀取失敗' : summary}
          </span>
        </button>
        <button className="health-add" onClick={() => setUpload(true)}>
          補匯資料
        </button>
      </div>
      {error && (
        <div className="card" role="alert">
          {error}
          {days?.length ? '正顯示上次讀取結果。' : ''}
          <button className="ghost" disabled={busy} onClick={refresh}>
            重試
          </button>
        </div>
      )}
      <div className="health-nav">
        {groups.map((g, i) => (
          <button
            key={g.title}
            aria-pressed={which === i}
            onClick={() => {
              setWhich(i)
              select(g.items[0])
            }}
          >
            {g.title}
          </button>
        ))}
      </div>
      <section className={'health-cover' + (!scenes ? ' plain' : '')}>
        <Scene pose={group.pose} className="health-art" />
        <div className="health-banner" hidden={scenes && talk}>
          <small>
            {toShort(start)} — {toShort(end)}
          </small>
          <span>
            {metrics[metric][0]} · {metric.endsWith('_s') || metric === 'hrv_ms' ? '每晚' : '每日'}平均
          </span>
          <strong className={metric.endsWith('_s') ? 'duration' : ''}>
            {display(metric, avg, false)} <em>{metrics[metric][1]}</em>
          </strong>
          <span>{comparison}</span>
        </div>
        {scenes && (
          <button className="health-talk" aria-label="角色小提醒" aria-expanded={talk} onClick={() => setTalk(!talk)}>
            {talk ? <span className="health-bubble">{hint}</span> : <span>•••</span>}
          </button>
        )}
      </section>
      <div className="health-window">
        <div>
          {ranges.map((r) => (
            <button
              key={r}
              aria-pressed={range === r}
              onClick={() => {
                setRange(r)
                move(0)
              }}
            >
              {r} 天
            </button>
          ))}
        </div>
        <div>
          <button aria-label="前一段" disabled={start <= earliest} onClick={() => move(offset + range)}>
            ‹
          </button>
          <button disabled={!offset} onClick={() => move(0)}>
            最近
          </button>
          <button aria-label="後一段" disabled={!offset} onClick={() => move(Math.max(0, offset - range))}>
            ›
          </button>
        </div>
      </div>
      {!days?.length && !busy && !error && (
        <section className="card">
          <b>還沒有匯入健康紀錄</b>
          <span className="muted small">請在設定填入 Garmin 金鑰以啟用同步，也可以手動匯入 Garmin 匯出檔。</span>
          <button className="ghost" onClick={() => setUpload(true)}>
            選取匯出檔
          </button>
        </section>
      )}
      {!latest && !!days?.length && <p className="health-note">尚無全天摘要，暫不計算期間平均。仍可查看單日數值。</p>}
      <section className="card health-plot">
        <div className="health-metrics">
          {group.items.map((k) => {
            const s = stats(k)
            return (
              <button key={k} aria-pressed={metric === k} onClick={() => select(k)}>
                <span>{metrics[k][0]}</span>
                <strong>
                  {display(k, s.avg, false)} <em>{metrics[k][1]}</em>
                </strong>
                <small>
                  {s.n} / {range} 天
                </small>
              </button>
            )
          })}
        </div>
        <div className="health-chart-title">
          <h2>{metrics[metric][0]}趨勢</h2>
          <span>
            {!family && <><i /> 有訓練　</>}— 缺值
          </span>
        </div>
        <div
          className={'health-bars' + (range === 7 ? ' labelled' : '')}
          role="group"
          aria-label={metrics[metric][0] + '每日數值'}
        >
          {dates.map((d, i) => {
            const value = data[i]
            const h = value == null ? 0 : (100 * value) / Math.max(1, ...data.map((x) => x ?? 0))
            return (
              <button
                key={d}
                aria-label={fmtDate(d) + ' ' + display(metric, value) + (training.has(d) ? ' 有訓練' : '')}
                aria-pressed={d === focus}
                onClick={() => setSelected(d)}
              >
                {range === 7 && (
                  <em>
                    {value == null
                      ? '—'
                      : metric.endsWith('_s')
                        ? Math.floor(Math.round(value / 60) / 60) +
                          ':' +
                          String(Math.round(value / 60) % 60).padStart(2, '0')
                        : display(metric, value, false)}
                  </em>
                )}
                <span>
                  <i className={value == null ? 'missing' : ''} style={{ height: Math.max(h, 2) + '%' }} />
                </span>
                <b className={training.has(d) ? 'trained' : ''} />
                <small>{range === 7 ? weekday(d) : i % (range === 14 ? 2 : 5) === 0 ? d.slice(8) : ''}</small>
              </button>
            )
          })}
        </div>
        <button className="health-detail" onClick={() => setDetail(focus)}>
          <span>
            {fmtDate(focus)}（{weekday(focus)}）{training.has(focus) ? ' · 訓練日' : ''}
          </span>
          <b>{display(metric, reading(chosen, metric))}</b>
          <Icon name="right" size={17} />
        </button>
        <div className="health-note">
          點長條切換日期，點日期列查看單日紀錄。
          {comparable && (
            <div>
              本期採計 {n} 天，前期採計 {prev.n} 天。
            </div>
          )}
        </div>
      </section>
      {(which === 0 || which === 2) && (
        <section className="card health-energy">
          <div className="row between">
            <h2>攝取與消耗</h2>
            <span className="health-note">
              配對 {pair.pairs.length} / {range} 天
            </span>
          </div>
          {pair.intake != null && pair.burn != null ? (
            <>
              {[pair.intake, pair.burn].map((v, i) => (
                <div key={i} className="energy-line">
                  <span>{i ? '總消耗' : '攝取'}</span>
                  <div>
                    <i style={{ width: (100 * v) / Math.max(pair.intake!, pair.burn!) + '%' }} />
                  </div>
                  <b>{Math.round(v).toLocaleString('en-US')}</b>
                </div>
              ))}
              <div>
                每日平均差{' '}
                <b>
                  {Math.round(pair.intake - pair.burn) > 0 ? '+' : ''}
                  {Math.round(pair.intake - pair.burn)} kcal
                </b>
              </div>
              <div className="health-note">
                攝取減去 Garmin 估計總消耗。只比較有飲食紀錄、未標漏記且有全天摘要的日期，仍可能有估算誤差。
              </div>
            </>
          ) : (
            <div className="health-note">還沒有能配對的日期。需有飲食紀錄、未標漏記，也要有 Garmin 全天總消耗。</div>
          )}
        </section>
      )}
      <section className="card health-coverage">
        <div className="row between">
          <h2>資料涵蓋</h2>
          <span className="health-note">台北時間 · 截至 {offset ? fmtDate(coverageEnd) : '昨天'}</span>
        </div>
        <div className="health-dates">
          {coverage.map((d) => {
            const day = records.get(d)
            return (
              <button
                key={d}
                aria-label={d + ' ' + (d < earliest ? '範圍外' : !day ? '缺資料' : day.day_ok ? '全天' : '部分')}
                disabled={d < earliest}
                className={d < earliest ? 'outside' : !day ? 'none' : day.day_ok ? 'full-day' : 'part'}
                onClick={() => setDetail(d)}
              >
                {d.slice(8) === '01' ? fmtDate(d) : +d.slice(8)}
              </button>
            )
          })}
        </div>
        <div className="health-key">
          <span>全天 {valid.length}</span>
          <span>部分 {covered.length - valid.length}</span>
          <span>缺資料 {coverage.filter((d) => d >= earliest && !records.has(d)).length}</span>
        </div>
        {coverage[0] < earliest && (
          <span className="health-note">{coverage.filter((d) => d < earliest).length} 天在可查範圍外，未列入缺漏。</span>
        )}
        <p className="health-note">
          全天摘要至少涵蓋 23 小時，仍可能有未配戴時段。睡眠與 HRV 另按實際夜數統計。點日期可查缺漏。
        </p>
        {updated && (
          <span className="health-note">
            最近寫入 {when(updated)}
            {last ? ' · 最新紀錄 ' + fmtDate(last.date) : ''}
          </span>
        )}
        <button className="ghost" onClick={() => setUpload(true)}>
          從 Garmin 匯出檔補資料
        </button>
      </section>
      {detail && (
        <Sheet onClose={() => setDetail('')} title={detail + '（' + weekday(detail) + '）'}>
          <div className="health-note">
            {training.has(detail) ? '有訓練紀錄 · ' : ''}
            {!row ? '尚無健康紀錄' : row.day_ok ? '全天摘要' : '部分資料 · 日間數值不列入全天平均'}
            {row?.duration_ms ? ' · 涵蓋 ' + display('sleep_s', row.duration_ms / 1000) : ''}
          </div>
          {row && (
            <div className="health-list">
              {keys.map((k) => (
                <div key={k}>
                  <span>{metrics[k][0]}</span>
                  <b>{display(k, row[k])}</b>
                </div>
              ))}
            </div>
          )}
          <button
            className="ghost"
            onClick={() => {
              setDetail('')
              setUpload(true)
            }}
          >
            補匯資料
          </button>
        </Sheet>
      )}
      {upload && (
        <HealthImport
          days={days}
          onClose={() => setUpload(false)}
          onSaved={(saved) => {
            token.current++
            setDays(saved)
            setBusy(false)
            setError('')
          }}
        />
      )}
    </div>
  )
}
