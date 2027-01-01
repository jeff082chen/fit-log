import { useMemo, useState } from 'react'
import { markGap, saveMeal } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { copyDraft, draftIssues, foodName, parseDraft, photoPrompt, prepareMeal, recentFoods, scaleDraft, type Draft } from '../domain/foodDraft'
import { MEALS, type Meal } from '../domain/nutrition'
import { fmtDate, Sheet, toast } from '../ui/kit'

type Mode = 'recent' | 'ai' | 'gap'
type Selection = { base: Draft; ratio: string }
const selection = (base: Draft) => ({ base, ratio: '1' })

export default function MealTools({ date: selectedDate, onAdd }: { date: string; onAdd: () => void }) {
  const db = useDB(),
    store = useStore()
  // 跨午夜時，已開啟的草稿仍屬於開啟時的日期。
  const [date, setDate] = useState(selectedDate)
  const [mode, setMode] = useState<Mode | null>(null)
  const [rows, setRows] = useState<Selection[]>([])
  const [query, setQuery] = useState('')
  const [raw, setRaw] = useState('')
  const [error, setError] = useState('')
  const [meal, setMeal] = useState<Meal | null>(null)
  const [time, setTime] = useState('')
  const [accept, setAccept] = useState(false)
  const [show, setShow] = useState(false)
  const recent = useMemo(() => recentFoods(db.foods), [db.foods])
  const choices = recent.filter((f) => foodName(f.item).includes(foodName(query))).slice(0, 10)
  const start = (m: Mode) => {
    setDate(selectedDate)
    setMode(m)
    setRows([])
    setRaw('')
    setError('')
    setQuery('')
    setMeal(null)
    setTime('')
    setAccept(false)
    setShow(false)
  }
  const exists = db.gaps.some((g) => g.date === date && g.meal === meal)
  const valid = rows.length > 0 && rows.every((x) => Number(x.ratio) > 0 && Number(x.ratio) <= 100)
  const items = rows.map((x) => scaleDraft(x.base, Number(x.ratio) > 0 && Number(x.ratio) <= 100 ? Number(x.ratio) : 1))
  const warnings = items.map((x, i) => {
    const issues = draftIssues(x)
    if (
      db.foods.some((f) => f.date === date && foodName(f.item) === foodName(x.item)) ||
      items.some((y, j) => j < i && foodName(x.item) === foodName(y.item))
    )
      issues.push('同日或本餐已有同名品項')
    return issues
  })
  const needsReview = warnings.some((w) => w.length)
  const commit = () => {
    if (!valid || (needsReview && !accept)) return
    saveMeal(store, prepareMeal(items, date, meal, time || null))
    toast('已在本機新增 ' + rows.length + ' 項' + (exists ? '，補齊後請解除缺餐標記' : ''))
    setMode(null)
  }
  const dropdown = (
    <label>
      餐別
      <select
        value={meal ?? ''}
        onChange={(e) => {
          setMeal((e.target.value || null) as Meal | null)
          setAccept(false)
        }}
      >
        <option value="">未指定</option>
        {MEALS.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
    </label>
  )
  return (
    <>
      <div className="food-actions">
        <button className="primary" onClick={onAdd}>
          ＋ 新增一項
        </button>
        <button className="ghost" onClick={() => start('recent')} disabled={!recent.length}>
          最近吃過
        </button>
        <button className="ghost" onClick={() => start('ai')}>
          手動匯入
        </button>
        <button className="ghost" onClick={() => start('gap')}>
          標記漏記
        </button>
      </div>
      {mode && (
        <Sheet onClose={() => setMode(null)} title={fmtDate(date) + ' · ' + { ai: '手動匯入', recent: '最近吃過', gap: '標記漏記' }[mode]}>
          {mode === 'gap' ? (
            <>
              <p className="small muted">有吃但沒記到才標記。這一天將排除於平均與趨勢。</p>
              {dropdown}
              <button
                className="primary"
                disabled={exists}
                onClick={() => {
                  markGap(store, date, meal)
                  setMode(null)
                }}
              >
                {exists ? '已標記' : '確認標記'}
              </button>
            </>
          ) : (
            <>
              {mode === 'ai' && (
                <>
                  <p className="small">飲食助理無法使用時，複製指示，連同一餐的照片或文字交給其他 AI。它只需回傳 JSON，不需要登入 Fit Log。</p>
                  <button
                    className="ghost"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(photoPrompt(date))
                        toast('已複製辨識指示')
                      } catch {
                        setShow(true)
                      }
                    }}
                  >
                    複製辨識指示
                  </button>
                  <details open={show} onToggle={(e) => setShow(e.currentTarget.open)}>
                    <summary>查看或手動複製</summary>
                    <textarea readOnly value={photoPrompt(date)} onFocus={(e) => e.target.select()} />
                  </details>
                  <p className="small">貼回 JSON，預覽並確認後才會新增。若先前送出後斷線，請先同步核對，避免重複。已記錄的餐點請直接修改。</p>
                  <textarea
                    aria-label="AI 辨識結果"
                    placeholder="貼上其他 AI 回傳的 JSON 陣列"
                    rows={3}
                    value={raw}
                    onChange={(e) => {
                      setRaw(e.target.value)
                      setError('')
                      setRows([])
                      setAccept(false)
                    }}
                  />
                  <button
                    className="ghost"
                    disabled={!raw.trim()}
                    onClick={() => {
                      try {
                        setRows(parseDraft(raw).map(selection))
                        setAccept(false)
                        setError('')
                      } catch (e) {
                        setError((e as Error).message)
                      }
                    }}
                  >
                    預覽品項
                  </button>
                  {error && (
                    <p className="error small" role="alert">
                      {error}
                    </p>
                  )}
                </>
              )}
              {mode === 'recent' && (
                <>
                  <input
                    placeholder="搜尋曾經吃過的食物"
                    aria-label="搜尋曾經吃過的食物"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <div className="recents">
                    {choices.map((f) => (
                      <button
                        key={f.id}
                        onClick={() => {
                          setRows([...rows, selection(copyDraft(f))])
                          setAccept(false)
                        }}
                      >
                        <span>
                          {f.item}
                          <small>
                            {f.amount} · {f.kcal} kcal
                          </small>
                        </span>
                        ＋
                      </button>
                    ))}
                    {!choices.length && <p>找不到符合的紀錄</p>}
                  </div>
                </>
              )}
              {rows.length > 0 && (
                <>
                  <div className="grid2">
                    {dropdown}
                    <label>
                      時間（可留空）
                      <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                    </label>
                  </div>
                  {items.map((x, i) => (
                    <div key={i} className="preview-item">
                      <div className="row between">
                        <b>{x.item}</b>
                        <button
                          className="link-btn"
                          onClick={() => {
                            setRows(rows.filter((_, j) => j !== i))
                            setAccept(false)
                          }}
                        >
                          移除
                        </button>
                      </div>
                      <div className="small">
                        {x.amount} · {x.kcal} kcal · {x.source}
                        {x.extra.portion_confidence && ' · 份量把握度' + x.extra.portion_confidence}
                      </div>
                      <div className="small muted">
                        蛋白 {x.protein_g ?? '—'} g · 脂肪 {x.fat_g ?? '—'} g · 碳水 {x.carbs_g ?? '—'} g
                      </div>
                      <details>
                        <summary>其他營養素</summary>
                        <div className="small">
                          飽和脂肪 {x.sat_fat_g ?? '—'} g · 糖 {x.sugar_g ?? '—'} g · 纖維 {x.fiber_g ?? '—'} g · 鈉 {x.sodium_mg ?? '—'} mg
                        </div>
                      </details>
                      {x.note && <p className="small muted">{x.note}</p>}
                      <label className="row between">
                        份量倍數
                        <input
                          inputMode="decimal"
                          value={rows[i].ratio}
                          onChange={(e) => {
                            setRows(rows.map((r, j) => (j === i ? { ...r, ratio: e.target.value.replace(',', '.') } : r)))
                            setAccept(false)
                          }}
                        />
                      </label>
                      {warnings[i].length > 0 && <p className="small warn">{warnings[i].join('、')}</p>}
                    </div>
                  ))}
                  {exists && <p className="small warn">保留本餐的漏記標記，補齊後可手動解除。</p>}
                  {needsReview && (
                    <label className="check">
                      <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
                      已核對以上提示，仍要加入
                    </label>
                  )}
                  <button className="primary" disabled={!valid || (needsReview && !accept)} onClick={commit}>
                    {valid
                      ? '確認加入 ' + items.length + ' 項 · ' + Math.round(items.reduce((n, x) => n + x.kcal, 0)) + ' kcal'
                      : '份量倍數須大於 0 且不超過 100'}
                  </button>
                </>
              )}
            </>
          )}
        </Sheet>
      )}
    </>
  )
}
