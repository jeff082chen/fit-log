// 匯出與還原：匯出檔附上資料說明，讓 LLM 或其他工具能直接讀懂。

import guide from '../../docs/DATA_GUIDE.md?raw'
import { TABLES, type DataState } from '../data/store'

export const BACKUP_FORMAT = 'fit-log-v2'

/** 只保留資料欄位：去掉 user_id；飲食的 id 由資料庫編號，還原時重新產生 */
export function buildBackup(state: DataState, now = new Date()): Record<string, unknown> {
  const out: Record<string, unknown> = { format: BACKUP_FORMAT, exported_at: now.toISOString(), _guide: guide }
  const { user_id: _u, ...settings } = (state.settings ?? {}) as Record<string, unknown>
  out.settings = settings
  for (const t of TABLES) {
    out[t] = [...state.tables[t].values()].map((r) => {
      const { user_id: _x, ...rest } = r as Record<string, unknown>
      if (t === 'food_logs' || t === 'food_gaps') delete rest.id
      return rest
    })
  }
  return out
}

export function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 檢查備份檔；回傳各表列數，格式不對時丟出錯誤 */
export function inspectBackup(data: unknown): Record<string, number> {
  if (!data || typeof data !== 'object') throw new Error('不是 JSON 物件')
  const d = data as Record<string, unknown>
  if (d.format !== BACKUP_FORMAT) throw new Error('不是 v2 的匯出檔（改版前的匯出檔無法直接還原）')
  if (!d.settings || typeof d.settings !== 'object' || Array.isArray(d.settings)) throw new Error('缺少有效設定')
  const counts: Record<string, number> = {}
  for (const t of TABLES) {
    const v = d[t]
    if (!Array.isArray(v)) throw new Error(`缺少有效的 ${t} 資料表`)
    const seen = new Set<string>()
    for (const row of v) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${t} 資料列格式錯誤`)
      if (t === 'food_logs' || t === 'food_gaps') continue
      if (typeof row.id !== 'string' || !row.id || seen.has(row.id)) throw new Error(`${t} 缺少或重複識別碼`)
      seen.add(row.id)
    }
    counts[t] = v.length
  }
  return counts
}
