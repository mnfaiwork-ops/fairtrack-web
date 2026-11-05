import { Target } from 'lucide-react'
import type { TargetStatus } from '../lib/dashboardQueries'

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function signed(n: number): string {
  return `${n >= 0 ? '+' : '−'}${rupiah(Math.abs(n))}`
}

function dayMonth(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })
}

function monthName(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
}

const boxStyle: React.CSSProperties = {
  flex: '1 1 200px', padding: '12px 14px', borderRadius: 10, background: 'var(--color-surface-alt)',
  display: 'flex', flexDirection: 'column', gap: 4,
}
const boxLabel: React.CSSProperties = { fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }

// The month's GMV Finance against this CS's target, read exactly like the Lead reads the CS Performa
// row: realised up to the last day closed at 14:00, against the target share due by that day.
export default function TargetCard({ status }: { status: TargetStatus | null }) {
  const card: React.CSSProperties = {
    background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12,
    padding: 18, boxShadow: 'var(--shadow-sm)', display: 'flex', flexDirection: 'column', gap: 14,
  }
  if (!status) return <div style={card}><div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Memuat target…</div></div>

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <Target size={15} color="var(--color-primary)" />
      <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>
        Target omzet {monthName(status.month)}
      </h2>
    </div>
  )

  if (status.monthTarget == null) {
    return (
      <div style={card}>
        {header}
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>
          Belum ada target untuk {monthName(status.month)}. Isi di Pengaturan › Target Omzet, atau tunggu file To Do dari Lead yang membawa target.
        </div>
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          GMV Finance {dayMonth(status.from)}–{dayMonth(status.to)}: <strong style={{ color: 'var(--color-text-primary)' }}>{rupiah(status.actual)}</strong> · vs tanggal sama bulan lalu {signed(status.actual - status.prev)}
        </div>
      </div>
    )
  }

  const target = status.monthTarget
  const ahead = (status.vsTarget ?? 0) >= 0
  const filled = Math.min(status.actual / target, 1) * 100
  const marker = Math.min((status.expected ?? 0) / target, 1) * 100
  const remaining = Math.max(target - status.actual, 0)
  const vsPrev = status.actual - status.prev

  return (
    <div style={card}>
      {header}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, color: ahead ? 'var(--color-success)' : 'var(--color-danger)' }}>
          {signed(status.vsTarget ?? 0)}
        </span>
        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {ahead ? 'di atas' : 'di bawah'} posisi seharusnya sampai {dayMonth(status.to)} ({status.elapsedDays} dari {status.totalDays} hari kerja)
        </span>
      </div>

      <div>
        <div style={{ position: 'relative', height: 10, background: 'var(--color-border)', borderRadius: 999 }}>
          <div style={{ width: `${filled}%`, height: '100%', borderRadius: 999, background: ahead ? 'var(--color-success)' : 'var(--color-primary)' }} />
          <div
            title={`Posisi seharusnya: ${rupiah(status.expected ?? 0)}`}
            style={{ position: 'absolute', top: -4, left: `calc(${marker}% - 1px)`, width: 2, height: 18, background: 'var(--color-text-primary)', borderRadius: 1 }}
          />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontSize: 12, color: 'var(--color-text-secondary)' }}>
          <span>GMV Finance <strong style={{ color: 'var(--color-text-primary)' }}>{rupiah(status.actual)}</strong> ({Math.round((status.actual / target) * 100)}%)</span>
          <span>Target sebulan {rupiah(target)}</span>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <div style={boxStyle}>
          <span style={boxLabel}>Untuk kejar target</span>
          {status.needPerDay != null ? (
            <>
              <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)' }}>{rupiah(status.needPerDay)} per hari kerja</span>
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Sisa {rupiah(remaining)} dalam {status.daysLeft} hari kerja</span>
            </>
          ) : (
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)' }}>
              {remaining === 0 ? 'Target bulan ini sudah tercapai' : 'Tidak ada hari kerja tersisa'}
            </span>
          )}
        </div>
        <div style={boxStyle}>
          <span style={boxLabel}>Vs bulan lalu</span>
          <span style={{ fontSize: 16, fontWeight: 700, color: vsPrev >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>{signed(vsPrev)}</span>
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Tanggal sama bulan lalu: {rupiah(status.prev)}</span>
        </div>
      </div>

      <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
        GMV Finance: harga End User per SKU, termasuk order retur dan cancel, per hari kerja (tutup 14:00). Sama dengan angka CS Performa di FairTrack Lead.
      </div>
    </div>
  )
}
