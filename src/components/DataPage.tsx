import { Fragment, useEffect, useState } from 'react'
import type { PageProps } from '../App'
import { importDataset, listImportBatches, renameEntity, saveSettings, supabase, total, undoImport, type ImportBatch, type ImportSummary } from '../db'
import { assignCyclesV, fmtTargetShort, nextVersions, renameExerciseInSettings, renameItemInSettings, sameTargets, todayStr, validateName, versionsOf } from '../logic'
import type { ImportResult } from '../io'

// xlsx 套件較大，只在匯入／匯出時才載入
const io = () => import('../io')
import { CATEGORIES, NUTRITION_GOALS, type Category, type ExerciseTarget, type FoodLog, type Settings } from '../types'

export default function DataPage({ data, run, email }: PageProps & { email: string }) {
  return (
    <div className="page">
      <ExportCard data={data} />
      <ImportCard data={data} run={run} />
      <SettingsCard key={JSON.stringify(data.settings)} settings={data.settings} data={data} run={run} />
      <section className="card">
        <h2>帳號</h2>
        <p className="muted small">{email}</p>
        <button className="ghost full" onClick={() => supabase.auth.signOut()}>
          登出
        </button>
      </section>
    </div>
  )
}

function ExportCard({ data }: Pick<PageProps, 'data'>) {
  const [busy, setBusy] = useState(false)
  const n = data.workouts.length + data.logs.length + data.body.length + data.foods.length
  return (
    <section className="card">
      <h2>匯出</h2>
      <p className="muted small">
        訓練 {data.workouts.length}・每日 {data.logs.length}・身體 {data.body.length}・飲食 {data.foods.length}{data.gaps.length ? `・未紀錄餐次 ${data.gaps.length}` : ""} 筆。Excel 適合給 AI 分析或自己看，JSON 適合完整備份。
      </p>
      <div className="row gap">
        <button
          className="primary grow"
          disabled={busy || !n}
          onClick={async () => {
            setBusy(true)
            try {
              ;(await io()).exportXlsx(data)
            } catch (e) {
              alert(`匯出失敗：${(e as Error).message}`)
            } finally {
              setBusy(false)
            }
          }}
        >
          匯出 Excel
        </button>
        <button
          className="ghost grow"
          disabled={!n}
          onClick={async () => {
            try {
              ;(await io()).exportJson(data)
            } catch (e) {
              alert(`匯出失敗：${(e as Error).message}`)
            }
          }}
        >
          JSON 備份
        </button>
      </div>
    </section>
  )
}

