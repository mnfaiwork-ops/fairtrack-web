import { cardStyle } from '../lib/styles'
import { Skeleton } from './Skeleton'

/** KPI tile used across the Kirimdev tabs: 11px uppercase label, 24px value, optional muted sub line. */
export default function StatCard({ label, value, sub, loading }: { label: string, value: string, sub?: string, loading?: boolean }) {
  return (
    <div style={{ ...cardStyle, padding: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      {loading ? <Skeleton style={{ width: 64, height: 24 }} /> : (
        <>
          <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</div>
          {sub && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>{sub}</div>}
        </>
      )}
    </div>
  )
}
