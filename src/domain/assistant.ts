export function available(value: unknown) {
  return (
    !!value &&
    typeof value === 'object' &&
    'version' in value &&
    value.version === 1 &&
    'available' in value &&
    value.available === true
  )
}
type Energy = { kcal: number }
export function calorieDelta(edits: { before: Energy; after: Energy }[]) {
  return Number(edits.reduce((sum, { before, after }) => sum + after.kcal - before.kcal, 0).toFixed(2))
}
export function changes<T extends object>(before: T, after: T) {
  return (Object.keys(after) as (keyof T)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
}
