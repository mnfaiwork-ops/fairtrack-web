import { useEffect, useMemo, useState } from 'react'
import { CalendarCheck } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { getFollowUpRecap, type FollowUpRecapRow } from '../lib/followUpRecapQueries'
import { cardStyle } from '../lib/styles'
import DatePicker from './DatePicker'
import { currentMonthRange } from '../lib/monthRange'
import CardTable from './mobile/CardTable'

const COLUMNS = [
  { key: 'onboardingBelum', label: 'Onboarding Belum', tone: 'warn', hint: 'Onboarding yang jatuh tempo di periode ini dan belum dikerjakan.' },
  { key: 'onboardingSudah', label: 'Onboarding Sudah', tone: 'ok', hint: 'Onboarding yang jatuh tempo di periode ini dan sudah dikerjakan.' },
  { key: 'fuBelum', label: 'FU Belum', tone: 'warn', hint: 'Follow up yang jatuh tempo di periode ini dan belum dikerjakan.' },
  { key: 'fuSudah', label: 'FU Sudah', tone: 'ok', hint: 'Follow up yang jatuh tempo di periode ini dan sudah dikerjakan.' },
  { key: 'tracker', label: 'Tracker', tone: 'muted', hint: 'Entri yang dicatat CS sendiri di daily tracker pada periode ini.' },
] as const

const TONE_COLOR: Record<string, string> = {
  warn: 'var(--color-warning)',
  ok: 'var(--color-success)',
  muted: 'var(--color-text-secondary)',
}

/**
 * "Apa yang sudah dan belum CS follow up" for a period, per CS — the answer the Lead needs after
 * importing a Transfer Laporan, where CsActivityPanel (running month, completions only) and the
 * Onboarding & Follow Up Summary (all time, whole team) both miss.
 *
 * Period is free (Dari–Sampai) and defaults to the running month, so the panel is useful before
 * anyone touches the pickers. Bounds are read on the SCHEDULED date — see getFollowUpRecap.
 */
