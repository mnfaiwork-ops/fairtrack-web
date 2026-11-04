import { useState } from 'react'
import { X } from 'lucide-react'
import { cardStyle, ghostBtnStyle, textareaStyle, labelStyle } from '../../lib/styles'

export default function SkipDialog({ onConfirm, onCancel }: {
  onConfirm: (reason: string) => void
  onCancel: () => void
}) {
  const [reason, setReason] = useState('')

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', display: 'flex',
      alignItems: 'center', justifyContent: 'center', zIndex: 1000,
    }} onClick={onCancel}>
      <div style={{ ...cardStyle, width: 420, padding: 24 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Skip follow up ini</h2>
          <button onClick={onCancel} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}><X size={18} /></button>
        </div>

        <label style={labelStyle}>Alasan</label>
        <textarea value={reason} onChange={e => setReason(e.target.value)} style={{ ...textareaStyle, marginBottom: 20 }} placeholder="Kenapa di-skip?" />

        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...ghostBtnStyle, flex: 1, justifyContent: 'center' }}>Batal</button>
          <button
            onClick={() => onConfirm(reason)}
            disabled={!reason.trim()}
            style={{
              flex: 1, height: 46, border: 'none', borderRadius: 11, fontSize: 15, fontWeight: 600,
              cursor: reason.trim() ? 'pointer' : 'not-allowed', fontFamily: 'inherit',
              background: 'var(--color-warning)', color: '#fff', opacity: reason.trim() ? 1 : 0.5,
            }}
          >Skip</button>
        </div>
      </div>
    </div>
  )
}
