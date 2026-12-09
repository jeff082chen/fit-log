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
  const counts: Record<string, number> = {}
  for (const t of TABLES) {
    const v = d[t]
    if (v !== undefined && !Array.isArray(v)) throw new Error(`${t} 不是陣列`)
    counts[t] = Array.isArray(v) ? v.length : 0
  }
  if (!Array.isArray(d.exercises) || !Array.isArray(d.sessions)) throw new Error('缺少 exercises 或 sessions')
  return counts
}
