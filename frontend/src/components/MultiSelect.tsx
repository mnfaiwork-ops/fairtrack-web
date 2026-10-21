import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { selectStyle } from '../lib/styles'

const PANEL_W = 260

/**
 * Searchable pick-many list. The picks render as chips beside the trigger, as siblings in the
 * caller's flex row, so a long pick list wraps onto the next line instead of overflowing the row.
 * The panel stays open between picks.
 */
export default function MultiSelect({ values, onChange, options, style, placeholder, allowCustom, hint }: {
  values: string[]
  onChange: (values: string[]) => void
  options: string[]
  style?: CSSProperties
  placeholder?: string
  allowCustom?: boolean
  hint?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [rect, setRect] = useState<{ top: number, left: number, width: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  function reposition() {
    const r = triggerRef.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.max(r.width, PANEL_W)
    setRect({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width })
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

  // The chips move the trigger, so the open panel follows it.
  useEffect(() => { if (open) reposition() }, [open, values.length])

  function toggle(v: string) {
    onChange(values.includes(v) ? values.filter(x => x !== v) : [...values, v])
  }

  const q = query.trim().toLowerCase()
  const filtered = q ? options.filter(o => o.toLowerCase().includes(q)) : options
  const showCustomRow = allowCustom && q.length > 0 && !options.some(o => o.toLowerCase() === q) && !values.some(v => v.toLowerCase() === q)

  return (
    <>
      {values.map(v => (
        <span key={v} style={{
          display: 'inline-flex', alignItems: 'center', gap: 4, height: 30, padding: '0 6px 0 10px', borderRadius: 8,
          background: 'var(--color-primary)', color: '#fff', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap',
        }}>
          {v}
          <button type="button" onClick={() => toggle(v)} title={`Hapus ${v}`} style={{
            border: 'none', background: 'transparent', color: '#fff', cursor: 'pointer', display: 'flex', padding: 2, borderRadius: 6,
          }}><X size={13} /></button>
        </span>
      ))}

      <button
        ref={triggerRef}
        type="button"
        onClick={() => { if (open) { setOpen(false) } else { setQuery(''); setOpen(true) } }}
        style={{ ...selectStyle, ...style, display: 'flex', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left', gap: 8 }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-text-muted)' }}>
          {values.length > 0 ? '+ Tambah' : placeholder ?? 'Pilih...'}
        </span>
        <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--color-text-secondary)' }} />
      </button>

      {open && rect && createPortal(
        <div ref={panelRef} style={{
          position: 'fixed', top: rect.top, left: rect.left, width: rect.width,
          maxHeight: Math.min(360, window.innerHeight - rect.top - 16),
          background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 11,
          boxShadow: 'var(--shadow)', zIndex: 2000, overflowY: 'auto', padding: 6,
        }}>
          <div style={{ position: 'relative', marginBottom: 6 }}>
            <Search size={13} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
            <input
              autoFocus
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key !== 'Enter') return
                const pick = showCustomRow ? query.trim() : filtered.length === 1 ? filtered[0] : null
                if (pick) { toggle(pick); setQuery('') }
              }}
              placeholder="Cari..."
              style={{
                width: '100%', height: 34, padding: '0 10px 0 28px', border: '1px solid var(--color-border)',
                borderRadius: 8, fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box',
              }}
            />
          </div>

          {hint && <div style={{ padding: '2px 8px 6px', fontSize: 11, color: 'var(--color-text-muted)' }}>{hint}</div>}

          {showCustomRow && (
            <button
              type="button"
              onClick={() => { toggle(query.trim()); setQuery('') }}
              style={{
                display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderRadius: 7,
                background: 'var(--color-primary-subtle)', color: 'var(--color-primary)', fontSize: 13, fontWeight: 600,
                cursor: 'pointer', fontFamily: 'inherit', marginBottom: 4,
              }}
            >Pakai "{query.trim()}"</button>
          )}

          {filtered.length === 0 && !showCustomRow && (
            <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--color-text-muted)' }}>Tidak ada hasil.</div>
          )}

          {filtered.map(o => {
            const active = values.includes(o)
            return (
              <button
                key={o}
                type="button"
                onClick={() => toggle(o)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderRadius: 7,
                  background: active ? 'var(--color-primary-subtle)' : 'transparent',
                  color: active ? 'var(--color-primary)' : 'var(--color-text-primary)',
                  fontSize: 13, fontWeight: active ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                <span style={{
                  width: 16, height: 16, flexShrink: 0, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  border: active ? 'none' : '1px solid var(--color-border-strong)', background: active ? 'var(--color-primary)' : 'transparent',
                }}>{active && <Check size={12} color="#fff" />}</span>
                {o}
              </button>
            )
          })}
        </div>,
        document.body
      )}
    </>
  )
}
