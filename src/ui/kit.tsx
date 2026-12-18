// 共用的介面元件與格式化函式

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Exercise, Measure, Plan } from '../domain/types'

// ---------- 格式化 ----------

const trim = (n: number) => String(Math.round(n * 100) / 100)

/** 重量：輔助為負數；含體重的動作 0 kg 顯示為「自重」 */
export function fmtKg(kg: number | null, bwFactor = 0): string {
  if (kg === null) return '—'
  if (bwFactor > 0) return kg === 0 ? '自重' : kg < 0 ? `輔助 ${trim(-kg)} kg` : `+${trim(kg)} kg`
  return `${trim(kg)} kg`
}

export const unitOf = (m: Measure) => (m === 'seconds' ? '秒' : '下')

export function fmtRange(p: Pick<Plan, 'rep_lo' | 'rep_hi'>, m: Measure): string {
  if (p.rep_hi === null) return ''
  return p.rep_lo === null || p.rep_lo === p.rep_hi ? `${p.rep_hi}${unitOf(m)}` : `${p.rep_lo}–${p.rep_hi}${unitOf(m)}`
}

/** 計畫的一行描述，例如「24 kg 3×9–12下」；適應期顯示「24 → 26 kg」 */
export function fmtPlan(p: Plan, ex: Pick<Exercise, 'measure' | 'bw_factor'>): string {
  if (ex.measure === 'cardio') return '有氧'
  const w = p.next_weight !== null ? `${fmtKg(p.weight, ex.bw_factor)} → ${fmtKg(p.next_weight, ex.bw_factor)}` : fmtKg(p.weight, ex.bw_factor)
  return `${w}　${p.sets}×${fmtRange(p, ex.measure)}`
}

export function fmtDuration(sec: number | null): string {
  if (sec === null) return '—'
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return s ? `${m}分${s}秒` : `${m}分`
}

export function fmtDate(d: string): string {
  return `${+d.slice(5, 7)}/${+d.slice(8, 10)}`
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']
export const weekday = (d: string) => WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]

// ---------- 數字輸入：± 與直接輸入 ----------

export function Stepper(props: {
  value: number | null
  onChange: (v: number | null) => void
  step?: number
  min?: number
  max?: number
  label?: string
  suffix?: string
  allowEmpty?: boolean
  compact?: boolean
  integer?: boolean
  field?: string
  signed?: boolean
}) {
  const { value, onChange, step = 1, min = -Infinity, max = Infinity, label, suffix, allowEmpty, compact } = props
  const [text, setText] = useState<string | null>(null)
  const clamp = (v: number) => Math.min(max, Math.max(min, props.integer ? Math.round(v) : Math.round(v * 100) / 100))
  const commit = () => {
    if (text === null) return
    const t = text.trim().replace(/^[−－]/, '-').replace('．', '.')
    if (t === '' && allowEmpty) onChange(null)
    else if (t !== '' && Number.isFinite(Number(t))) onChange(clamp(Number(t)))
    setText(null)
  }
  return (
    <div className={`stepper${compact ? ' compact' : ''}`}>
      {label && <span className="stepper-label">{label}</span>}
      <button type="button" aria-label="減少" onClick={() => onChange(clamp((value ?? 0) - step))}>
        −
      </button>
      <input
        aria-label={props.field ?? label}
        data-wide={(text ?? String(value ?? '')).length > 4 || undefined}
        inputMode={props.signed ? 'text' : props.integer ? 'numeric' : 'decimal'}
        value={text ?? (value === null ? '' : String(value))}
        onFocus={(e) => {
          setText(value === null ? '' : String(value))
          e.target.select()
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <button type="button" aria-label="增加" onClick={() => onChange(clamp((value ?? 0) + step))}>
        ＋
      </button>
      {suffix && <span className="stepper-suffix">{suffix}</span>}
    </div>
  )
}

// ---------- 底部面板 ----------

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h2>{title}</h2>
          <button className="x" aria-label="關閉" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

// ---------- 可復原的提示 ----------

type ToastMsg = { text: string; undo?: () => void; error?: boolean }
let pushToast: (t: ToastMsg) => void = () => {}

export function toast(text: string, undo?: () => void) {
  pushToast({ text, undo })
}
export function toastError(text: string) {
  pushToast({ text, error: true })
}

export function ToastHost() {
  const [msg, setMsg] = useState<ToastMsg | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    pushToast = (t) => {
      setMsg(t)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setMsg(null), t.undo ? 5000 : 2500)
    }
    return () => {
      pushToast = () => {}
    }
  }, [])
  if (!msg) return null
  return (
    <div className={`toast${msg.error ? ' err' : ''}`} role="status">
      {msg.text}
      {msg.undo && (
        <button
          className="toast-undo"
          onClick={() => {
            // 先關閉舊提示，保留復原失敗時送出的新訊息。
            setMsg(null)
            msg.undo!()
          }}
        >
          復原
        </button>
      )}
    </div>
  )
}

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
  small,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  small?: boolean
}) {
  return (
    <div className={`seg${small ? ' small' : ''}`}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
