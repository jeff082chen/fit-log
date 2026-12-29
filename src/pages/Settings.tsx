import { Family } from '../app/audience'
import GarminKey from './GarminKey'
import { InBodySetup } from './InBody'
import { SceneSwitch } from "../ui/Scenes"
// 設定：課表、類別、Cycle、個人資料、飲食目標、進步規則、匯出與還原、同步與帳號

import { useContext, useRef, useState } from 'react'
import {
  addRoutineItem,
  createCategory,
  createRoutine,
  deleteCategory,
  restoreCategory,
  deleteRoutine,
  removeRoutineItem,
  saveSettings,
  startCycle,
  swapPositions,
  today as todayStr,
  updateCategory,
  updateRoutine,
  updateRoutineItem,
} from '../app/actions'
import { buildBackup, downloadJson, inspectBackup } from '../app/backup'
import { useDB, useStatus, useStore, type DB } from '../app/data'
import { cycleStatuses, routineDays } from '../domain/cycle'
import { NUTRITION_GOALS } from '../domain/nutrition'
import type { Routine } from '../domain/types'
import { restoreBackup, supabase } from '../data/supabase'
import { fmtDate, Sheet, Stepper, toast, toastError } from '../ui/kit'
import { ExercisePicker } from './Workout'

export default function Settings({ email }: { email: string }) {
  const db = useDB()
  const [routine, setRoutine] = useState<string | null>(null)
  const family = useContext(Family)
  if (family) return (
    <div className="page">
      <Profile db={db} />
      <Targets db={db} />
      <InBodySetup />
      <GarminKey />
      <Account email={email} />
    </div>
  )
  return (
    <div className="page">
      <section className="card scene-settings"><SceneSwitch /><p className="small muted">偏好儲存在這個瀏覽器。關閉後所有頁面都會隱藏角色，保留訓練與紀錄功能。</p></section>
      <Routines db={db} onOpen={setRoutine} />
      <CycleCard db={db} />
      <Categories db={db} />
      <Profile db={db} />
      <Targets db={db} />
      <InBodySetup />
      <GarminKey />
      <Rules db={db} />
      <DataCard />
      <Account email={email} />
      {routine && db.routines.some((r) => r.id === routine) && <RoutineEditor id={routine} onClose={() => setRoutine(null)} />}
    </div>
  )
}

// ---------- 課表 ----------

function Routines({ db, onOpen }: { db: DB; onOpen: (id: string) => void }) {
  const store = useStore()
  const [name, setName] = useState('')
  const add = () => {
    const n = name.trim()
    if (!n) return
    if (db.routines.some((r) => r.name === n)) return toastError('已經有同名的課表')
    onOpen(createRoutine(store, db, n))
    setName('')
  }
  return (
    <section className="card">
      <h2>課表</h2>
      <p className="muted small">一份課表是一組固定的動作。當天做完所有必做動作（各至少一組正式組）就算完成一次，計入 Cycle。</p>
      <ul className="list">
        {db.routines.map((r, i) => {
          const items = db.routineItems.get(r.id) ?? []
          const req = items.filter((it) => it.required).length
          return (
            <li key={r.id} className={r.active ? '' : 'dim'}>
              <button className="list-main" onClick={() => onOpen(r.id)}>
                <b>{r.name}</b>
                <span className="muted small">
                  {items.length} 個動作{req < items.length && `（必做 ${req}）`}・
                  {r.active ? (r.cycle_target ? `每輪 ${r.cycle_target} 次` : '不列入 Cycle') : '已停用'}
                </span>
              </button>
              <Order onMove={(d) => swapPositions(store, 'routines', db.routines, i, d)} first={i === 0} last={i === db.routines.length - 1} />
            </li>
          )
        })}
      </ul>
      <div className="row gap">
        <input
          className="grow"
          placeholder="新課表名稱"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button className="ghost" disabled={!name.trim()} onClick={add}>
          新增
        </button>
      </div>
    </section>
  )
}

function RoutineEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const db = useDB()
  const store = useStore()
  const r = db.routines.find((x) => x.id === id) as Routine
  const items = db.routineItems.get(id) ?? []
  const [picking, setPicking] = useState(false)
  const [name, setName] = useState(r.name)
  const credits = db.credits.filter((c) => c.routine_id === id).length
  const inCycles = db.cycles.some((c) => id in c.targets)

  const rename = () => {
    const n = name.trim()
    if (!n || n === r.name) return setName(r.name)
    if (db.routines.some((x) => x.id !== id && x.name === n)) {
      toastError('已經有同名的課表')
      return setName(r.name)
    }
    updateRoutine(store, id, { name: n })
  }
  const remove = () => {
    if (!confirm(`刪除課表「${r.name}」？`)) return
    deleteRoutine(store, id)
    toast(`已刪除課表「${r.name}」`)
    onClose()
  }

  if (picking)
    return (
      <ExercisePicker
        title={`加入「${r.name}」`}
        exclude={new Set(items.map((it) => it.exercise_id))}
        onClose={() => setPicking(false)}
        onPick={(ex) => {
          addRoutineItem(store, db, id, ex.id)
          setPicking(false)
        }}
      />
    )

  return (
    <Sheet title="編輯課表" onClose={onClose}>
      <label>
        名稱
        <input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} />
      </label>
      <Stepper
        integer
        label="每輪 Cycle 目標次數"
        value={r.cycle_target}
        min={0}
        max={14}
        onChange={(v) => updateRoutine(store, id, { cycle_target: v ?? 0 })}
        suffix="次"
      />
      <p className="muted small">0＝不列入 Cycle。修改會從下一輪開始生效。</p>
      <label className="check">
        <input type="checkbox" checked={r.active} onChange={(e) => updateRoutine(store, id, { active: e.target.checked })} />
        啟用（停用後不會出現在開始訓練的選單，也不列入下一輪 Cycle）
      </label>

      <h3>動作</h3>
      {!items.length && <p className="muted small">還沒有動作。</p>}
      <ul className="list">
        {items.map((it, i) => {
          const ex = db.exercise.get(it.exercise_id)
          return (
            <li key={it.id} className={ex?.active ? '' : 'dim'}>
              <span className="list-main">
                <b>{ex?.name ?? '（已刪除）'}</b>
                {!ex?.active && <span className="muted small">已停用，不帶入也不列入新紀錄的必做項目</span>}
              </span>
              <button className={`tag${it.required ? ' on' : ''}`} onClick={() => updateRoutineItem(store, it.id, { required: !it.required })}>
                {it.required ? '必做' : '選做'}
              </button>
              <Order onMove={(d) => swapPositions(store, 'routine_items', items, i, d)} first={i === 0} last={i === items.length - 1} />
              <button className="x" aria-label="移出課表" onClick={() => removeRoutineItem(store, it.id)}>
                ×
              </button>
            </li>
          )
        })}
      </ul>
      <button className="ghost" onClick={() => setPicking(true)}>
        ＋ 加動作
      </button>
      <p className="muted small">點「必做／選做」切換。選做的動作開始訓練時一樣會帶入，但不影響課表是否完成。</p>

      <div className="danger-zone">
        {credits || inCycles ? (
          <p className="muted small">這份課表已有 Cycle 紀錄，刪除會讓過去的 Cycle 進度改變；不再使用時請改為停用。</p>
        ) : (
          <button className="danger" onClick={remove}>
            刪除課表
          </button>
        )}
      </div>
    </Sheet>
  )
}

// ---------- Cycle ----------

function CycleCard({ db }: { db: DB }) {
  const store = useStore()
  const today = todayStr()
  const days = routineDays(
    db.logs,
    db.items.filter((i) => db.exercise.get(i.exercise_id)?.active),
    db.credits,
    db.settings.routines_from,
  )
  const statuses = cycleStatuses(db.cycles, days)
  const cur = statuses[statuses.length - 1]
  const restart = () => {
    if (cur && !confirm('從今天開始新的一輪？目前這一輪會停在昨天。')) return
    startCycle(store, db, today)
    toast('已從今天開始新的一輪')
  }
  return (
    <section className="card">
      <h2>Cycle</h2>
      <p className="muted small">
        {cur ? `目前這一輪從 ${fmtDate(cur.cycle.start_date)} 開始。` : '還沒有開始任何一輪。'}
        每輪的目標來自各課表的「每輪目標次數」；一輪完成後，下一個有訓練的日子會自動開始新的一輪。
      </p>
      {cur?.cycle.start_date !== today && (
        <button className="ghost" onClick={restart}>
          {cur ? '從今天重新開始一輪' : '從今天開始第一輪'}
        </button>
      )}
    </section>
  )
}

// ---------- 類別 ----------

