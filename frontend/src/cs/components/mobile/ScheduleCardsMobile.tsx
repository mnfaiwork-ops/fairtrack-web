import { useState } from 'react'
import { Check, Copy, FileText, MessageCircle } from 'lucide-react'
import type { ScheduleRow } from '../../lib/scheduleQueries'
import type { OptionalColumn } from '../../lib/tableColumns'
import { stageLabel, STAGE_CP, isReadOnlyStage } from '../../lib/checkpoints'
import { PRIORITY_LABEL, type PriorityTier } from '../../lib/priority'
import { waLink, waNumber } from '../../lib/phone'
import { hasScriptStage } from '../../lib/cpScripts'
import { MBadge, MEmpty, mBtn, mBtnPrimary, mCard } from './ui'

const PRIORITY: Record<PriorityTier, { bg: string, fg: string }> = {
  tinggi: { bg: 'var(--color-success-subtle)', fg: 'var(--color-success)' },
  sedang: { bg: 'var(--color-warning-subtle)', fg: 'var(--color-text-primary)' },
  biasa: { bg: 'var(--color-surface-alt)', fg: 'var(--color-text-secondary)' },
}

function statusText(row: ScheduleRow): string {
  if (row.status === 'belum' && isReadOnlyStage(row.stage)) {
    return row.broadcast_source === 'kirimdev' ? 'Terkirim Kirimdev' : row.broadcast_source ? 'Terkirim EverPro' : 'Belum ada data broadcast'
  }
  if (row.status === 'sudah') return row.channel === 'everpro' ? 'Sudah (Everpro)' : 'Sudah (Organic)'
  return row.status === 'skip' ? 'Skip' : 'Belum'
}

function due(row: ScheduleRow): { text: string, bg: string, fg: string, line: string } {
  const n = row.sisa_hari
  if (row.status !== 'belum' || isReadOnlyStage(row.stage)) return { text: row.scheduled_date.slice(0, 10), bg: 'var(--color-surface-alt)', fg: 'var(--color-text-secondary)', line: 'var(--color-border)' }
  if (n < 0) return { text: `Telat ${Math.abs(n)} hari`, bg: 'var(--color-danger-subtle)', fg: 'var(--color-danger)', line: 'var(--color-danger)' }
  if (n === 0) return { text: 'Hari ini', bg: 'var(--color-warning-subtle)', fg: 'var(--color-text-primary)', line: 'var(--color-border)' }
  return { text: `${n} hari lagi`, bg: 'var(--color-surface-alt)', fg: 'var(--color-text-secondary)', line: 'var(--color-border)' }
}

function CopyBtn({ text, label }: { text: string, label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button type="button" aria-label={label} onClick={async () => {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }} style={{ ...mBtn, width: 44, padding: 0, flexShrink: 0, color: copied ? 'var(--color-success)' : 'var(--color-text-secondary)' }}>
      {copied ? <Check size={16} /> : <Copy size={16} />}
    </button>
  )
}

