import { Scene, TrainingScene, posesFor, useScenes, warmups, Wordmark } from '../ui/Scenes'
// 今天：各部位距上次訓練天數、本輪 Cycle、開始或繼續訓練、有氧一鍵記錄、今天的紀錄

import { useState } from 'react'
import { endSession, logCardio, openSession, startCycle, startSession, today } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { cycleStatuses, routineDays } from '../domain/cycle'
import { daysBetween, lastTrained, workingSetCount } from '../domain/metrics'
import type { Exercise } from '../domain/types'
import Icon from '../ui/Icon'
import { fmtDate, weekday, Sheet, Stepper, toast } from '../ui/kit'

export default function Today({ onOpenSession }: { onOpenSession: (id: string) => void }) {
  const db = useDB()
  const store = useStore()
  const date = today()
  const open = openSession(db)
  const scenes = useScenes()
  const [warm, setWarm] = useState(-1)
  const [preview, setPreview] = useState('')
  const [picking, setPicking] = useState(false)
  const [cardio, setCardio] = useState<Exercise | null>(null)

  const last = lastTrained(db.logs, (id) => db.exercise.get(id)?.category_id, date)
  const days = routineDays(
    db.logs,
    db.items.filter((i) => db.exercise.get(i.exercise_id)?.active),
    db.credits,
    db.settings.routines_from,
  )
  const current = cycleStatuses(db.cycles, days).at(-1)
  const todaySessions = db.sessions.filter((s) => s.date === date && s.id !== open?.id)
  const cardioList = db.exercises.filter((e) => e.active && e.measure === 'cardio')
  const strengthCats = db.categories.filter((c) => db.exercises.some((e) => e.category_id === c.id && e.measure !== 'cardio'))

  const start = (routineId: string | null) => {
    if (open && open.date !== date && !confirm(`${fmtDate(open.date)} 的訓練尚未結束。保留那次紀錄，另開今天的訓練？`)) return
    setPicking(false)
    onOpenSession(startSession(store, db, routineId))
  }

  const rows = db.routines
    .flatMap((r) => {
      const target = current?.cycle.targets[r.id] ?? 0
      const count = current?.counts[r.id] ?? 0
      return target > 0 ? [{ r, target, count, left: Math.max(0, target - count) }] : []
    })
    .sort((a, b) => Number(!a.left) - Number(!b.left))
  const total = rows.reduce((n, x) => n + x.target, 0)
  const credited = rows.reduce((n, x) => n + Math.min(x.count, x.target), 0)
  const pct = total ? Math.round((100 * credited) / total) : 0
  const remaining = rows.filter((x) => x.left)
  const resume = open?.date === date
  const available = db.routines.filter(
    (r) =>
      r.active &&
      (db.routineItems.get(r.id) ?? []).some((i) => {
        const e = db.exercise.get(i.exercise_id)
        return e?.active && e.measure !== 'cardio'
      }),
  )
  const chosen = available.find((r) => r.id === preview)
  const hour = new Date().getHours()
  const greeting = hour < 5 ? '夜深了' : hour < 11 ? '早安' : hour < 14 ? '午安' : hour < 18 ? '下午好' : '晚上好'
  const inWarmup = scenes && warm >= 0
  return (
    <div className="page home">
      <header className="page-head">
        <h1>
          <Wordmark />
        </h1>
        <span>
          {fmtDate(date)}　週{weekday(date)}
        </span>
      </header>
      <section className="cover">
        <Scene pose={inWarmup ? warmups[warm] : resume ? '綁馬尾' : '打招呼'}>
          {!inWarmup && (
            <div className="greeting">
              <b>{resume ? '繼續吧' : greeting}</b>
              <span>{resume ? '回到訓練' : '今天練什麼？'}</span>
            </div>
          )}
          <button className="scene-next" onClick={() => setWarm((warm + 1) % warmups.length)}>
            {inWarmup ? warmups[warm] : '暖身'}　›
          </button>
          {inWarmup && (
            <button className="scene-close" aria-label="結束暖身預覽" onClick={() => setWarm(-1)}>
              ×
            </button>
          )}
        </Scene>
        <div className="cycle-start">
          <div className="row between">
            <h2>
              {resume ? '訓練進行中' : !total ? '今天的訓練' : !remaining.length ? '本輪已完成' : '本輪還差 ' + (total - credited) + ' 次'}
            </h2>
            {total > 0 && (
              <b className="counter">
                {credited} <small>/ {total}</small>
              </b>
            )}
          </div>
          {total > 0 && (
            <div className="lap-meter" aria-label={'本輪完成 ' + pct + '%'}>
              <i style={{ width: pct + '%' }} />
            </div>
          )}
          <p>
            {resume
              ? (db.entriesBySession.get(open.id) ?? []).reduce((n, e) => n + workingSetCount(db.setsByEntry.get(e.id) ?? []), 0) +
                ' 組已記錄'
              : remaining.length
                ? remaining.map(({ r, left }) => r.name + (left > 1 ? ' ×' + left : '')).join('、')
                : total
                  ? '下一個訓練日自動換輪'
                  : '選擇課表或自由組合動作'}
          </p>
          <button
            className="primary launch"
            onClick={() => {
              if (resume) onOpenSession(open.id)
              else {
                setPreview(remaining.find(({ r }) => available.includes(r))?.r.id ?? available[0]?.id ?? '')
                setPicking(true)
              }
            }}
          >
            {resume ? '繼續訓練' : '開始訓練'}
            <Icon name="arrow" />
          </button>
        </div>
      </section>
      {cardioList.length > 0 && (
        <div className="quick">
          {cardioList.map((e) => (
            <button key={e.id} className="ghost" aria-label={'記錄 ' + e.name} onClick={() => setCardio(e)}>
              <Icon name="pulse" size={18} />
              {e.name}
            </button>
          ))}
        </div>
      )}
      {!!strengthCats.length && (
        <section className="card recovery">
          <div className="row between">
            <h2>距上次訓練</h2>
            <span className="small muted">依正式組計算</span>
          </div>
          <div className="rests">
            {strengthCats.map((c) => {
              const d = last.get(c.id)
              const n = d ? daysBetween(d, date) : null
              return (
                <div key={c.id}>
                  <span>{c.name}</span>
                  <strong>
                    {n === null ? '—' : n === 0 ? '今天' : n}
                    {!!n && <small>天</small>}
                  </strong>
                </div>
              )
            })}
          </div>
        </section>
      )}
      {current && (
        <section className="card quota">
          <div className="row between">
            <h2>本輪課表</h2>
            <span className="small muted">
              {fmtDate(current.cycle.start_date)} 起{current.completedOn ? ' · ' + fmtDate(current.completedOn) + ' 完成' : ''}
            </span>
          </div>
          {!rows.length && <p className="small muted">本輪沒有配額，可在設定調整後開始新一輪。</p>}
          {rows.map(({ r, target, count, left }) => {
            const e = cardioList.find((e) => db.routineItems.get(r.id)?.length === 1 && db.routineItems.get(r.id)?.[0].exercise_id === e.id)
            const enabled = !!e || (!resume && available.includes(r))
            return (
              <button
                key={r.id}
                disabled={!enabled}
                className={'quota-line' + (left ? '' : ' met')}
                onClick={() => (e ? setCardio(e) : start(r.id))}
                aria-label={r.name + '，本輪 ' + count + ' / ' + target + (enabled ? (e ? '，記錄有氧' : '，開始訓練') : '')}
              >
                <span>{r.name}</span>
                <span className="segments">
                  {Array.from({ length: Math.min(14, target) }, (_, i) => (
                    <i className={i < count ? 'filled' : ''} key={i} />
                  ))}
                </span>
                <b>
                  {count} / {target}
                </b>
                {enabled ? <Icon name="right" size={16} /> : <span />}
              </button>
            )
          })}
        </section>
      )}
      {!db.cycles.length && db.routines.length > 0 && (
        <button
          className="ghost"
          onClick={() => {
            startCycle(store, db)
            toast('已開始新的一輪')
          }}
        >
          開始第一輪 Cycle
        </button>
      )}

      {open && open.date !== date && (
        <div className="card">
          <p className="warn">{fmtDate(open.date)} 的訓練還沒有按「結束訓練」。</p>
          <div className="row gap">
            <button className="grow ghost" onClick={() => onOpenSession(open.id)}>
              打開看看
            </button>
            <button
              className="grow ghost"
              onClick={() => {
                endSession(store, db, open.id)
                toast(`已結束 ${fmtDate(open.date)} 的訓練`)
              }}
            >
              直接結束
            </button>
          </div>
        </div>
      )}
      {todaySessions.length > 0 && (
        <div className="card">
          <h2>今天的紀錄</h2>
          <ul className="list">
            {todaySessions.map((s) => {
              const es = db.entriesBySession.get(s.id) ?? []
              return (
                <li key={s.id} className="tap" onClick={() => onOpenSession(s.id)}>
                  <span className="grow">{es.map((e) => db.exercise.get(e.exercise_id)?.name).join('、') || '（沒有動作）'}</span>
                  <span className="muted small">{es.reduce((a, e) => a + workingSetCount(db.setsByEntry.get(e.id) ?? []), 0)} 組</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {picking && (
        <Sheet title="開始訓練" onClose={() => setPicking(false)}>
          {chosen && <TrainingScene key={chosen.id} poses={posesFor(chosen.name)} />}
          <div className="choices">
            {available.map((r) => {
              const t = current?.cycle.targets[r.id] ?? 0
              const n = current?.counts[r.id] ?? 0
              return (
                <button key={r.id} aria-pressed={preview === r.id} onClick={() => setPreview(r.id)}>
                  <strong>{r.name}</strong>
                  <small>{t > 0 ? n + '/' + t : '自由'}</small>
                </button>
              )
            })}
          </div>
          {chosen && (
            <>
              <p className="small muted">
                {db.routineItems
                  .get(chosen.id)
                  ?.filter((i) => i.required && db.exercise.get(i.exercise_id)?.active)
                  .map((i) => db.exercise.get(i.exercise_id)?.name)
                  .join('、') || '本課表全為選做'}
              </p>
              <button className="primary launch" onClick={() => start(chosen.id)}>
                開始 · {chosen.name}
                <Icon name="arrow" />
              </button>
            </>
          )}
          <button className="link-btn" onClick={() => start(null)}>
            空白開始
          </button>
        </Sheet>
      )}
      {cardio && (
        <CardioSheet
          ex={cardio}
          onClose={() => setCardio(null)}
          onSave={(v) => {
            logCardio(store, db, cardio, v)
            setCardio(null)
            toast(`已記錄 ${cardio.name}`)
          }}
        />
      )}
    </div>
  )
}

function CardioSheet({
  ex,
  onClose,
  onSave,
}: {
  ex: Exercise
  onClose: () => void
  onSave: (v: { seconds: number | null; avg_hr: number | null; max_hr: number | null }) => void
}) {
  const db = useDB()
  const prev = db.logsByExercise.get(ex.id)?.at(-1)?.sets[0]
  const [min, setMin] = useState<number | null>(prev?.seconds ? Math.round(prev.seconds / 60) : 30)
  const [avg, setAvg] = useState<number | null>(null)
  const [max, setMax] = useState<number | null>(null)
  return (
    <Sheet title={`記錄 ${ex.name}`} onClose={onClose}>
      <TrainingScene poses={posesFor(ex.name, db.category.get(ex.category_id)?.name)} />
      <Stepper label="分鐘" value={min} step={5} min={0} allowEmpty onChange={setMin} />
      <Stepper integer label="平均心率" value={avg} step={1} min={20} max={250} allowEmpty onChange={setAvg} />
      <Stepper integer label="最大心率" value={max} step={1} min={20} max={250} allowEmpty onChange={setMax} />
      <p className="small muted">三項都可以留空，之後在今天的紀錄裡補。</p>
      <button className="primary" onClick={() => onSave({ seconds: min === null ? null : min * 60, avg_hr: avg, max_hr: max })}>
        記錄
      </button>
    </Sheet>
  )
}
