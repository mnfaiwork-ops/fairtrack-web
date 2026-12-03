import { useEffect, useState } from 'react'
import { api, qs } from '../../web/api'
import { cardStyle } from '../../lib/styles'

interface CsDailyRevenue {
  today_iso: string
  yesterday_iso: string
  today_gmv: number
  today_orders: number
  yesterday_gmv: number
  yesterday_orders: number
  daily_target: number
}

function formatRupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

export default function CsDailyRevenueCard({ brand }: { brand: string }) {
  const [data, setData] = useState<CsDailyRevenue | null>(null)

  useEffect(() => {
    let alive = true
    api.get<CsDailyRevenue>(`/cs/dashboard/daily-revenue${qs({ brand: brand || undefined })}`)
      .then(res => { if (alive) setData(res) })
      .catch(() => { if (alive) setData(null) })
    return () => { alive = false }
  }, [brand])

  if (!data) return null

  const vsYestPct = data.yesterday_gmv > 0
    ? ((data.today_gmv - data.yesterday_gmv) / data.yesterday_gmv) * 100
    : null
  const targetPct = data.daily_target > 0 ? (data.today_gmv / data.daily_target) * 100 : null
  const hit = targetPct !== null && targetPct >= 100
  const diffTarget = data.daily_target > 0 ? data.today_gmv - data.daily_target : 0

  return (
    <div style={{
      ...cardStyle,
      padding: '18px 20px',
      borderColor: hit ? 'rgba(22, 163, 74, 0.45)' : undefined,
      display: 'flex',
      flexDirection: 'column',
      gap: 12,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', color: 'var(--color-text-secondary)', textTransform: 'uppercase' }}>
          ● Omzet Kamu Hari Ini ({data.today_iso}) · Cutoff 14:00 WIB
        </span>
        {hit ? (
          <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: 'rgba(22, 163, 74, 0.14)', color: '#15803D' }}>
            ✓ TARGET HARIAN TERCAPAI!
          </span>
        ) : (
          <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
            Update otomatis tiap 5 menit
          </span>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--color-text-primary)', lineHeight: 1.1 }}>
          {formatRupiah(data.today_gmv)}
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
          {data.today_orders} order sah
          {vsYestPct !== null && (
            <span style={{ marginLeft: 8, color: vsYestPct >= 0 ? '#15803D' : '#DC2626', fontWeight: 700 }}>
              {vsYestPct >= 0 ? '▲ +' : '▼ '}{vsYestPct.toFixed(0)}% vs kemarin
            </span>
          )}
        </span>
      </div>

      {data.daily_target > 0 && targetPct !== null && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, gap: 8, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--color-text-secondary)', fontWeight: 600 }}>
              Target harianmu: {formatRupiah(data.daily_target)}
            </span>
            <span style={{ fontWeight: 700, color: hit ? '#15803D' : 'var(--color-primary)' }}>
              {targetPct.toFixed(1).replace('.', ',')}% ({hit ? `+${formatRupiah(diffTarget)} di atas target` : `Kurang ${formatRupiah(Math.abs(diffTarget))}`})
            </span>
          </div>
          <div style={{ height: 9, borderRadius: 999, background: hit ? 'rgba(22, 163, 74, 0.16)' : 'var(--color-surface-alt)', overflow: 'hidden' }}>
            <div style={{
              height: '100%',
              width: `${Math.min(100, Math.max(0, targetPct))}%`,
              background: hit ? '#16A34A' : 'var(--color-primary)',
              borderRadius: 999,
              transition: 'width 0.3s ease',
            }} />
          </div>
        </div>
      )}
    </div>
  )
}
