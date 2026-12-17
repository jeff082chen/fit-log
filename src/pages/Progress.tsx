import Frequency from './Frequency'
// 進度：每週各部位正式組數、所有動作的狀態；點進動作看詳細

import { useState } from 'react'
import { engineOptions, today } from '../app/actions'
import { useDB } from '../app/data'
import { evaluate, progressNote } from '../domain/engine'
import { weekStart, weeklySets } from '../domain/metrics'
import { addDays } from '../domain/nutrition'
import { planOf } from '../domain/types'
import { fmtDate, fmtPlan, Seg } from '../ui/kit'

export default function Progress({ onOpenExercise }: { onOpenExercise: (id: string) => void }) {
  const db = useDB()
  const [showInactive, setShowInactive] = useState(false)
  const opt = engineOptions(db.settings)
  const [filter, setFilter] = useState<'all' | 'review' | 'next'>('all')
  const strength = db.logs.filter((l) => db.exercise.get(l.entry.exercise_id)?.measure !== 'cardio')
  const weekly = weeklySets(strength, (id) => db.exercise.get(id)?.category_id)
  const thisWeek = weekStart(today())
  const weeks = [3, 2, 1, 0].map((n) => addDays(thisWeek, -7 * n))
  const categories = new Map(db.categories.map((c) => [c.id, c.name]))
  for (const l of strength) {
    const p = l.entry.plan
    if (p?.category_id && !categories.has(p.category_id)) categories.set(p.category_id, p.category_name ?? '舊類別')
  }
  const cats = Array.from(categories, ([id, name]) => ({ id, name })).filter((c) => weeks.some((w) => weekly.get(w)?.get(c.id)))

  const entries = db.exercises
    .filter((ex) => ex.active || showInactive)
    .map((ex) => {
      const logs = db.logsByExercise.get(ex.id) ?? []
      const last = logs.findLast((l) => l.sets.some((s) => s.kind === 'working'))
      const v = evaluate(ex, logs, opt)
      const note = progressNote(ex, logs, opt)
      const review = ex.active && (v.kind === 'achieved' || v.kind === 'revert')
      return { ex, last, v, note, review }
    })
  const display = entries.filter((x) => filter === 'all' || (filter === 'review' ? x.review : x.ex.active && x.ex.next_weight !== null))
  return (
    <div className="page">
      <Frequency />
      <div className="card">
        <h2>每週重訓組數</h2>
        {cats.length ? (
          <table className="tbl">
            <thead>
              <tr>
                <th></th>
                {weeks.map((w) => (
                  <th key={w}>{w === thisWeek ? '本週' : fmtDate(w)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cats.map((c) => (
                <tr key={c.id}>
                  <td className="left">{c.name}</td>
                  {weeks.map((w) => (
                    <td key={w}>{weekly.get(w)?.get(c.id) ?? '·'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted small">最近四週沒有紀錄。</p>
        )}
        <p className="small muted">依類別統計。單邊左右都做完算一組，熱身與有氧不列入。</p>
      </div>

      <Seg
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: '全部動作' },
          { value: 'review', label: '待決定 ' + entries.filter((x) => x.review).length },
          { value: 'next', label: '適應中 ' + entries.filter((x) => x.ex.active && x.ex.next_weight !== null).length },
        ]}
      />
      {!display.length && <p className="small muted">目前沒有符合的動作。</p>}
      {db.categories.map((c) => {
        const list = display.filter(({ ex }) => ex.category_id === c.id)
        if (!list.length) return null
        return (
          <div key={c.id} className="card">
            <h2>{c.name}</h2>
            <ul className="list">
              {list.map(({ ex, last, v, note }) => (
                <li key={ex.id}>
                  <button className="progress-item" onClick={() => onOpenExercise(ex.id)}>
                    <span className="row between">
                      <b>{ex.name}</b>
                      <span
                        className={
                          'small ' +
                          (!ex.active
                            ? 'muted'
                            : v.kind === 'achieved'
                              ? 'good'
                              : v.kind === 'revert'
                                ? 'bad'
                                : ex.next_weight !== null
                                  ? 'accent'
                                  : 'muted')
                        }
                      >
                        {!ex.active ? '停用' : ex.measure === 'cardio' ? '有氧' : note}
                      </span>
                    </span>
                    <span className="row between small muted">
                      <span>
                        {ex.next_weight !== null ? '適應中 · ' : ''}
                        {fmtPlan(planOf(ex), ex)}
                      </span>
                      {last && (
                        <span>
                          上次 {fmtDate(last.date)}
                          {last.entry.plan?.source === 'migrated' ? ' · 舊計畫推定' : ''}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {db.exercises.some((e) => !e.active) && (
        <button className="link-btn" onClick={() => setShowInactive(!showInactive)}>
          {showInactive ? '隱藏停用的動作' : '顯示停用的動作'}
        </button>
      )}
    </div>
  )
}