function Categories({ db }: { db: DB }) {
  const store = useStore()
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const count = (id: string) => db.exercises.filter((e) => e.category_id === id).length
  const add = () => {
    const n = name.trim()
    if (!n) return
    if (db.categories.some((c) => c.name === n)) return toastError('已經有同名的類別')
    createCategory(store, db, n)
    setName('')
  }
  const rename = (id: string, n: string) => {
    setEditing(null)
    const cur = db.category.get(id)
    if (!n.trim() || n.trim() === cur?.name) return
    if (db.categories.some((c) => c.id !== id && c.name === n.trim())) return toastError('已經有同名的類別')
    updateCategory(store, id, { name: n.trim() })
  }
  return (
    <section className="card">
      <h2>類別</h2>
      <p className="muted small">類別（部位）用於分組動作、每週各部位組數，以及「距上次訓練幾天」。</p>
      <ul className="list">
        {db.categories.map((c, i) => (
          <li key={c.id}>
            {editing === c.id ? (
              <input
                className="grow"
                defaultValue={c.name}
                autoFocus
                onBlur={(e) => rename(c.id, e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
            ) : (
              <button className="list-main" onClick={() => setEditing(c.id)}>
                <b>{c.name}</b>
                <span className="muted small">{count(c.id)} 個動作</span>
              </button>
            )}
            <Order
              onMove={(d) => swapPositions(store, 'categories', db.categories, i, d)}
              first={i === 0}
              last={i === db.categories.length - 1}
            />
            {count(c.id) === 0 && (
              <button className="x" aria-label="刪除類別" onClick={() => {
                  deleteCategory(store, c.id)
                  toast(`已刪除類別「${c.name}」`, () => {
                    if (!restoreCategory(store, c)) toastError(`已有同名類別「${c.name}」，無法復原`)
                  })
                }}>
                ×
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="row gap">
        <input
          className="grow"
          placeholder="新類別名稱"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button className="ghost" disabled={!name.trim()} onClick={add}>
          新增
        </button>
      </div>
      <p className="muted small">點名稱可以改名；沒有動作的類別才能刪除。</p>
    </section>
  )
}

// ---------- 個人資料、飲食目標、進步規則 ----------

function Profile({ db }: { db: DB }) {
  const store = useStore()
  const { height_cm, birth_date } = db.settings
  return (
    <section className="card">
      <h2>個人資料</h2>
      <p className="muted small">用於計算 FFMI 與年齡。</p>
      <Stepper
        label="身高"
        value={height_cm}
        step={1}
        min={0}
        allowEmpty
        suffix="cm"
        onChange={(v) => saveSettings(store, { height_cm: v && v > 0 ? v : null })}
      />
      <label>
        生日
        <input type="date" value={birth_date ?? ''} onChange={(e) => saveSettings(store, { birth_date: e.target.value || null })} />
      </label>
    </section>
  )
}

function Targets({ db }: { db: DB }) {
  const store = useStore()
  const t = db.settings.nutrition_targets
  const set = (k: string, v: number | null) => {
    const next = { ...t }
    if (v && v > 0) next[k] = v
    else delete next[k]
    saveSettings(store, { nutrition_targets: next })
  }
  return (
    <section className="card">
      <h2>每日飲食目標</h2>
      <p className="muted small">空白＝不設目標。熱量、脂肪、碳水以接近目標為準；蛋白質、纖維為下限；糖、飽和脂肪、鈉為上限。</p>
      {NUTRITION_GOALS.map((g) => (
        <Stepper
          key={g.key}
          label={g.label}
          value={t[g.key] ?? null}
          step={g.unit === 'kcal' ? 50 : g.unit === 'mg' ? 100 : 5}
          min={0}
          allowEmpty
          suffix={g.unit}
          onChange={(v) => set(g.key, v)}
        />
      ))}
    </section>
  )
}

function Rules({ db }: { db: DB }) {
  const store = useStore()
  const s = db.settings
  return (
    <section className="card">
      <h2>進步規則</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={s.failure_blocks_increase}
          onChange={(e) => saveSettings(store, { failure_blocks_increase: e.target.checked })}
        />
        最後一組力竭時不算達標
      </label>
      <p className="muted small">開啟時，所有組都做到範圍上限、而且最後一組還沒力竭，才顯示「已達標」。</p>
      <label className="check">
        <input type="checkbox" checked={s.bridge_set} onChange={(e) => saveSettings(store, { bridge_set: e.target.checked })} />
        加重後第一組先用原重量（銜接組）
      </label>
      <p className="muted small">
        嚴格適應模式需做滿預定的新重量組，且每組達下限。少做不算失敗。啟用銜接且多於一組時，首組用原重量，不列入判斷。
      </p>
    </section>
  )
}

// ---------- 匯出與還原 ----------

function DataCard() {
  const store = useStore()
  const status = useStatus()
  const file = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ data: Record<string, unknown>; counts: Record<string, number> } | null>(null)
  const [busy, setBusy] = useState(false)

  const exportNow = () => {
    downloadJson(buildBackup(store.state), `fit-log-${todayStr()}.json`)
    if (status.pending) toast(`有 ${status.pending} 筆修改還沒同步，已一併匯出`)
  }
  const pick = async (f: File | undefined) => {
    if (!f) return
    try {
      const data = JSON.parse(await f.text())
      setPending({ data, counts: inspectBackup(data) })
    } catch (e) {
      toastError(`無法讀取：${e instanceof Error ? e.message : String(e)}`)
    }
    if (file.current) file.current.value = ''
  }
  const restore = async () => {
    if (!pending || store.status.offline || store.status.pending || store.status.syncing || busy) return
    setBusy(true)
    try {
      const { _guide: _g, format: _f, exported_at: _e, ...data } = pending.data
      await restoreBackup(data)
      await store.sync()
      toast('已還原')
      setPending(null)
    } catch (e) {
      toastError(`還原失敗：${e instanceof Error ? e.message : String(e)}`)
    }
    setBusy(false)
  }

  return (
    <section className="card">
      <h2>資料</h2>
      <p className="muted small">匯出檔是 JSON，內含資料說明，可以直接交給 AI 助理或其他工具分析，也能用來還原。Garmin 資料獨立保存，匯出及還原不包含此部分。</p>
      <div className="row gap">
        <button className="grow ghost" onClick={exportNow}>
          匯出 JSON
        </button>
        <button className="grow ghost" disabled={status.pending > 0 || status.offline || status.syncing} onClick={() => file.current?.click()}>
          從檔案還原…
        </button>
      </div>
      {(status.pending > 0 || status.offline || status.syncing) && <p className="muted small">還原前需要先連上網路並同步完成。</p>}
      <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => pick(e.target.files?.[0])} />
      {pending && (
        <Sheet title="從檔案還原" onClose={() => !busy && setPending(null)}>
          <p className="warn">
            還原會<b>刪除目前所有訓練、身體與飲食資料</b>，換成檔案裡的內容，無法復原。建議先匯出一份目前的資料。
          </p>
          <p className="small">
            目前有 {store.state.tables.sessions.size} 次訓練、{store.state.tables.sets.size} 組、{store.state.tables.body_metrics.size}{' '}
            筆身體量測、{store.state.tables.food_logs.size} 筆飲食。
          </p>
          <button className="link-btn" disabled={busy} onClick={exportNow}>
            先下載目前的備份
          </button>
          <p className="small">
            檔案內容：{pending.counts.exercises} 個動作、{pending.counts.sessions} 次訓練、{pending.counts.sets} 組、
            {pending.counts.body_metrics} 筆身體量測、{pending.counts.food_logs} 筆飲食。
          </p>
          <div className="row gap">
            <button className="grow ghost" disabled={busy} onClick={() => setPending(null)}>
              取消
            </button>
            <button className="danger grow" disabled={busy || status.pending > 0 || status.offline || status.syncing} onClick={restore}>
              {busy ? '還原中…' : '刪除並還原'}
            </button>
          </div>
        </Sheet>
      )}
    </section>
  )
}

// ---------- 同步與帳號 ----------

function Account({ email }: { email: string }) {
  const family = useContext(Family)
  const store = useStore()
  const status = useStatus()
  const signOut = async () => {
    if (status.pending && !confirm(`還有 ${status.pending} 筆修改沒有同步，登出會遺失。確定登出？`)) return
    await store.reset()
    if (family) location.hash = 'family'
    await supabase.auth.signOut()
  }
  return (
    <section className="card">
      <h2>同步與帳號</h2>
      <p className="small">
        {status.offline
          ? '離線中，修改會在連線後自動送出。'
          : status.syncing
            ? '同步中…'
            : status.pending
              ? `${status.pending} 筆修改等待送出`
              : '已同步'}
        {status.lastSync && (
          <span className="muted">
            （上次同步 {new Date(status.lastSync).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}）
          </span>
        )}
      </p>
      {status.error && (
        <p className="error small">
          有一筆修改被伺服器拒絕，已改回伺服器上的資料：{status.error}{' '}
          <button className="link-btn" onClick={() => store.clearError()}>
            知道了
          </button>
        </p>
      )}
      <div className="row gap">
        <button className="grow ghost" onClick={() => void store.sync()}>
          立即同步
        </button>
        <button className="grow ghost" onClick={signOut}>
          登出
        </button>
      </div>
      <p className="muted small">{email}</p>
    </section>
  )
}

function Order({ onMove, first, last }: { onMove: (d: -1 | 1) => void; first: boolean; last: boolean }) {
  return (
    <span className="order">
      <button aria-label="上移" disabled={first} onClick={() => onMove(-1)}>
        ↑
      </button>
      <button aria-label="下移" disabled={last} onClick={() => onMove(1)}>
        ↓
      </button>
    </span>
  )
}
