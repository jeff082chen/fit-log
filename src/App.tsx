import { Wordmark } from './ui/Scenes'
// App 外框：登入、建立本機資料層、底部分頁，以及訓練中／動作詳細的全螢幕畫面。

import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { ensureCycles, newId, openSession } from './app/actions'
import { derive, StoreContext, useDB, useStatus, useStore } from './app/data'
import { idbPersist } from './data/persist'
import { Store } from './data/store'
import { supabase, supabaseBackend } from './data/supabase'
import Body from './pages/Body'
import Health from './pages/Health'
import ExerciseDetail from './pages/ExerciseDetail'
import Login from './pages/Login'
import Nutrition from './pages/Nutrition'
import Progress from './pages/Progress'
import Settings from './pages/Settings'
import Today from './pages/Today'
import Workout from './pages/Workout'
import Icon from './ui/Icon'
import { ToastHost } from './ui/kit'

const TABS = [
  { id: 'today', label: '今天' },
  { id: 'progress', label: '進度' },
  { id: 'body', label: '身體' },
  { id: 'food', label: '飲食' },
  { id: 'health', label: '健康' },
  { id: 'settings', label: '設定' },
] as const
type Tab = (typeof TABS)[number]['id']
type Overlay = { kind: 'workout'; id: string } | { kind: 'exercise'; id: string }

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])
  if (session === undefined) return <div className="center muted">載入中…</div>
  if (!session) return <Login />
  return <Signed key={session.user.id} userId={session.user.id} email={session.user.email ?? ''} />
}

/** 登入後：每個使用者一個 Store；先顯示本機資料，再與伺服器同步 */
function Signed({ userId, email }: { userId: string; email: string }) {
  const [store] = useState(() => new Store(supabaseBackend, idbPersist(userId), newId))
  const [ready, setReady] = useState(store.ready)
  useEffect(() => {
    const off = store.subscribe(() => setReady(store.ready))
    void store.start().finally(() => setReady(store.ready))
    // 回到前景時同步，讓其他裝置或 AI 助理寫入的資料（例如飲食紀錄）出現
    const onVisible = () => document.visibilityState === 'visible' && void store.sync()
    const onOnline = () => void store.sync()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      off()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [store])
  return (
    <StoreContext.Provider value={store}>
      {ready ? <Shell email={email} /> : <Loading />}
      <ToastHost />
    </StoreContext.Provider>
  )
}

function Loading() {
  const status = useStatus()
  return <div className="center muted">{status.offline ? '沒有網路，也沒有這台裝置上的資料。連上網路後會自動讀取。' : '讀取資料中…'}</div>
}

function Shell({ email }: { email: string }) {
  const store = useStore()
  const db = useDB()
  const status = useStatus()
  const [tab, setTab] = useState<Tab>(() => location.hash === '#reports' ? 'health' : (read('tab') as Tab) || 'today')
  const [stack, setStack] = useState<Overlay[]>([])
  const top = stack[stack.length - 1]

  // 與伺服器同步完成後，依紀錄補上新的一輪 Cycle（在本機資料上判斷可能與其他裝置重複）
  useEffect(() => {
    if (status.lastSync && !status.pending) ensureCycles(store, derive(store.state))
  }, [status.lastSync, status.pending, store])

  // 手機的返回手勢關閉最上層的畫面
  useEffect(() => {
    const onPop = () => setStack((s) => s.slice(0, -1))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const push = (o: Overlay) => {
    history.pushState({ overlay: stack.length + 1 }, '')
    setStack((s) => [...s, o])
    window.scrollTo(0, 0)
  }
  const pop = () => history.back()
  const go = (t: Tab) => {
    if (t !== 'health' && location.hash === '#reports') history.replaceState(history.state, '', location.pathname + location.search)
    setTab(t)
    write('tab', t)
    window.scrollTo(0, 0)
  }

  const open = openSession(db)
  let body
  if (top?.kind === 'workout' && db.session.has(top.id))
    body = <Workout sessionId={top.id} onClose={pop} onOpenExercise={(id) => push({ kind: 'exercise', id })} />
  else if (top?.kind === 'exercise' && db.exercise.has(top.id))
    body = <ExerciseDetail id={top.id} onBack={pop} onOpenSession={(id) => push({ kind: 'workout', id })} />
  else if (top) body = <Missing onBack={pop} />
  else
    body =
      tab === 'today' ? (
        <Today onOpenSession={(id) => push({ kind: 'workout', id })} />
      ) : tab === 'progress' ? (
        <Progress onOpenExercise={(id) => push({ kind: 'exercise', id })} />
      ) : tab === 'body' ? (
        <Body />
      ) : tab === 'food' ? (
        <Nutrition />
      ) : tab === 'health' ? (
        <Health />
      ) : (
        <Settings email={email} />
      )

  const theme = top ? 'athletics' : tab === 'health' ? 'wellness' : tab === 'body' || tab === 'food' ? 'journal' : 'athletics'
  return (
    <div className={'app ' + theme}>
      {(status.offline || status.error || status.storageError) && (
        <div className={`sync-pill${status.storageError || status.error ? ' err' : ''}`} role="status">
          {status.storageError
            ? '本機儲存失敗，請連線同步後再離開'
            : status.error
              ? '有修改被拒絕（見設定）'
              : `離線${status.pending ? `・${status.pending} 筆待送` : ''}`}
        </div>
      )}
      <main>
        {!top && tab !== 'today' && (
          <header className="page-head">
            <h1>{TABS.find((t) => t.id === tab)?.label}</h1>
            <Wordmark />
          </header>
        )}
        {body}
      </main>
      {!top && (
        <nav className="tabbar">
          {TABS.map((t) => (
            <button
              key={t.id}
              aria-current={tab === t.id ? 'page' : undefined}
              className={tab === t.id ? 'on' : ''}
              onClick={() => go(t.id)}
            >
              <Icon name={t.id} size={22} />
              {t.label}
              {t.id === 'today' && open && tab !== 'today' && <span className="dot" aria-label="訓練進行中" />}
            </button>
          ))}
        </nav>
      )}
    </div>
  )
}

function Missing({ onBack }: { onBack: () => void }) {
  return (
    <div className="page">
      <p className="muted">這筆資料已經不存在（可能在其他裝置刪除了）。</p>
      <button onClick={onBack}>返回</button>
    </div>
  )
}

function read(k: string): string | null {
  try {
    return localStorage.getItem(`fitlog.${k}`)
  } catch {
    return null
  }
}
function write(k: string, v: string): void {
  try {
    localStorage.setItem(`fitlog.${k}`, v)
  } catch {
    /* 無痕模式等情況下忽略 */
  }
}
