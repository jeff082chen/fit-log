import { Family, AccountId } from './app/audience'
import { accountScope, tabFor } from './domain/family'
import { Wordmark } from './ui/Scenes'
// App 外框：登入、建立本機資料層、底部分頁，以及訓練中／動作詳細的全螢幕畫面。

import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { ensureCycles, newId, openSession } from './app/actions'
import { derive, StoreContext, useDB, useStatus, useStore } from './app/data'
import { idbPersist } from './data/persist'
import { Store } from './data/store'
import { supabase, supabaseBackend, SUPABASE_URL } from './data/supabase'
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
  const [entry, changeEntry] = useState(location.hash === '#family')
  useEffect(() => {
    const refresh = () => changeEntry(location.hash === '#family')
    window.addEventListener('hashchange', refresh)
    return () => window.removeEventListener('hashchange', refresh)
  }, [])
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])
  if (session === undefined) return <div className="center muted">載入中…</div>
  if (!session)
    return (
      <Family.Provider value={entry}>
        <Login key={String(entry)} family={entry} />
      </Family.Provider>
    )
  return (
    <Audience key={session.user.id} entry={entry} userId={session.user.id} email={session.user.email ?? ''} />
  )
}

function Audience({ userId, email, entry }: { userId: string; email: string; entry: boolean }) {
  const local = new URL(SUPABASE_URL).origin === location.origin
  const cache = 'audience.' + userId
  const [family, assign] = useState<boolean | null>(() => (!local ? false : null))
  const [failed, fail] = useState(false)
  useEffect(() => {
    let live = true
    if (local)
      void (async () => {
        const { data, error } = await supabase.rpc('fit_is_family')
        if (!live) return
        if (
          !error &&
          typeof data === 'boolean' &&
          (await supabase.auth.getSession()).data.session?.user.id === userId
        ) {
          write(cache, data ? 'family' : 'primary')
          assign(data)
        } else if (!navigator.onLine && read(cache)) assign(read(cache) === 'family')
        else fail(true)
      })().catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [userId, cache, local])
  if (failed)
    return (
      <div className="page">
        無法確認帳號類型。<button onClick={() => location.reload()}>重試</button>
        <button onClick={() => void supabase.auth.signOut()}>登出</button>
      </div>
    )
  if (family === null) return <div className="center muted">確認帳號中…</div>
  if (local && !family && entry)
    return (
      <div className="page">
        這台裝置目前登入的是主帳號。請先在主頁確認同步並登出，再讓家人使用。
        <a href={location.pathname} onClick={() => location.assign(location.pathname)}>
          返回主頁
        </a>
      </div>
    )
  return (
    <Family.Provider value={family}>
      <AccountId.Provider value={userId}>
        <Signed userId={userId} email={email} family={family} />
      </AccountId.Provider>
    </Family.Provider>
  )
}

/** 登入後：每個使用者一個 Store；先顯示本機資料，再與伺服器同步 */
function Signed({ userId, email, family }: { userId: string; email: string; family: boolean }) {
  const [store] = useState(() => new Store(supabaseBackend(userId, family), idbPersist(userId), newId))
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
      {ready ? <Shell email={email} family={family} userId={userId} /> : <Loading />}
      <ToastHost />
    </StoreContext.Provider>
  )
}

function Loading() {
  const status = useStatus()
  return (
    <div className="center muted">
      {status.offline ? '沒有網路，也沒有這台裝置上的資料。連上網路後會自動讀取。' : '讀取資料中…'}
    </div>
  )
}

function Shell({ email, userId, family }: { email: string; userId: string; family: boolean }) {
  const store = useStore()
  const db = useDB()
  const status = useStatus()
  const pref = accountScope(family, userId)
  const tabs = TABS.filter((t) => !family || !['today', 'progress', 'settings'].includes(t.id))
  const [tab, setTab] = useState<Tab>(() => tabFor(family, read(pref), location.hash))
  const [stack, setStack] = useState<Overlay[]>([])
  const top = stack[stack.length - 1]

  // 與伺服器同步完成後，依紀錄補上新的一輪 Cycle（在本機資料上判斷可能與其他裝置重複）
  useEffect(() => {
    if (!family && status.lastSync && !status.pending) ensureCycles(store, derive(store.state))
  }, [family, status.lastSync, status.pending, store])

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
    if (t !== 'health' && location.hash === '#reports')
      history.replaceState(history.state, '', location.pathname + location.search)
    setTab(t)
    write(pref, t)
    window.scrollTo(0, 0)
  }

  const open = openSession(db)
  let body
  if (top?.kind === 'workout' && db.session.has(top.id))
    body = (
      <Workout sessionId={top.id} onClose={pop} onOpenExercise={(id) => push({ kind: 'exercise', id })} />
    )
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

  const theme = top
    ? 'athletics'
    : tab === 'health'
      ? 'wellness'
      : tab === 'body' || tab === 'food'
        ? 'journal'
        : 'athletics'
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
            {family ? (
              <button className="link-btn" onClick={() => go(tab === 'settings' ? 'body' : 'settings')}>
                {tab === 'settings' ? '回到身體' : '帳號設定'}
              </button>
            ) : (
              <Wordmark />
            )}
          </header>
        )}
        {body}
      </main>
      {!top && (
        <nav className="tabbar">
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-current={tab === t.id ? 'page' : undefined}
              className={tab === t.id ? 'on' : ''}
              onClick={() => go(t.id)}
            >
              <Icon name={t.id} size={22} />
              {t.label}
              {t.id === 'today' && open && tab !== 'today' && (
                <span className="dot" aria-label="訓練進行中" />
              )}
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
