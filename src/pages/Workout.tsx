// 訓練中：逐組打勾記錄；結束時顯示摘要並讓使用者填已達標動作的下一步

import { useEffect, useMemo, useState } from 'react'
import {
  addEntry,
  applyVerdict,
  createCategory,
  createExercise,
  deleteSession,
  deleteSet,
  endSession,
  engineOptions,
  moveEntry,
  newId,
  removeEntry,
  saveSet,
  today,
  updateExercise,
  updateSession,
} from '../app/actions'
import { useDB, useStore, type DB } from '../app/data'
import { completedIndices, routineDays } from '../domain/cycle'
import { achievement, evaluate, newWeightSets, progressNote, prefill, sidesOf, targetWeight, valueOf, type Verdict } from '../domain/engine'
import { bodyWeightOn } from '../domain/metrics'
import { BODY_SHARES, newExerciseFields } from '../domain/presets'
import { planOf, type Entry, type Exercise, type Measure, type Side, type WorkSet } from '../domain/types'
import { fmtDate, fmtDuration, fmtKg, fmtPlan, Seg, Sheet, Stepper, toast, unitOf, weekday } from '../ui/kit'
import { posesFor, Scene, TrainingScene, warmups } from '../ui/Scenes'
import PlanEditor from './PlanEditor'

const SIDE_LABEL: Record<Side, string> = { both: '', left: '左', right: '右' }

/** 這次之前的紀錄（判斷「上次」與預填用） */
function historyBefore(db: DB, entry: Entry): ReturnType<DB['logsByExercise']['get']> & object {
  const all = db.logsByExercise.get(entry.exercise_id) ?? []
  const cutoff = db.sessions.findIndex((s) => s.id === entry.session_id)
  const before = new Set(db.sessions.slice(0, cutoff).map((s) => s.id))
  return all.filter((l) => before.has(l.entry.session_id) && l.sets.some((s) => s.kind === 'working'))
}

export function verdictLabel(v: Verdict['kind']): string | null {
  return v === 'achieved' ? '已達標' : v === 'revert' ? '建議退回' : null
}