export default function FollowUpRecapPanel({ brand, csRetention }: { brand: Brand | null, csRetention: string | null }) {
  const month = useMemo(currentMonthRange, [])
  const [from, setFrom] = useState(month.from)
  const [to, setTo] = useState(month.to)
  const [rows, setRows] = useState<FollowUpRecapRow[]>([])
  const [loading, setLoading] = useState(true)

  // A half-filled range would silently widen to the whole table, so hold the last complete range
  // and show the panel empty instead until both bounds are back.
  const complete = Boolean(from && to) && from <= to

  useEffect(() => {
    if (!complete) return
    setLoading(true)
    let cancelled = false
    ;(async () => {
      const all = await getFollowUpRecap(brand, from, to)
      if (cancelled) return
      setRows(all)
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, from, to, complete])

  const visible = useMemo(
    () => csRetention ? rows.filter(r => r.cs === csRetention) : rows,
    [rows, csRetention]
  )

  const totals = useMemo(() => visible.reduce(
    (acc, r) => ({
      onboardingBelum: acc.onboardingBelum + r.onboardingBelum,
      onboardingSudah: acc.onboardingSudah + r.onboardingSudah,
      fuBelum: acc.fuBelum + r.fuBelum,
      fuSudah: acc.fuSudah + r.fuSudah,
      tracker: acc.tracker + r.tracker,
    }),
    { onboardingBelum: 0, onboardingSudah: 0, fuBelum: 0, fuSudah: 0, tracker: 0 }
  ), [visible])

  const rowTotal = (r: Omit<FollowUpRecapRow, 'cs'>) => r.onboardingBelum + r.onboardingSudah + r.fuBelum + r.fuSudah + r.tracker
  const grandTotal = rowTotal(totals)
  const totalBelum = totals.onboardingBelum + totals.fuBelum
  const totalSudah = totals.onboardingSudah + totals.fuSudah
  const pctSelesai = (totalBelum + totalSudah) > 0 ? Math.round((totalSudah / (totalBelum + totalSudah)) * 100) : 0

  return (
    <div style={{ ...cardStyle, padding: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <CalendarCheck size={15} color="var(--color-text-secondary)" />
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>Rekap Follow Up per CS</h2>
      </div>
      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 14px' }}>
        {csRetention ? `Difokuskan ke ${csRetention}. ` : 'Total tim, dengan rincian per CS di bawah. '}
        Dihitung dari tanggal <b>jadwal</b> (Onboarding &amp; Follow Up), jadi tugas yang jatuh tempo di periode ini tetap terlihat walau baru dikerjakan belakangan.
      </p>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 5 }}>Dari</div>
          <DatePicker value={from} onChange={setFrom} placeholder="Dari" style={{ width: 150 }} />
        </div>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 5 }}>Sampai</div>
          <DatePicker value={to} onChange={setTo} placeholder="Sampai" style={{ width: 150 }} />
        </div>
        <button
          type="button"
          onClick={() => { setFrom(month.from); setTo(month.to) }}
          style={{
            border: '1px solid var(--color-border)', background: 'transparent', cursor: 'pointer',
            fontFamily: 'inherit', fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)',
            borderRadius: 8, padding: '8px 12px',
          }}
        >Bulan ini</button>
      </div>

      {!complete ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
          Lengkapi tanggal Dari dan Sampai (Dari harus sebelum Sampai).
        </div>
      ) : loading ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Memuat...</div>
      ) : visible.length === 0 ? (
        <div style={{ padding: 20, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada tugas dengan jadwal di periode ini.</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 130px', border: '1px solid var(--color-border)', borderRadius: 11, padding: '10px 12px', background: 'var(--color-surface-alt)' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Belum (Onboarding + FU)</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-warning)' }}>{totalBelum}</div>
            </div>
            <div style={{ flex: '1 1 130px', border: '1px solid var(--color-border)', borderRadius: 11, padding: '10px 12px', background: 'var(--color-surface-alt)' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Sudah (Onboarding + FU)</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-success)' }}>{totalSudah}</div>
            </div>
            <div style={{ flex: '1 1 130px', border: '1px solid var(--color-border)', borderRadius: 11, padding: '10px 12px', background: 'var(--color-surface-alt)' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>% Selesai</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>{pctSelesai}%</div>
            </div>
            <div style={{ flex: '1 1 130px', border: '1px solid var(--color-primary)', borderRadius: 11, padding: '10px 12px', background: 'var(--color-primary-subtle)' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-primary)', marginBottom: 4 }}>Total Tugas</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-primary)' }}>{grandTotal}</div>
            </div>
          </div>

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
                {visible.map(r => (
                  <tr key={r.cs} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ padding: '8px 10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.cs}</td>
                    {COLUMNS.map(c => (
                      <td key={c.key} style={{ padding: '8px 10px', textAlign: 'right', color: r[c.key] > 0 ? TONE_COLOR[c.tone] : 'var(--color-text-muted)' }}>{r[c.key]}</td>
                    ))}
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: 'var(--color-text-primary)' }}>{rowTotal(r)}</td>
                  </tr>
                ))}
                <tr style={{ borderTop: '2px solid var(--color-border)', background: 'var(--color-surface-alt)' }}>
                  <td style={{ padding: '8px 10px', fontWeight: 700, color: 'var(--color-text-primary)' }}>Total</td>
                  {COLUMNS.map(c => (
                    <td key={c.key} style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: 'var(--color-text-primary)' }}>{totals[c.key]}</td>
                  ))}
                  <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: 'var(--color-primary)' }}>{grandTotal}</td>
                </tr>
              </tbody>
            </table></CardTable>
          </div>

          <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '10px 0 0' }}>
            Tugas berstatus <b>skip</b> (customer sudah repeat order / order dibatalkan-retur) tidak dihitung di Belum maupun Sudah. Baris <b>(Tanpa CS)</b> adalah tugas yang CS-nya belum terpetakan.
          </p>
        </>
      )}
    </div>
  )
}
