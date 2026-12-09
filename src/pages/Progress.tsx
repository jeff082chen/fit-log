// 進度：每週各部位正式組數、所有動作的狀態；點進動作看詳細

import { useState } from 'react'
import { engineOptions, today } from '../app/actions'
import { useDB } from '../app/data'
import { achievement, evaluate } from '../domain/engine'
import { weekStart, weeklySets } from '../domain/metrics'
import { addDays } from '../domain/nutrition'
import { planOf } from '../domain/types'
import { fmtDate, fmtPlan } from '../ui/kit'

export default function Progress({ onOpenExercise }: { onOpenExercise: (id: string) => void }) {
  const db = useDB()
  const [showInactive, setShowInactive] = useState(false)
  const opt = engineOptions(db.settings)
  const weekly = weeklySets(db.logs, (id) => db.exercise.get(id)?.category_id)
  const thisWeek = weekStart(today())
  const weeks = [3, 2, 1, 0].map((n) => addDays(thisWeek, -7 * n))
  const cats = db.categories.filter((c) => weeks.some((w) => weekly.get(w)?.get(c.id)))

  return (
    <div className="page">
      <div className="card">
        <h2>每週正式組數</h2>
        {cats.length ? (
          <table className="tbl">
            <thead>
              <tr><th></th>{weeks.map((w) => <th key={w}>{w === thisWeek ? '本週' : fmtDate(w)}</th>)}</tr>
            </thead>
            <tbody>
              {cats.map((c) => (
                <tr key={c.id}>
                  <td className="left">{c.name}</td>
                  {weeks.map((w) => <td key={w}>{weekly.get(w)?.get(c.id) ?? '·'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted small">最近四週沒有紀錄。</p>}
        <p className="small muted">每週組數是增肌最直接的訓練量指標；單邊動作左右算一組，熱身組不算。</p>
      </div>

      {db.categories.map((c) => {
        const list = db.exercises.filter((e) => e.category_id === c.id && (showInactive || e.active))
        if (!list.length) return null
        return (
          <div key={c.id} className="card">
            <h2>{c.name}</h2>
            <ul className="list">
              {list.map((ex) => {
                const logs = db.logsByExercise.get(ex.id) ?? []
                const last = logs.at(-1)
                const v = evaluate(ex, logs, opt)
                const ach = last && ex.measure !== 'cardio' ? achievement(ex, last, opt) : null
                const state = !ex.active ? '停用' : v.kind === 'achieved' ? '已達標' : v.kind === 'revert' ? '建議退回' : ex.next_weight !== null ? '適應中' : null
                return (
                  <li key={ex.id} className="tap" onClick={() => onOpenExercise(ex.id)}>
                    <span className="grow">
                      <b>{ex.name}</b>
                      {state && <span className={`tag ${v.kind}`}>{state}</span>}
                      <br />
                      <span className="small muted">{fmtPlan(planOf(ex), ex)}</span>
                    </span>
                    <span className="small muted right">
                      {last ? fmtDate(last.date) : '—'}
                      {ach && ach.max > 0 && <><br />{Math.round((ach.got / ach.max) * 100)}%</>}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
      {db.exercises.some((e) => !e.active) && (
        <button className="link-btn" onClick={() => setShowInactive(!showInactive)}>{showInactive ? '隱藏停用的動作' : '顯示停用的動作'}</button>
      )}
    </div>
  )
}
