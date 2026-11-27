import { useEffect, useMemo, useState } from 'react'
import { AlarmClock } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { getProblemEscalation, type ProblemEscalation } from '../lib/csActivityQueries'
import { cardStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

function rupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

/**
 * Stale `problem` alerts per CS — the lead's escalation queue.
 *
 * Two things this panel refuses to do, both deliberate:
 *
 * 1. It does not fold the backlog into the overdue count. On the day it shipped, 2.790 `problem`
 *    alerts were open and 2.145 of them were already past two weeks — accumulated while no report
 *    showed the stage at all. Counting those as overdue would produce a list nobody can work and
 *    bill a reporting gap to the CS team as a handling failure. Backlog gets its own column, and
 *    it never colours red.
 * 2. It does not rank CS against each other. The spread between CS mostly follows COD share and
 *    delivery area, not effort — the Lincah analysis says so explicitly — so there is no "worst
 *    CS" highlight here, unlike the KPI table above.
 *
 * Ages come from the ORDER date, matching the badge on the Return Alert page.
 */
export default function ProblemEscalationPanel({ brand }: { brand: Brand | null }) {
  const [data, setData] = useState<ProblemEscalation | null>(null)
  const [loading, setLoading] = useState(true)
  const [showBacklog, setShowBacklog] = useState(false)

  useEffect(() => {
    setLoading(true)
    let cancelled = false
    ;(async () => {
      const r = await getProblemEscalation(brand)
      if (cancelled) return
      setData(r)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand])

  const totals = useMemo(() => (data?.rows ?? []).reduce(
    (a, r) => ({
      warn: a.warn + r.warn, warnValue: a.warnValue + r.warnValue,
      overdue: a.overdue + r.overdue, overdueValue: a.overdueValue + r.overdueValue,
      backlog: a.backlog + r.backlog, backlogValue: a.backlogValue + r.backlogValue,
    }),
    { warn: 0, warnValue: 0, overdue: 0, overdueValue: 0, backlog: 0, backlogValue: 0 }
  ), [data])

  // Rows with live work come first; a CS carrying only backlog is noise until the backlog view is
  // opened, so it stays collapsed by default.
  const activeRows = useMemo(
    () => (data?.rows ?? []).filter(r => r.warn > 0 || r.overdue > 0),
    [data]
  )
  const visibleRows = showBacklog ? (data?.rows ?? []) : activeRows

  return (
    <div style={{ ...cardStyle, padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <AlarmClock size={15} color="var(--color-text-secondary)" />
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Eskalasi — Paket Bermasalah Mendem</h2>
      </div>
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
        Alert &ldquo;bermasalah di jalan&rdquo; yang belum ditangani, dihitung dari tanggal order.
        Lewat {data?.warnDays ?? 3} hari perlu dikejar, lewat {data?.overdueDays ?? 7} hari sudah lewat jendela penyelamatan.
        Berlaku untuk order sejak {data?.start ?? '—'}; yang lebih lama masuk kolom backlog dan tidak dihitung sebagai keterlambatan CS.
      </p>

      {loading ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Memuat...</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
            <Stat label={`Lewat ${data?.overdueDays ?? 7} hari`} n={totals.overdue} value={totals.overdueValue} color="var(--color-danger)" bg="var(--color-danger-subtle)" />
            <Stat label={`Lewat ${data?.warnDays ?? 3} hari`} n={totals.warn} value={totals.warnValue} color="var(--color-warning)" bg="var(--color-warning-subtle)" />
            <Stat label="Backlog lama" n={totals.backlog} value={totals.backlogValue} color="var(--color-text-secondary)" bg="var(--color-surface-alt)" />
          </div>

          {totals.overdue === 0 && totals.warn === 0 && (
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
              Belum ada kasus baru yang lewat ambang.
              {totals.backlog > 0 && ` Backlog ${totals.backlog.toLocaleString('id-ID')} kasus masih terbuka dan perlu dibereskan terpisah.`}
            </div>
          )}

          {visibleRows.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Lewat {data?.overdueDays ?? 7} hari</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Lewat {data?.warnDays ?? 3} hari</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Backlog</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Nilai tertahan</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map(r => (
                    <tr key={r.cs} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ padding: '8px 10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.cs}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: r.overdue > 0 ? 700 : 400, color: r.overdue > 0 ? 'var(--color-danger)' : 'var(--color-text-muted)' }}>{r.overdue || '—'}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: r.warn > 0 ? 'var(--color-warning)' : 'var(--color-text-muted)' }}>{r.warn || '—'}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{r.backlog || '—'}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{rupiah(r.overdueValue + r.warnValue + r.backlogValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            </div>
          )}

          {totals.backlog > 0 && (
            <button
              onClick={() => setShowBacklog(v => !v)}
              style={{
                marginTop: 10, border: 'none', background: 'transparent', padding: 0, cursor: 'pointer',
                fontFamily: 'inherit', fontSize: 12, fontWeight: 600, color: 'var(--color-primary)',
              }}
            >
              {showBacklog ? 'Sembunyikan CS yang hanya punya backlog' : 'Tampilkan semua CS termasuk yang hanya punya backlog'}
            </button>
          )}
        </>
      )}
    </div>
  )
}

function Stat({ label, n, value, color, bg }: { label: string, n: number, value: number, color: string, bg: string }) {
  return (
    <div style={{ flex: '1 1 160px', padding: '10px 12px', borderRadius: 9, background: bg }}>
      <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color }}>{n.toLocaleString('id-ID')}</div>
      <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{rupiah(value)}</div>
    </div>
  )
}
