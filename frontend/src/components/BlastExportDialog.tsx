import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, X } from 'lucide-react'
import { inputStyle, labelStyle, primaryBtnStyle, ghostBtnStyle } from '../lib/styles'
import Select from './Select'
import { CHANNEL_TEXT, type BroadcastChannel } from '../lib/broadcastQueries'

function todayID(): string {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}_${String(d.getMonth() + 1).padStart(2, '0')}_${d.getFullYear()}`
}

/**
 * Asks for the two Label 1 names only when they matter: at export. The file name preview uses the
 * same rule as the export itself (spaces to underscores, "CS" / "Segmen" when left empty).
 */
export default function BlastExportDialog({ count, defaultSegment, defaultCs, exporting, error, onCancel, onSave }: {
  count: number
  defaultSegment: string
  defaultCs: string
  exporting: boolean
  error: string | null
  onCancel: () => void
  onSave: (segmentName: string, csName: string, record: BroadcastChannel | null) => void
}) {
  const [segment, setSegment] = useState(defaultSegment)
  const [cs, setCs] = useState(defaultCs)
  // On by default: a list exported here is the list that goes to Everpro or Kirimdev, and Cek
  // Broadcast can only exclude numbers it has a record of.
  const [record, setRecord] = useState(true)
  const [channel, setChannel] = useState<BroadcastChannel>('everpro')
  const firstRef = useRef<HTMLInputElement>(null)

  useEffect(() => { firstRef.current?.focus() }, [])

  const safe = (v: string, fallback: string) => v.trim().replace(/\s+/g, '_') || fallback
  const filename = `${safe(cs, 'CS')}_-_${safe(segment, 'Segmen')}_${todayID()}.xlsx`

  return (
    <div onKeyDown={e => { if (e.key === 'Escape' && !exporting) onCancel() }} style={{
      position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
    }}>
      <div role="dialog" aria-modal="true" aria-labelledby="blast-export-title" className="focus-scope" style={{
        width: 520, maxWidth: '100%', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 16,
        padding: 24, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 18,
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <h2 id="blast-export-title" style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              Export {count.toLocaleString('id-ID')} customer
            </h2>
            <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Nama di bawah masuk ke kolom Label 1 dan nama file.</div>
          </div>
          <button type="button" aria-label="Tutup" onClick={onCancel} disabled={exporting} style={{
            width: 36, height: 36, borderRadius: 9, border: 'none', background: 'transparent', color: 'var(--color-text-secondary)',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}><X size={18} /></button>
        </div>

        <div>
          <label htmlFor="blast-export-segment" style={labelStyle}>Nama segmen</label>
          <input ref={firstRef} id="blast-export-segment" value={segment} onChange={e => setSegment(e.target.value)} placeholder="cth. Loyal belum order 60 hari" style={inputStyle} />
        </div>
        <div>
          <label htmlFor="blast-export-cs" style={labelStyle}>Nama CS</label>
          <input id="blast-export-cs" value={cs} onChange={e => setCs(e.target.value)} placeholder="cth. Dwi" style={inputStyle} />
        </div>

        <div style={{ padding: '12px 14px', borderRadius: 11, background: 'var(--color-surface-alt)', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>Nama file</div>
          <div className="font-mono" style={{ fontSize: 13, color: 'var(--color-text-primary)', wordBreak: 'break-all' }}>{filename}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Sheet 1 untuk Everpro/Kirimdev, sheet 2 berisi peluang beli lagi untuk tim CRM.</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, color: 'var(--color-text-primary)', cursor: 'pointer' }}>
            <input type="checkbox" checked={record} onChange={e => setRecord(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              Catat ke riwayat broadcast
              <span style={{ display: 'block', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Nomor di file ini terhitung sudah dibroadcast hari ini di Cek Broadcast dan filter Broadcast Internal.
              </span>
            </span>
          </label>
          {record && (
            <div style={{ paddingLeft: 24, maxWidth: 220 }}>
              <div style={labelStyle}>Dikirim lewat</div>
              <Select value={channel} onChange={v => setChannel(v as BroadcastChannel)} style={{ height: 40 }}>
                {(Object.keys(CHANNEL_TEXT) as BroadcastChannel[]).map(c => <option key={c} value={c}>{CHANNEL_TEXT[c]}</option>)}
              </Select>
            </div>
          )}
        </div>

        {error && <div role="alert" style={{ fontSize: 12, color: 'var(--color-danger)' }}>{error}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" onClick={onCancel} disabled={exporting} style={ghostBtnStyle}>Batal</button>
          <button type="button" onClick={() => onSave(segment, cs, record ? channel : null)} disabled={exporting} style={primaryBtnStyle}>
            {exporting ? <Loader2 size={16} className="spin" /> : <><Download size={16} /> Simpan file</>}
          </button>
        </div>
      </div>
    </div>
  )
}
