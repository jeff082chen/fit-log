import { addDays, previousMonth } from './nutrition'
import { daysBetween, workingSetCount } from './metrics'
import type { CycleStatus } from './cycle'
import type { EntryLog, Exercise } from './types'

/** 期間首尾都包含。只要有正式組就計一天，同日多場只算一次。 */
export function frequency(logs: EntryLog[], exercises: Map<string, Exercise>, anchor: string, length: 7 | 14 | 28 | 'month') {
  const { start, end } = length === 'month'
    ? previousMonth(anchor)
    : { start: addDays(anchor, 1 - length), end: anchor }
  const previousStart = length === 'month' ? previousMonth(start).start : addDays(start, -length)
  const period = (from: string, to: string) => {
    const dates = new Set<string>(),
      strength = new Set<string>(),
      cardio = new Set<string>()
    const byCategory = new Map<string, { days: Set<string>; sets: number }>()
    let sets = 0,
      placeholders = 0
    for (const log of logs) {
      if (log.date < from || log.date > to || !log.sets.some((s) => s.kind === 'working')) continue
      const ex = exercises.get(log.entry.exercise_id)
      if (!ex) continue
      dates.add(log.date)
      if (ex.measure === 'cardio') {
        cardio.add(log.date)
        continue
      }
      strength.add(log.date)
      const id = log.entry.plan?.category_id ?? ex.category_id
      const row = byCategory.get(id) ?? { days: new Set<string>(), sets: 0 }
      row.days.add(log.date)
      // v1 僅有出席資訊的占位紀錄不能當一組。
      const valid = log.sets.filter((s) => s.reps !== null || s.seconds !== null)
      if (!valid.some((s) => s.kind === 'working')) placeholders++
      const count = workingSetCount(valid)
      sets += count
      row.sets += count
      byCategory.set(id, row)
    }
    return { from, to, span: daysBetween(from, to) + 1, days: dates.size, strength: strength.size, cardio: cardio.size, sets, placeholders, byCategory }
  }
  return { current: period(start, end), previous: period(previousStart, addDays(start, -1)) }
}

export function cycleLengths(statuses: CycleStatus[], asOf: string) {
  const complete = statuses.filter((s) => s.completedOn && s.completedOn <= asOf)
  const lengths = complete.map((s) => daysBetween(s.cycle.start_date, s.completedOn!) + 1)
  const current = statuses.filter((s) => s.cycle.start_date <= asOf).at(-1)
  return {
    n: lengths.length,
    mean: lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : null,
    elapsed: current
      ? daysBetween(current.cycle.start_date, current.completedOn && current.completedOn <= asOf ? current.completedOn : asOf) + 1
      : null,
  }
}
