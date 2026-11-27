import { useState } from 'react'
import { X } from 'lucide-react'
import type { CsTodoPriority } from '../lib/csTodoExport'
import DatePicker from './DatePicker'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, inputStyle, labelStyle } from '../lib/styles'

const PRIORITIES: { value: CsTodoPriority, label: string }[] = [
  { value: 'rendah', label: 'Rendah' },
  { value: 'sedang', label: 'Sedang' },
  { value: 'tinggi', label: 'Tinggi' },
]

// "Kirim ke To Do CS": title, deadline and priority for the .json file FairTrack CS imports.
// Shared by Segmentasi (builder) and CLTV > Berpotensi.
export default function CreateCsTodoDialog({ defaultTitle, customerCount, sourceText, onConfirm, onCancel }: {
  defaultTitle: string
  customerCount: number
  /** One line under the heading saying where the customers come from. */
  sourceText?: string
  onConfirm: (fields: { title: string, deadline: string, priority: CsTodoPriority }) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(defaultTitle)
  const [deadline, setDeadline] = useState('')
  const [priority, setPriority] = useState<CsTodoPriority>('sedang')
  const ready = Boolean(title.trim() && deadline)

  return (
    <div onClick={onCancel} onKeyDown={e => { if (e.key === 'Escape') onCancel() }} style={{
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24,
    }}>
      <div role="dialog" aria-modal="true" aria-labelledby="cs-todo-title" className="focus-scope" onClick={e => e.stopPropagation()}
        style={{ ...cardStyle, width: 'min(500px, calc(100vw - 32px))', maxWidth: '100%', padding: 24, display: 'flex', flexDirection: 'column', gap: 16, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <h2 id="cs-todo-title" style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px', color: 'var(--color-text-primary)' }}>
              Kirim {customerCount.toLocaleString('id-ID')} pelanggan ke To Do CS
            </h2>
            {sourceText && <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>{sourceText}</div>}
          </div>
          <button type="button" aria-label="Tutup" onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-secondary)', display: 'flex', width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 9 }}><X size={18} /></button>
        </div>

        <div>
          <label htmlFor="cs-todo-judul" style={labelStyle}>Judul To Do</label>
          <input id="cs-todo-judul" autoFocus value={title} onChange={e => setTitle(e.target.value)} style={inputStyle} />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
          <div style={{ flex: '1 1 180px' }}>
            <div style={labelStyle}>Selesai paling lambat</div>
            <DatePicker value={deadline} onChange={setDeadline} />
          </div>
          <div style={{ flex: '1 1 200px' }}>
            <div id="cs-todo-prio" style={labelStyle}>Prioritas</div>
            <div role="radiogroup" aria-labelledby="cs-todo-prio" style={{ display: 'flex', padding: 3, borderRadius: 11, background: 'var(--color-border)', gap: 2, height: 48, boxSizing: 'border-box' }}>
              {PRIORITIES.map(p => {
                const on = priority === p.value
                return (
                  <button key={p.value} type="button" role="radio" aria-checked={on} onClick={() => setPriority(p.value)} style={{
                    flex: 1, border: 'none', borderRadius: 9, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                    background: on ? 'var(--color-surface)' : 'transparent', color: on ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                  }}>{p.label}</button>
                )
              })}
            </div>
          </div>
        </div>

        <div style={{ padding: '12px 14px', borderRadius: 11, background: 'var(--color-surface-alt)', fontSize: 13, color: 'var(--color-text-primary)', lineHeight: 1.5 }}>
          App membuat file <b>.json</b>. Import file itu di FairTrack CS (1.0.37 ke atas) supaya To Do muncul di akun CS.
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" onClick={onCancel} style={ghostBtnStyle}>Batal</button>
          <button type="button" onClick={() => onConfirm({ title: title.trim(), deadline, priority })} disabled={!ready}
            style={{ ...primaryBtnStyle, opacity: ready ? 1 : 0.5, cursor: ready ? 'pointer' : 'not-allowed' }}>Buat file To Do</button>
        </div>
      </div>
    </div>
  )
}
