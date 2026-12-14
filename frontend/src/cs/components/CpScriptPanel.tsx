// khusus web (T16): panel naskah CP1/CP2. Desktop: kolom di kanan tabel. HP: lembar dari bawah.
import { useEffect, useState, type CSSProperties } from 'react'
import { Check, Copy, MessageCircle, X } from 'lucide-react'
import type { ScheduleRow, ScheduleTable } from '../lib/scheduleQueries'
import { STAGE_CP } from '../lib/checkpoints'
import { waLink } from '../lib/phone'
import { fillScript, scriptWarnings, type CpScriptSet } from '../lib/cpScripts'
import { getActiveBrand } from '../../lib/brandStore'
import { ghostBtnStyle, primaryBtnStyle } from '../../lib/styles'

export type ScriptLoad = { state: 'loading' } | { state: 'error' } | { state: 'ready', set: CpScriptSet }

const VAR_STYLE: CSSProperties = { background: '#EEF2FF', color: '#3730A3', borderRadius: 4, padding: '1px 4px', fontWeight: 600 }
const MISS_STYLE: CSSProperties = { background: '#FFF7ED', color: '#9A3412', borderRadius: 4, padding: '1px 4px', fontWeight: 600 }
const WARN_BOX: CSSProperties = { background: '#FFF7ED', border: '1px solid #FED7AA', color: '#9A3412', borderRadius: 8, padding: '8px 10px', fontSize: 12, lineHeight: 1.45 }
const MUTED: CSSProperties = { fontSize: 13, lineHeight: 1.5, color: 'var(--color-text-secondary)' }

function setLabel(table: ScheduleTable, stage: number): string {
  const b = getActiveBrand()
  const brand = b === 'reglow' ? 'Reglow' : b === 'amura' ? 'Amura' : ''
  return [brand, table === 'onboarding' ? 'Onboarding' : 'Follow Up', STAGE_CP[stage]?.cp ?? ''].filter(Boolean).join(' · ')
}

