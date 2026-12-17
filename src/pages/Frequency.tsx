import { useState } from 'react'
import { today } from '../app/actions'
import { useDB } from '../app/data'
import { cycleStatuses, routineDays } from '../domain/cycle'
import { frequency, cycleLengths } from '../domain/frequency'
import { weekStart } from '../domain/metrics'
import { addDays } from '../domain/nutrition'
import { fmtDate, Seg } from '../ui/kit'

export default function Frequency() {
  const db = useDB()
  const [n, setN] = useState<7 | 14 | 28>(14)
  const [report, setReport] = useState(false)
  const end = report ? addDays(weekStart(today()), -1) : today()
  const earliest = db.logs.find((l) => l.sets.some((s) => s.kind === 'working'))?.date
  const { current: c, previous: p } = frequency(db.logs, db.exercise, end, n)
  const status = cycleStatuses(
    db.cycles,
    routineDays(
      db.logs,
      db.items.filter((i) => db.exercise.get(i.exercise_id)?.active),
      db.credits,
      db.settings.routines_from,
    ),
  )
  const cycles = cycleLengths(status, end)
  const names = new Map(db.categories.map((x) => [x.id, x.name]))
  for (const l of db.logs) {
    const plan = l.entry.plan
    if (plan?.category_id && !names.has(plan.category_id)) names.set(plan.category_id, plan.category_name ?? '舊類別')
  }
  return (
    <section className="card freq">
      <div className="row between">
        <h2>訓練頻率</h2>
        <span className="muted small">
          {fmtDate(c.from)} – {fmtDate(end)} · {report ? '截至上週日' : '含今天'}
        </span>
      </div>
      <Seg
        small
        value={n}
        onChange={setN}
        options={[
          { value: 7, label: '7 天' },
          { value: 14, label: '14 天' },
          { value: 28, label: '28 天' },
        ]}
      />
      <button type="button" className="link-btn freq-range" aria-pressed={report} onClick={() => setReport(!report)}>
        {report ? '回到今天' : '對照上週週報'}
      </button>
      <div className="stats three">
        {(
          [
            ['有訓練', c.days, p.days],
            ['重訓', c.strength, p.strength],
            ['有氧', c.cardio, p.cardio],
          ] as const
        ).map(([title, v, last]) => (
          <div className="stat" key={title}>
            <span className="small muted">{title}</span>
            <div className="big">
              {v}
              <small> 天</small>
            </div>
            <span className="small muted">前期 {last} 天</span>
          </div>
        ))}
      </div>
      {(!earliest || earliest > p.from) && (
        <p className="muted small">{earliest ? '最早紀錄 ' + fmtDate(earliest) + '，部分區間歷史不足。' : '尚無正式組紀錄。'}</p>
      )}
      <details>
        <summary>
          重訓 {c.sets} 組 · 平均每週 {((c.sets * 7) / n).toFixed(1)} 組
        </summary>
        <table className="tbl">
          <thead>
            <tr>
              <th>類別</th>
              <th>天數</th>
              <th>天／週</th>
              <th>組數</th>
              <th>前期組數</th>
            </tr>
          </thead>
          <tbody>
            {[...names]
              .filter(([id]) => c.byCategory.has(id) || p.byCategory.has(id))
              .map(([id, name]) => {
                const row = c.byCategory.get(id)
                return (
                  <tr key={id}>
                    <td>{name}</td>
                    <td>{row?.days.size ?? 0}</td>
                    <td>{(((row?.days.size ?? 0) * 7) / n).toFixed(1)}</td>
                    <td>{row?.sets ?? 0}</td>
                    <td>{p.byCategory.get(id)?.sets ?? 0}</td>
                  </tr>
                )
              })}
          </tbody>
        </table>
        <p className="muted small">
          前期 {fmtDate(p.from)} – {fmtDate(p.to)}
          。按有正式組的日期去重，重訓與有氧可同日。舊版僅有出席紀錄時只計天數。零代表沒有符合條件的紀錄。
        </p>
      </details>
      {cycles.elapsed !== null && (
        <p className="muted small">
          {report ? '當時該輪' : '本輪'} {cycles.elapsed} 天 ·{' '}
          {cycles.n ? `已完成 ${cycles.n} 輪，平均 ${cycles.mean!.toFixed(1)} 天` : '尚無完整週期'}
        </p>
      )}
    </section>
  )
}
