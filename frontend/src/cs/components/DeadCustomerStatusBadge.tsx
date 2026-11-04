import type { DeadCustomerStatus } from '../lib/deadCustomerQueries'

export const DEAD_STATUS_META: Record<DeadCustomerStatus, { label: string, bg: string, color: string }> = {
  belum_ditindak: { label: 'Belum Ditindak', bg: 'var(--color-surface-alt)', color: 'var(--color-text-secondary)' },
  sedang_diselamatkan: { label: 'Sedang Diselamatkan', bg: 'var(--color-warning-subtle)', color: 'var(--color-warning)' },
  terselamatkan: { label: 'Terselamatkan', bg: 'var(--color-success-subtle)', color: 'var(--color-success)' },
  lost: { label: 'Lost', bg: 'var(--color-danger-subtle)', color: 'var(--color-danger)' },
}

export const DEAD_STATUS_ORDER: DeadCustomerStatus[] = [
  'belum_ditindak', 'sedang_diselamatkan', 'terselamatkan', 'lost',
]

export default function DeadCustomerStatusBadge({ status }: { status: DeadCustomerStatus }) {
  const meta = DEAD_STATUS_META[status]
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 9px', borderRadius: 7,
      fontSize: 11, fontWeight: 700, background: meta.bg, color: meta.color,
    }}>
      {meta.label}
    </span>
  )
}