function ScriptBody({ load, table, row, usedCode, onCopied, onMarkDone, onRetry, mobile }: {
  load: ScriptLoad
  table: ScheduleTable
  row: ScheduleRow
  usedCode: string | null
  onCopied: (code: string) => void
  onMarkDone: () => void
  onRetry: () => void
  mobile: boolean
}) {
  const list = load.state === 'ready' ? load.set.scripts.filter(s => s.stage === row.stage) : []
  const [pick, setPick] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { setCopied(false) }, [row.id, pick])
  const cur = list.find(s => s.code === pick) ?? list.find(s => s.code === usedCode) ?? list[0] ?? null
  const hasPhone = !!row.customer_phone?.trim()
  const btnH = mobile ? 48 : 40

  if (load.state === 'loading') return <p style={{ ...MUTED, margin: 0 }} role="status">Memuat naskah {setLabel(table, row.stage)}...</p>
  if (load.state === 'error') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={{ ...MUTED, margin: 0 }}>Naskah gagal dimuat. Jadwal tetap bisa kamu tandai selesai, tapi tanpa catatan naskah.</p>
        <button type="button" onClick={onRetry} style={{ ...ghostBtnStyle, minHeight: 44, justifyContent: 'center' }}>Muat ulang naskah</button>
        <button type="button" onClick={onMarkDone} style={{ ...primaryBtnStyle, minHeight: btnH }}>Tandai selesai</button>
      </div>
    )
  }

  const filled = cur ? fillScript(cur.body, row, load.set) : null
  const warnings = cur ? scriptWarnings(cur.body, row, load.set) : []
  const used = list.find(s => s.code === usedCode)

  async function copy() {
    if (!cur || !filled) return
    try { await navigator.clipboard.writeText(filled.plain) } catch { return }
    setCopied(true)
    onCopied(cur.code)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {list.length === 0 ? (
        <p style={{ ...MUTED, margin: 0 }}>Belum ada naskah, tulis sendiri dulu. Setelah pesan terkirim, tandai selesai seperti biasa.</p>
      ) : (
        <>
          {list.length > 1 && (
            <div role="radiogroup" aria-label="Pilih naskah" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {list.map(s => {
                const on = s === cur
                return (
                  <button key={s.code} type="button" role="radio" aria-checked={on} onClick={() => setPick(s.code)} style={{
                    minHeight: 44, padding: '0 12px', borderRadius: 8, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                    border: `1px solid ${on ? '#4F46E5' : 'var(--color-border)'}`, background: on ? '#EEF2FF' : 'var(--color-surface)',
                    color: on ? '#3730A3' : 'var(--color-text-primary)', fontWeight: on ? 600 : 500,
                  }}>{s.code}{s.angle ? ` · ${s.angle}` : ''}</button>
                )
              })}
            </div>
          )}
          {list.length === 1 && cur && <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>{cur.code}{cur.angle ? ` · ${cur.angle}` : ''}</div>}
          {filled && (
            <div style={{ border: '1px solid var(--color-border)', borderRadius: 10, padding: 12, fontSize: 14, lineHeight: 1.6, color: 'var(--color-text-primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {filled.segments.map((g, i) => <span key={i} style={g.kind === 'var' ? VAR_STYLE : g.kind === 'missing' ? MISS_STYLE : undefined}>{g.text}</span>)}
            </div>
          )}
          {warnings.map(w => <div key={w} role="note" style={WARN_BOX}>{w}</div>)}
          <button type="button" onClick={copy} style={{ ...ghostBtnStyle, minHeight: btnH, justifyContent: 'center', color: copied ? 'var(--color-success)' : undefined }}>
            {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Tersalin' : 'Salin naskah'}
          </button>
        </>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button type="button" disabled={!hasPhone} onClick={() => window.open(waLink(row.customer_phone!), '_blank', 'noopener')}
          style={{ ...ghostBtnStyle, minHeight: btnH, justifyContent: 'center', opacity: hasPhone ? 1 : 0.5, cursor: hasPhone ? 'pointer' : 'not-allowed' }}>
          <MessageCircle size={15} /> Buka chat WA
        </button>
        <button type="button" onClick={onMarkDone} style={{ ...primaryBtnStyle, minHeight: btnH }}>Tandai selesai</button>
      </div>
      {list.length > 0 && (
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {used ? `Naskah tersalin: ${used.code}${used.angle ? ` · ${used.angle}` : ''}` : 'Belum ada naskah yang disalin'}
        </div>
      )}
    </div>
  )
}

/** Kolom kanan desktop. */
export function CpScriptAside({ load, table, row, cpLabel, usedCode, onCopied, onMarkDone, onRetry }: {
  load: ScriptLoad
  table: ScheduleTable
  row: ScheduleRow | null
  cpLabel: string
  usedCode: string | null
  onCopied: (code: string) => void
  onMarkDone: (row: ScheduleRow) => void
  onRetry: () => void
}) {
  return (
    <aside aria-label="Naskah WA" style={{
      position: 'sticky', top: 16, alignSelf: 'start', background: 'var(--color-surface)', border: '1px solid var(--color-border)',
      borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 'calc(100vh - 32px)', overflowY: 'auto',
    }}>
      {row ? (
        <>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{row.customer_name ?? 'Tanpa nama'}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>{setLabel(table, row.stage)}</div>
          </div>
          {row.status !== 'belum' ? (
            <p style={{ ...MUTED, margin: 0 }}>Jadwal ini sudah {row.status === 'skip' ? 'di-skip' : 'ditandai selesai'}.</p>
          ) : (
            <ScriptBody key={row.id} load={load} table={table} row={row} usedCode={usedCode} onCopied={onCopied} onMarkDone={() => onMarkDone(row)} onRetry={onRetry} mobile={false} />
          )}
        </>
      ) : (
        <p style={{ ...MUTED, margin: 0 }}>Pilih customer di tabel untuk melihat naskah {cpLabel} yang sudah terisi nama, produk, dan resinya.</p>
      )}
    </aside>
  )
}

/** Lembar bawah HP. Tutup dengan tombol X, ketuk latar, atau Escape. */
export function CpScriptSheet({ load, table, row, usedCode, onCopied, onMarkDone, onRetry, onClose }: {
  load: ScriptLoad
  table: ScheduleTable
  row: ScheduleRow
  usedCode: string | null
  onCopied: (code: string) => void
  onMarkDone: (row: ScheduleRow) => void
  onRetry: () => void
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 900, display: 'flex', alignItems: 'flex-end' }}>
      <div role="dialog" aria-modal="true" aria-label={`Naskah ${row.customer_name ?? ''}`} onClick={e => e.stopPropagation()} style={{
        width: '100%', maxHeight: '88dvh', overflowY: 'auto', background: 'var(--color-surface)', borderRadius: '18px 18px 0 0',
        padding: '16px 16px calc(16px + env(safe-area-inset-bottom))', display: 'flex', flexDirection: 'column', gap: 12,
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{row.customer_name ?? 'Tanpa nama'}</div>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>{setLabel(table, row.stage)}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup naskah" style={{ width: 44, height: 44, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-text-secondary)' }}><X size={20} /></button>
        </div>
        <ScriptBody load={load} table={table} row={row} usedCode={usedCode} onCopied={onCopied} onMarkDone={() => onMarkDone(row)} onRetry={onRetry} mobile />
      </div>
    </div>
  )
}
