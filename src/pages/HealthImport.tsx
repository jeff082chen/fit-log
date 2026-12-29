import { AccountId } from '../app/audience'
import { useContext, useRef, useState } from 'react'
import { supabase } from '../data/supabase'
import { type Day, dayMetrics, display, gapsFor, metrics, taipei, validateReadback } from '../domain/health'
import type { parseFiles } from '../domain/garminImport'
import { Sheet, fmtDate } from '../ui/kit'

type Result = Awaited<ReturnType<typeof parseFiles>>
export default function HealthImport({
  days,
  onClose,
  onSaved,
}: {
  days?: Day[]
  onClose: () => void
  onSaved: (saved: Day[]) => void
}) {
  const owner = useContext(AccountId)
  const [parsed, setParsed] = useState<Result>()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [status, setStatus] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [selection, setSelection] = useState(new Set<string>())
  const input = useRef<HTMLInputElement>(null)
  const previews =
    parsed?.rows.map((r) =>
      gapsFor(
        r,
        days?.find((old) => old.date === r.date),
      ),
    ) ?? []
  const changes = previews.filter((p) => p.changed.length)
  const selected = changes.filter((p) => selection.has(p.row.date))
  async function open(files: File[]) {
    if (!files.length) return
    setStatus('正在裝置上讀取…')
    setParsed(undefined)
    setSuccess('')
    setError('')
    try {
      const { parseFiles } = await import('../domain/garminImport')
      const result = await parseFiles(files, taipei())
      setParsed(result)
      setSelection(new Set(result.rows.map((r) => r.date)))
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      setError(
        /^(請選|找到多個|選取的|壓縮檔項目)/.test(msg) ? msg : '無法開啟檔案。請確認下載完整，或解壓後選取摘要 JSON。',
      )
    } finally {
      setStatus('')
    }
  }
  async function save() {
    if (!selected.length || status || !days || uncertain) return
    const rows = selected.map(({ row, changed }) => {
      const values = Object.fromEntries(changed.map((k) => [k, row[k]]))
      return {
        date: row.date,
        ...values,
        ...(changed.some((k) => k in dayMetrics) && row.duration_ms != null ? { duration_ms: row.duration_ms } : {}),
      }
    })
    setStatus('正在匯入與核對…')
    setError('')
    try {
      if ((await supabase.auth.getSession()).data.session?.user.id !== owner) throw Error()
      const { error } = await supabase.rpc('garmin_import', { p_days: rows })
      if (error) throw Error()
      const { data, error: readError } = await supabase.rpc('garmin_days')
      if (readError || !Array.isArray(data) || !validateReadback(rows, days, data)) throw Error()
      setSuccess('已補齊並核對 ' + rows.length + ' 天的資料。')
      onSaved(data)
      setParsed(undefined)
    } catch {
      setUncertain(true)
      setError('無法確認寫入結果。請關閉後重新讀取健康紀錄，再選檔核對。已存在的數值會自動略過。')
    } finally {
      setStatus('')
    }
  }
  return (
    <Sheet
      title="補匯 Garmin 資料"
      onClose={() => {
        if (!status) onClose()
      }}
    >
      <div className="health-import">
        {success ? (
          <>
            <p role="status">{success}</p>
            <button className="primary full" onClick={onClose}>
              查看健康紀錄
            </button>
          </>
        ) : (
          <>
            <p>用 Safari 下載到「檔案」後，直接選 ZIP，免解壓。也可以多選已解壓的 JSON 或 FIT。</p>
            <details>
              <summary>如何從 Garmin 匯出？</summary>
              <h3>補多天或完整日間摘要</h3>
              <p>
                登入{' '}
                <a href="https://www.garmin.com/account/datamanagement/" target="_blank" rel="noreferrer">
                  Garmin 帳號資料管理
                </a>
                ，選「匯出您的資料」→「要求匯出資料」。收到郵件後下載 ZIP。通常約 48 小時，最長可能需 30 天。
              </p>
              <p>
                大型檔案也可在「檔案」解壓，於 DI_CONNECT 下選 DI-Connect-Aggregator 的 UDSFile 開頭 JSON，及
                DI-Connect-Wellness 的 sleepData 結尾 JSON。僅讀取可辨識的每日、睡眠及 HRV 摘要。
              </p>
              <h3>只補一天的健康資料</h3>
              <p>
                登入{' '}
                <a href="https://connect.garmin.com/" target="_blank" rel="noreferrer">
                  Garmin Connect 網頁版
                </a>
                ，點頭像 → 帳號設定 → 帳號資訊，在頁尾選日期並匯出健康資料。手機若看不到，請切換為電腦版網站。
              </p>
              <p>
                單日 ZIP 中的 FIT 僅取能確認日期的夜間
                HRV、當日靜息心率與睡眠分數，以台北時間歸日。要補步數、熱量及睡眠時長，請用完整帳號匯出。單次活動 FIT、GPX 和
                CSV 不適用。
              </p>
              <a href="https://support.garmin.com/zh-TW/?faq=W1TvTPW8JZ6LfJSfK512Q8" target="_blank" rel="noreferrer">
                Garmin 匯出說明 ↗
              </a>
            </details>
            <input
              ref={input}
              type="file"
              hidden
              multiple
              accept=".zip,.json,.fit,application/zip,application/json,application/octet-stream"
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? [])
                e.currentTarget.value = ''
                void open(files)
              }}
            />
            <button
              className={parsed ? 'ghost full' : 'primary full'}
              disabled={!!status || uncertain || !days}
              onClick={() => input.current?.click()}
            >
              {parsed ? '重新選擇檔案' : '選擇 Garmin 匯出檔'}
            </button>
            {!days && <p>請先連線讀取現有紀錄，才能預覽差異。</p>}
            <div className="health-note">
              只選自己的匯出檔。原檔留在裝置，確認後只傳選取日期的健康數值。可補最近 366 天至昨天，最早自 2026/10/1 起。
            </div>
            {status && <p role="status">{status}</p>}
            {parsed && (
              <>
                <div className="health-check" role="status">
                  <strong>
                    {changes.length
                      ? '可補 ' + changes.length + ' 天'
                      : previews.length
                        ? '已經有這些資料'
                        : '沒有可補匯的摘要'}
                  </strong>
                  <span>
                    可辨識 {previews.length} 天 · 略過已存在 {previews.length - changes.length} 天
                  </span>
                  {!!parsed.outside && <span>日期範圍外 {parsed.outside} 天</span>}
                  {!!parsed.failed && <span>無法讀取 {parsed.failed} 個檔案</span>}
                  {!!parsed.conflict.length && <span>同日數值衝突，已略過 {parsed.conflict.map(fmtDate).join('、')}</span>}
                  {!!parsed.fit && <span>FIT 只取明確摘要，無法從原始訊號還原全部數值。</span>}
                  {!previews.length && <span>若只有活動或感測資料，請改用完整帳號 ZIP，並確認日期範圍。</span>}
                </div>
                {!!changes.length && (
                  <>
                    <div className="health-note">
                      只補空缺。涵蓋時間更長的日間摘要會取代舊的部分摘要，避免混用不同時段。請核對日期與數值。
                    </div>
                    <div className="row between">
                      <b>已選 {selected.length} 天</b>
                      <button
                        className="ghost"
                        onClick={() =>
                          setSelection(new Set(selected.length === changes.length ? [] : changes.map((p) => p.row.date)))
                        }
                      >
                        {selected.length === changes.length ? '取消全選' : '全選'}
                      </button>
                    </div>
                    <div className="health-preview">
                      {changes.map(({ row: r, changed, longer }) => (
                        <label key={r.date}>
                          <input
                            type="checkbox"
                            checked={selection.has(r.date)}
                            onChange={() => {
                              const next = new Set(selection)
                              if (next.has(r.date)) next.delete(r.date)
                              else next.add(r.date)
                              setSelection(next)
                            }}
                          />
                          <span>
                            <b>
                              {r.date} · {longer ? '更新部分摘要' : (r.duration_ms ?? 0) >= 82800000 ? '全天' : '部分資料'}
                            </b>
                            {changed.map((k) => metrics[k][0] + ' ' + display(k, r[k])).join(' · ')}
                          </span>
                        </label>
                      ))}
                    </div>
                    <button className="primary full" disabled={!selected.length || !!status || uncertain} onClick={save}>
                      確認匯入 {selected.length} 天
                    </button>
                  </>
                )}
              </>
            )}
            {error && (
              <p className="health-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}