function ImportCard({ data, run }: Pick<PageProps, 'data' | 'run'>) {
  const [res, setRes] = useState<ImportResult | null>(null)
  const [fileName, setFileName] = useState('')
  const [replace, setReplace] = useState(false)
  const [withSettings, setWithSettings] = useState(true)
  const [skipDup, setSkipDup] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const [batches, setBatches] = useState<ImportBatch[]>([])
  const [batchKey, setBatchKey] = useState(0)

  useEffect(() => {
    listImportBatches().then(setBatches, () => setBatches([]))
  }, [batchKey])

  const onFile = async (f: File | undefined) => {
    setRes(null)
    setErr(null)
    setReplace(false) // 每次選檔都從較安全的「追加」開始
    if (!f) return
    setFileName(f.name)
    try {
      const m = await io()
      setRes(f.name.toLowerCase().endsWith('.json') ? m.parseJson(await f.text()) : m.parseXlsx(await f.arrayBuffer()))
    } catch (e) {
      setErr(`無法讀取：${(e as Error).message}`)
    }
  }

  const doImport = async () => {
    if (!res) return
    const hasFood = res.data.food_logs !== undefined
    const hasGap = res.data.food_gaps !== undefined
    const kept = [!hasFood && '飲食紀錄', !hasGap && '未紀錄餐次'].filter(Boolean).join('、')
    const replaced = ['訓練', '每日紀錄', '身體組成', hasFood && '飲食', hasGap && '未紀錄餐次'].filter(Boolean).join('、')
    if (replace && !confirm(`雲端上現有的${replaced}資料會被檔案內容取代${kept ? `（檔案沒有${kept}，現有的會保留）` : ''}。確定嗎？`)) return
    let settings: Settings | null = null
    if (withSettings && res.settingsFound) {
      const patch = { ...res.settingsPatch }
      // 舊版 Excel 只有目標、沒有版本：取代模式＝以檔案為準從頭適用；追加模式＝從下一輪起適用，不改寫既有輪次
      if (patch.cycle_targets && !patch.cycle_versions)
        patch.cycle_versions = replace ? [] : nextVersions(data.settings, data.logs, patch.cycle_targets, 'next')
      // 每日飲食目標不在匯出檔中，匯入一律保留現有值
      settings = { ...data.settings, ...patch, nutrition_targets: data.settings.nutrition_targets }
    }
    let summary: ImportSummary | null = null
    // 整個匯入在資料庫的單一交易內完成：任何一步失敗，資料完全不變，可以放心重試
    const ok = await run(
      async () => {
        summary = await importDataset(res.data, replace ? 'replace' : 'append', !replace && skipDup, settings, fileName)
      },
      () => {
        const s_ = summary!
        const ins = total(s_.inserted)
        const skp = total(s_.skipped)
        return `匯入完成：新增 ${ins} 筆${skp ? `，略過 ${skp} 筆重複` : ''}`
      },
    )
    if (ok) setRes(null)
    // 重新建立選檔欄位，讓同一個檔案可以再選一次（失敗時預覽保留，可直接重試）
    setInputKey((k) => k + 1)
    setBatchKey((k) => k + 1)
  }

  const undo = (b: ImportBatch) => {
    const n = total(b.counts.inserted)
    if (!confirm(`復原這次匯入？會刪除這次匯入新增的 ${n} 筆紀錄（包含匯入後被修改過的）。`)) return
    run(() => undoImport(b.id), '已復原這次匯入').then(() => setBatchKey((k) => k + 1))
  }

  const dup = res && !replace ? countDup(res, data) : 0
  const last = batches[0]

  return (
    <section className="card">
      <h2>匯入</h2>
      <p className="muted small">支援這個網頁匯出的 Excel／JSON，以及舊版 Excel 紀錄表。整個匯入一次完成，中途失敗不會留下部分資料。</p>
      <input key={inputKey} type="file" accept=".xlsx,.json" onChange={(e) => onFile(e.target.files?.[0])} />
      {err && <p className="error">{err}</p>}
      {res && (
        <div className="import-preview">
          <p>
            <b>{fileName}</b>：訓練 {res.data.workouts.length}・每日 {res.data.daily_logs.length}・身體 {res.data.body_metrics.length}
            {res.data.food_logs ? `・飲食 ${res.data.food_logs.length}` : ''}
            {res.data.food_gaps ? `・未紀錄餐次 ${res.data.food_gaps.length}` : ''} 筆
            {res.skippedRef > 0 && <span className="muted">（略過 {res.skippedRef} 筆參考值）</span>}
          </p>
          <label className="check">
            <input type="radio" checked={!replace} onChange={() => setReplace(false)} /> 加到現有資料後面
          </label>
          {!replace && (
            <label className="check sub">
              <input type="checkbox" checked={skipDup} onChange={(e) => setSkipDup(e.target.checked)} /> 略過和現有資料完全相同的紀錄
              {dup > 0 && <span className={skipDup ? 'muted' : 'bad'}>（{skipDup ? `約 ${dup} 筆會被略過` : `⚠ 約 ${dup} 筆會重複`}）</span>}
            </label>
          )}
          <label className="check">
            <input type="radio" checked={replace} onChange={() => setReplace(true)} /> 清空雲端資料後匯入（還原備份用）
          </label>
          {replace && !res.data.food_logs && <p className="muted small">這個檔案沒有飲食資料：現有飲食紀錄會保留。</p>}
          {replace && res.data.food_logs && !res.data.food_gaps && <p className="muted small">這個檔案沒有未紀錄餐次的資料：現有的會保留。</p>}
          {res.settingsFound && (
            <label className="check">
              <input type="checkbox" checked={withSettings} onChange={(e) => setWithSettings(e.target.checked)} /> 一併匯入設定（身高、出生日期、Cycle 目標、動作清單）
            </label>
          )}
          <button className={replace ? 'danger full' : 'primary full'} onClick={doImport}>
            {replace ? '清空並匯入' : '匯入'}
          </button>
        </div>
      )}
      {last && (
        <div className="last-import">
          <div className="small">
            上次匯入：{new Date(last.created_at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            {last.file_name && `・${last.file_name}`}・{last.mode === 'replace' ? '取代' : '追加'}
            {last.counts.inserted && `・新增 ${total(last.counts.inserted)} 筆`}
          </div>
          {last.undone_at ? (
            <span className="muted small">已復原</span>
          ) : last.mode === 'append' ? (
            <button className="ghost small-btn" onClick={() => undo(last)}>復原這次匯入</button>
          ) : (
            <span className="muted small">取代匯入無法復原</span>
          )}
        </div>
      )}
    </section>
  )
}

/** 飲食重複比對鍵（與資料庫相同：所有內容欄位） */
const FOOD_KEYS = ['date', 'time', 'meal', 'item', 'amount', 'kcal', 'protein_g', 'fat_g', 'sat_fat_g', 'carbs_g', 'sugar_g', 'fiber_g', 'sodium_mg', 'extra', 'source', 'note'] as const
function foodKey(f: Omit<FoodLog, 'id'>): string {
  const canon = (v: unknown): string =>
    v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v ?? null)
  return FOOD_KEYS.map((k) => canon(f[k])).join('|')
}

/** 預估會被略過的筆數（與資料庫相同的比對方式：同內容的筆數取兩邊較少者） */
function countDup(res: ImportResult, data: PageProps['data']): number {
  const canon = (v: unknown): string =>
    Array.isArray(v) ? `[${v.map(canon).join(',')}]`
      : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`
        : JSON.stringify(v ?? null)
  const multi = <T,>(a: T[], b: T[], key: (x: T) => string) => {
    const m = new Map<string, number>()
    for (const x of a) m.set(key(x), (m.get(key(x)) ?? 0) + 1)
    let n = 0
    for (const x of b) {
      const c = m.get(key(x)) ?? 0
      if (c > 0) { n++; m.set(key(x), c - 1) }
    }
    return n
  }
  return (
    multi(data.workouts as { date: string; exercise: string; side: string; sets: unknown }[], res.data.workouts, (w) => `${w.date}|${w.exercise}|${w.side}|${canon(w.sets)}`) +
    multi(data.logs as { date: string; item: string }[], res.data.daily_logs, (l) => `${l.date}|${l.item}`) +
    multi(data.body as { date: string; weight: number | null; body_fat_pct: number | null; smm: number | null }[], res.data.body_metrics, (b) => `${b.date}|${b.weight}|${b.body_fat_pct}|${b.smm}`) +
    multi(data.foods as Omit<FoodLog, 'id'>[], res.data.food_logs ?? [], foodKey) +
    gapDup()
  )
  /** 未紀錄餐次：同一天同一餐只有一筆，已存在或檔案內重複的都會略過 */
  function gapDup(): number {
    const seen = new Set(data.gaps.map((g) => `${g.date}|${g.meal ?? ''}`))
    let n = 0
    for (const g of res.data.food_gaps ?? []) {
      const k = `${g.date}|${g.meal ?? ''}`
      if (seen.has(k)) n++
      else seen.add(k)
    }
    return n
  }
}

function SettingsCard({ settings, data, run }: { settings: Settings; data: PageProps['data']; run: PageProps['run'] }) {
  const [s, setS] = useState<Settings>(settings)
  const [newEx, setNewEx] = useState<Record<string, string>>({})
  const [newItem, setNewItem] = useState('')
  const [openTarget, setOpenTarget] = useState<string | null>(null)
  const [scope, setScope] = useState<'next' | 'current'>('next')
  const cyc = assignCyclesV(data.logs, versionsOf(settings))
  const curCycle = cyc.rows.length ? cyc.rows[cyc.rows.length - 1].cycle : 1
  const cleanTargets = s.cycle_targets.map((t) => ({ ...t, target: Math.max(0, Math.round(t.target)) }))
  const targetsChanged = !sameTargets(cleanTargets, settings.cycle_targets)
  const curUsesOld = cyc.rows.length > 0 && !sameTargets(cyc.targetsOf(curCycle), settings.cycle_targets)
  const EMPTY_T: ExerciseTarget = { weight: null, sets: null, reps: null, since: null, cancelled: null }
  const setTarget = (name: string, patch: Partial<ExerciseTarget> | null) => {
    const targets = { ...s.targets }
    if (patch === null) delete targets[name]
    else targets[name] = { ...(targets[name] ?? EMPTY_T), ...patch }
    setS({ ...s, targets })
  }
  const dirty = JSON.stringify(s) !== JSON.stringify(settings)

  const save = () => {
    if (!(s.height_cm >= 100 && s.height_cm <= 250)) return alert('身高請填 100～250 cm')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.birth_date)) return alert('請填出生日期')
    const all = new Set(Object.values(s.exercises).flat())
    const targets: Settings['targets'] = {}
    for (const [name, t] of Object.entries(s.targets)) {
      if (!all.has(name) || (t.weight === null && !t.sets && !t.reps)) continue
      const old = settings.targets[name]
      // 手動改了目前重量：從今天起算（之前的紀錄不再用來判斷轉換）
      const changed = old && old.weight !== null && t.weight !== old.weight
      targets[name] = changed ? { ...t, since: todayStr(), cancelled: null } : t
    }
    run(
      () =>
        saveSettings({
          ...s,
          cycle_targets: cleanTargets,
          // Cycle 目標有變時新增一個版本（快照），已開始的輪次不受影響
          cycle_versions: targetsChanged ? nextVersions(settings, data.logs, cleanTargets, scope) : s.cycle_versions,
          unilateral: s.unilateral.filter((x) => all.has(x)),
          bodyweight: s.bodyweight.filter((x) => all.has(x)),
          targets,
          nutrition_targets: Object.fromEntries(
            Object.entries(s.nutrition_targets).filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => [k, Math.round((v as number) * 10) / 10]),
          ),
        }),
      '設定已儲存',
    )
  }

  const blockIfDirty = () => {
    if (!dirty) return false
    alert('改名會直接更新雲端資料。請先按「儲存設定」或「還原」處理目前未儲存的變更，再改名。')
    return true
  }

  // ---- 動作 ----
  const renameExercise = (cat: Category, from: string) => {
    if (blockIfDirty()) return
    const to = prompt(`把「${from}」改名為：`, from)?.trim()
    if (to === undefined || to === from) return
    const err = validateName(to)
    if (err) return alert(err)
    const otherCat = CATEGORIES.find((c) => c !== cat && settings.exercises[c].includes(to)) ??
      data.workouts.find((w) => w.exercise === to && w.category !== cat)?.category
    if (otherCat) return alert(`「${to}」屬於「${otherCat}」類別，不能和「${cat}」類別的動作合併。`)
    const n = data.workouts.filter((w) => w.exercise === from).length
    const m = data.workouts.filter((w) => w.exercise === to).length
    const merging = m > 0 || settings.exercises[cat].includes(to)
    const msg = merging
      ? `「${to}」已經存在，會把「${from}」的 ${n} 筆紀錄合併進「${to}」（目前 ${m} 筆）。合併後無法自動拆回。確定嗎？`
      : `把「${from}」改名為「${to}」，會一併更新 ${n} 筆訓練紀錄。確定嗎？`
    if (!confirm(msg)) return
    run(async () => {
      await renameEntity('exercise', from, to, renameExerciseInSettings(settings, from, to))
    }, merging ? '已合併' : '已改名')
  }
  const setList = (cat: Category, list: string[]) => setS({ ...s, exercises: { ...s.exercises, [cat]: list } })
  const move = <T,>(list: T[], i: number, d: number): T[] => {
    const j = i + d
    if (j < 0 || j >= list.length) return list
    const out = [...list]
    ;[out[i], out[j]] = [out[j], out[i]]
    return out
  }
  const addExercise = (cat: Category) => {
    const name = (newEx[cat] ?? '').trim()
    const err = validateName(name)
    if (err) return alert(err)
    const where = CATEGORIES.find((c) => s.exercises[c].includes(name))
    if (where) return alert(`「${name}」已經在「${where}」類別裡了`)
    setList(cat, [...s.exercises[cat], name])
    setNewEx({ ...newEx, [cat]: '' })
  }
  const toggle = (key: 'unilateral' | 'bodyweight', name: string) =>
    setS({ ...s, [key]: s[key].includes(name) ? s[key].filter((x) => x !== name) : [...s[key], name] })

  // ---- Cycle 項目 ----
  const renameItem = (from: string) => {
    if (blockIfDirty()) return
    const to = prompt(`把 Cycle 項目「${from}」改名為：`, from)?.trim()
    if (to === undefined || to === from) return
    const err = validateName(to)
    if (err) return alert(err)
    const n = data.logs.filter((l) => l.item === from).length
    const m = data.logs.filter((l) => l.item === to).length
    const merging = m > 0 || settings.cycle_targets.some((t) => t.item === to)
    const msg = merging
      ? `「${to}」已經存在，會把「${from}」的 ${n} 筆每日紀錄合併進「${to}」，目標次數沿用「${to}」的設定。確定嗎？`
      : `把「${from}」改名為「${to}」，會一併更新 ${n} 筆每日紀錄。確定嗎？`
    if (!confirm(msg)) return
    run(async () => {
      await renameEntity('item', from, to, renameItemInSettings(settings, from, to))
    }, merging ? '已合併' : '已改名')
  }
  const setT = (i: number, patch: Partial<Settings['cycle_targets'][number]>) =>
    setS({ ...s, cycle_targets: s.cycle_targets.map((t, j) => (j === i ? { ...t, ...patch } : t)) })
  const addItem = () => {
    const name = newItem.trim()
    const err = validateName(name)
    if (err) return alert(err)
    if (s.cycle_targets.some((t) => t.item === name)) return alert(`「${name}」已經存在`)
    setS({ ...s, cycle_targets: [...s.cycle_targets, { item: name, target: 1 }] })
    setNewItem('')
  }
  const items = s.cycle_targets.map((t) => t.item)

  return (
    <section className="card">
      <h2>設定</h2>
      <div className="grid2">
        <label>
          身高 cm
          <input inputMode="decimal" value={s.height_cm} onChange={(e) => setS({ ...s, height_cm: Number(e.target.value) || 0 })} />
        </label>
        <label>
          出生日期
          <input type="date" value={s.birth_date} onChange={(e) => setS({ ...s, birth_date: e.target.value })} />
        </label>
      </div>

      <h3>每日飲食目標</h3>
      <p className="muted small">只用於飲食頁顯示當天進度，不會匯出。空白＝不設目標。熱量、脂肪、碳水以 ±10% 內為達成；蛋白質、膳食纖維為「至少」；糖、飽和脂肪、鈉為「上限」。</p>
      <div className="goal-grid">
        {NUTRITION_GOALS.map((g) => (
          <label key={g.key}>
            <span>
              {g.label}
              <span className="muted small">{g.kind === 'min' ? ' 至少' : g.kind === 'max' ? ' 上限' : ''}</span>
            </span>
            <span className="row gap">
              <input
                className="num"
                inputMode="numeric"
                aria-label={`${g.label}目標`}
                value={s.nutrition_targets[g.key] ?? ''}
                onChange={(e) => {
                  const v = e.target.value.trim()
                  const n = Number(v)
                  const nt = { ...s.nutrition_targets }
                  if (v === '') delete nt[g.key]
                  else if (Number.isFinite(n) && n >= 0) nt[g.key] = n
                  else return
                  setS({ ...s, nutrition_targets: nt })
                }}
              />
              <span className="muted small">{g.unit}</span>
            </span>
          </label>
        ))}
      </div>

      <h3>Cycle 項目與目標次數</h3>
      <ul className="edlist">
        {s.cycle_targets.map((t, i) => (
          <li key={t.item}>
            <span className="name">{t.item}</span>
            <input className="num" inputMode="numeric" value={t.target} onChange={(e) => setT(i, { target: Number(e.target.value) || 0 })} />
            <span className="muted small">次</span>
            <button className="ic" title="改名" onClick={() => renameItem(t.item)}>✎</button>
            <button className="ic" title="上移" onClick={() => setS({ ...s, cycle_targets: move(s.cycle_targets, i, -1) })}>↑</button>
            <button className="ic" title="下移" onClick={() => setS({ ...s, cycle_targets: move(s.cycle_targets, i, 1) })}>↓</button>
            <button className="ic" title="移除" onClick={() => setS({ ...s, cycle_targets: s.cycle_targets.filter((_, j) => j !== i) })}>×</button>
          </li>
        ))}
      </ul>
      <div className="row gap">
        <input placeholder="新增項目" value={newItem} onChange={(e) => setNewItem(e.target.value)} />
        <button className="ghost" onClick={addItem}>新增</button>
      </div>

      {targetsChanged && cyc.rows.length > 0 && (
        <div className="scope-box">
          <div className="small">修改後的 Cycle 目標要從哪一輪開始套用？</div>
          <label className="check">
            <input type="radio" checked={scope === 'next'} onChange={() => setScope('next')} /> 從下一輪起（第 {curCycle} 輪維持原目標）
          </label>
          <label className="check">
            <input type="radio" checked={scope === 'current'} onChange={() => setScope('current')} /> 從目前這一輪（第 {curCycle} 輪）起
          </label>
          <div className="muted small">更早的輪次一律維持當時的目標，不會被改寫。</div>
        </div>
      )}
      {!targetsChanged && curUsesOld && (
        <p className="muted small">目前第 {curCycle} 輪仍使用修改前的目標，上面的目標從下一輪起生效。</p>
      )}

      <h3>訓練存檔時自動記錄的項目</h3>
      <div className="maprow">
        {CATEGORIES.map((c) => (
          <label key={c}>
            {c}
            <select value={s.category_items[c] ?? ''} onChange={(e) => setS({ ...s, category_items: { ...s.category_items, [c]: e.target.value } })}>
              <option value="">（不記錄）</option>
              {[...new Set([...items, s.category_items[c]].filter(Boolean))].map((it) => (
                <option key={it} value={it}>{it}</option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <h3>動作清單</h3>
      <p className="muted small">「單邊」＝左右分開記錄；「自重」＝可記輔助／加重，1RM 含體重（引體類一律是自重）。</p>
      {CATEGORIES.map((c) => (
        <div key={c} className="excat">
          <div className="muted small catname">{c}</div>
          <ul className="edlist">
            {s.exercises[c].map((name, i) => (
              <Fragment key={name}>
              <li>
                <div className="name">
                  {name}
                  <button className="target-chip" onClick={() => setOpenTarget(openTarget === name ? null : name)}>
                    🎯 {s.targets[name] ? fmtTargetShort(s.targets[name], c === '引體' || s.bodyweight.includes(name)) : '設定目標'}
                  </button>
                </div>
                <button className={`flag ${s.unilateral.includes(name) ? 'on' : ''}`} onClick={() => toggle('unilateral', name)}>單邊</button>
                {c === '引體' ? (
                  <span className="flag on locked">自重</span>
                ) : (
                  <button className={`flag ${s.bodyweight.includes(name) ? 'on' : ''}`} onClick={() => toggle('bodyweight', name)}>自重</button>
                )}
                <button className="ic" title="改名" onClick={() => renameExercise(c, name)}>✎</button>
                <button className="ic" title="上移" onClick={() => setList(c, move(s.exercises[c], i, -1))}>↑</button>
                <button className="ic" title="下移" onClick={() => setList(c, move(s.exercises[c], i, 1))}>↓</button>
                <button className="ic" title="從清單移除（紀錄保留）" onClick={() => setList(c, s.exercises[c].filter((x) => x !== name))}>×</button>
              </li>
              {openTarget === name && (
                <li className="target-edit">
                  <TargetEditor
                    t={s.targets[name]}
                    isBW={c === '引體' || s.bodyweight.includes(name)}
                    onChange={(patch) => setTarget(name, patch)}
                    onClear={() => {
                      setTarget(name, null)
                      setOpenTarget(null)
                    }}
                  />
                </li>
              )}
              </Fragment>
            ))}
          </ul>
          <div className="row gap">
            <input placeholder={`新增${c}動作`} value={newEx[c] ?? ''} onChange={(e) => setNewEx({ ...newEx, [c]: e.target.value })} />
            <button className="ghost" onClick={() => addExercise(c)}>新增</button>
          </div>
        </div>
      ))}
      <p className="muted small">🎯 目標：目前重量（總重）、目標組數、目標次數。三個都填了，某次每組都用目前重量、都達到目標次數、組數足夠且最後一組沒有力竭，就會進入「轉換中」；之後最後一組加重成功，就會提升目前重量。</p>
      <p className="muted small">✎ 改名會同步更新所有歷史紀錄，改成已存在的名稱＝合併。× 只是從清單移除，歷史紀錄會保留，加回同名動作就會接上。</p>

      <div className="row gap sticky-save">
        {dirty && <button className="ghost" onClick={() => setS(settings)}>還原</button>}
        <button className="primary grow" disabled={!dirty} onClick={save}>
          {dirty ? '儲存設定' : '設定已是最新'}
        </button>
      </div>
    </section>
  )
}

function TargetEditor({ t, isBW, onChange, onClear }: {
  t: ExerciseTarget | undefined
  isBW: boolean
  onChange: (patch: Partial<ExerciseTarget>) => void
  onClear: () => void
}) {
  const [assist, setAssist] = useState(t?.weight != null ? t.weight < 0 : isBW)
  const [w, setW] = useState(t?.weight != null ? String(Math.abs(t.weight)) : '')
  const num = (v: string) => {
    const n = parseFloat(v.replace(',', '.'))
    return Number.isFinite(n) ? n : null
  }
  const setWeight = (v: string, a = assist) => {
    setW(v)
    const n = num(v)
    onChange({ weight: n === null ? null : isBW && a ? -Math.abs(n) : Math.abs(n) })
  }
  return (
    <div className="target-form">
      {isBW && (
        <div className="seg small">
          <button className={assist ? 'on' : ''} onClick={() => { setAssist(true); setWeight(w, true) }}>輔助</button>
          <button className={!assist ? 'on' : ''} onClick={() => { setAssist(false); setWeight(w, false) }}>加重</button>
        </div>
      )}
      <div className="grid3">
        <label>
          {isBW ? (assist ? '輔助 kg' : '加重 kg') : '目前重量 kg'}
          <input inputMode="decimal" value={w} onChange={(e) => setWeight(e.target.value)} />
        </label>
        <label>
          目標組數
          <input inputMode="numeric" value={t?.sets ?? ''} onChange={(e) => onChange({ sets: num(e.target.value) })} />
        </label>
        <label>
          目標次數
          <input inputMode="numeric" value={t?.reps ?? ''} onChange={(e) => onChange({ reps: num(e.target.value) })} />
        </label>
      </div>
      {t?.since && <p className="muted small">目前重量自 {t.since.replaceAll('-', '/')} 起算</p>}
      <button className="link-btn" onClick={onClear}>清除目標</button>
    </div>
  )
}
