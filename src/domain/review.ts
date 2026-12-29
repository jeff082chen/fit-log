export type Day = Partial<Record<string, number>>
export function splitDays(days: Day[], mode: string) {
  if (mode === 'sleep')
    return [
      days.filter((x) => x.sleep_s != null && x.sleep_s < 6),
      days.filter((x) => x.sleep_s != null && x.sleep_s >= 6),
    ]
  if (mode === 'rest') {
    const i = days.findLastIndex((x) => x.strength) + 1
    return [days.slice(0, i), days.slice(i)]
  }
  return [days.filter((x) => x.strength), days.filter((x) => !x.strength)]
}
export function measure(days: Day[], key: string, mode: string): [number | null, number] {
  const valid = days.filter((d) => d[key] != null),
    n = valid.length
  if (!n) return [null, 0]
  const sum = valid.reduce((s, d) => s + d[key]!, 0)
  if (mode === '整期') {
    const total = valid.reduce((s, d) => s + (d.kcal ?? 0), 0)
    return [total ? valid.reduce((s, d) => s + d[key]! * (d.kcal ?? 0), 0) / total : null, n]
  }
  return [mode === '合計' ? sum : sum / n, n]
}