/** Daftar Onboarding / Follow Up versi HP: satu kartu per customer, aksi langsung di kartu. */
export default function ScheduleCardsMobile({ rows, showOrganicContact, hiddenColumns, selected, onToggleSelect, onMarkDone, onSkip, onNaskah }: {
  rows: ScheduleRow[]
  showOrganicContact: boolean
  hiddenColumns: Set<OptionalColumn>
  selected: Set<number>
  onToggleSelect: (id: number) => void
  onMarkDone: (row: ScheduleRow) => void
  onSkip: (row: ScheduleRow) => void
  /** khusus web (T16): buka lembar naskah CP1/CP2. */
  onNaskah?: (row: ScheduleRow) => void
}) {
  const show = (c: OptionalColumn) => !hiddenColumns.has(c)
  if (rows.length === 0) return <MEmpty>Tidak ada data.</MEmpty>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {rows.map(row => {
        const readOnly = isReadOnlyStage(row.stage)
        const d = due(row)
        const hasPhone = !!row.customer_phone?.trim()
        const extra: string[] = []
        if (show('produk') && row.product_summary) extra.push(row.product_summary)
        if (show('awb') && row.stage === 0 && row.awb) extra.push(`Resi ${row.awb}`)
        if (show('broadcast') && row.stage >= 30 && row.broadcast_at) extra.push(`Broadcast ${row.broadcast_at.slice(0, 10)} · ${row.broadcast_source === 'kirimdev' ? 'Kirimdev' : 'EverPro'}`)
        if (show('broadcast') && row.stage < 30 && row.everpro_broadcast_name) extra.push('Pernah di-blast Everpro')
        if (showOrganicContact && show('kontak_organic') && row.last_organic_contact) extra.push(`Kontak organik terakhir ${row.last_organic_contact}`)
        return (
          <article key={row.id} style={{ ...mCard, borderRadius: 18, borderColor: d.line, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {!readOnly && row.status === 'belum' && (
                <input type="checkbox" aria-label={`Pilih ${row.customer_name ?? 'customer'}`} checked={selected.has(row.id)} onChange={() => onToggleSelect(row.id)}
                  style={{ width: 22, height: 22, margin: 0, accentColor: 'var(--color-primary)' }} />
              )}
              <MBadge bg="var(--color-primary-subtle)" fg="var(--color-primary-text)">{stageLabel(row.stage)}</MBadge>
              {row.priority.tier && <MBadge bg={PRIORITY[row.priority.tier].bg} fg={PRIORITY[row.priority.tier].fg}>{PRIORITY_LABEL[row.priority.tier]}</MBadge>}
              <span style={{ marginLeft: 'auto' }}><MBadge bg={d.bg} fg={d.fg}>{d.text}</MBadge></span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', overflowWrap: 'anywhere' }}>{row.customer_name ?? '—'}</div>
                {hasPhone && <div className="font-mono" style={{ marginTop: 2, fontSize: 13, color: 'var(--color-text-secondary)' }}>{row.customer_phone}</div>}
              </div>
              {hasPhone && <CopyBtn text={`wa.me/${waNumber(row.customer_phone!)}`} label="Salin nomor HP" />}
            </div>
            {row.priority.reason && <div style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--color-text-secondary)' }}>{row.priority.reason}</div>}
            {extra.length > 0 && <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--color-text-secondary)' }}>{extra.join(' · ')}</div>}
            {row.status === 'belum' && row.global_last_followup_at && (
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                Pernah dikontak {row.global_last_followup_at.slice(0, 10)}{row.global_last_followup_channel ? ` · ${row.global_last_followup_channel === 'everpro' ? 'Everpro' : 'Organic WA'}` : ''}
              </div>
            )}
            {onNaskah && row.status === 'belum' && hasScriptStage(row.stage) && (
              <button type="button" onClick={() => onNaskah(row)} style={{ ...mBtn, color: '#3730A3', borderColor: '#C7D2FE', background: '#EEF2FF' }}>
                <FileText size={15} /> Buka naskah {STAGE_CP[row.stage]?.cp}
              </button>
            )}
            {row.status === 'belum' && !readOnly ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 0.8fr 1.3fr', gap: 8 }}>
                <button type="button" disabled={!hasPhone} onClick={() => window.open(waLink(row.customer_phone!), '_blank')} style={{ ...mBtn, padding: 0, opacity: hasPhone ? 1 : 0.5 }}>
                  <MessageCircle size={15} /> WA
                </button>
                <button type="button" onClick={() => onSkip(row)} style={{ ...mBtn, padding: 0, color: 'var(--color-warning)' }}>Skip</button>
                <button type="button" onClick={() => onMarkDone(row)} style={{ ...mBtnPrimary, padding: 0 }}><Check size={15} /> Selesai</button>
              </div>
            ) : (
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{statusText(row)}</div>
            )}
          </article>
        )
      })}
    </div>
  )
}
