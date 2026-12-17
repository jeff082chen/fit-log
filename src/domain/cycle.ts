// Cycle：每一輪是 cycles 的一列（開始日＋目標快照，以課表計）。
// 某天每個必做動作都至少有一組正式組，就算完成該課表 1 次；同一天同一課表不重複計算，但可以同時完成多個課表。
// 課表規則不溯及既往：settings.routines_from 之前的日子不由紀錄推算，只看 cycle_credits（遷移時存下的舊規則結果）。
// 本輪各項都達標後，下一個有紀錄的日子自動開新一輪，目標取當時課表的設定（routines.cycle_target）。

import type { Cycle, CycleCredit, EntryLog, Routine, RoutineItem } from './types'

export interface CycleStatus {
  cycle: Cycle
  /** 這一輪的最後一天（下一輪開始前一天）；目前這輪為 null */
  end: string | null
  counts: Record<string, number>
  /** 所有目標都達成的日子；未完成為 null */
  completedOn: string | null
}

/** 某個課表在「當天做過的動作」下是否完成：必做都做了；沒有必做時做了任一個 */
export function routineDone(items: Pick<RoutineItem, 'exercise_id' | 'required'>[], done: Set<string>): boolean {
  if (!items.length) return false
  const required = items.filter((i) => i.required)
  return required.length ? required.every((i) => done.has(i.exercise_id)) : items.some((i) => done.has(i.exercise_id))
}

/** 只有同一組的左右兩側都完成才計入單邊課表，疲勞追蹤則保留任一側。 */
export function completedIndices(log: Pick<EntryLog, 'sets'>): Set<number> {
  const work = log.sets.filter((s) => s.kind === 'working')
  const both = new Set(work.filter((s) => s.side === 'both').map((s) => s.idx))
  const left = new Set(work.filter((s) => s.side === 'left').map((s) => s.idx))
  for (const s of work) if (s.side === 'right' && left.has(s.idx)) both.add(s.idx)
  return both
}

/**
 * 保留只做一部分的訓練日，讓它也能觸發換輪。
 * from 之前的紀錄不推算（null＝全部推算）；credits 直接計入，與推算結果合併。
 */
export function routineDays(
  logs: EntryLog[],
  items: Pick<RoutineItem, 'routine_id' | 'exercise_id' | 'required'>[],
  credits: Pick<CycleCredit, 'date' | 'routine_id'>[] = [],
  from: string | null = null,
): Map<string, Set<string>> {
  const doneByDay = new Map<string, Set<string>>()
  const frozen = new Map<string, Map<string, { id: string; required: string[] }[]>>()
  for (const log of logs) {
    if ((from && log.date < from) || !log.sets.some((s) => s.kind === 'working')) continue
    const set = doneByDay.get(log.date) ?? new Set<string>()
    if (completedIndices(log).size) {
      set.add(log.entry.exercise_id)
      const rules = log.entry.plan?.routines
      if (rules) {
        const day = frozen.get(log.date) ?? new Map()
        if (!day.has(log.entry.exercise_id)) day.set(log.entry.exercise_id, rules)
        frozen.set(log.date, day)
      }
    }
    doneByDay.set(log.date, set)
  }
  const byRoutine = new Map<string, typeof items>()
  for (const it of items) byRoutine.set(it.routine_id, [...(byRoutine.get(it.routine_id) ?? []), it])
  const out = new Map<string, Set<string>>()
  for (const [date, done] of doneByDay) {
    const saved = frozen.get(date)
    const finished = new Set<string>()
    for (const ex of done) {
      const rules = saved?.get(ex)
      if (rules) {
        for (const rule of rules) if (rule.required.every((id) => done.has(id))) finished.add(rule.id)
      } else {
        for (const [id, its] of byRoutine) if (its.some((i) => i.exercise_id === ex) && routineDone(its, done)) finished.add(id)
      }
    }
    out.set(date, finished)
  }
  for (const c of credits) out.set(c.date, (out.get(c.date) ?? new Set<string>()).add(c.routine_id))
  return out
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const isDone = (targets: Record<string, number>, counts: Record<string, number>) =>
  Object.entries(targets).every(([id, t]) => t <= 0 || (counts[id] ?? 0) >= t)

/** 計算每一輪的進度（cycles 依開始日排序）；days 來自 routineDays */
export function cycleStatuses(cycles: Cycle[], days: Map<string, Set<string>>): CycleStatus[] {
  const sorted = [...cycles].sort((a, b) => a.start_date.localeCompare(b.start_date))
  const dates = [...days.keys()].sort()
  return sorted.map((cycle, i) => {
    const next = sorted[i + 1]
    const end = next ? addDays(next.start_date, -1) : null
    const counts: Record<string, number> = {}
    let completedOn: string | null = null
    for (const d of dates) {
      if (d < cycle.start_date || (end && d > end)) continue
      for (const id of days.get(d)!) counts[id] = (counts[id] ?? 0) + 1
      if (!completedOn && Object.keys(cycle.targets).length && isDone(cycle.targets, counts)) completedOn = d
    }
    return { cycle, end, counts, completedOn }
  })
}

/**
 * 需要自動建立的新一輪：最後一輪已完成，且完成日之後還有紀錄。
 * 新一輪從完成日之後第一個有紀錄的日子開始；若那一輪也已完成，繼續往下推。
 * 回傳的列沒有 id，由呼叫端產生。
 */
export function pendingCycles(
  cycles: Cycle[],
  days: Map<string, Set<string>>,
  routines: Pick<Routine, 'id' | 'cycle_target' | 'active'>[],
): Omit<Cycle, 'id'>[] {
  const targets = Object.fromEntries(routines.filter((r) => r.active && r.cycle_target > 0).map((r) => [r.id, r.cycle_target]))
  if (!Object.keys(targets).length) return []
  const all: Cycle[] = [...cycles]
  const out: Omit<Cycle, 'id'>[] = []
  for (let guard = 0; guard < 1000; guard++) {
    const st = cycleStatuses(all, days).at(-1)
    if (!st?.completedOn) break
    const nextDay = [...days.keys()].sort().find((d) => d > st.completedOn!)
    if (!nextDay) break
    const row = { start_date: nextDay, targets }
    out.push(row)
    all.push({ id: `pending-${guard}`, ...row })
  }
  return out
}
