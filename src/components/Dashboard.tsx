import { useMemo } from 'react'
import type { PageProps } from '../App'
import { deleteRow, insertRows } from '../db'
import { useRecordDate } from '../hooks'
import { assignCyclesV, cycleInfo, daysBetween, fmtDate, sameTargets, versionsOf } from '../logic'
import { RESET } from '../types'

export default function Dashboard({ data, run }: PageProps) {
  const [date, setDate, today] = useRecordDate()
  const latest = data.settings.cycle_targets
  const { rows, targetsOf } = useMemo(() => assignCyclesV(data.logs, versionsOf(data.settings)), [data.logs, data.settings])
  const cur = rows.length ? rows[rows.length - 1].cycle : 1
  // 每一輪都用「該輪開始時」適用的目標
  const info = cycleInfo(rows, targetsOf(cur), cur, today, true)
  const history = useMemo(
    () => Array.from({ length: cur }, (_, i) => cycleInfo(rows, targetsOf(cur - i), cur - i, today, cur - i === cur)),
    [rows, targetsOf, cur, today],
  )
  // 依最新設定的順序顯示；最新設定新增、但本輪目標沒有的項目＝「下輪起」（可以記，但不計入本輪完成判斷）
  const order = (item: string) => {
    const i = latest.findIndex((t) => t.item === item)
    return i < 0 ? 999 : i
  }
  const curItems = [...info.items].sort((a, b) => order(a.item) - order(b.item))
  const pending = latest
    .filter((t) => t.item && !info.items.some((i) => i.item === t.item))
    .map((t) => {
      const all = rows.filter((r) => r.item === t.item)
      return { item: t.item, lastDate: all.length ? all[all.length - 1].date : null }
    })
  const changedNext = rows.length > 0 && !sameTargets(targetsOf(cur), latest)

  const add = (item: string) =>
    run(() => insertRows('daily_logs', [{ date, item, note: null }]), `已記錄 ${fmtDate(date).slice(5)} ${item}`)
  const reset = () => {
    if (confirm(`確定從 ${fmtDate(date)} 開始新的一輪？`)) run(() => insertRows('daily_logs', [{ date, item: RESET, note: null }]), '已開始新的一輪')
  }

  const curRows = rows.filter((r) => r.cycle === cur).reverse()

  return (
    <div className="page">
      <section className="card hero">
        <div className="hero-top">
          <div>
            <div className="big">第 {info.cycle} 輪</div>
            <div className="muted">{info.start ? `${fmtDate(info.start)} 開始` : '還沒有紀錄'}</div>
          </div>
          <div className="right">
            <div className="big">{info.days ?? 0}<small> 天</small></div>
            <div className="muted">
              訓練 {info.trainingDays}・休息 {info.restDays ?? 0}
            </div>
          </div>
        </div>
        <div className="bar">
          <div style={{ width: `${Math.round(info.completion * 100)}%` }} />
        </div>
        <div className={`status ${info.complete ? 'ok' : ''}`}>
          {info.complete
            ? '✅ 本輪已完成！下一筆紀錄會自動進入新的一輪'
            : info.notStarted.length
              ? `還沒做過：${info.notStarted.join('、')}`
              : `每項都做過了，還差 ${info.items.reduce((a, i) => a + Math.max(0, i.target - i.done), 0)} 次`}
        </div>
      </section>

      <section className="card">
        <div className="row between">
          <h2>記一筆</h2>
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </div>
        {date === today ? (
          <p className="muted small">點項目就會記到今天</p>
        ) : (
          <div className="row between not-today">
            <span>⚠ 點項目會記到 {fmtDate(date)}（不是今天）</span>
            <button className="ghost small-btn" onClick={() => setDate(today)}>回到今天</button>
          </div>
        )}
        <div className="items">
          {curItems.map((i) => {
            const st = i.done >= i.target ? 'done' : i.done === 0 ? 'none' : 'part'
            return (
              <button key={i.item} className={`item ${st}`} onClick={() => add(i.item)}>
                <b>{i.item}</b>
                <span className="dots">
                  {'●'.repeat(Math.min(i.done, i.target))}
                  {'○'.repeat(Math.max(0, i.target - i.done))}
                  {i.done > i.target && <em> +{i.done - i.target}</em>}
                </span>
                <span className="muted small">{i.lastDate ? ago(daysBetween(i.lastDate, today)) : '從未'}</span>
              </button>
            )
          })}
          {pending.map((p) => (
            <button key={p.item} className="item pending" onClick={() => add(p.item)}>
              <b>{p.item}</b>
              <span className="small">下輪起計算</span>
              <span className="muted small">{p.lastDate ? ago(daysBetween(p.lastDate, today)) : '從未'}</span>
            </button>
          ))}
        </div>
        {changedNext && <p className="muted small">本輪沿用開始時的目標；設定中修改的目標從下一輪起生效。</p>}
        <button className="ghost full" onClick={reset}>
          ↻ 開始新 Cycle
        </button>
      </section>

      <section className="card">
        <h2>本輪紀錄</h2>
        {curRows.length === 0 && <p className="muted">還沒有紀錄</p>}
        <ul className="list">
          {curRows.map((r) => (
            <li key={r.id}>
              <span className="muted">{fmtDate(r.date).slice(5)}</span>
              <span className={r.item === RESET ? 'accent' : ''}>{r.item}</span>
              <button className="x" aria-label="刪除" onClick={() => confirm(`刪除 ${fmtDate(r.date)} ${r.item}？`) && run(() => deleteRow('daily_logs', r.id), '已刪除')}>
                ×
              </button>
            </li>
          ))}
        </ul>
      </section>

      <details className="card">
        <summary>
          <h2>Cycle 歷史</h2>
        </summary>
        <table className="tbl">
          <thead>
            <tr>
              <th>輪次</th>
              <th>開始</th>
              <th>天數</th>
              <th>訓練</th>
              <th>結果</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.cycle}>
                <td>{h.cycle}</td>
                <td>{h.start ? fmtDate(h.start).slice(2) : '—'}</td>
                <td>{h.days ?? '—'}</td>
                <td>{h.trainingDays}</td>
                <td className={h.complete ? 'good' : ''}>{h.complete ? '✓ 完成' : h.cycle === cur ? '進行中' : '提前換輪'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

function ago(d: number): string {
  return d <= 0 ? '今天' : d === 1 ? '昨天' : `${d} 天前`
}
