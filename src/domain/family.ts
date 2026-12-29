export const accountScope = (family: boolean, id: string) => (family ? `family.tab.${id}` : 'tab')
export function tabFor(family: boolean, saved: string | null, hash: string) {
  if (hash === '#reports') return 'health'
  if (saved === 'body' || saved === 'food' || saved === 'health' || saved === 'settings') return saved
  if (family) return 'body'
  return saved === 'progress' ? 'progress' : 'today'
}
