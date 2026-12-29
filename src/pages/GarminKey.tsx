import { AccountId } from '../app/audience'
import { useContext, useEffect, useRef, useState } from 'react'
import { supabase, SUPABASE_URL } from '../data/supabase'

type Status = { enabled: boolean; failed: boolean; last_ok: string | null }
async function device(owner: string, payload?: { action: 'remove' | 'save'; key?: string }): Promise<Status> {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (
    !session ||
    session.user.id !== owner ||
    !window.isSecureContext ||
    new URL(SUPABASE_URL).origin !== location.origin
  )
    throw Error()
  const result = await fetch('/api/nutrition/garmin', {
    method: payload ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(payload ? 150000 : 10000),
  })
  if (!result.ok) throw Error()
  const status = await result.json()
  if (typeof status.enabled !== 'boolean') throw Error()
  return status
}
export default function GarminKey() {
  const owner = useContext(AccountId)
  const input = useRef<HTMLInputElement>(null),
    [current, set] = useState<Status>(),
    [busy, lock] = useState(false),
    [msg, notice] = useState('')
  useEffect(() => {
    let live = true
    device(owner)
      .then((v) => {
        if (live) set(v)
      })
      .catch(() => {
        if (live) notice('無法讀取設定，請確認連線並重新開啟設定。')
      })
    return () => {
      live = false
    }
  }, [owner])
  async function change(remove: boolean) {
    if (busy || !input.current) return
    if (remove && !confirm('停止同步並移除金鑰？已同步的健康資料會保留。')) return
    const key = input.current.value.trim()
    input.current.value = ''
    if (!remove && !key) {
      notice('請填入自己的 Garmin 金鑰。')
      return
    }
    lock(true)
    notice('')
    try {
      await device(owner, remove ? { action: 'remove' } : { action: 'save', key })
      const after = await device(owner)
      set(after)
      if (after.enabled === remove) throw Error()
      notice(remove ? '已移除，停止自動同步。' : '金鑰已驗證。下次排程將同步到昨天。')
    } catch {
      try {
        set(await device(owner))
      } catch {
        set(undefined)
      }
      notice('未能確認變更。請檢查連線、金鑰、帳號及最近兩週的手錶紀錄，再核對上方狀態。')
    } finally {
      lock(false)
    }
  }
  if (new URL(SUPABASE_URL).origin !== location.origin) return null
  return (
    <section className="card">
      <div className="row between">
        <h2>Garmin 自動同步</h2>
        <b>
          {!current
            ? '狀態未知'
            : !current.enabled
              ? current.failed
                ? '同步已停，請重試移除'
                : '未啟用'
              : current.failed
                ? '上次同步失敗'
                : '已啟用'}
        </b>
      </div>
      <p className="small muted">
        只填本人金鑰。需有近兩週的手錶資料。驗證後保存在伺服器的 macOS
        鑰匙圈，不顯示原值。未設定就不同步。更換時限同一個 Garmin 帳號。
      </p>
      {current?.last_ok && (
        <small>
          上次成功：{new Date(current.last_ok).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}（台北）
        </small>
      )}
      <label>
        Personal API Key
        <input
          type="password"
          ref={input}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={busy || !current}
          maxLength={2048}
          placeholder={current?.enabled ? '只在更換時填寫' : '貼上金鑰'}
        />
      </label>
      <button className="primary" disabled={busy || !current} onClick={() => change(false)}>
        {busy ? '處理中…' : current?.enabled ? '驗證並更換' : '驗證並啟用'}
      </button>
      {(current?.enabled || current?.failed) && (
        <button className="ghost" disabled={busy || !current} onClick={() => change(true)}>
          移除金鑰並停止同步
        </button>
      )}
      {msg && (
        <p role="status" className="small">
          {msg}
        </p>
      )}
      <a
        className="small"
        href="https://connect.garmin.com/app/settings/personalApiToken"
        target="_blank"
        rel="noreferrer"
      >
        到 Garmin Connect 建立金鑰 ↗
      </a>
    </section>
  )
}
