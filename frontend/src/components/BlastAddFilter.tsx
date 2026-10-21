import { useEffect, useRef, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import type { FieldType } from '../lib/segmentEngine'
import { availableFields, type BlastFormState } from '../lib/blastListForm'
import { fieldLabel } from './SegmentConditionRow'

// One line under the popular filters, so the three most used read at a glance what they pick.
const POPULAR_HINT: Partial<Record<FieldType, string>> = {
  btyd_label: 'Tinggi, sedang, atau rendah',
  product_bought: 'Satu atau beberapa produk/SKU',
  rfm_segment: 'Loyal, Active, At-Risk, Lost…',
}

const sectionStyle = { padding: '12px 16px 4px', fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' as const, color: 'var(--color-text-secondary)' }

/** "+ Tambah filter": a searchable list of the filters not yet in use. Picking one adds it and closes. */
export default function BlastAddFilter({ form, onAdd }: { form: BlastFormState, onAdd: (field: FieldType) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    searchRef.current?.focus()
    function onDown(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function close() {
    setOpen(false)
    setQuery('')
  }

  function pick(field: FieldType) {
    onAdd(field)
    close()
  }

  const { popular, groups } = availableFields(form)
  const q = query.trim().toLowerCase()
  const match = (f: FieldType) => !q || fieldLabel(f).toLowerCase().includes(q)
  const shownPopular = popular.filter(match)
  const shownGroups = groups.map(g => ({ ...g, fields: g.fields.filter(match) })).filter(g => g.fields.length > 0)

  const item = (f: FieldType, hint?: string) => (
    <button key={f} type="button" onClick={() => pick(f)} className="blast-pick" style={{
      width: '100%', minHeight: 40, padding: '6px 16px', border: 'none', background: 'transparent', textAlign: 'left',
      fontFamily: 'inherit', fontSize: 14, fontWeight: 500, color: 'var(--color-text-primary)', cursor: 'pointer',
      display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2,
    }}>
      {fieldLabel(f)}
      {hint && <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{hint}</span>}
    </button>
  )

  return (
    <div ref={wrapRef} style={{ position: 'relative', alignSelf: 'flex-start' }}
      onKeyDown={e => { if (e.key === 'Escape') close() }}>
      <button type="button" onClick={() => (open ? close() : setOpen(true))} aria-expanded={open} aria-haspopup="dialog" style={{
        height: 40, padding: '0 14px', borderRadius: 11, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
        display: 'inline-flex', alignItems: 'center', gap: 6,
        border: open ? '1px solid var(--color-primary)' : '1px dashed var(--color-border-strong)',
        background: open ? 'var(--color-primary-subtle)' : 'var(--color-surface)', color: 'var(--color-primary)',
      }}>
        <Plus size={16} /> Tambah filter
      </button>

      {open && (
        <div role="dialog" aria-label="Pilih filter" style={{
          position: 'absolute', top: 46, left: 0, zIndex: 20, width: 440, maxWidth: '80vw',
          background: 'var(--color-surface)', border: '1px solid var(--color-border-strong)', borderRadius: 16,
          boxShadow: 'var(--shadow)', overflow: 'hidden',
        }}>
          <div style={{ padding: 12, borderBottom: '1px solid var(--color-border)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, height: 40, padding: '0 12px', borderRadius: 11, border: '1px solid var(--color-border)' }}>
              <Search size={16} color="var(--color-text-secondary)" />
              <span style={{ position: 'absolute', left: -9999 }}>Cari filter</span>
              <input ref={searchRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari: kota, AOV, Kirimdev…"
                style={{ flex: 1, border: 'none', background: 'transparent', fontFamily: 'inherit', fontSize: 14, color: 'var(--color-text-primary)' }} />
            </label>
          </div>
          <div style={{ maxHeight: 420, overflowY: 'auto', padding: '4px 0 8px' }}>
            {shownPopular.length > 0 && (
              <>
                <div style={sectionStyle}>Paling sering dipakai</div>
                {shownPopular.map(f => item(f, POPULAR_HINT[f]))}
              </>
            )}
            {shownGroups.map(g => (
              <div key={g.id}>
                <div style={sectionStyle}>{g.label}</div>
                {g.fields.map(f => item(f))}
              </div>
            ))}
            {shownPopular.length === 0 && shownGroups.length === 0 && (
              <div style={{ padding: '16px', fontSize: 13, color: 'var(--color-text-secondary)' }}>
                Tidak ada filter yang cocok dengan "{query}".
              </div>
            )}
          </div>
          <div style={{ padding: '10px 16px', borderTop: '1px solid var(--color-border)', fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Filter yang sudah dipakai tidak muncul lagi di daftar ini.
          </div>
        </div>
      )}
    </div>
  )
}
