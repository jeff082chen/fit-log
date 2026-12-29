import { InBodyImport, localBody } from './InBody'
import { Family } from '../app/audience'
import { Scene } from '../ui/Scenes'
// 身體：新增／修改量測、目前數值與變化、趨勢圖、紀錄列表

import { useContext, useMemo, useState } from 'react'
import { deleteBody, saveBody, today as todayStr } from '../app/actions'
import { useDB, useStore } from '../app/data'
import { analyzeBody, type BodyRow } from '../domain/body'
import { daysBetween } from '../domain/metrics'
import type { BodyMetric } from '../domain/types'
import LineChart from '../ui/LineChart'
import { fmtDate, Seg, Sheet, toast } from '../ui/kit'

const RANGES = [
  { label: '30天', days: 30 },
  { label: '90天', days: 90 },
  { label: '1年', days: 365 },
  { label: '全部', days: Infinity },
]
type Key = 'weight' | 'smm' | 'body_fat_pct' | 'ffmi' | 'fit_score'

export default function Body() {
  const family = useContext(Family)
  const db = useDB()
  const today = todayStr()
  const { height_cm, birth_date } = db.settings
  const rows = useMemo(() => analyzeBody(db.body, height_cm, birth_date), [db.body, height_cm, birth_date])
  const [range, setRange] = useState(1)
  const [editing, setEditing] = useState<BodyMetric | 'new' | null>(null)
  const last = rows[rows.length - 1]
  const inRange = rows.filter((r) => daysBetween(r.date, today) < RANGES[range].days)
  const first = inRange[0]

  const pts = (k: Key) => inRange.filter((r) => r[k] != null).map((r) => ({ x: r.date, y: r[k] as number }))
  const diff = (k: Key) =>
    first && last && first !== last && first[k] != null && last[k] != null ? (last[k] as number) - (first[k] as number) : null

  return (
    <div className="page">
      <Scene pose="量體重" className="paper-cover">
        <div className="paper-note"><small>BODY LOG</small><b>身體量測</b>
          <span>{last ? '上次量測 ' + fmtDate(last.date) : '第一筆量測'}</span></div>
      </Scene>
      <button className="primary full big-btn" onClick={() => setEditing('new')}>＋ 新增量測</button>
      <InBodyImport />

      {last ? (
        <section className="card">
          <div className="row between">
            <h2>目前</h2>
            <span className="muted small">
              {fmtDate(last.date)}{last.age !== null && `・${last.age} 歲`}{height_cm && `・${height_cm} cm`}
            </span>
          </div>
          {last.fit_score != null && <p>FitScore · {last.fit_score}</p>}
          <div className="stats">
            <Stat label="體重" v={last.weight} unit="kg" d={diff('weight')} neutral />
            <Stat label="體脂率" v={last.body_fat_pct} unit="%" d={diff('body_fat_pct')} goodDown />
            <Stat label="骨骼肌" v={last.smm} unit="kg" d={diff('smm')} />
            <Stat label="FFMI" v={last.ffmi} d={diff('ffmi')} sub={last.nffmi !== null ? `校正 ${last.nffmi.toFixed(1)}` : undefined} />
          </div>
          {first && first !== last && <p className="muted small">變化：和 {fmtDate(first.date)} 相比（{RANGES[range].label}內第一筆）</p>}
          {!height_cm && <p className="muted small">在「設定」填入身高後會計算 FFMI。</p>}
        </section>
      ) : (
        <section className="card">
          <p className="muted">還沒有量測紀錄。{family ? '新增第一筆，就能在這裡追蹤變化。' : '體重也會用來計算自重動作的有效負重。'}</p>
        </section>
      )}

      {rows.length > 1 && (
        <section className="card">
          <Seg small value={range} onChange={setRange} options={RANGES.map((r, i) => ({ value: i, label: r.label }))} />
          <h3>體重 ／ 骨骼肌</h3>
          <LineChart
            series={[
              { name: '體重', color: '#2f6fd6', points: pts('weight'), own: true },
              { name: '骨骼肌', color: '#d6455d', points: pts('smm'), own: true },
            ]}
          />
          <h3>體脂率 ／ FFMI</h3>
          <LineChart
            series={[
              { name: '體脂率', color: '#e8892b', points: pts('body_fat_pct'), own: true },
              { name: 'FFMI', color: '#2a9d6f', points: pts('ffmi'), own: true },
            ]}
          />
          {pts('fit_score').length > 1 && <><h3>FitScore</h3>
            <LineChart series={[{ name: 'FitScore', color: '#277c79', points: pts('fit_score') }]} /></>}
        </section>
      )}

      {rows.length > 0 && (
        <section className="card">
          <h2>紀錄</h2>
          <p className="muted small">點一列可修改或刪除。</p>
          <table className="tbl clickable">
            <thead>
              <tr><th>日期</th><th>體重</th><th>體脂</th><th>骨骼肌</th><th>FFMI</th></tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.id} onClick={() => setEditing(r)}>
                  <td>{fmtDate(r.date)}{r.fit_score != null && <><br /><small>FitScore {r.fit_score}</small></>}</td>
                  <td>{r.weight?.toFixed(1) ?? '—'}</td>
                  <td>{r.body_fat_pct?.toFixed(1) ?? '—'}</td>
                  <td>{r.smm?.toFixed(1) ?? '—'}</td>
                  <td>{r.ffmi?.toFixed(1) ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {editing && <BodyEditor row={editing === 'new' ? null : editing} last={last ?? null} onClose={() => setEditing(null)} />}
    </div>
  )
}

function BodyEditor({ row, last, onClose }: { row: BodyMetric | null; last: BodyRow | null; onClose: () => void }) {
  const store = useStore()
  const today = todayStr()
  const str = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))
  const [date, setDate] = useState(row?.date ?? today)
  const [score, setScore] = useState(str(row?.fit_score))
  const [f, setF] = useState({ weight: str(row?.weight), pbf: str(row?.body_fat_pct), smm: str(row?.smm) })
  const num = (v: string) => {
    const n = parseFloat(v.replace(',', '.'))
    return Number.isFinite(n) ? n : null
  }
  const values = { weight: num(f.weight), body_fat_pct: num(f.pbf), smm: num(f.smm) }
  const empty = values.weight === null && values.body_fat_pct === null && values.smm === null

  const save = () => {
    if (score && (!/^\d{1,4}$/.test(score) || Number(score) > 1000)) return toast('FitScore 請填 0 到 1000 的整數')
    const extra = score === str(row?.fit_score) ? {} : { fit_score: score ? Number(score) : null }
    saveBody(store, { ...(row ? { id: row.id } : {}), date, ...values, ...extra })
    toast(row ? '已修改' : '已儲存')
    onClose()
  }
  const remove = () => {
    if (!row) return
    deleteBody(store, row.id)
    toast(`已刪除 ${fmtDate(row.date)} 的量測`, () => saveBody(store, row))
    onClose()
  }
  const field = (label: string, k: keyof typeof f, ph: number | null | undefined) => (
    <label>
      {label}
      <input inputMode="decimal" value={f[k]} placeholder={str(ph)} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  )

  return (
    <Sheet title={row ? '修改量測' : '新增量測'} onClose={onClose}>
      {!row && <Scene pose="寫日誌" className="measure-entry" />}
      <label>
        日期
        <input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </label>
      {date !== today && <p className="warn small">記錄日期是 {fmtDate(date)}，不是今天。</p>}
      <div className="grid3">
        {field('體重 kg', 'weight', last?.weight)}
        {field('體脂率 %', 'pbf', last?.body_fat_pct)}
        {field('骨骼肌 kg', 'smm', last?.smm)}
      </div>
      {localBody && <label>FitScore（選填）<input inputMode="numeric" value={score} onChange={(e) => setScore(e.target.value)} /></label>}
      <p className="muted small">欄位可以只填一部分；淺色數字是上一次的量測。</p>
      <div className="row gap">
        {row && <button className="danger" onClick={remove}>刪除</button>}
        <button className="primary grow" disabled={empty} onClick={save}>儲存</button>
      </div>
    </Sheet>
  )
}

function Stat({ label, v, unit, d, goodDown, sub, neutral }: { label: string; v: number | null; unit?: string; d: number | null; goodDown?: boolean; sub?: string; neutral?: boolean }) {
  const cls = d === null || neutral || Math.abs(d) < 0.05 ? 'muted' : (d > 0) !== !!goodDown ? 'good' : 'bad'
  return (
    <div className="stat">
      <div className="muted small">{label}</div>
      <div className="big">
        {v === null ? '—' : v.toFixed(1)}
        {unit && <small>{unit}</small>}
      </div>
      {d !== null && <div className={`small ${cls}`}>{d > 0 ? '▲' : d < 0 ? '▼' : ''}{Math.abs(d).toFixed(1)}</div>}
      {sub && <div className="muted small">{sub}</div>}
    </div>
  )
}
