// 調整計畫：重量、組數、次數範圍；附次數估計與「同上次」

import { useMemo, useState } from 'react'
import { applyAdjust, today } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { adjustPlan, targetWeight, type PlanInput } from '../domain/engine'
import { estimateValue } from '../domain/estimate'
import { bodyWeightOn, effectiveLoad } from '../domain/metrics'
import { planOf, type Exercise, type Plan } from '../domain/types'
import { fmtKg, fmtPlan, Stepper, toast, unitOf } from '../ui/kit'

const inputOf = (p: Plan): PlanInput => ({ weight: targetWeight(p), sets: p.sets, rep_lo: p.rep_lo, rep_hi: p.rep_hi })

/** 上次在這個動作的調法（相對於調整前的目標重量與範圍） */
function lastDelta(events: { kind: string; before: Partial<Plan>; after: Partial<Plan> }[]) {
  const e = [...events].reverse().find((x) => x.kind === 'increase' || x.kind === 'adjust')
  if (!e) return null
  const t = (p: Partial<Plan>) => p.next_weight ?? p.weight ?? null
  const d = (a?: number | null, b?: number | null) => (a ?? 0) - (b ?? 0)
  const delta = {
    weight: d(t(e.after), t(e.before)),
    sets: d(e.after.sets, e.before.sets),
    lo: d(e.after.rep_lo, e.before.rep_lo),
    hi: d(e.after.rep_hi, e.before.rep_hi),
  }
  return Object.values(delta).some((v) => v !== 0) ? delta : null
}

export default function PlanEditor({ ex, entryId, onDone }: { ex: Exercise; entryId?: string | null; onDone?: () => void }) {
  const store = useStore()
  const db = useDB()
  const plan = planOf(ex)
  const [v, setV] = useState<PlanInput>(inputOf(plan))
  const history = db.logsByExercise.get(ex.id) ?? []
  const bw = bodyWeightOn(db.body, today())
  const est = useMemo(
    () => (v.weight !== targetWeight(plan) ? estimateValue(ex, history, targetWeight(plan), v.weight, bw) : null),
    [ex, history, plan, v.weight, bw],
  )
  const from = effectiveLoad(targetWeight(plan), ex.bw_factor, bw)
  const to = effectiveLoad(v.weight, ex.bw_factor, bw)
  const delta = lastDelta(db.events.filter((e) => e.exercise_id === ex.id))
  const preview = adjustPlan(plan, v)
  const unit = unitOf(ex.measure)
  const width = v.rep_lo !== null && v.rep_hi !== null ? v.rep_hi - v.rep_lo : 3
  const step = ex.measure === 'seconds' ? 5 : 1

  const save = () => {
    if (applyAdjust(store, db, ex, v, entryId ?? null)) toast(`${ex.name}：${fmtPlan(preview!.plan, ex)}`)
    onDone?.()
  }

  return (
    <div className="plan-editor">
      {ex.bw_factor > 0 && <span className="small muted">輔助請填負數。從 −60 改為 −55，代表減少 5 kg 輔助。</span>}
      <Stepper signed={ex.bw_factor > 0} label="重量" value={v.weight} step={1} onChange={(w) => setV({ ...v, weight: w })} suffix="kg" />
      <Stepper integer label="組數" value={v.sets} step={1} min={1} max={20} onChange={(s) => setV({ ...v, sets: s ?? 1 })} />
      <Stepper
        integer
        label="下限"
        value={v.rep_lo}
        step={step}
        min={1}
        onChange={(x) => setV({ ...v, rep_lo: x, rep_hi: Math.max(x ?? 1, v.rep_hi ?? 1) })}
        suffix={unit}
      />
      <Stepper
        integer
        label="上限"
        value={v.rep_hi}
        step={step}
        min={1}
        onChange={(x) => setV({ ...v, rep_hi: x, rep_lo: Math.min(x ?? 1, v.rep_lo ?? 1) })}
        suffix={unit}
      />
      {from !== null && to !== null && from !== to && from > 0 && to > 0 && (
        <p className="small muted">
          {ex.bw_factor ? '估算有效負重' : '重量'} {from} → {to} kg（{to > from ? '+' : ''}
          {Math.round((to / from - 1) * 100)}%）
          {ex.bw_factor > 0 && bw !== null && ` · 依體重 ${bw} kg`}
        </p>
      )}
      {est && (
        <button className="hint est" onClick={() => setV({ ...v, rep_hi: est.value, rep_lo: Math.max(1, est.value - width) })}>
          {fmtKg(v.weight, ex.bw_factor)} 約 {est.value} {unit}
          {est.source === 'record' ? `（${est.date} 的紀錄）` : est.atLeast ? '（未力竭，換算可能偏低）' : '（公式換算）'}　點一下套用到範圍
        </button>
      )}
      {est && v.rep_lo !== null && est.value < v.rep_lo && (
        <p className="small warn">
          參考值低於你設定的下限 {v.rep_lo} {unit}，可先試做再決定是否調整。
        </p>
      )}
      {delta && (
        <button
          className="link-btn"
          onClick={() =>
            setV({
              weight: v.weight === null ? null : (targetWeight(plan) ?? 0) + delta.weight,
              sets: Math.min(20, Math.max(1, plan.sets + delta.sets)),
              rep_lo: plan.rep_lo === null ? null : Math.max(1, plan.rep_lo + delta.lo),
              rep_hi: plan.rep_hi === null ? null : Math.max(1, (plan.rep_lo ?? 1) + delta.lo, plan.rep_hi + delta.hi),
            })
          }
        >
          同上次（
          {[
            delta.weight && `${delta.weight > 0 ? '+' : ''}${delta.weight} kg`,
            delta.sets && `${delta.sets > 0 ? '+' : ''}${delta.sets} 組`,
            (delta.lo || delta.hi) && `範圍 ${delta.hi > 0 ? '+' : ''}${delta.hi}`,
          ]
            .filter(Boolean)
            .join('、')}
          ）
        </button>
      )}
      {preview && (
        <p className="small muted">
          新計畫：{fmtPlan(preview.plan, ex)}
          {preview.plan.next_weight !== null &&
            plan.next_weight === null &&
            (db.settings.bridge_set && v.sets > 1 ? '（首組銜接，剩餘新重量組須做滿且皆達下限）' : '（所有組用新重量，須做滿且皆達下限）')}
        </p>
      )}
      <div className="row gap">
        <button className="primary grow" disabled={!preview || (v.rep_hi ?? 0) < (v.rep_lo ?? 0)} onClick={save}>
          套用
        </button>
        {onDone && (
          <button className="ghost" onClick={onDone}>
            取消
          </button>
        )}
      </div>
    </div>
  )
}
