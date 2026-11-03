import { useEffect, useRef, useState, Children, isValidElement, type CSSProperties, type ReactNode, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Search } from 'lucide-react'
import { selectStyle } from '../lib/styles'

interface FlatOption { value: string, label: string, group?: string }

// Option values and labels arrive as whatever JSX was written: a numeric id ({i.id}) or a label
// split into several children ({date} · {name}). Normalise both to strings here, otherwise the
// .toLowerCase() calls below throw and, with no error boundary above, blank the whole app.
function optionText(children: ReactNode): string {
  return Children.toArray(children).map(c => (typeof c === 'string' || typeof c === 'number' ? String(c) : '')).join('')
}

function extractOptions(children: ReactNode): FlatOption[] {
  const out: FlatOption[] = []
  Children.forEach(children, child => {
    if (!isValidElement(child)) return
    const el = child as ReactElement<{ value?: string | number, label?: string, children?: ReactNode }>
    if (el.type === 'optgroup') {
      const group = el.props.label
      Children.forEach(el.props.children, opt => {
        if (!isValidElement(opt)) return
        const optEl = opt as ReactElement<{ value?: string | number, children?: ReactNode }>
        out.push({ value: String(optEl.props.value ?? ''), label: optionText(optEl.props.children), group })
      })
    } else if (el.type === 'option') {
      out.push({ value: String(el.props.value ?? ''), label: optionText(el.props.children) })
    }
  })
  return out
}

export default function Select({ value, onChange, children, style, searchable, allowCustom, placeholder, ariaLabel }: {
  value: string
  onChange: (value: string) => void
  children: ReactNode
  style?: CSSProperties
  searchable?: boolean
  allowCustom?: boolean
  placeholder?: string
  /** Accessible name for a select with no visible label; the button reads as label plus value. */
  ariaLabel?: string
}) {
  const options = extractOptions(children)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [rect, setRect] = useState<{ top: number, left: number, width: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  function reposition() {
    const r = triggerRef.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.max(r.width, 220)
    setRect({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width: r.width })
  }

  function openPanel() {
    reposition()
    setQuery('')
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

  const selected = options.find(o => o.value === value)
  const filtered = searchable && query
    ? options.filter(o => o.label.toLowerCase().includes(query.toLowerCase()))
    : options
  const groups = Array.from(new Set(filtered.map(o => o.group ?? '')))
  const exactMatch = options.some(o => o.value.toLowerCase() === query.toLowerCase())
  const showCustomRow = allowCustom && query.trim().length > 0 && !exactMatch

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel ? `${ariaLabel}: ${selected?.label ?? value}` : undefined}
        onClick={() => (open ? setOpen(false) : openPanel())}
        style={{ ...selectStyle, ...style, display: 'flex', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left' }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: (selected ?? value) ? 'var(--color-text-primary)' : 'var(--color-text-muted)' }}>
          {selected?.label ?? (allowCustom && value ? value : placeholder ?? '—')}
        </span>
        <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--color-text-secondary)' }} />
      </button>

      {open && rect && createPortal(
        <div ref={panelRef} style={{
          position: 'fixed', top: rect.top, left: rect.left, width: Math.max(rect.width, 220),
          maxHeight: Math.min(320, window.innerHeight - rect.top - 16),
          background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 11,
          boxShadow: 'var(--shadow)', zIndex: 2000, overflowY: 'auto', padding: 6,
        }}>
          {searchable && (
            <div style={{ position: 'relative', marginBottom: 6 }}>
              <Search size={13} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
              <input
                autoFocus
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Cari..."
                style={{
                  width: '100%', height: 34, padding: '0 10px 0 28px', border: '1px solid var(--color-border)',
                  borderRadius: 8, fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box',
                }}
              />
            </div>
          )}

          {showCustomRow && (
            <button
              type="button"
              onClick={() => { onChange(query.trim()); setOpen(false) }}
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

          {groups.map(group => (
            <div key={group || '_'}>
              {group && <div style={{ padding: '6px 8px 4px', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>{group}</div>}
              {filtered.filter(o => (o.group ?? '') === group).map(o => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => { onChange(o.value); setOpen(false) }}
                  style={{
                    display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderRadius: 7,
                    background: o.value === value ? 'var(--color-primary-subtle)' : 'transparent',
                    color: o.value === value ? 'var(--color-primary)' : 'var(--color-text-primary)',
                    fontSize: 13, fontWeight: o.value === value ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >{o.label}</button>
              ))}
            </div>
          ))}
        </div>,
        document.body
      )}
    </>
  )
}
