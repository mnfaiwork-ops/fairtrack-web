import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Search } from 'lucide-react'

export interface PaletteItem {
  id: string
  label: string
  group: string
  /** Short note on the right, e.g. the shortcut or what the command does. */
  hint?: string
  run: () => void
}

/**
 * Ctrl K palette from the Dashboard v2 shell design: jump to any page or run a shell command
 * without the mouse. Arrow keys move, Enter runs, Escape closes and returns focus.
 */
export default function CommandPalette({ open, onClose, items }: { open: boolean, onClose: () => void, items: PaletteItem[] }) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    returnFocus.current = document.activeElement as HTMLElement | null
    setQ('')
    setActive(0)
    requestAnimationFrame(() => inputRef.current?.focus())
    return () => { returnFocus.current?.focus?.() }
  }, [open])

  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return needle ? items.filter(i => i.label.toLowerCase().includes(needle) || i.group.toLowerCase().includes(needle)) : items
  }, [items, q])

  useEffect(() => { setActive(0) }, [q])
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  if (!open) return null

  function run(item: PaletteItem | undefined) {
    if (!item) return
    onClose()
    item.run()
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, hits.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); run(hits[active]) }
    else if (e.key === 'Tab') { e.preventDefault(); inputRef.current?.focus() }
  }

  const groups: { name: string, rows: { item: PaletteItem, idx: number }[] }[] = []
  hits.forEach((item, idx) => {
    let g = groups.find(x => x.name === item.group)
    if (!g) { g = { name: item.group, rows: [] }; groups.push(g) }
    g.rows.push({ item, idx })
  })

  return (
    <div
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(15,23,42,0.32)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '96px 16px 16px' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cari halaman atau perintah"
        onKeyDown={onKeyDown}
        style={{ width: '100%', maxWidth: 620, background: 'var(--color-surface)', border: '1px solid var(--color-border-strong)', borderRadius: 16, boxShadow: '0 12px 32px rgba(15,23,42,0.18)', overflow: 'hidden' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', borderBottom: '1px solid var(--color-border)' }}>
          <Search size={16} aria-hidden="true" style={{ color: 'var(--color-text-secondary)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Ketik nama halaman atau perintah"
            aria-label="Cari halaman atau perintah"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmd-list"
            aria-activedescendant={hits[active] ? `cmd-${hits[active].id}` : undefined}
            style={{ flex: 1, height: 52, border: 0, background: 'transparent', fontFamily: 'inherit', fontSize: 15, color: 'var(--color-text-primary)' }}
          />
          <kbd style={{ fontFamily: 'inherit', fontSize: 11, padding: '2px 8px', border: '1px solid var(--color-border)', borderRadius: 8, color: 'var(--color-text-secondary)' }}>Esc</kbd>
        </div>
        <div ref={listRef} id="cmd-list" role="listbox" aria-label="Hasil" style={{ padding: 8, maxHeight: 420, overflowY: 'auto' }}>
          {groups.map(g => (
            <div key={g.name} role="group" aria-label={g.name}>
              <div style={{ padding: '8px 10px 4px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{g.name}</div>
              {g.rows.map(({ item, idx }) => (
                <div
                  key={item.id}
                  id={`cmd-${item.id}`}
                  data-idx={idx}
                  role="option"
                  aria-selected={idx === active}
                  onMouseMove={() => setActive(idx)}
                  onClick={() => run(item)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, height: 40, padding: '0 10px', borderRadius: 9, cursor: 'pointer', fontSize: 13,
                    background: idx === active ? 'var(--color-primary-subtle)' : 'transparent',
                    color: idx === active ? 'var(--color-primary)' : 'var(--color-text-primary)',
                    fontWeight: idx === active ? 600 : 400,
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
                  {item.hint && <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--color-text-secondary)' }}>{item.hint}</span>}
                </div>
              ))}
            </div>
          ))}
          {hits.length === 0 && (
            <p style={{ margin: 0, padding: '24px 10px', fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>
              Tidak ada halaman atau perintah bernama "{q}". Cari pelanggan lewat halaman Pelanggan.
            </p>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', padding: '10px 16px', borderTop: '1px solid var(--color-border)', background: 'var(--color-bg)', fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>Panah atas bawah untuk pilih</span><span>Enter untuk buka</span><span style={{ marginLeft: 'auto' }}>Ctrl K untuk buka lagi</span>
        </div>
      </div>
    </div>
  )
}
