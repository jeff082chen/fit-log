import { useEffect, useRef, useState } from 'react'
import { useStatus, useStore } from '../app/data'
import { supabase, SUPABASE_URL } from '../data/supabase'
import { available, changes, calorieDelta } from '../domain/assistant'
import { MEALS, NUTRIENTS, type FoodLog } from '../domain/nutrition'
import { Sheet, toast } from '../ui/kit'
import './MealAssistant.css'

type Result = {
  action: 'answer' | 'saved' | 'edit' | 'delete' | 'batch_edit'
  message: string
  day?: string
  token?: string
  edits?: { before: FoodLog; after: FoodLog }[]
  before?: FoodLog
  after?: FoodLog
  rows?: FoodLog[]
}
const labels: Record<string, string> = {
  item: '品項',
  amount: '份量',
  kcal: '熱量 (kcal)',
  time: '時間',
  meal: '餐別',
  source: '來源',
  note: '備註',
  extra: '其他',
  ...Object.fromEntries(NUTRIENTS.map((n) => [n.key, `${n.label} (${n.unit})`])),
}
function value(x: unknown) {
  return x == null
    ? '—'
    : typeof x === 'object'
      ? Object.entries(x)
          .map(([k, v]) => `${k}：${v}`)
          .join('、') || '—'
      : String(x)
}
function FoodDiff({ before, after }: { before: FoodLog; after?: FoodLog }) {
  return (
    <section>
      <div className="ma-note">
        #{before.id} · {before.meal} · {before.item} · {before.amount} · {before.kcal} kcal
      </div>
      {after && changes(before, after).map((k) => (
        <div className="ma-change" key={k}>
          <small>{labels[k] || k}</small>
          {k === 'note' || k === 'extra' ? (
            <details>
              <summary>查看差異</summary>
              {value(before[k])} → <b>{value(after[k])}</b>
            </details>
          ) : (
            <span>{value(before[k])} → <b>{value(after[k])}</b></span>
          )}
        </div>
      ))}
    </section>
  )
}
async function call(path: string, payload?: object) {
  if (new URL(SUPABASE_URL).origin !== location.origin || !navigator.onLine) throw Error('無法連線')
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) throw Error('請重新登入')
  const r = await fetch('/api/nutrition/' + path, {
    method: payload ? 'POST' : 'GET',
    redirect: 'error',
    cache: 'no-store',
    credentials: 'omit',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(payload ? 350000 : 8500),
  })
  if (!r.headers.get('content-type')?.includes('application/json')) throw Error('服務無法使用，請先同步核對')
  const data = await r.json()
  if (!r.ok) throw Error(data.error || (r.status === 401 ? '請重新登入' : '服務無法使用，請先同步核對'))
  return data
}
async function photo(file: File) {
  if (file.size > 20000000 || !file.type.startsWith('image/')) throw Error('請使用 20 MB 以內的照片')
  const img = new Image()
  const src = URL.createObjectURL(file)
  try {
    img.src = src
    await img.decode()
    const ratio = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.86).split(',')[1]
  } finally {
    URL.revokeObjectURL(src)
  }
}
export function useMealAssistant(date: string) {
  const store = useStore(),
    status = useStatus()
  const [online, setOnline] = useState(false),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false)
  const [target, setTarget] = useState<FoodLog>(),
    [day, setDay] = useState(date),
    [meal, setMeal] = useState(''),
    [text, setText] = useState(''),
    [images, setImages] = useState<string[]>([])
  const [result, setResult] = useState<Result>(),
    [error, setError] = useState('')
  const sending = useRef(false)
  const gallery = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let alive = true,
      seq = 0
    const check = async () => {
      const n = ++seq
      let ok = false
      try {
        ok = available(await call('capabilities'))
      } catch {}
      if (alive && seq === n) setOnline(ok)
    }
    const refresh = () => {
      if (!document.hidden) void check()
    }
    void check()
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      alive = false
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const reset = (f?: FoodLog) => {
    setTarget(f)
    setDay(f?.date ?? date)
    setMeal('')
    setImages([])
    setText('')
    setResult(undefined)
    setError('')
    setOpen(true)
  }
  const attach = async (files: File[]) => {
    if (!files.length || busy || loading) return
    if (images.length + files.length > 4) {
      setError('每次最多四張照片')
      return
    }
    setLoading(true)
    setError('')
    try {
      const next: string[] = []
      for (const f of files) next.push(await photo(f))
      setImages((old) => old.concat(next))
    } catch {
      setError('無法讀取，請改用 20 MB 以內的 JPEG 或 PNG 照片')
    } finally {
      setLoading(false)
    }
  }
  const send = async (mode: 'query' | 'log' | 'manage' | 'adjust' | 'confirm') => {
    if (sending.current || loading) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      await store.sync()
      if (store.status.pending || store.status.offline || store.status.error) throw Error('請先完成同步，再使用飲食助理')
      const key = crypto.randomUUID()
      const data: Result =
        mode === 'confirm'
          ? await call('confirm', { key, token: result?.token })
          : await call('ask', { key, mode, batch_preview: true, day, meal: meal || null, record_id: target?.id ?? null, text, images })
      setResult(data)
      setImages([])
      setText('')
      if (data.action === 'saved') {
        await store.sync()
        if (store.status.offline || store.status.pending) setError('伺服器已完成，畫面待同步，請勿重送')
        toast('飲食紀錄已更新')
      }
    } catch (e) {
      setError(e instanceof Error && e.name === 'Error' ? e.message : '連線中斷，請先同步核對紀錄，不要直接重送')
      await store.sync()
    } finally {
      setBusy(false)
      sending.current = false
    }
  }
  const disabled = loading || busy || !day || (!images.length && !text.trim()) || !online || !!status.pending
  const show = online && !status.offline
  return {
    edit: show && !busy && !loading && !result?.token ? (f: FoodLog) => reset(f) : undefined,
    panel: (
      <>
        {(show || busy || result || error) && (
          <button
            className="meal-agent-entry"
            onClick={() => {
              if (busy || result || error || text || images.length || target) setOpen(true)
              else reset()
            }}
          >
            <strong>飲食助理</strong>
            <span>{busy ? '處理中…' : result ? '查看結果 ›' : error ? '查看訊息 ›' : '拍照、輸入或查帳 ›'}</span>
          </button>
        )}
        {open && (
          <Sheet title={target ? '調整飲食紀錄' : '飲食助理'} onClose={() => setOpen(false)}>
            <div className="meal-agent" aria-live="polite">
              {target && !result && (
                <div className="ma-note">
                  {target.date} · {target.meal}　{target.item} {target.amount}
                </div>
              )}
              {busy ? (
                <div className="ma-note" role="status">
                  正在處理… 可以先收起面板，請勿重複送出。
                </div>
              ) : result ? (
                <>
                  <strong>
                    {result.day}{' '}
                    {
                      { answer: '查詢結果', saved: '已更新紀錄', delete: '確認刪除這筆紀錄？', edit: '確認以下修改？', batch_edit: '請核對整批修改' }[
                        result.action
                      ]
                    }
                  </strong>
                  <div className="ma-answer">{result.message}</div>
                  {result.rows?.map((r) => (
                    <div className="ma-note" key={r.id}>
                      {r.item} · {r.amount} · {r.kcal} kcal
                    </div>
                  ))}
                  {result.before && <FoodDiff before={result.before} after={result.after} />}
                  {result.edits && (
                    <>
                      <strong>共 {result.edits.length} 筆 · 熱量變化 {calorieDelta(result.edits).toLocaleString('zh-TW', { signDisplay: 'exceptZero' })} kcal</strong>
                      {result.edits.map((pair) => <FoodDiff key={pair.before.id} {...pair} />)}
                      <small>請核對每一筆。10 分鐘內確認才會一起更新；任一筆已變動就全部取消。</small>
                    </>
                  )}
                  {result.token && (
                    <button
                      className={result.action === 'delete' ? 'ma-delete' : 'primary'}
                      disabled={!show || !!status.pending}
                      onClick={() => void send('confirm')}
                    >
                      {result.action === 'delete' ? '確認刪除' : result.edits ? '確認全部修改' : '確認修改'}
                    </button>
                  )}
                  <button className="ghost" onClick={() => reset()}>
                    {result.token ? '取消變更' : '新訊息'}
                  </button>
                </>
              ) : (
                <>
                  {!target && (
                    <div className="ma-grid">
                      <label>
                        日期
                        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
                      </label>
                      <label>
                        餐別
                        <select value={meal} onChange={(e) => setMeal(e.target.value)}>
                          <option value="">自動判斷</option>
                          {MEALS.map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  <textarea
                    aria-label="飲食訊息"
                    maxLength={3000}
                    rows={4}
                    value={text}
                    placeholder={target ? '例如：飯只吃了一半，請調整份量' : '描述餐點，或拍剩食、輸入「午餐飯剩一半，醬剩三成」後選剩食或更正'}
                    onChange={(e) => setText(e.target.value)}
                    onPaste={(e) => {
                      const files = Array.from(e.clipboardData.files)
                      if (files.length) {
                        e.preventDefault()
                        void attach(files)
                      }
                    }}
                  />
                  {images.length > 0 && (
                    <div className="ma-images">
                      {images.map((img, i) => (
                        <button
                          key={i}
                          aria-label={'移除照片 ' + (i + 1)}
                          onClick={() => setImages(images.filter((_, j) => j !== i))}
                        >
                          <img src={'data:image/jpeg;base64,' + img} alt="" />
                          <span>×</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <input
                    hidden
                    type="file"
                    ref={gallery}
                    accept="image/*"
                    multiple
                    onChange={(e) => {
                      void attach(Array.from(e.target.files || []))
                      e.target.value = ''
                    }}
                  />
                  <input
                    hidden
                    type="file"
                    ref={camera}
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => {
                      void attach(Array.from(e.target.files || []))
                      e.target.value = ''
                    }}
                  />
                  <div className="ma-grid">
                    <button className="ghost" disabled={loading} onClick={() => camera.current?.click()}>
                      拍照
                    </button>
                    <button className="ghost" disabled={loading} onClick={() => gallery.current?.click()}>
                      選照片 {images.length}/4
                    </button>
                  </div>
                  <small className="muted">
                    每次獨立處理。照片會送至模型辨識。{target ? '修改或刪除前會請你確認。' : '新增直接入帳；修改、刪除需確認。'}
                  </small>
                  {status.pending > 0 && <small>有尚未同步的變更，請先完成同步。</small>}
                  <button className="primary" disabled={disabled} onClick={() => void send(target ? 'manage' : 'log')}>
                    {target ? '預覽變更' : '記錄或調整'}
                  </button>
                  {!target && (
                    <button className="ghost" disabled={disabled} onClick={() => void send('adjust')}>
                      剩食或更正 · 只預覽，不新增
                    </button>
                  )}
                  <button className="ghost" disabled={disabled} onClick={() => void send('query')}>
                    只查詢或估算，不入帳
                  </button>
                  {target && (
                    <button className="link-btn" onClick={() => reset()}>
                      取消指定紀錄
                    </button>
                  )}
                </>
              )}
              {error && (
                <div role="alert" className="hint warn">
                  {error}
                </div>
              )}
            </div>
          </Sheet>
        )}
      </>
    ),
  }
}
