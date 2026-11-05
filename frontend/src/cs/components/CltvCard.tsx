import { useEffect, useState } from 'react'
import { fallbackHint, getCltvCard, type DataQuality } from '../lib/dashboardQueries'
import { summarizeTrend, type TrendSummary } from '../../lib/cltvMath'

function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
}

function StatLine({ label, value, hint }: { label: string, value: string, hint?: string }) {
  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)', marginTop: 2 }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2 }}>{hint}</div>}
    </div>
  )
}

// Lead's Dashboard CLTV card, over the customers this CS brought in: a customer whose first order
// in this database is already a repeat order started elsewhere and stays out of the cohort.
export default function CltvCard({ brand }: { brand: 'amura' | 'reglow' }) {
  const [summary, setSummary] = useState<TrendSummary | null>(null)
  const [quality, setQuality] = useState<DataQuality | null>(null)
  const [empty, setEmpty] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    ;(async () => {
      try {
        const [rows, q] = await Promise.all([getCohortTrend(brand), getDataQuality(brand)])
        if (cancelled) return
        setSummary(summarizeTrend(rows))
        setEmpty(rows.length === 0)
        setQuality(q)
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [brand, version])

  return (
    <div style={{
      flex: '1 1 300px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12,
      padding: 16, boxShadow: 'var(--shadow-sm)', display: 'flex', flexDirection: 'column', gap: 12,
    }}>
      <div>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>CLTV (versi Finance)</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: 0 }}>
          {brand === 'amura' ? 'Amura' : 'Reglow'} · customer dari CS New-mu, per bulan order pertama{fallbackHint(quality)}
        </p>
      </div>
      {error ? (
        <div style={{ fontSize: 12, color: 'var(--color-danger)' }}>Gagal memuat CLTV: {error}</div>
      ) : loading ? (
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Memuat…</div>
      ) : empty ? (
        <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
          {running ? 'CLTV sedang dihitung…' : 'Belum ada data CLTV. Import file warehouse dulu.'}
        </div>
      ) : (
        <>
          {running && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>CLTV sedang dihitung…</div>}
          <StatLine
            label="CLTV 12 bulan"
            value={summary?.latest12m ? rupiah(summary.latest12m.cltv) : 'Belum matang'}
            hint={summary?.latest12m
              ? `Cohort ${monthLabel(summary.latest12m.month)}${summary.prev12mAvg != null ? ` · rata-rata 3 bulan sebelumnya ${rupiah(summary.prev12mAvg)}` : ''}`
              : 'Belum ada cohort yang genap 12 bulan'}
          />
          <StatLine
            label="Beli lagi dalam 3 bulan"
            value={summary?.latestRepeat3m ? `${(summary.latestRepeat3m.rate * 100).toFixed(1).replace('.', ',')}%` : '—'}
            hint={summary?.latestRepeat3m ? `Cohort ${monthLabel(summary.latestRepeat3m.month)}` : undefined}
          />
          <StatLine
            label="Nilai per pembelian"
            value={summary?.latest12m ? rupiah(summary.latest12m.aov) : '—'}
          />
        </>
      )}
    </div>
  )
}
