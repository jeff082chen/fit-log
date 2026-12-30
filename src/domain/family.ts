export const accountScope = (family: boolean, id: string) => (family ? `family.tab.${id}` : 'tab')
export function tabFor(family: boolean, saved: string | null, hash: string) {
  if (hash === '#reports') return 'health'
  if (saved === 'body' || saved === 'food' || saved === 'health' || saved === 'settings') return saved
  if (family) return 'body'
  return saved === 'progress' ? 'progress' : 'today'
}

// 入口由建置路徑固定，權限仍由 fit_is_family 和資料庫 RLS 判定。
export function siteFor(base: string) {
  const family = base === '/family/'
  return {
    family,
    storageKey: family ? 'fitlog-family-auth' : undefined,
    accepts: (isMember: boolean) => (family || base === '/fit-log/') && family === isMember,
  }
}
export const site = siteFor(import.meta.env.BASE_URL)
export const legacyFamilyLink = (base: string, hash: string) =>
  base === '/fit-log/' && hash === '#family' ? '/family/' : null
