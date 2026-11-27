import { useEffect, useMemo, useState } from 'react'
import { PackageX } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { getReturHandlingByCs, getProblemOutcome, type ReturHandlingRow, type ProblemOutcome } from '../lib/csActivityQueries'
import { cardStyle } from '../lib/styles'
import { currentMonthRange, monthLabel } from '../lib/monthRange'
import CardTable from './mobile/CardTable'

function rupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

// Every column counts KASUS, not retur. getReturHandlingByCs has no category filter, so packages
// still at the `problem` stage — flagged by the courier, never sent back — are in here alongside
// real returns, and they are the majority. Labels say "kasus" so the numbers are not read as
// "this many parcels came back".
const COLUMNS = [
  { key: 'attempt', label: 'Kasus Dicoba Ulang', color: 'var(--color-warning)', hint: 'Berapa KASUS yang bulan ini ditindak dengan percobaan pengiriman ulang — alert sengaja tetap terbuka sampai ada hasil akhir. Satu kasus dihitung sekali walau dicoba berkali-kali. Termasuk paket yang masih berstatus bermasalah di jalan, belum tentu retur.' },
  { key: 'attemptEvents', label: 'Total Percobaan', color: 'var(--color-warning)', hint: 'Berapa KALI percobaan pengiriman ulang tercatat bulan ini. Satu kasus yang dicoba tiga kali menyumbang 3 di sini dan 1 di kolom sebelumnya. Dihitung dari riwayat penanganan CS (percobaan yang DICATAT CS, bukan percobaan kurir), yang mulai tercatat sejak FairTrack CS 1.0.22 — bulan sebelum itu membaca 0.' },
  { key: 'delivered', label: 'Kembali ke Customer', color: 'var(--color-success)', hint: 'Kasus yang akhirnya berhasil sampai ke customer bulan ini.' },
  { key: 'warehouse', label: 'Kembali ke Gudang', color: 'var(--color-danger)', hint: 'Kasus yang ditutup bulan ini dengan barang kembali ke gudang.' },
  { key: 'pending', label: 'Pending', color: 'var(--color-text-secondary)', hint: 'Masih terbuka sampai hari ini dan belum ada percobaan pengiriman bulan ini — termasuk sisa bulan-bulan sebelumnya, dan sebagian besar adalah paket bermasalah di jalan yang belum ditangani.' },
] as const

/**
 * Case handling per CS for the running month — the four buckets CS reports verbally
 * (percobaan kirim ulang / kembali ke customer / kembali ke gudang / pending) read straight from
 * `return_alerts.resolution`, which fairtrack-cs already writes.
 *
 * "Case", not "return": the query behind it filters on no category at all, so alerts still at the
 * `problem` stage count here too — a parcel the courier flagged that has not come back and may
 * well be delivered. That is the right behaviour (it IS work CS is doing), but it is why none of
 * the labels may say "retur".
 *
 * Activity basis, not cohort: see getReturHandlingByCs. The practical consequence to keep in mind
 * when reading the table is that Pending is a live backlog, not a September number — a CS who
 * inherited 900 open alerts from August shows 900 here on day one of the month.
 */
export default function ReturHandlingPanel({ brand, csRetention }: { brand: Brand | null, csRetention: string | null }) {
  const period = useMemo(currentMonthRange, [])
  const [rows, setRows] = useState<ReturHandlingRow[]>([])
  const [outcome, setOutcome] = useState<ProblemOutcome | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    let cancelled = false
    ;(async () => {
      const [all, problem] = await Promise.all([
        getReturHandlingByCs(brand, period.from, period.to),
        getProblemOutcome(brand, period.from, period.to),
      ])
      if (cancelled) return
      setRows(all)
      setOutcome(problem)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, period])

  const visible = useMemo(
    () => csRetention ? rows.filter(r => r.cs === csRetention) : rows,
    [rows, csRetention]
  )

  const totals = useMemo(() => visible.reduce(
    (acc, r) => ({
      attempt: acc.attempt + r.attempt,
      attemptEvents: acc.attemptEvents + r.attemptEvents,
      delivered: acc.delivered + r.delivered,
      warehouse: acc.warehouse + r.warehouse,
      pending: acc.pending + r.pending,
      unknown: acc.unknown + r.unknown,
    }),
    { attempt: 0, attemptEvents: 0, delivered: 0, warehouse: 0, pending: 0, unknown: 0 }
  ), [visible])

  return (
    <div style={{ ...cardStyle, padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <PackageX size={15} color="var(--color-text-secondary)" />
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Penanganan Paket Bermasalah &amp; Retur — {monthLabel(period.from)}</h2>
      </div>
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
        {csRetention ? `Difokuskan ke ${csRetention}. ` : 'Total tim, dengan rincian per CS di bawah. '}
        Kolom kerja dihitung dari tanggal CS menanganinya bulan ini; Pending adalah sisa yang masih terbuka sampai hari ini, termasuk carry-over bulan lalu.
        &ldquo;Kasus Dicoba Ulang&rdquo; menghitung kasusnya, &ldquo;Total Percobaan&rdquo; menghitung berapa kali dicoba.
        Termasuk paket yang masih bermasalah di jalan dan belum tentu jadi retur.
      </p>

      {!loading && outcome != null && outcome.total > 0 && (() => {
        // Rate over DECIDED cases only (saved + lost). See getProblemOutcome: on a running month
        // most of the cohort is still in the air, and dividing by the total would report a rate
        // that climbs all month without anything actually improving.
        const decided = outcome.saved + outcome.lost
        const rate = decided > 0 ? (outcome.saved / decided) * 100 : null
        return (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', padding: '10px 12px', marginBottom: 14, borderRadius: 9, background: 'var(--color-success-subtle)' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-success)' }}>
              Diselamatkan {rate != null ? `${rate.toFixed(1).replace('.', ',')}%` : '—'}
            </span>
            <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
              {outcome.saved} dari {decided} paket bermasalah yang sudah ada hasilnya tetap sampai ke customer
              {outcome.open > 0 && ` · ${outcome.open} masih berjalan (${rupiah(outcome.openValue)})`}
              {' · '}cohort order sampai {outcome.maturityCutoff}, yang lebih baru belum sempat selesai
            </span>
          </div>
        )
      })()}

      {loading ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Memuat...</div>
      ) : visible.length === 0 ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada data retur.</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            {COLUMNS.map(c => (
              <div key={c.key} title={c.hint} style={{
                flex: '1 1 150px', border: '1px solid var(--color-border)', borderRadius: 11,
                padding: '10px 12px', background: 'var(--color-surface-alt)',
              }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>{c.label}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: c.color }}>{totals[c.key]}</div>
              </div>
            ))}
          </div>

          {totals.unknown > 0 && (
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 10 }}>
              {totals.unknown} retur ditutup bulan ini tanpa status akhir — tidak masuk keempat kolom di atas. Biasanya baris lama dari sebelum status akhir wajib diisi.
            </div>
          )}

          {!csRetention && (
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                    {COLUMNS.map(c => (
                      <th key={c.key} title={c.hint} style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(r => (
                    <tr key={r.cs} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '8px 10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.cs}</td>
                      {COLUMNS.map(c => (
                        <td key={c.key} style={{ padding: '8px 10px', textAlign: 'right', color: r[c.key] > 0 ? c.color : 'var(--color-text-muted)' }}>{r[c.key]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
          )}
        </>
      )}
    </div>
  )
}
