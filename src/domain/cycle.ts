// Cycle：每一輪是 cycles 的一列（開始日＋目標快照）。
// 某天只要某類別至少完成一組正式組，就算該類別完成 1 次，同一天不重複計算。
// 本輪各項都達標後，下一個有紀錄的日子自動開新一輪，目標取當時設定（categories.cycle_target）。

import type { Category, Cycle } from './types'

export interface CycleStatus {
  cycle: Cycle
  /** 這一輪的最後一天（下一輪開始前一天）；目前這輪為 null */
  end: string | null
  counts: Record<string, number>
  /** 所有目標都達成的日子；未完成為 null */
  completedOn: string | null
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const isDone = (targets: Record<string, number>, counts: Record<string, number>) =>
  Object.entries(targets).every(([cat, t]) => t <= 0 || (counts[cat] ?? 0) >= t)

/** 計算每一輪的進度（cycles 依開始日排序） */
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
      for (const cat of days.get(d)!) counts[cat] = (counts[cat] ?? 0) + 1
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
export function pendingCycles(cycles: Cycle[], days: Map<string, Set<string>>, categories: Category[]): Omit<Cycle, 'id'>[] {
  const targets = Object.fromEntries(categories.filter((c) => c.cycle_target > 0).map((c) => [c.id, c.cycle_target]))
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
