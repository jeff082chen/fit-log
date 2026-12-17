// 動作詳細：計畫、狀態、重量階梯、個人紀錄、歷史、調整事件、屬性與停用

import { useState } from 'react'
import { applyVerdict, deleteExercise, engineOptions, updateExercise } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { evaluate, progressNote, valueOf } from '../domain/engine'
import { records } from '../domain/metrics'
import { BODY_SHARES } from '../domain/presets'
import { planOf, type Plan } from '../domain/types'
import LineChart from '../ui/LineChart'
import { fmtDate, fmtDuration, fmtKg, fmtPlan, Stepper, toast, unitOf } from '../ui/kit'
import PlanEditor from './PlanEditor'

const EVENT_LABEL: Record<string, string> = { increase: '調高重量', adjust: '調整計畫', adapted: '適應完成', revert: '退回' }

export default function ExerciseDetail({ id, onBack, onOpenSession }: { id: string; onBack: () => void; onOpenSession: (id: string) => void }) {
  const db = useDB()
  const store = useStore()
  const ex = db.exercise.get(id)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(ex?.name ?? '')
  if (!ex)
    return (
      <div className="page">
        <button className="link-btn" onClick={onBack}>
          ‹ 返回
        </button>
        <p className="muted">找不到這個動作。</p>
      </div>
    )
  const logs = db.logsByExercise.get(ex.id) ?? []
  const v = evaluate(ex, logs, engineOptions(db.settings))
  const rec = records(ex, logs)
  const unit = unitOf(ex.measure)
  const events = db.events.filter((e) => e.exercise_id === ex.id).reverse()
  const routines = db.routines.filter((r) => (db.routineItems.get(r.id) ?? []).some((i) => i.exercise_id === ex.id))
  // 重量階梯：每次正式組的最大 kg
  const ladder = logs
    .map((l) => {
      const kgs = l.sets.filter((s) => s.kind === 'working' && s.kg !== null).map((s) => s.kg!)
      return kgs.length ? { x: l.date, y: Math.max(...kgs) } : null
    })
    .filter((p): p is { x: string; y: number } => !!p)
  const cardioPts = logs.map((l) => ({ x: l.date, y: (l.sets[0]?.seconds ?? 0) / 60 })).filter((p) => p.y > 0)
  const fmtPlanPart = (p: Partial<Plan>) => fmtPlan({ weight: null, next_weight: null, sets: 0, rep_lo: null, rep_hi: null, ...p }, ex)

  return (
    <div className="page">
      <button className="link-btn" onClick={onBack}>
        ‹ 返回
      </button>
      <div className="card">
        <div className="row between">
          <h2>{ex.name}</h2>
          <span className="muted small">
            {db.category.get(ex.category_id)?.name}
            {ex.unilateral ? '・單邊' : ''}
            {!ex.active ? '・停用' : ''}
          </span>
        </div>
        {ex.measure !== 'cardio' && (
          <>
            <button className="plan-line" onClick={() => setEditing(!editing)}>
              {fmtPlan(planOf(ex), ex)} <span className="muted small">{editing ? '收起' : '調整'}</span>
            </button>
            {v.kind === 'achieved' && <p className="hint ok">已達標，可以填下一步。</p>}
            {v.kind === 'maintain' && <p className="small muted">{progressNote(ex, logs, engineOptions(db.settings))}</p>}
            {ex.next_weight !== null && (
              <p className="hint est">
                {db.settings.bridge_set && ex.sets > 1 ? '第 1 組銜接，其餘' : '全部'}用 {fmtKg(ex.next_weight, ex.bw_factor)}
                ，須做滿預定的新重量組，每組都達到 {ex.rep_lo} {unit}就完成適應。
              </p>
            )}
            {v.kind === 'revert' && (
              <div className="hint warn row between">
                <span>兩次完整嘗試都有新重量組低於下限，建議退回 {fmtKg(v.plan.weight, ex.bw_factor)}</span>
                <button className="link-btn" onClick={() => applyVerdict(store, db, ex, 'revert', v.plan, logs.at(-1)?.entry.id ?? null)}>
                  退回
                </button>
              </div>
            )}
            {editing && <PlanEditor ex={ex} onDone={() => setEditing(false)} />}
          </>
        )}
      </div>

      <div className="card">
        <h2>{ex.measure === 'cardio' ? '時間（分鐘）' : '重量階梯'}</h2>
        <LineChart
          series={[
            { name: ex.measure === 'cardio' ? '分鐘' : 'kg', color: '#2f6fd6', points: ex.measure === 'cardio' ? cardioPts : ladder, digits: 1 },
          ]}
        />
      </div>

      <div className="card">
        <h2>個人紀錄</h2>
        {ex.measure === 'cardio' ? (
          <p>最長：{rec.longest ? `${fmtDuration(rec.longest.seconds)}（${fmtDate(rec.longest.date)}）` : '—'}</p>
        ) : (
          <>
            <p>最重完成（達到下限）：{rec.heaviest ? `${fmtKg(rec.heaviest.kg, ex.bw_factor)}（${fmtDate(rec.heaviest.date)}）` : '—'}</p>
            <div className="chips">
              {rec.bestByKg.map((b) => (
                <span key={b.kg} className="chip">
                  {fmtKg(b.kg, ex.bw_factor)}：{b.value}
                  {unit}
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h2>歷史</h2>
        <p className="muted small">點一列可以打開那次訓練修改。</p>
        <ul className="list">
          {[...logs]
            .reverse()
            .slice(0, 30)
            .map((l) => (
              <li key={l.entry.id} className="tap" onClick={() => onOpenSession(l.entry.session_id)}>
                <span className="muted small w80">{fmtDate(l.date)}</span>
                <span className="small">
                  {ex.measure === 'cardio'
                    ? [
                        l.sets[0]?.seconds ? fmtDuration(l.sets[0].seconds) : null,
                        l.sets[0]?.avg_hr ? `平均 ${l.sets[0].avg_hr}` : null,
                        l.sets[0]?.max_hr ? `最大 ${l.sets[0].max_hr}` : null,
                      ]
                        .filter(Boolean)
                        .join('，') || '有紀錄'
                    : l.sets
                        .map(
                          (s) =>
                            `${s.kind === 'warmup' ? '熱' : ''}${s.side === 'left' ? '左' : s.side === 'right' ? '右' : ''}${s.kg ?? '—'}×${valueOf(s, ex.measure) ?? '—'}${s.failure ? '!' : ''}`,
                        )
                        .join('  ')}
                </span>
              </li>
            ))}
        </ul>
        {!logs.length && <p className="muted small">還沒有紀錄。</p>}
      </div>

      {events.length > 0 && (
        <div className="card">
          <h2>計畫調整紀錄</h2>
          <ul className="list">
            {events.map((e) => (
              <li key={e.id}>
                <span className="muted small w80">{fmtDate(e.date)}</span>
                <span className="small">
                  {EVENT_LABEL[e.kind] ?? e.kind}：{fmtPlanPart(e.before)} → {fmtPlanPart(e.after)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="card">
        <summary>
          <h2>屬性</h2>
        </summary>
        <label>
          名稱
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name.trim() && name !== ex.name && updateExercise(store, ex.id, { name: name.trim() })}
          />
        </label>
        <label>
          類別
          <select value={ex.category_id} onChange={(e) => updateExercise(store, ex.id, { category_id: e.target.value })}>
            {db.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {ex.measure !== 'cardio' && (
          <>
            <Stepper
              label="體重係數 f"
              value={ex.bw_factor}
              step={0.05}
              min={0}
              max={1.5}
              onChange={(f) => updateExercise(store, ex.id, { bw_factor: f ?? 0 })}
            />
            <p className="small muted">
              {BODY_SHARES.map((b) => `${b.label} ${b.f}`).join('、')}。有效負重 L = kg + f × 體重，只用於訓練量與換算估計。
            </p>
            <label className="check">
              <input type="checkbox" checked={ex.unilateral} onChange={(e) => updateExercise(store, ex.id, { unilateral: e.target.checked })} />
              單邊（改了之後，過去的紀錄不會轉換）
            </label>
          </>
        )}
        <p className="small muted">所屬課表：{routines.map((r) => r.name).join('、') || '無'}（在設定 → 課表中修改）</p>
        {ex.active ? (
          <button
            className="danger"
            onClick={() => {
              updateExercise(store, ex.id, { active: false })
              toast(`已停用 ${ex.name}`, () => updateExercise(store, ex.id, { active: true }))
            }}
          >
            停用這個動作
          </button>
        ) : (
          <button className="ghost" onClick={() => updateExercise(store, ex.id, { active: true })}>
            恢復這個動作
          </button>
        )}
        <p className="small muted">停用後不會出現在加動作清單與課表帶入，歷史紀錄保留；加動作時搜尋名稱可以恢復。</p>
        {![...db.entry.values()].some((e) => e.exercise_id === ex.id) && (
          <button
            className="danger"
            onClick={() => {
              if (confirm(`刪除「${ex.name}」？這個動作還沒有任何紀錄。`) && deleteExercise(store, db, ex.id)) {
                toast(`已刪除 ${ex.name}`)
                onBack()
              }
            }}
          >
            刪除這個動作
          </button>
        )}
      </details>
    </div>
  )
}
