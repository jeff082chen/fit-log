// 今天：各部位距上次訓練天數、本輪 Cycle、開始或繼續訓練、有氧一鍵記錄、今天的紀錄

import { useState } from 'react'
import { endSession, logCardio, openSession, startCycle, startSession, today } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { cycleStatuses, routineDays } from '../domain/cycle'
import { daysBetween, lastTrained, workingSetCount } from '../domain/metrics'
import type { Exercise } from '../domain/types'
import { fmtDate, Sheet, Stepper, toast } from '../ui/kit'

export default function Today({ onOpenSession }: { onOpenSession: (id: string) => void }) {
  const db = useDB()
  const store = useStore()
  const date = today()
  const open = openSession(db)
  const [picking, setPicking] = useState(false)
  const [cardio, setCardio] = useState<Exercise | null>(null)

  const last = lastTrained(db.logs, (id) => db.exercise.get(id)?.category_id, date)
  const days = routineDays(db.logs, db.items, db.credits, db.settings.routines_from)
  const current = cycleStatuses(db.cycles, days).at(-1)
  const todaySessions = db.sessions.filter((s) => s.date === date && s.id !== open?.id)
  const cardioList = db.exercises.filter((e) => e.active && e.measure === 'cardio')
  const strengthCats = db.categories.filter((c) => db.exercises.some((e) => e.category_id === c.id && e.measure !== 'cardio'))

  const start = (routineId: string | null) => {
    setPicking(false)
    onOpenSession(startSession(store, db, routineId))
  }

  return (
    <div className="page">
      <div className="card">
        <h2>距上次訓練</h2>
        <div className="rest-grid">
          {strengthCats.map((c) => {
            const d = last.get(c.id)
            const n = d ? daysBetween(d, date) : null
            return (
              <div key={c.id} className={`rest${n === 0 ? ' today' : n !== null && n <= 1 ? ' recent' : ''}`}>
                <b>{c.name}</b>
                <span>{n === null ? '—' : n === 0 ? '今天' : `${n} 天前`}</span>
              </div>
            )
          })}
        </div>
      </div>

      {current && (
        <div className="card">
          <div className="row between">
            <h2>本輪 Cycle</h2>
            <span className="muted small">{fmtDate(current.cycle.start_date)} 起{current.completedOn ? `，${fmtDate(current.completedOn)} 完成` : ''}</span>
          </div>
          <div className="items">
            {db.routines
              .filter((r) => (current.cycle.targets[r.id] ?? 0) > 0)
              .map((r) => {
                const t = current.cycle.targets[r.id]
                const n = current.counts[r.id] ?? 0
                return (
                  <div key={r.id} className={`item ${n >= t ? 'done' : n > 0 ? 'part' : 'none'}`}>
                    <b>{r.name}</b>
                    <span className="dots">{n}/{t}</span>
                  </div>
                )
              })}
          </div>
          {current.completedOn && <p className="small muted">這一輪已完成，下次有紀錄的日子會自動開始新的一輪。</p>}
        </div>
      )}
      {!db.cycles.length && db.routines.length > 0 && (
        <button className="ghost" onClick={() => { startCycle(store, db); toast('已開始新的一輪') }}>開始第一輪 Cycle</button>
      )}

      {open && open.date !== date && (
        <div className="card">
          <p className="warn">{fmtDate(open.date)} 的訓練還沒有按「結束訓練」。</p>
          <div className="row gap">
            <button className="grow ghost" onClick={() => onOpenSession(open.id)}>打開看看</button>
            <button className="grow ghost" onClick={() => { endSession(store, db, open.id); toast(`已結束 ${fmtDate(open.date)} 的訓練`) }}>直接結束</button>
          </div>
        </div>
      )}
      {open && open.date === date ? (
        <button className="primary big-btn" onClick={() => onOpenSession(open.id)}>
          繼續訓練（{(db.entriesBySession.get(open.id) ?? []).length} 個動作）
        </button>
      ) : (
        <button className="primary big-btn" onClick={() => setPicking(true)}>開始訓練</button>
      )}

      {cardioList.length > 0 && (
        <div className="row gap wrap">
          {cardioList.map((e) => <button key={e.id} className="ghost" onClick={() => setCardio(e)}>記錄 {e.name}</button>)}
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
          <p className="small muted">選一個課表，會依序帶入它的動作；也可以空白開始，再一個個加。</p>
          {db.routines.filter((r) => r.active && (db.routineItems.get(r.id) ?? []).some((i) => db.exercise.get(i.exercise_id)?.measure !== 'cardio')).map((r) => {
            const t = current?.cycle.targets[r.id] ?? 0
            const n = current?.counts[r.id] ?? 0
            return (
              <button key={r.id} className="ghost row between" onClick={() => start(r.id)}>
                <span>{r.name}</span>
                <span className="small">{t > 0 ? `${n}/${t}` : ''}</span>
              </button>
            )
          })}
          <button className="primary" onClick={() => start(null)}>空白開始</button>
        </Sheet>
      )}
      {cardio && <CardioSheet ex={cardio} onClose={() => setCardio(null)} onSave={(v) => { logCardio(store, db, cardio, v); setCardio(null); toast(`已記錄 ${cardio.name}`) }} />}
    </div>
  )
}

function CardioSheet({ ex, onClose, onSave }: { ex: Exercise; onClose: () => void; onSave: (v: { seconds: number | null; avg_hr: number | null; max_hr: number | null }) => void }) {
  const db = useDB()
  const prev = db.logsByExercise.get(ex.id)?.at(-1)?.sets[0]
  const [min, setMin] = useState<number | null>(prev?.seconds ? Math.round(prev.seconds / 60) : 30)
  const [avg, setAvg] = useState<number | null>(null)
  const [max, setMax] = useState<number | null>(null)
  return (
    <Sheet title={`記錄 ${ex.name}`} onClose={onClose}>
      <Stepper label="分鐘" value={min} step={5} min={0} allowEmpty onChange={setMin} />
      <Stepper label="平均心率" value={avg} step={1} min={20} max={250} allowEmpty onChange={setAvg} />
      <Stepper label="最大心率" value={max} step={1} min={20} max={250} allowEmpty onChange={setMax} />
      <p className="small muted">三項都可以留空，之後在今天的紀錄裡補。</p>
      <button className="primary" onClick={() => onSave({ seconds: min === null ? null : min * 60, avg_hr: avg, max_hr: max })}>記錄</button>
    </Sheet>
  )
}
