import { CheckCircle2 } from 'lucide-react'
import type { TrackerStatus } from '../lib/trackerQueries'

export const STATUS_META: Record<TrackerStatus, { label: string, bg: string, color: string }> = {
  closing: { label: 'Closing', bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  konsultasi: { label: 'Konsultasi', bg: '#EFF6FF', color: '#3B82F6' },
  follow_up_resi: { label: 'Follow Up Resi', bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
  follow_up_promo: { label: 'Follow Up Promo', bg: '#ECFEFF', color: '#06B6D4' },
  janji_transfer: { label: 'Janji Transfer', bg: '#F5F3FF', color: '#8B5CF6' },
  tidak_respon: { label: 'Tidak Respon', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  komplain_retur: { label: 'Komplain & Retur', bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' },
  lain_lain: { label: 'Lain-lain', bg: 'var(--color-surface-alt)', color: 'var(--color-text-muted)' },
}

export const STATUS_ORDER: TrackerStatus[] = [
  'closing', 'konsultasi', 'follow_up_resi', 'follow_up_promo', 'janji_transfer', 'tidak_respon', 'komplain_retur', 'lain_lain',
]

export default function TrackerStatusBadge({ status }: { status: TrackerStatus }) {
  const meta = STATUS_META[status]
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 9px', borderRadius: 7,
      fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color,
    }}>
      {status === 'closing' && <CheckCircle2 size={11} />}
      {meta.label}
    </span>
  )
}