export default function Workout({
  sessionId,
  onClose,
  onOpenExercise,
}: {
  sessionId: string
  onClose: () => void
  onOpenExercise: (id: string) => void
}) {
  const db = useDB()
  const store = useStore()
  const session = db.session.get(sessionId)
  const entries = db.entriesBySession.get(sessionId) ?? []
  const [adding, setAdding] = useState(false)
  const [selectedId, select] = useState(() => {
    try {
      return sessionStorage.getItem('fitlog.entry.' + sessionId) ?? ''
    } catch {
      return ''
    }
  })
  const [all, setAll] = useState(() => {
    try {
      return localStorage.getItem('fitlog.workout') === 'list'
    } catch {
      return false
    }
  })
  const [summary, setSummary] = useState(false)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  if (!session)
    return (
      <div className="page">
        <p className="muted">這次訓練已刪除。</p>
        <button className="ghost" onClick={onClose}>
          返回
        </button>
      </div>
    )
  const ended = !!session.ended_at
  const focus = !ended && !all && entries.length > 0
  const active = entries.find((e) => e.id === selectedId) ?? entries[0]
  const activate = (id: string) => {
    select(id)
    try {
      sessionStorage.setItem('fitlog.entry.' + sessionId, id)
    } catch {
      /* 本次有效 */
    }
    window.scrollTo(0, 0)
    requestAnimationFrame(() =>
      document.querySelector('.jump [aria-current="step"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }),
    )
  }
  const recorded = db.logs.filter((l) => l.entry.session_id === sessionId).reduce((n, l) => n + completedIndices(l).size, 0)
  const doneToday = new Set(db.logs.filter((l) => l.date === session.date && completedIndices(l).size).map((l) => l.entry.exercise_id))
  const selected = entries.find((e) => e.plan?.selected_routine_id)?.plan
  const required = selected?.routines?.find((r) => r.id === selected.selected_routine_id)?.required ?? []
  const missed = required.filter((id) => !doneToday.has(id))
  const setDate = (date: string) => {
    if (date && date <= today() && date !== session.date)
      updateSession(store, sessionId, { date, body_weight: bodyWeightOn(db.body, date) })
  }
  const elapsed = session.started_at
    ? (Date.parse(session.ended_at ?? new Date().toISOString()) - Date.parse(session.started_at)) / 1000
    : null

  if (summary)
    return (
      <Summary
        db={db}
        sessionId={sessionId}
        onBack={() => setSummary(false)}
        onDone={() => {
          endSession(store, db, sessionId)
          onClose()
        }}
      />
    )

  const sessionDetails = (
    <>
      <div className="row between">
        <input type="date" value={session.date} max={today()} onChange={(e) => setDate(e.target.value)} aria-label="日期" />
        <span className="small muted">
          週{weekday(session.date)}
          {elapsed !== null && ' · ' + fmtDuration(Math.floor(elapsed / 60) * 60)}
        </span>
      </div>
      {missed.length > 0 && !ended && (
        <p className="small muted">
          還差 {missed.length} 個必做動作 · {missed.map((id) => db.exercise.get(id)?.name).join('、')}
        </p>
      )}
      {!focus && !ended && entries.some((e) => db.exercise.get(e.exercise_id)?.measure !== 'cardio') && (
        <p className="small muted">點組號可切換熱身或刪除 · ! 代表力竭</p>
      )}
    </>
  )
  return (
    <div className={focus ? 'page workout single' : 'page workout'}>
      <header className="work-head">
        <div className="row between">
          <button className="link-btn" onClick={onClose}>
            ‹ 返回
          </button>
          <strong>
            {ended ? '訓練紀錄' : '訓練中'} · {recorded} 組
          </strong>
          {!ended && !!entries.length && (
            <button
              className="link-btn"
              onClick={() => {
                setAll(!all)
                try {
                  localStorage.setItem('fitlog.workout', all ? 'focus' : 'list')
                } catch {
                  /* 本次有效 */
                }
                window.scrollTo(0, 0)
              }}
            >
              {focus ? '看全部' : '單組'}
            </button>
          )}
          {!ended ? (
            <button className="ghost small-btn" onClick={() => setSummary(true)}>
              結束訓練
            </button>
          ) : (
            <span className="small muted">已結束</span>
          )}
        </div>
        {entries.length > 1 && (
          <div className="jump" aria-label="跳到動作">
            {entries.map((e, i) => (
              <button
                key={e.id}
                className={doneToday.has(e.exercise_id) ? 'logged' : ''}
                aria-current={focus && active.id === e.id ? 'step' : undefined}
                onClick={() => (focus ? activate(e.id) : document.getElementById('entry-' + e.id)?.scrollIntoView({ block: 'start' }))}
              >
                {i + 1}　{db.exercise.get(e.exercise_id)?.name}
              </button>
            ))}
          </div>
        )}
      </header>
      {!focus && sessionDetails}
      {entries.length === 0 && <p className="muted">還沒有動作。點下面的「＋ 加動作」開始。</p>}
      {entries.map((e, i) => {
        const ex = db.exercise.get(e.exercise_id)
        return ex ? (
          <div key={e.id + JSON.stringify(e.plan)} hidden={focus && e.id !== active.id}>
            <ExerciseCard
              focus={focus && e.id === active.id}
              next={entries[i + 1] ? () => activate(entries[i + 1].id) : () => setSummary(true)}
              entry={e}
              ex={ex}
              first={i === 0}
              last={i === entries.length - 1}
              onOpen={() => onOpenExercise(ex.id)}
            />
          </div>
        ) : null
      })}
      {focus && sessionDetails}
      <button className="ghost" onClick={() => setAdding(true)}>
        ＋ 加動作
      </button>
      {!ended ? (
        <button className="primary" onClick={() => setSummary(true)}>
          結束訓練
        </button>
      ) : (
        <button className="ghost" onClick={() => updateSession(store, sessionId, { ended_at: null })}>
          重新開啟這次訓練
        </button>
      )}
      {entries.length === 0 && (
        <button
          className="danger"
          onClick={() => {
            deleteSession(store, sessionId)
            onClose()
          }}
        >
          刪除這次訓練
        </button>
      )}
      {adding && <AddExercise sessionId={sessionId} onAdded={activate} onClose={() => setAdding(false)} />}
    </div>
  )
}

// ---------- 一個動作的卡片 ----------

interface Slot {
  key: string
  idx: number
  side: Side
  set: WorkSet | null
  kg: number | null
  value: number | null
  failure: boolean
  kind: WorkSet['kind']
}

/** 實做合計不分重量、不封頂；計畫上限沿用漸進引擎的重量、組序與側別規則。 */
export function SetProgress({
  ex,
  entry,
  sets,
  bridge,
}: {
  ex: Pick<Exercise, 'measure' | 'unilateral' | 'bw_factor' | 'sets'>
  entry: Entry
  sets: WorkSet[]
  bridge: boolean
}) {
  const plan = entry.plan
  const unit = unitOf(ex.measure)
  const values = sets.filter((s) => s.kind === 'working').map((s) => valueOf(s, ex.measure))
  const round = (n: number) => Math.round(n * 100) / 100
  const prefix = (plan?.unilateral ?? ex.unilateral) ? '左右合計' : '共'
  let total = ''
  if (values.length) {
    total = values.every((n) => n !== null) ? `${prefix} ${round(values.reduce((a, b) => a + b, 0))} ${unit}` : '紀錄不全'
  }
  const ach = values.length ? achievement(ex, { entry, date: '', body_weight: null, sets }, { bridge_set: bridge }) : null
  const kg = plan && targetWeight(plan)
  const label = kg === null ? '計畫' : fmtKg(kg, plan?.bw_factor ?? ex.bw_factor) + ' '
  return (
    <div className="small muted right">
      <div>
        正式組 {completedIndices({ sets }).size}/{plan?.sets ?? ex.sets}
        {total && ` · ${total}`}
      </div>
      {ach && ach.max > 0 && (
        <div>{`${label}上限 ${round(ach.got)}/${round(ach.max)} ${unit}（${Math.round(round(ach.got * 100) / ach.max)}%）`}</div>
      )}
    </div>
  )
}

function ExerciseCard({
  entry,
  ex,
  first,
  last,
  onOpen,
  focus,
  next,
}: {
  focus: boolean
  next: () => void
  entry: Entry
  ex: Exercise
  first: boolean
  last: boolean
  onOpen: () => void
}) {
  const db = useDB()
  const store = useStore()
  const opt = engineOptions(db.settings)
  const history = historyBefore(db, entry)
  const logged = db.setsByEntry.get(entry.id) ?? []
  const plan = entry.plan ?? planOf(ex)
  const [extra, setExtra] = useState(0)
  const [manage, setManage] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Partial<Slot>>>({})
  const [editPlan, setEditPlan] = useState(false)
  const [menu, setMenu] = useState(false)

  const [selectedKey, setKey] = useState('')
  const [rest, setRest] = useState<number | null>(null)
  const [locked, setLocked] = useState(false)
  useEffect(() => {
    if (!locked) return
    const timer = window.setTimeout(() => setLocked(false), 400)
    return () => clearTimeout(timer)
  }, [locked])
  const category = entry.plan?.category_name ?? db.category.get(ex.category_id)?.name
  const poses = posesFor(ex.name, category)
  const lastFailure = (side: Side) => {
    const prev = history.at(-1)?.sets.filter((s) => s.kind === 'working' && s.side === side)
    return prev?.length ? prev.at(-1)!.failure === true : true
  }
  const prior =
    db.session.get(entry.session_id)?.ended_at ||
    db.logsByExercise
      .get(ex.id)
      ?.some((l) => l.entry.session_id !== entry.session_id && !history.includes(l) && l.sets.some((s) => s.kind === 'working'))
      ? { kind: 'maintain' as const }
      : evaluate(ex, history, opt)
  const badge = logged.length ? null : verdictLabel(prior.kind)

  if (ex.measure === 'cardio')
    return (
      <>
        {focus && <TrainingScene poses={poses} />}
        <CardioCard entry={entry} ex={ex} logged={logged[0] ?? null} />
      </>
    )

  const uni = entry.plan?.unilateral ?? ex.unilateral
  const sides = sidesOf(uni)
  const rows = prefill({ ...ex, ...plan }, history, { bridge_set: entry.plan?.bridge_set ?? opt.bridge_set })
  const warm = new Set(logged.filter((s) => s.kind === 'warmup').map((s) => s.idx))
  const slotIndex = (n: number) => {
    let i = 0
    while (n > 0) if (!warm.has(++i)) n--
    return i
  }
  const slots = new Map<string, Slot>()
  for (const original of rows) {
    const r = { ...original, idx: slotIndex(original.idx) }
    slots.set(`${r.idx}-${r.side}`, {
      key: `${r.idx}-${r.side}`,
      idx: r.idx,
      side: r.side,
      set: null,
      kg: r.kg,
      value: r.value,
      failure: false,
      kind: 'working',
    })
  }
  for (const s of logged)
    slots.set(`${s.idx}-${s.side}`, {
      key: `${s.idx}-${s.side}`,
      idx: s.idx,
      side: s.side,
      set: s,
      kg: s.kg,
      value: valueOf(s, ex.measure),
      failure: !!s.failure,
      kind: s.kind,
    })
  const maxIdx = slotIndex(plan.sets)
  const lastIdx = Math.max(maxIdx + extra, ...logged.map((s) => s.idx))
  for (const idx of warm)
    for (const side of sides) {
      const key = idx + '-' + side
      const source = logged.find((s) => s.idx === idx)!
      if (!slots.has(key))
        slots.set(key, { key, idx, side, set: null, kg: source.kg, value: valueOf(source, ex.measure), failure: false, kind: 'warmup' })
    }
  for (let i = 1; i <= lastIdx - maxIdx; i++)
    for (const side of sides) {
      const idx = maxIdx + i
      if (slots.has(idx + '-' + side)) continue
      const prev = slots.get(`${idx - 1}-${side}`)
      slots.set(`${idx}-${side}`, {
        key: `${idx}-${side}`,
        idx,
        side,
        set: null,
        kg: prev?.kg ?? plan.weight,
        value: prev?.value ?? plan.rep_lo,
        failure: false,
        kind: 'working',
      })
    }
  const list = [...slots.values()].sort((a, b) => a.idx - b.idx || sides.indexOf(a.side) - sides.indexOf(b.side))
  const lastPlannedIdx = maxIdx
  for (const s of list) if (!s.set && s.idx === lastPlannedIdx) s.failure = lastFailure(s.side)
  const view = (s: Slot): Slot => ({ ...s, ...drafts[s.key] })

  const write = (s: Slot) => {
    const v = view(s)
    const set: WorkSet = {
      id: s.set?.id ?? newId(),
      entry_id: entry.id,
      idx: s.idx,
      side: s.side,
      kind: v.kind,
      kg: v.kg,
      reps: ex.measure === 'reps' ? v.value : null,
      seconds: ex.measure === 'seconds' ? v.value : null,
      avg_hr: null,
      max_hr: null,
      failure: v.failure,
      done_at: s.set?.done_at ?? new Date().toISOString(),
    }
    saveSet(store, set)
    setDrafts(({ [s.key]: _, ...rest }) => rest)
  }
  const change = (s: Slot, patch: Partial<Slot>) => {
    if (s.set) {
      // 已記錄的組：修改立即存檔
      const v = { ...view(s), ...patch }
      saveSet(store, {
        ...s.set,
        kind: v.kind,
        kg: v.kg,
        reps: ex.measure === 'reps' ? v.value : null,
        seconds: ex.measure === 'seconds' ? v.value : null,
        failure: v.failure,
      })
    } else setDrafts((d) => ({ ...d, [s.key]: { ...d[s.key], ...patch } }))
  }
  const remove = (s: Slot) => {
    if (!s.set) {
      setExtra(Math.max(0, lastIdx - maxIdx - 1))
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith(s.idx + '-'))))
      return
    }
    const old = s.set
    deleteSet(store, old.id)
    toast('已刪除這一組', () => saveSet(store, old))
  }
  const prev = history.at(-1)
  const selected = list.find((x) => x.key === manage)
  const optional = entry.plan?.routines?.find((r) => r.id === entry.plan?.selected_routine_id)?.optional
  const hasBodyWeight = (entry.plan?.bw_factor ?? ex.bw_factor) > 0
  const kgStep = 1
  const pending = list.filter((s) => !s.set)
  const current = pending.find((s) => s.key === selectedKey) ?? pending[0]
  const shown = current && view(current)
  const number = (slot: Slot) => slot.idx - [...warm].filter((i) => i < slot.idx).length
  const record = () => {
    if (!current || locked) return
    setLocked(true)
    write(current)
    setKey('')
    setRest(null)
  }

  return (
    <div className="card excard" id={'entry-' + entry.id}>
      {focus &&
        (rest !== null ? (
          <Scene pose="喝水" />
        ) : !shown ? (
          <Scene pose="收操" />
        ) : (
          <TrainingScene category={shown.kind === 'warmup' ? undefined : category} poses={shown.kind === 'warmup' ? warmups : poses} />
        ))}
      <div className="row between">
        <button className="ex-title" onClick={onOpen}>
          <b>{ex.name}</b>
          {!!optional && <span className="tag">選做</span>}
          {uni && <span className="tag uni">單邊</span>}
          {badge && <span className={`tag ${prior.kind}`}>{badge}</span>}
        </button>
        <button className="x" aria-label="更多" onClick={() => setMenu(!menu)}>
          ⋯
        </button>
      </div>
      {menu && (
        <div className="row gap wrap">
          {!first && (
            <button className="chip" onClick={() => moveEntry(store, db, entry, -1)}>
              上移
            </button>
          )}
          {!last && (
            <button className="chip" onClick={() => moveEntry(store, db, entry, 1)}>
              下移
            </button>
          )}
          {!logged.length && (
            <button className="chip bad" onClick={() => removeEntry(store, entry.id)}>
              移除這個動作
            </button>
          )}
        </div>
      )}
      <button className="plan-line" onClick={() => setEditPlan(!editPlan)}>
        {fmtPlan(plan, ex)} <span className="muted small">{editPlan ? '收起' : '調整'}</span>
      </button>
      {prior.kind === 'revert' && !logged.length && (
        <div className="hint warn row between">
          <span>兩次完整嘗試都有新重量組低於下限，建議退回 {fmtKg(plan.weight, ex.bw_factor)}</span>
          <button className="link-btn" onClick={() => applyVerdict(store, db, ex, 'revert', prior.plan, entry.id)}>
            退回
          </button>
        </div>
      )}
      {editPlan && <PlanEditor ex={ex} entryId={entry.id} onDone={() => setEditPlan(false)} />}
      {plan.next_weight !== null && (
        <div className="small muted">
          嚴格適應 · 新重量要做滿 {newWeightSets(plan, { bridge_set: entry.plan?.bridge_set ?? opt.bridge_set })} 組，每組至少 {plan.rep_lo}{' '}
          {unitOf(ex.measure)}。少做不計失敗。
        </div>
      )}
      {prev && (
        <p className="last-performance">
          上次 {fmtDate(prev.date)}
          {' · '}
          {prev.sets
            .filter((x) => x.kind === 'working')
            .map((x) => SIDE_LABEL[x.side] + (x.kg ?? '—') + '×' + (valueOf(x, ex.measure) ?? '—') + (x.failure ? '!' : ''))
            .join('　')}
        </p>
      )}
      {hasBodyWeight && <p className="small muted">負數是輔助量 · 0 是徒手 · 正數是額外負重</p>}
      {focus && (
        <>
          {/* 切組時重設捲動位置；這一列與下方輸入面板不能共用 key，否則會留下舊按鈕。 */}
          <div className="slot-pick" ref={centerPickedSlot} key={`picker-${current?.key ?? 'done'}`}>
            {list.map((row) => (
              <button
                key={row.key}
                aria-pressed={current === row}
                className={row.set ? 'saved' : ''}
                onClick={() => (row.set ? setManage(row.key) : setKey(row.key))}
              >
                {view(row).kind === 'warmup' ? '熱' : number(row)}
                {SIDE_LABEL[row.side]}
                {row.set && ' ✓'}
              </button>
            ))}
          </div>
          {rest !== null && <RestClock until={rest} onClose={() => setRest(null)} />}
          {shown ? (
            <div className="console" key={shown.key}>
              <div className="row between">
                <button className="slot-action" onClick={() => setManage(shown.key)}>
                  {shown.kind === 'warmup' ? '熱身' : '第 ' + number(shown) + ' 組'}
                  {SIDE_LABEL[shown.side]} ▾
                </button>
                <button className="strain" aria-pressed={shown.failure} onClick={() => change(current, { failure: !shown.failure })}>
                  {shown.failure ? '✓ 力竭' : '未力竭'}
                </button>
              </div>
              <div className="dial-pair">
                <div>
                  <span>{hasBodyWeight ? '負重' : '重量'} kg</span>
                  <Stepper
                    signed={hasBodyWeight}
                    field="重量 kg"
                    value={shown.kg}
                    step={kgStep}
                    onChange={(kg) => change(current, { kg })}
                  />
                </div>
                <div>
                  <span>{ex.measure === 'seconds' ? '秒數' : '次數'}</span>
                  <Stepper
                    integer={ex.measure === 'reps'}
                    field={unitOf(ex.measure)}
                    value={shown.value}
                    min={0}
                    step={ex.measure === 'seconds' ? 5 : 1}
                    onChange={(value) => change(current, { value })}
                  />
                </div>
              </div>
              <button className="primary launch" disabled={locked} onClick={record}>
                ✓　完成這一組{uni && '（' + SIDE_LABEL[shown.side] + '側）'}
              </button>
            </div>
          ) : (
            <button className="primary launch" disabled={locked} onClick={next}>
              {last ? '查看訓練摘要' : '下一個動作　→'}
            </button>
          )}
          {rest === null && (
            <div className="breaks">
              <span>組間休息</span>
              {[60, 90, 120].map((v) => (
                <button key={v} onClick={() => setRest(Date.now() + v * 1000)}>
                  {v} 秒
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <details key={focus ? 'one' : 'all'} className="all-sets" open={!focus}>
        <summary>逐組紀錄與修改</summary>
        <div className="setrows">
          <div className="set-labels">
            <span>組</span>
            <span>{(entry.plan?.bw_factor ?? ex.bw_factor) > 0 ? '負重 kg' : '重量 kg'}</span>
            <span>{ex.measure === 'seconds' ? '秒數' : '次數'}</span>
            <span>力竭</span>
            <span>完成</span>
          </div>
          {list.map((s0) => {
            const s = view(s0)
            const isLastPlanned = s.idx === lastPlannedIdx
            return (
              <div key={s.key} className={`setrow${s0.set ? ' done' : ''}${s.kind === 'warmup' ? ' warm' : ''}`}>
                <button className="setno" aria-label={'管理第 ' + s.idx + ' 組' + SIDE_LABEL[s.side]} onClick={() => setManage(s.key)}>
                  {s.kind === 'warmup' ? '熱' : s.idx - [...warm].filter((i) => i < s.idx).length}
                  {SIDE_LABEL[s.side]}
                </button>
                <Stepper compact signed={hasBodyWeight} field="重量 kg" value={s.kg} step={kgStep} onChange={(kg) => change(s0, { kg })} />
                <Stepper
                  compact
                  integer={ex.measure === 'reps'}
                  field={unitOf(ex.measure)}
                  value={s.value}
                  step={ex.measure === 'seconds' ? 5 : 1}
                  min={0}
                  onChange={(value) => change(s0, { value })}
                />
                <button
                  className={`fail${s.failure ? ' on' : ''}${isLastPlanned ? '' : ' faint'}`}
                  onClick={() => change(s0, { failure: !s.failure })}
                  aria-pressed={s.failure}
                >
                  力竭
                </button>
                {s0.set ? (
                  <button className="ok on" aria-label="已完成，管理這一組" onClick={() => setManage(s.key)}>
                    ✓
                  </button>
                ) : (
                  <button className="ok" aria-label="完成這一組" onClick={() => write(s0)}>
                    ✓
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </details>
      {selected && (
        <Sheet title={'第 ' + selected.idx + ' 組' + SIDE_LABEL[selected.side]} onClose={() => setManage(null)}>
          <button
            className="ghost"
            onClick={() => {
              const kind = view(selected).kind === 'warmup' ? 'working' : 'warmup'
              for (const row of list.filter((x) => x.idx === selected.idx)) change(row, { kind })
              setManage(null)
            }}
          >
            {view(selected).kind === 'warmup' ? '改成正式組' : '改成熱身組'}
            {uni ? '（左右）' : ''}
          </button>
          {(selected.set || (selected.idx > maxIdx && selected.idx === lastIdx && !logged.some((s) => s.idx === selected.idx))) && (
            <button
              className="danger"
              onClick={() => {
                remove(selected)
                setManage(null)
              }}
            >
              刪除這一組{SIDE_LABEL[selected.side]}
            </button>
          )}
        </Sheet>
      )}
      <div className="row between">
        <button className="link-btn" onClick={() => setExtra(lastIdx - maxIdx + 1)}>
          ＋ 一組
        </button>
        <SetProgress ex={ex} entry={entry} sets={logged} bridge={opt.bridge_set} />
      </div>
    </div>
  )
}

function CardioCard({ entry, ex, logged }: { entry: Entry; ex: Exercise; logged: WorkSet | null }) {
  const store = useStore()
  const [min, setMin] = useState<number | null>(logged?.seconds != null ? Math.round(logged.seconds / 60) : null)
  const [avg, setAvg] = useState<number | null>(logged?.avg_hr ?? null)
  const [max, setMax] = useState<number | null>(logged?.max_hr ?? null)
  const save = () =>
    saveSet(store, {
      id: logged?.id ?? newId(),
      entry_id: entry.id,
      idx: 1,
      side: 'both',
      kind: 'working',
      kg: null,
      reps: null,
      seconds: min === null ? null : min * 60,
      avg_hr: avg,
      max_hr: max,
      failure: null,
      done_at: logged?.done_at ?? new Date().toISOString(),
    })
  return (
    <div className="card excard" id={'entry-' + entry.id}>
      <div className="row between">
        <b>{ex.name}</b>
        {!logged && (
          <button className="x" aria-label="移除" onClick={() => removeEntry(store, entry.id)}>
            ×
          </button>
        )}
      </div>
      <div className="grid3">
        <Stepper compact label="分鐘" value={min} step={5} min={0} allowEmpty onChange={setMin} />
        <Stepper integer compact label="平均心率" value={avg} step={1} min={20} max={250} allowEmpty onChange={setAvg} />
        <Stepper integer compact label="最大心率" value={max} step={1} min={20} max={250} allowEmpty onChange={setMax} />
      </div>
      <button className={logged ? 'ghost' : 'primary'} onClick={save}>
        {logged ? '更新' : '記錄'}
      </button>
    </div>
  )
}

// ---------- 加動作 ----------

function AddExercise({ sessionId, onClose, onAdded }: { sessionId: string; onClose: () => void; onAdded: (id: string) => void }) {
  const db = useDB()
  const store = useStore()
  const inSession = new Set((db.entriesBySession.get(sessionId) ?? []).map((e) => e.exercise_id))
  return (
    <ExercisePicker
      title="加動作"
      exclude={inSession}
      onClose={onClose}
      onPick={(ex) => {
        const id = addEntry(store, db, sessionId, ex)
        onClose()
        onAdded(id)
      }}
    />
  )
}

/** 選動作：搜尋、依類別分組（最近常做的在前），找不到時可直接建立 */
export function ExercisePicker({
  title,
  exclude,
  onPick,
  onClose,
}: {
  title: string
  exclude: Set<string>
  onPick: (ex: Exercise) => void
  onClose: () => void
}) {
  const db = useDB()
  const store = useStore()
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState<string | null>(null)
  // 最近常做：最近 60 筆紀錄出現的次數
  const recent = new Map<string, number>()
  for (const l of db.logs.slice(-60)) recent.set(l.entry.exercise_id, (recent.get(l.entry.exercise_id) ?? 0) + 1)
  const text = q.trim()
  const matches = db.exercises.filter((e) => e.active && !exclude.has(e.id) && (!text || e.name.includes(text)))
  const exact = db.exercises.some((e) => e.name === text)
  // 搜尋時也列出停用的動作，點一下恢復並加入（原本的計畫與進度都保留）
  const inactive = text ? db.exercises.filter((e) => !e.active && !exclude.has(e.id) && e.name.includes(text)) : []
  if (creating !== null) return <CreateExercise name={creating} onCancel={() => setCreating(null)} onCreated={onPick} />
  const groups = db.categories
    .map((c) => ({
      c,
      list: matches.filter((e) => e.category_id === c.id).sort((a, b) => (recent.get(b.id) ?? 0) - (recent.get(a.id) ?? 0)),
    }))
    .filter((g) => g.list.length)
  return (
    <Sheet title={title} onClose={onClose}>
      <input placeholder="搜尋或輸入新動作名稱" value={q} onChange={(e) => setQ(e.target.value)} />
      {groups.map(({ c, list }) => (
        <div key={c.id}>
          <h3>{c.name}</h3>
          <div className="chips">
            {list.map((e) => (
              <button key={e.id} className="chip big" onClick={() => onPick(e)}>
                {e.name}
              </button>
            ))}
          </div>
        </div>
      ))}
      {inactive.length > 0 && (
        <div>
          <h3>已停用</h3>
          <div className="chips">
            {inactive.map((e) => (
              <button
                key={e.id}
                className="chip big"
                onClick={() => {
                  updateExercise(store, e.id, { active: true })
                  onPick({ ...e, active: true })
                }}
              >
                恢復並加入「{e.name}」
              </button>
            ))}
          </div>
        </div>
      )}
      {text && !groups.length && !inactive.length && <p className="muted small">沒有符合的動作。</p>}
      {text && !exact && (
        <button className="ghost" onClick={() => setCreating(text)}>
          建立「{text}」
        </button>
      )}
      {!text && (
        <button className="link-btn" onClick={() => setCreating('')}>
          ＋ 建立新動作
        </button>
      )}
    </Sheet>
  )
}

export function CreateExercise({
  name: initial,
  onCancel,
  onCreated,
}: {
  name: string
  onCancel: () => void
  onCreated: (ex: Exercise) => void
}) {
  const db = useDB()
  const store = useStore()
  const [name, setName] = useState(initial)
  const [cat, setCat] = useState(db.categories[0]?.id ?? '')
  const [newCat, setNewCat] = useState('')
  const [measure, setMeasure] = useState<Measure>('reps')
  const [f, setF] = useState(0)
  const [uni, setUni] = useState(false)
  const [weight, setWeight] = useState<number | null>(0)
  const dup = db.exercises.some((e) => e.name === name.trim())
  const create = () => {
    const category_id = cat === '__new' ? createCategory(store, db, newCat.trim()) : cat
    const ex = createExercise(store, db, {
      name: name.trim(),
      category_id,
      ...newExerciseFields({ measure, bw_factor: f, unilateral: uni, weight }),
    })
    onCreated(ex)
  }
  return (
    <Sheet title="建立動作" onClose={onCancel}>
      <label>
        名稱
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus={!initial} />
      </label>
      {dup && <p className="error">已經有同名的動作</p>}
      <label>
        類別
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          {db.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="__new">＋ 新類別…</option>
        </select>
      </label>
      {cat === '__new' && <input placeholder="新類別名稱" value={newCat} onChange={(e) => setNewCat(e.target.value)} />}
      <span className="field-label">計量</span>
      <Seg
        value={measure}
        onChange={setMeasure}
        options={[
          { value: 'reps', label: '次數' },
          { value: 'seconds', label: '秒數' },
          { value: 'cardio', label: '有氧' },
        ]}
      />
      {measure !== 'cardio' && (
        <>
          <span className="field-label">含多少體重</span>
          <Seg value={f} onChange={setF} options={BODY_SHARES.map((b) => ({ value: b.f, label: b.label }))} />
          <p className="small muted">{BODY_SHARES.find((b) => b.f === f)?.examples}</p>
          <label className="check">
            <input type="checkbox" checked={uni} onChange={(e) => setUni(e.target.checked)} />
            單邊（每組分左右記錄，建立後不建議修改）
          </label>
          <Stepper
            signed={f > 0}
            label={f > 0 ? '起始負重（輔助填負數）' : '起始重量'}
            value={weight}
            step={1}
            onChange={setWeight}
            suffix="kg"
          />
          <p className="small muted">
            組數與範圍先帶入{' '}
            {fmtPlan(
              { ...newExerciseFields({ measure, bw_factor: f, unilateral: uni, weight }), next_weight: null },
              { measure, bw_factor: f },
            )}
            ，建立後可以直接在卡片上調整。
          </p>
        </>
      )}
      <button className="primary" disabled={!name.trim() || dup || !cat || (cat === '__new' && !newCat.trim())} onClick={create}>
        建立並加入
      </button>
    </Sheet>
  )
}

// ---------- 結束摘要 ----------

function Summary({ db, sessionId, onBack, onDone }: { db: DB; sessionId: string; onBack: () => void; onDone: () => void }) {
  const session = db.session.get(sessionId)!
  const opt = engineOptions(db.settings)
  const entries = db.entriesBySession.get(sessionId) ?? []
  const [open, setOpen] = useState<string | null>(null)
  const store = useStore()
  const sets = entries.flatMap((e) => db.setsByEntry.get(e.id) ?? [])
  const dur = session.started_at ? (Date.now() - Date.parse(session.started_at)) / 1000 : null
  const before =
    routineDays(
      db.logs.filter((l) => l.entry.session_id !== sessionId),
      db.items.filter((i) => db.exercise.get(i.exercise_id)?.active),
      db.credits,
      db.settings.routines_from,
    ).get(session.date) ?? new Set()
  const after =
    routineDays(
      db.logs,
      db.items.filter((i) => db.exercise.get(i.exercise_id)?.active),
      db.credits,
      db.settings.routines_from,
    ).get(session.date) ?? new Set()
  const finished = [...after]
    .filter((r) => !before.has(r))
    .map((r) => db.routines.find((x) => x.id === r)?.name)
    .filter(Boolean)

  return (
    <div className="page">
      <button className="link-btn" onClick={onBack}>
        ‹ 回到訓練
      </button>
      <Scene pose="收操" className="summary-scene" />
      <div className="card">
        <h2>訓練摘要</h2>
        <div className="stats three">
          <div className="stat">
            <div className="big">{fmtDuration(dur === null ? null : Math.round(dur / 60) * 60)}</div>
            <span className="muted small">時長</span>
          </div>
          <div className="stat">
            <div className="big">{entries.filter((e) => db.setsByEntry.get(e.id)?.some((s) => s.kind === 'working')).length}</div>
            <span className="muted small">動作</span>
          </div>
          <div className="stat">
            <div className="big">
              {db.logs.filter((l) => l.entry.session_id === sessionId).reduce((n, l) => n + completedIndices(l).size, 0)}
            </div>
            <span className="muted small">正式組</span>
          </div>
        </div>
        {finished.length > 0 && <p className="hint ok">本日新計入 {finished.join('、')} · 每個必做動作至少一組</p>}
        {sets.length === 0 && <p className="muted small">還沒有記錄任何一組。</p>}
      </div>
      {entries.map((e) => {
        const ex = db.exercise.get(e.exercise_id)
        if (!ex || ex.measure === 'cardio') return null
        const logs = db.logsByExercise.get(ex.id) ?? []
        const currentLog = logs.findLast((l) => l.sets.some((s) => s.kind === 'working'))?.entry.id === e.id
        const v = currentLog ? evaluate(ex, logs, opt) : { kind: 'maintain' as const }
        const mine = logs.find((l) => l.entry.id === e.id)
        const target = newWeightSets(ex, { bridge_set: e.plan?.bridge_set ?? opt.bridge_set })
        const tried = mine ? completedIndices({ sets: mine.sets.filter((s) => s.kg === ex.next_weight) }).size : 0
        if (!(db.setsByEntry.get(e.id) ?? []).length)
          return (
            <div key={e.id} className="card">
              <div className="row between">
                <b className="muted">{ex.name}</b>
                <span className="muted small">這次沒有做，結束時從紀錄移除</span>
              </div>
            </div>
          )
        return (
          <div key={e.id} className="card">
            <div className="row between">
              <b>{ex.name}</b>
              {mine && <SetProgress ex={ex} entry={e} sets={mine.sets} bridge={opt.bridge_set} />}
            </div>
            {v.kind === 'achieved' && (
              <>
                <p className="hint ok">已達標：{fmtPlan(planOf(ex), ex)}。要調整下一次的重量或範圍嗎？不調整就維持。</p>
                {open === ex.id ? (
                  <PlanEditor ex={ex} entryId={e.id} onDone={() => setOpen(null)} />
                ) : (
                  <button className="ghost" onClick={() => setOpen(ex.id)}>
                    填下一步
                  </button>
                )}
              </>
            )}
            {v.kind === 'adapted' && (
              <p className="hint ok">
                新重量完成 {Math.min(tried, target)}/{target} 組，全部預定組已達下限。結束後改為全部使用{' '}
                {fmtKg(v.plan.weight, ex.bw_factor)}。
              </p>
            )}
            {v.kind === 'revert' && (
              <div className="hint warn row between">
                <span>兩次完整嘗試都有新重量組低於下限，建議退回 {fmtKg(v.plan.weight, ex.bw_factor)}</span>
                <button className="link-btn" onClick={() => applyVerdict(store, db, ex, 'revert', v.plan, e.id, session.date)}>
                  退回
                </button>
              </div>
            )}
            {v.kind === 'maintain' && <p className="small muted">{currentLog ? progressNote(ex, logs, opt) : '未參與最新計畫判斷'}</p>}
          </div>
        )
      })}
      <button className="primary" onClick={onDone}>
        完成訓練
      </button>
    </div>
  )
}

function RestClock({ until, onClose }: { until: number; onClose: () => void }) {
  const [now, setNow] = useState(Date.now)
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  useEffect(() => {
    if (now >= until) return
    const id = window.setTimeout(() => setNow(Date.now()), Math.min(1000, until - now))
    return () => clearTimeout(id)
  }, [now, until])
  return (
    <div className="rest-clock row between">
      <b role="timer">{seconds ? '休息 ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : '休息時間到'}</b>
      <button className="ghost small-btn" onClick={onClose}>
        回到動作
      </button>
    </div>
  )
}

function centerPickedSlot(row: HTMLDivElement | null) {
  if (!row) return
  const slot = row.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (slot) row.scrollLeft = slot.offsetLeft - (row.clientWidth - slot.offsetWidth) / 2
}
