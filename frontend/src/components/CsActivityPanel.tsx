import { useEffect, useMemo, useState } from 'react'
import { Activity } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { getCsActivityByCs, type CsActivityRow } from '../lib/csActivityQueries'
import { cardStyle } from '../lib/styles'
import { currentMonthRange, monthLabel } from '../lib/monthRange'
import CardTable from './mobile/CardTable'

const COLUMNS = [
  { key: 'onboarding', label: 'Onboarding', hint: 'Kontak onboarding yang sudah diselesaikan bulan ini (Day 0/15/30).' },
  { key: 'follow_up', label: 'Follow Up', hint: 'Follow up bulanan yang sudah diselesaikan bulan ini.' },
  { key: 'manual', label: 'Manual', hint: 'Entri yang dicatat CS sendiri di daily tracker.' },
  { key: 'todo', label: 'To Do', hint: 'Customer yang sudah dikontak dari list To Do — satu baris per customer, bukan per list.' },
] as const

/**
 * "Berapa aktivitas CS bulan ini" — the same four sources Monitor CS's heatmap already blends,
 * counted per CS for the running month instead of per day. One row equals one contact, so a CS's
 * total here is the sum of their cells in the calendar above.
 */
export default function CsActivityPanel({ brand, csRetention }: { brand: Brand | null, csRetention: string | null }) {
  const period = useMemo(currentMonthRange, [])
  const [rows, setRows] = useState<CsActivityRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    let cancelled = false
    ;(async () => {
      const all = await getCsActivityByCs(brand, period.from, period.to)
      if (cancelled) return
      setRows(all)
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
      onboarding: acc.onboarding + r.onboarding,
      follow_up: acc.follow_up + r.follow_up,
      manual: acc.manual + r.manual,
      todo: acc.todo + r.todo,
    }),
    { onboarding: 0, follow_up: 0, manual: 0, todo: 0 }
  ), [visible])

  const grandTotal = totals.onboarding + totals.follow_up + totals.manual + totals.todo

  return (
    <div style={{ ...cardStyle, padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <Activity size={15} color="var(--color-text-secondary)" />
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Aktivitas CS — {monthLabel(period.from)}</h2>
      </div>
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
        {csRetention ? `Difokuskan ke ${csRetention}. ` : 'Total tim, dengan rincian per CS di bawah. '}
        Satu hitungan = satu kontak ke customer, sumbernya sama dengan kalender aktivitas di atas.
      </p>

      {loading ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Memuat...</div>
      ) : visible.length === 0 ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada aktivitas bulan ini.</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            {COLUMNS.map(c => (
              <div key={c.key} title={c.hint} style={{
                flex: '1 1 130px', border: '1px solid var(--color-border)', borderRadius: 11,
                padding: '10px 12px', background: 'var(--color-surface-alt)',
              }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>{c.label}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>{totals[c.key]}</div>
              </div>
            ))}
            <div style={{
              flex: '1 1 130px', border: '1px solid var(--color-primary)', borderRadius: 11,
              padding: '10px 12px', background: 'var(--color-primary-subtle)',
            }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', marginBottom: 4 }}>Total Aktivitas</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-primary)' }}>{grandTotal}</div>
            </div>
          </div>

          {!csRetention && (
            <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                    {COLUMNS.map(c => (
                      <th key={c.key} title={c.hint} style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>{c.label}</th>
                    ))}
                    <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(r => {
                    const rowTotal = r.onboarding + r.follow_up + r.manual + r.todo
                    return (
                      <tr key={r.cs} style={{ borderTop: '1px solid var(--color-border)' }}>
                        <td style={{ padding: '8px 10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.cs}</td>
                        {COLUMNS.map(c => (
                          <td key={c.key} style={{ padding: '8px 10px', textAlign: 'right', color: r[c.key] > 0 ? 'var(--color-text-secondary)' : 'var(--color-text-muted)' }}>{r[c.key]}</td>
                        ))}
                        <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: 'var(--color-text-primary)' }}>{rowTotal}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table></CardTable>
            </div>
          )}
        </>
      )}
    </div>
  )
}
