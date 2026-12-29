import { useContext, useEffect, useRef, useState } from 'react'
import { AccountId } from '../app/audience'
import { useStore } from '../app/data'
import { supabase, SUPABASE_URL } from '../data/supabase'

const path = '/api/nutrition/inbody'
export const localBody = window.isSecureContext && new URL(SUPABASE_URL).origin === location.origin
type Status = { enabled: boolean; last_used: string | null }
type Payload = File | { action: 'issue' | 'revoke' }
const failed = '無法確認結果，請重新整理並核對紀錄。'
async function send(owner: string, data?: Payload) {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!localBody || !session || session.user.id !== owner) throw Error('請重新登入')
  const res = await fetch(path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(data instanceof File ? {} : { 'Content-Type': 'application/json' }),
    },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    body: data instanceof File ? data : JSON.stringify(data),
    signal: AbortSignal.timeout(data instanceof File ? 85000 : 18000),
  })
  const value = await res.json()
  if (!res.ok) throw Error(value.message || failed)
  return value
}
function useInBody(loadStatus: boolean) {
  const owner = useContext(AccountId),
    [state, set] = useState<Status>(),
    [busy, lock] = useState(false),
    [msg, notice] = useState(''),
    [offline, error] = useState(false)
  useEffect(() => {
    if (!loadStatus || !localBody || !owner || busy) return
    let live = true
    function load() {
      if (document.hidden) return
      send(owner)
        .then((s) => {
          if (live) {
            set(s)
            error(false)
          }
        })
        .catch(() => {
          if (live) error(true)
        })
    }
    load()
    document.addEventListener('visibilitychange', load)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', load)
    }
  }, [owner, busy, loadStatus])
  async function submit(data: Payload) {
    if (busy) return
    lock(true)
    notice('')
    try {
      const result = await send(owner, data)
      notice(result.message)
      return result
    } catch (e) {
      notice(e instanceof Error && e.name === 'Error' ? e.message : failed)
    } finally {
      lock(false)
    }
  }
  return {
    state,
    busy,
    submit,
    info: (
      <div role="status" className="small" style={{ whiteSpace: 'pre-line' }}>
        {busy ? '處理中…' : msg}
        {offline && <p>目前無法讀取 InBody+ 狀態，請確認連線後重新整理。</p>}
      </div>
    ),
  }
}
export function InBodySetup() {
  const { state, busy, submit, info } = useInBody(true),
    [key, show] = useState(''),
    [copied, mark] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  if (!localBody) return null
  async function change(action: 'issue' | 'revoke') {
    if ((state?.enabled || key) && !confirm('現有捷徑金鑰會立刻失效，確定繼續？')) return
    show('')
    mark(false)
    const result = await submit({ action })
    if (result?.key) show(result.key)
  }
  return (
    <section className="card">
      <div className="row between">
        <h2>InBody+ 捷徑</h2>
        <span className="small muted">{state ? (state.enabled ? '已產生金鑰' : '尚未設定') : ''}</span>
      </div>
      <p className="small">
        產生並複製金鑰，用 Safari 下載捷徑，安裝時貼上。之後從 InBody+ 分享四張趨勢圖合成的圖片，選「Fit Log
        InBody」。辨識成功會直接存入，結果顯示在捷徑回條。
      </p>
      <p className="small muted">
        金鑰只顯示這一次。請勿轉傳設定後的捷徑。只想偶爾上傳？直接到「身體量測」選圖即可。
      </p>
      <div className="row gap">
        <button disabled={!state || busy} className="primary" onClick={() => change('issue')}>
          {state?.enabled ? '重新產生金鑰' : '產生金鑰'}
        </button>
        {state?.enabled && (
          <button className="ghost" disabled={busy} onClick={() => change('revoke')}>
            停用捷徑
          </button>
        )}
      </div>
      {key && (
        <>
          <label>
            個人捷徑金鑰
            <input
              ref={field}
              readOnly
              type="password"
              autoComplete="off"
              value={key}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <div className="row gap">
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(key)
                  mark(true)
                } catch {
                  if (field.current) field.current.type = 'text'
                  field.current?.focus()
                  field.current?.select()
                }
              }}
            >
              {copied ? '已複製' : '複製金鑰'}
            </button>
            <button className="ghost" onClick={() => show('')}>
              關閉
            </button>
          </div>
        </>
      )}
      <p>
        <a href={path + '/shortcut'} download="Fit Log InBody.shortcut">
          下載 iPhone 捷徑
        </a>
      </p>
      {state?.last_used && (
        <p className="small muted">最近分享：{new Date(state.last_used).toLocaleString('zh-TW')}</p>
      )}
      {info}
    </section>
  )
}
export function InBodyImport() {
  const { busy, submit, info } = useInBody(false),
    store = useStore(),
    file = useRef<HTMLInputElement>(null)
  if (!localBody) return null
  async function process(data: File) {
    const result = await submit(data)
    if (result) await store.sync()
  }
  return (
    <section className="card">
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg"
        ref={file}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          if (f.size > 10 * 1024 * 1024) {
            alert('圖片限 10 MB 以內')
            return
          }
          void process(f)
        }}
      />
      <button className="ghost full" disabled={busy} onClick={() => file.current?.click()}>
        匯入 InBody+ 分享圖
      </button>
      <p className="small muted">
        選自己的完整四圖（公斤），辨識後直接存入最後一筆。若有誤，點下方紀錄即可修改。圖片在本機辨識、不留存。
      </p>
      {info}
    </section>
  )
}
