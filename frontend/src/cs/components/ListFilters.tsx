import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { ScheduleStatus } from '../lib/scheduleQueries'

// Shared pieces of the Onboarding / Follow Up lists: page tabs carrying their CP range, stage tabs
// with counts, and the filter-bar controls that replaced the left filter column (Fai, 2026-10-07).

export const FILTER_HEIGHT = 40

export const STATUS_OPTIONS: { key: ScheduleStatus, label: string }[] = [
  { key: 'belum', label: 'Belum' },
  { key: 'sudah', label: 'Sudah' },
  { key: 'skip', label: 'Skip' },
]

export function SectionTabs<K extends string>({ tabs, active, onChange }: {
  tabs: { key: K, label: string, cp: string }[]
  active: K
  onChange: (key: K) => void
}) {
  return (
    <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)', flexWrap: 'wrap' }}>
      {tabs.map(t => {
        const on = t.key === active
        return (
          <button key={t.key} role="tab" aria-selected={on} onClick={() => onChange(t.key)} style={{
            display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '10px 16px', border: 'none',
            borderBottom: on ? '2px solid var(--color-primary)' : '2px solid transparent', marginBottom: -1,
            background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 700,
            color: on ? 'var(--color-primary)' : 'var(--color-text-secondary)',
          }}>
            {t.label}
            <span style={{
              display: 'inline-flex', alignItems: 'center', height: 20, padding: '0 7px', borderRadius: 6,
              fontSize: 11, fontWeight: 700,
              background: on ? 'var(--color-primary-subtle)' : 'var(--color-surface-alt)',
              color: on ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            }}>{t.cp}</span>
          </button>
        )
      })}
    </div>
  )
}

export function StageTabs<K extends string | number>({ tabs, active, onChange }: {
  tabs: { key: K, cp: string, sub?: string, count: number }[]
  active: K
  onChange: (key: K) => void
}) {
  return (
    <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)', flexWrap: 'wrap' }}>
      {tabs.map(t => {
        const on = t.key === active
        return (
          <button key={String(t.key)} role="tab" aria-selected={on} onClick={() => onChange(t.key)} style={{
            display: 'flex', alignItems: 'center', gap: 7, minHeight: 44, padding: '10px 14px', border: 'none',
            borderBottom: on ? '2px solid var(--color-primary)' : '2px solid transparent', marginBottom: -1,
            background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13,
            color: on ? 'var(--color-primary)' : 'var(--color-text-primary)',
          }}>
            <span style={{ fontWeight: 700 }}>{t.cp}</span>
            {t.sub && <span style={{ fontWeight: 500, color: on ? 'var(--color-primary)' : 'var(--color-text-secondary)' }}>{t.sub}</span>}
            <span style={{
              minWidth: 22, height: 20, padding: '0 6px', borderRadius: 10, fontSize: 11, fontWeight: 700,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: on ? 'var(--color-primary)' : 'var(--color-surface-alt)',
              color: on ? '#fff' : 'var(--color-text-secondary)',
            }}>{t.count}</span>
          </button>
        )
      })}
    </div>
  )
}

export function FilterBar({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>{children}</div>
}

export function StatusFilter({ value, onChange }: {
  value: ScheduleStatus[]
  onChange: (next: ScheduleStatus[]) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    function handleOutside(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus() }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const picked = STATUS_OPTIONS.filter(o => value.includes(o.key))
  const label = picked.length === 0 || picked.length === STATUS_OPTIONS.length ? 'Semua' : picked.map(o => o.label).join(', ')

  function toggle(key: ScheduleStatus) {
    onChange(value.includes(key) ? value.filter(k => k !== key) : [...value, key])
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <button ref={buttonRef} onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="true" style={{
        height: FILTER_HEIGHT, padding: '0 12px', border: '1px solid var(--color-border)', borderRadius: 11,
        background: 'var(--color-surface)', display: 'flex', alignItems: 'center', gap: 6, fontSize: 13,
        cursor: 'pointer', fontFamily: 'inherit', color: 'var(--color-text-primary)', whiteSpace: 'nowrap',
      }}>
        <span style={{ color: 'var(--color-text-secondary)' }}>Status:</span>
        <span style={{ fontWeight: 600 }}>{label}</span>
        <ChevronDown size={14} color="var(--color-text-secondary)" />
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: FILTER_HEIGHT + 6, left: 0, zIndex: 50, width: 180, padding: 8,
          background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12,
          boxShadow: '0 8px 24px rgba(15,23,42,0.12)',
        }}>
          {STATUS_OPTIONS.map(o => (
            <label key={o.key} style={{
              display: 'flex', alignItems: 'center', gap: 8, height: 36, padding: '0 8px', borderRadius: 8,
              fontSize: 13, color: 'var(--color-text-primary)', cursor: 'pointer',
            }}>
              <input type="checkbox" checked={value.includes(o.key)} onChange={() => toggle(o.key)}
                style={{ width: 16, height: 16, accentColor: 'var(--color-primary)' }} />
              {o.label}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

export function ResetFilterButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} style={{
      height: FILTER_HEIGHT, padding: '0 8px', border: 'none', background: 'transparent', cursor: 'pointer',
      fontFamily: 'inherit', fontSize: 13, fontWeight: 600, color: 'var(--color-primary)',
    }}>Reset filter</button>
  )
}
