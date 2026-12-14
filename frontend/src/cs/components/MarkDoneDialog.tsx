import { useState } from 'react'
import { X } from 'lucide-react'
import type { TrackerStatus } from '../lib/trackerQueries'
import { STATUS_META, STATUS_ORDER } from './TrackerStatusBadge'
import Select from '../../components/Select'
import { cardStyle, primaryBtnStyle, ghostBtnStyle, textareaStyle, infoBoxStyle, labelStyle } from '../../lib/styles'

interface EverproInfo {
  broadcast_name: string
  created_at_wib: string
}

export default function MarkDoneDialog({ everproInfo, onConfirm, onCancel, title, defaultStatus, scriptInfo }: {
  everproInfo: EverproInfo | null
  onConfirm: (channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string) => void
  onCancel: () => void
  /** khusus web (T16): judul, status bawaan, dan kotak "Naskah tercatat" untuk CP1/CP2. */
  title?: string
  defaultStatus?: TrackerStatus
  scriptInfo?: { label: string, note: string } | null
}) {
  const [channel, setChannel] = useState<'organic_wa' | 'everpro'>('organic_wa')
  const [status, setStatus] = useState<TrackerStatus>(defaultStatus ?? 'follow_up_resi')
  const [note, setNote] = useState('')

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex',
      alignItems: 'center', justifyContent: 'center', zIndex: 1000,
    }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 420, maxWidth: 'calc(100vw - 24px)', maxHeight: '92dvh', overflowY: 'auto', padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>{title ?? 'Tandai sebagai selesai'}</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>

        <label style={labelStyle}>Channel</label>
        <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
          {(['organic_wa', 'everpro'] as const).map(c => (
            <label key={c} style={{
              flex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px',
              border: '1px solid var(--color-border)', borderRadius: 10, cursor: 'pointer',
              background: channel === c ? 'var(--color-primary-subtle)' : 'var(--color-surface)',
            }}>
              <input type="radio" name="channel" checked={channel === c} onChange={() => setChannel(c)} style={{ accentColor: 'var(--color-primary)' }} />
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{c === 'organic_wa' ? 'Organic WA' : 'Everpro'}</span>
            </label>
          ))}
        </div>

        {everproInfo && (
          <div style={{ ...infoBoxStyle, marginBottom: 16 }}>
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              Customer ini pernah di-blast via <strong>{everproInfo.broadcast_name}</strong> pada {everproInfo.created_at_wib}.
            </span>
          </div>
        )}

        {scriptInfo && (
          <div style={{ background: '#EEF2FF', border: '1px solid #C7D2FE', borderRadius: 10, padding: '10px 12px', marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#3730A3' }}>Naskah tercatat: {scriptInfo.label}</div>
            <div style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--color-text-secondary)', marginTop: 3 }}>{scriptInfo.note}</div>
          </div>
        )}

        <label style={labelStyle}>Status</label>
        <div style={{ marginBottom: 16 }}>
          <Select value={status} onChange={v => setStatus(v as TrackerStatus)}>
            {STATUS_ORDER.map(s => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
          </Select>
        </div>

        <label style={labelStyle}>Catatan (opsional)</label>
        <textarea value={note} onChange={e => setNote(e.target.value)} style={{ ...textareaStyle, marginBottom: 20 }} placeholder="Catatan tambahan..." />

        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button onClick={() => onConfirm(channel, status, note)} style={{ ...primaryBtnStyle, flex: 1 }}>Tandai Selesai</button>
        </div>
      </div>
    </div>
  )
}
