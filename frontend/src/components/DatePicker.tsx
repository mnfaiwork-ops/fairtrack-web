import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'
import { selectStyle } from '../lib/styles'

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]
const DAY_LABELS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function toISODate(y: number, m: number, day: number): string {
  return `${y}-${pad2(m + 1)}-${pad2(day)}`
}

function formatDisplay(value: string): string {
  if (!value) return ''
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return value
  return `${pad2(d)}/${pad2(m)}/${y}`
}

export default function DatePicker({ value, onChange, style, placeholder }: {
  value: string
  onChange: (value: string) => void
  style?: CSSProperties
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState<{ top: number, left: number, width: number } | null>(null)
  const [viewYear, setViewYear] = useState(() => (value ? Number(value.split('-')[0]) : new Date().getFullYear()))
  const [viewMonth, setViewMonth] = useState(() => (value ? Number(value.split('-')[1]) - 1 : new Date().getMonth()))
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  function reposition() {
    const r = triggerRef.current?.getBoundingClientRect()
    if (!r) return
    // Kept inside the window: a picker near the right edge used to open half off-screen.
    const width = Math.max(r.width, 260)
    setRect({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width: r.width })
  }

  function openPanel() {
    reposition()
    if (value) {
      const [y, m] = value.split('-').map(Number)
      setViewYear(y)
      setViewMonth(m - 1)
    } else {
      const now = new Date()
      setViewYear(now.getFullYear())
      setViewMonth(now.getMonth())
    }
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    function handleOutside(e: MouseEvent) {
      if (triggerRef.current?.contains(e.target as Node)) return
      if (panelRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [open])

  function pickDay(day: number) {
    onChange(toISODate(viewYear, viewMonth, day))
    setOpen(false)
  }

  function prevMonth() {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(viewYear - 1) } else { setViewMonth(viewMonth - 1) }
  }
  function nextMonth() {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(viewYear + 1) } else { setViewMonth(viewMonth + 1) }
  }

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openPanel())}
        style={{ ...selectStyle, ...style, display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left' }}
      >
        <Calendar size={14} style={{ flexShrink: 0, color: 'var(--color-text-secondary)' }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: value ? 'var(--color-text-primary)' : 'var(--color-text-muted)' }}>
          {value ? formatDisplay(value) : (placeholder ?? 'Pilih tanggal')}
        </span>
      </button>

      {open && rect && createPortal(
        <div ref={panelRef} style={{
          position: 'fixed', top: rect.top, left: rect.left, width: Math.max(rect.width, 260),
          background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 11,
          boxShadow: 'var(--shadow)', zIndex: 2000, padding: 12,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <button type="button" onClick={prevMonth} style={{ border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', color: 'var(--color-text-secondary)' }}><ChevronLeft size={16} /></button>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{MONTH_NAMES[viewMonth]} {viewYear}</span>
            <button type="button" onClick={nextMonth} style={{ border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', color: 'var(--color-text-secondary)' }}><ChevronRight size={16} /></button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, marginBottom: 4 }}>
            {DAY_LABELS.map(l => (
              <div key={l} style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', textAlign: 'center', padding: '4px 0' }}>{l}</div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
            {cells.map((day, i) => {
              if (day === null) return <div key={`empty-${i}`} />
              const iso = toISODate(viewYear, viewMonth, day)
              const isSelected = iso === value
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => pickDay(day)}
                  style={{
                    height: 30, border: 'none', borderRadius: 7, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
                    background: isSelected ? 'var(--color-primary)' : 'transparent',
                    color: isSelected ? '#fff' : 'var(--color-text-primary)',
                    fontWeight: isSelected ? 600 : 500,
                  }}
                >{day}</button>
              )
            })}
          </div>
          {value && (
            <button
              type="button"
              onClick={() => { onChange(''); setOpen(false) }}
              style={{
                width: '100%', marginTop: 8, padding: '7px 0', border: 'none', borderRadius: 7,
                background: 'transparent', color: 'var(--color-text-secondary)', fontSize: 12, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}
            >Hapus tanggal</button>
          )}
        </div>,
        document.body
      )}
    </>
  )
}
