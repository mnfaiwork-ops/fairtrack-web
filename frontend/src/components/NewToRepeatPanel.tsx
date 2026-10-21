import { useEffect, useMemo, useState } from 'react'
import { Info } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { getConversionByCsPair, type ConversionPairRow } from '../lib/conversionFunnelQueries'
import { cardStyle, selectStyle } from '../lib/styles'

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

function pad2(n: number): string { return n < 10 ? `0${n}` : String(n) }

/** 'YYYY-MM' for the last `n` months, newest first. */
function lastNMonths(n: number): string[] {
  const now = new Date()
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
  })
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

function monthBounds(month: string): { from: string, to: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0)
  return { from: `${month}-01`, to: `${last.getFullYear()}-${pad2(last.getMonth() + 1)}-${pad2(last.getDate())}` }
}

interface CsNewRow {
  csNew: string
  /** Every retention CS this CS-New's cohort is mapped to — one name in the normal case. */
  pairedWith: string[]
  cohort: number
  repeat: number
}

/**
 * "Berapa customer dari Team New yang sudah konversi jadi pembelian lagi" for the CS chosen in
 * Monitor CS's header, broken down by the CS-New who closed the first purchase.
 *
 * Same cohort definition as the Konversi Repeat page (it reuses that page's query): the cohort is
 * anchored on the customer's FIRST purchase falling inside the month, and "converted" means that
 * customer ever came back for a 2nd purchase. Two consequences worth knowing before acting on a
 * number here:
 *
 * - A cohort keeps converting for months after it closes, so a recent month always reads lower
 *   than an old one. The maturity line below the chart says how long the selected month has had
 *   to convert; comparing two months without it is comparing a 2-week-old cohort to a 6-month-old
 *   one.
 * - Customers whose real first purchase predates the import window are dropped from the cohort
 *   entirely rather than re-anchored, so these counts are smaller than a raw customer count.
 */
export default function NewToRepeatPanel({ brand, csRetention }: { brand: Brand | null, csRetention: string | null }) {
  const monthOptions = useMemo(() => lastNMonths(12), [])
  // Defaults to LAST month, not this one: a cohort anchored a few days ago has had no time to
  // come back, and an almost-empty bar reads as a collapse rather than as an immature number.
  const [month, setMonth] = useState<string>(monthOptions[1] ?? monthOptions[0])
  const [pairRows, setPairRows] = useState<ConversionPairRow[]>([])
  const [loading, setLoading] = useState(true)

  const period = useMemo(() => monthBounds(month), [month])

  useEffect(() => {
    if (!brand) { setPairRows([]); setLoading(false); return }
    setLoading(true)
    let cancelled = false
    ;(async () => {
      const rows = await getConversionByCsPair(brand, period.from, period.to)
      if (cancelled) return
      setPairRows(rows)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, period])

  const rows: CsNewRow[] = useMemo(() => {
    const acc = new Map<string, CsNewRow>()
    for (const r of pairRows) {
      if (csRetention && r.csRetention !== csRetention) continue
      let row = acc.get(r.csNew)
      if (!row) { row = { csNew: r.csNew, pairedWith: [], cohort: 0, repeat: 0 }; acc.set(r.csNew, row) }
      row.cohort += r.cohortCount
      row.repeat += r.reached[2]
      if (!row.pairedWith.includes(r.csRetention)) row.pairedWith.push(r.csRetention)
    }
    return [...acc.values()].sort((a, b) => b.cohort - a.cohort)
  }, [pairRows, csRetention])

  const totalCohort = rows.reduce((s, r) => s + r.cohort, 0)
  const totalRepeat = rows.reduce((s, r) => s + r.repeat, 0)
  const totalPct = totalCohort > 0 ? (totalRepeat / totalCohort) * 100 : 0
  const maxCohort = Math.max(...rows.map(r => r.cohort), 1)

  const maturityDays = Math.max(0, Math.floor((Date.now() - new Date(`${period.to}T00:00:00`).getTime()) / 86400000))

  return (
    <section style={{ ...cardStyle, padding: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Konversi Customer Team New</h2>
          <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '3px 0 0' }}>
            {csRetention ? `Pasangan CS ${csRetention}` : 'Semua pasangan'} · cohort {monthLabel(month)}
          </p>
        </div>
        <select
          value={month}
          onChange={e => setMonth(e.target.value)}
          style={{ ...selectStyle, width: 'auto', height: 36, fontSize: 12, padding: '0 28px 0 12px' }}
        >
          {monthOptions.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      </div>

      {!brand ? (
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '24px 0', textAlign: 'center' }}>Pilih brand dulu di header.</p>
      ) : loading ? (
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '24px 0', textAlign: 'center' }}>Memuat…</p>
      ) : rows.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', padding: '24px 0', textAlign: 'center' }}>
          Belum ada customer baru di bulan ini{csRetention ? ` untuk pasangan CS ${csRetention}` : ''}.
        </p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 24, marginBottom: 16, flexWrap: 'wrap' }}>
            <Stat label="Customer baru" value={totalCohort.toLocaleString('id-ID')} />
            <Stat label="Sudah beli lagi" value={totalRepeat.toLocaleString('id-ID')} />
            <Stat label="Konversi" value={`${totalPct.toFixed(1).replace('.', ',')}%`} accent />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {rows.map(r => {
              const pct = r.cohort > 0 ? (r.repeat / r.cohort) * 100 : 0
              return (
                <div key={r.csNew}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12, marginBottom: 4 }}>
                    <span>
                      {r.csNew}
                      {!csRetention && (
                        <span style={{ color: 'var(--color-text-muted)' }}> → {r.pairedWith.join(', ')}</span>
                      )}
                    </span>
                    <span style={{ whiteSpace: 'nowrap' }}>
                      <strong>{r.repeat.toLocaleString('id-ID')}</strong>
                      <span style={{ color: 'var(--color-text-muted)' }}> / {r.cohort.toLocaleString('id-ID')}</span>
                      <span style={{ marginLeft: 8, fontWeight: 700, color: 'var(--color-primary)' }}>{pct.toFixed(1).replace('.', ',')}%</span>
                    </span>
                  </div>
                  {/* The bar's full width is this CS-New's cohort relative to the biggest cohort,
                      and the filled part is the converted share of it — so bar length reads as
                      volume and fill reads as rate, without two separate charts. */}
                  <div style={{ width: `${(r.cohort / maxCohort) * 100}%`, minWidth: 2, height: 12, background: 'var(--color-surface-alt)', borderRadius: 6, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: 'var(--color-primary)', borderRadius: 6 }} />
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 16, fontSize: 11, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
        <Info size={13} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>
          Cohort {monthLabel(month)} sudah punya {maturityDays} hari untuk konversi. Angka bulan yang lebih baru selalu lebih rendah karena cohort-nya belum matang — bandingkan bulan dengan umur yang mirip. Repeat dihitung kapan pun setelah pembelian pertama, tapi dengan jeda minimum 7 hari: order yang dipecah dalam sepekan dianggap satu pembelian, bukan konversi.
        </span>
      </div>
    </section>
  )
}

function Stat({ label, value, accent }: { label: string, value: string, accent?: boolean }) {
  return (
    <div>
      <p style={{ fontSize: 11, color: 'var(--color-text-secondary)', margin: 0 }}>{label}</p>
      <p style={{ fontSize: 22, fontWeight: 700, margin: '2px 0 0', color: accent ? 'var(--color-primary)' : 'var(--color-text-primary)' }}>{value}</p>
    </div>
  )
}
