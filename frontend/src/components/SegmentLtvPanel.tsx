import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { getSegmentLtv } from '../lib/segmentasiQueries'
import { summarizeSegmentLtv, type SegmentLtvRow } from '../lib/segmentLtv'
import { saveXlsx, fileDateStamp } from '../lib/xlsxSave'
import { cardStyle, ghostBtnStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

interface Props {
  brand: string
  segmentMeta: Record<string, { label: string, color: string }>
  segmentOrder: string[]
}

const rupiah = (n: number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
const num = (n: number) => new Intl.NumberFormat('id-ID').format(n)
const pct = (r: number) => `${(Math.round(r * 1000) / 10).toLocaleString('id-ID')}%`
const dec = (n: number) => n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// Days under two months read better as days; longer spans as months (30.4 days each).
const span = (d: number | null) => d == null ? '–'
  : d < 60 ? `${Math.round(d)} hari`
  : `${(d / 30.4).toLocaleString('id-ID', { maximumFractionDigits: 1 })} bln`

// The order-count bands match the order-count tiers in rfmSegment.ts assignSegment (1, 2-3, 4-5, 6+), with 2 and 3
// split apart because the first repeat is the step the retention team pushes hardest.
const FREQ_BANDS: { key: 'f1' | 'f2' | 'f3' | 'f4_5' | 'f6_plus', label: string }[] = [
  { key: 'f1', label: '1x' },
  { key: 'f2', label: '2x' },
  { key: 'f3', label: '3x' },
  { key: 'f4_5', label: '4-5x' },
  { key: 'f6_plus', label: '6x+' },
]

const th = { padding: '8px 10px', fontWeight: 600, whiteSpace: 'nowrap' } as const
const td = { padding: '10px', whiteSpace: 'nowrap' } as const
const right = { textAlign: 'right' } as const

export default function SegmentLtvPanel({ brand, segmentMeta, segmentOrder }: Props) {
  const [data, setData] = useState<{ rows: SegmentLtvRow[], total: SegmentLtvRow } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stale = false
    setData(null)
    setError(null)
    getSegmentLtv(brand)
      .then(raw => { if (!stale) setData(summarizeSegmentLtv(raw, segmentOrder)) })
      .catch(e => { if (!stale) setError(e instanceof Error ? e.message : String(e)) })
    return () => { stale = true }
  }, [brand])

  const label = (seg: string) => seg === 'total' ? 'Total' : segmentMeta[seg]?.label ?? seg

  async function exportXlsx() {
    if (!data) return
    const rows = [...data.rows, data.total].map(r => ({
      Segmen: label(r.segment),
      Pelanggan: r.customers,
      '% Pelanggan': Math.round(r.customerShare * 1000) / 10,
      'Total Order': r.orders,
      'Frekuensi (order/pelanggan)': Math.round(r.frequency * 100) / 100,
      AOV: Math.round(r.aov),
      'LTV per Pelanggan': Math.round(r.ltv),
      'Total Omzet': Math.round(r.revenue),
      '% Omzet': Math.round(r.revenueShare * 1000) / 10,
      'Repeat Rate %': Math.round(r.repeatRate * 1000) / 10,
      'Lifespan Repeat (hari)': r.lifespanDays == null ? null : Math.round(r.lifespanDays),
      'Jarak Beli (hari)': r.gapDays == null ? null : Math.round(r.gapDays),
      ...Object.fromEntries(FREQ_BANDS.map(b => [`Pelanggan ${b.label}`, r[b.key]])),
      'Tanpa order valid': r.f0,
    }))
    await saveXlsx(`LTV_per_Segmen_${brand}_${fileDateStamp()}.xlsx`, [{ name: 'LTV per Segmen', rows }])
  }

  return (
    <div style={{ ...cardStyle, padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>LTV & Frekuensi per Segmen</h2>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4, maxWidth: 720 }}>
            LTV per pelanggan = AOV × frekuensi = total omzet ÷ jumlah pelanggan. Lifespan = lama dari order pertama
            sampai terakhir, Jarak Beli = rata-rata jarak antar order; keduanya hanya untuk pelanggan 2x order ke atas.
            Dihitung dari order yang sama dengan RFM (tanpa order batal dan retur), sepanjang data yang ada.
          </div>
        </div>
        <button onClick={exportXlsx} disabled={!data} style={{ ...ghostBtnStyle, height: 36, fontSize: 13 }}>
          <Download size={14} /> Export
        </button>
      </div>

      {error && <div style={{ padding: 16, color: 'var(--color-danger)', fontSize: 13 }}>Gagal memuat: {error}</div>}
      {!error && !data && <div style={{ padding: 16, color: 'var(--color-text-muted)', fontSize: 13 }}>Memuat…</div>}
      {data && (
        <div style={{ overflowX: 'auto' }}>
          <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                <th style={th}>Segmen</th>
                <th style={{ ...th, ...right }}>Pelanggan</th>
                <th style={{ ...th, ...right }}>Total Order</th>
                <th style={{ ...th, ...right }} title="Rata-rata order per pelanggan">Frekuensi</th>
                <th style={{ ...th, ...right }} title="Rata-rata nilai per order">AOV</th>
                <th style={{ ...th, ...right }} title="AOV × Frekuensi">LTV / Pelanggan</th>
                <th style={{ ...th, ...right }}>Total Omzet</th>
                <th style={{ ...th, ...right }} title="Pelanggan dengan 2 order atau lebih">Repeat</th>
                <th style={{ ...th, ...right }} title="Rata-rata lama dari order pertama sampai order terakhir, pelanggan 2x order ke atas">Lifespan</th>
                <th style={{ ...th, ...right }} title="Rata-rata jarak antar order, pelanggan 2x order ke atas">Jarak Beli</th>
                {FREQ_BANDS.map(b => <th key={b.key} style={{ ...th, ...right }} title={`Pelanggan dengan ${b.label} order`}>{b.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...data.rows, data.total].map(r => {
                const isTotal = r.segment === 'total'
                const color = segmentMeta[r.segment]?.color
                return (
                  <tr key={r.segment} style={{
                    borderTop: isTotal ? '2px solid var(--color-border)' : '1px solid var(--color-border)',
                    fontWeight: isTotal ? 700 : 400, color: 'var(--color-text-primary)',
                  }}>
                    <td style={{ ...td, fontWeight: 600 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        {color && <span style={{ width: 8, height: 8, borderRadius: 2, background: color }} />}
                        {label(r.segment)}
                      </span>
                    </td>
                    <td style={{ ...td, ...right }}>
                      {num(r.customers)}
                      {!isTotal && <span style={{ color: 'var(--color-text-muted)', fontSize: 11, marginLeft: 6 }}>{pct(r.customerShare)}</span>}
                    </td>
                    <td style={{ ...td, ...right }}>{num(r.orders)}</td>
                    <td style={{ ...td, ...right }}>{dec(r.frequency)}x</td>
                    <td style={{ ...td, ...right }}>{rupiah(r.aov)}</td>
                    <td style={{ ...td, ...right, fontWeight: 700 }}>{rupiah(r.ltv)}</td>
                    <td style={{ ...td, ...right }}>
                      {rupiah(r.revenue)}
                      {!isTotal && <span style={{ color: 'var(--color-text-muted)', fontSize: 11, marginLeft: 6 }}>{pct(r.revenueShare)}</span>}
                    </td>
                    <td style={{ ...td, ...right }}>{pct(r.repeatRate)}</td>
                    <td style={{ ...td, ...right }}>{span(r.lifespanDays)}</td>
                    <td style={{ ...td, ...right }}>{span(r.gapDays)}</td>
                    {FREQ_BANDS.map(b => (
                      <td key={b.key} style={{ ...td, ...right, color: r[b.key] === 0 ? 'var(--color-text-muted)' : undefined }}>{num(r[b.key])}</td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table></CardTable>
          {data.total.f0 > 0 && (
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 8 }}>
              {num(data.total.f0)} pelanggan belum punya order valid (semua ordernya batal atau retur), jadi tidak masuk kolom 1x sampai 6x+.
            </div>
          )}
        </div>
      )}
    </div>
  )
}
