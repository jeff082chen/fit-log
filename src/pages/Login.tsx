import { Scene, SceneSwitch, Wordmark } from '../ui/Scenes'
import { useState } from 'react'
import { supabase, SUPABASE_URL } from '../data/supabase'

// 帳號由管理者建立，不提供註冊（Supabase 也已關閉新帳號註冊）。
export default function Login({ family = false }: { family?: boolean }) {
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password: pw })
    setBusy(false)
    if (error) setMsg(translate(error.message))
  }

  return (
    <div className="login">
      <Scene pose="綁馬尾" className="login-scene" />
      <h1>
        <Wordmark />
      </h1>
      <p className="muted">{family ? '家人版 · 身體量測、飲食紀錄與健康概覽' : '重訓、身體組成與飲食紀錄'}</p>
      {family && (
        <small className="muted">
          飲食辨識和雙週報共用管理者的 AI 服務。送出的照片、個人統計和問答會依用途交給 Anthropic
          處理。請用自己的帳號登入。
        </small>
      )}
      <form onSubmit={submit} className="card">
        <label>
          Email
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          密碼
          <input
            type="password"
            autoComplete="current-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            required
          />
        </label>
        <button className="primary" disabled={busy}>
          {busy ? '登入中…' : '登入'}
        </button>
        {msg && <p className="error">{msg}</p>}
      </form>
      {!family && <SceneSwitch />}
      {new URL(SUPABASE_URL).origin === location.origin && (
        <a className="small" href={family ? '#' : '#family'}>
          {family ? '主帳號登入' : '家人版登入'}
        </a>
      )}
    </div>
  )
}

function translate(m: string): string {
  if (/Invalid login credentials/i.test(m)) return 'Email 或密碼錯誤'
  if (/Email not confirmed/i.test(m)) return '這個帳號還沒完成 Email 驗證'
  if (/fetch|network/i.test(m)) return '無法連線，請確認網路'
  return m
}
