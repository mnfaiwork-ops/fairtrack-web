import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  getMomDailyComparison, getRunrate, getDailyRunrateTrend, getAvailableMonths, getDefaultMonth,
  type MomDayRow, type RunrateResult, type RunrateTrendPoint, type ScopeBasis,
} from '../lib/momRunrateQueries'
import { getGmvTarget } from '../lib/gmvTargets'
import type { GmvBasis } from '../lib/gmvValue'
import type { RevenueBasis } from '../lib/laporanQueries'
import { cardStyle } from '../lib/styles'
import KpiComparisonChart, { type ComparisonPoint } from '../components/KpiComparisonChart'
import Select from '../components/Select'
import { Skeleton } from '../components/Skeleton'

type Tab = 'mom' | 'runrate'

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

function formatRupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function compact(n: number): string {
  if (Math.abs(n) >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1).replace('.', ',') + ' M'
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace('.', ',') + ' jt'
  if (Math.abs(n) >= 1_000) return Math.round(n / 1_000) + ' rb'
  return String(Math.round(n))
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

// Small pill toggle, shared by the basis and scope switches.
function PillToggle<T extends string>({ value, onChange, options }: {
  value: T
  onChange: (v: T) => void
  options: { value: T, label: string }[]
}) {
  return (
    <div style={{ display: 'inline-flex', border: '1px solid var(--color-border)', borderRadius: 9, overflow: 'hidden' }}>
      {options.map(o => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          style={{
            border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: '7px 12px', fontSize: 12, fontWeight: 600,
            background: value === o.value ? 'var(--color-primary)' : 'transparent',
            color: value === o.value ? '#fff' : 'var(--color-text-secondary)',
          }}
        >{o.label}</button>
      ))}
    </div>
  )
}

function SummaryCard({ title, value, color }: { title: string, value: string, color?: string }) {
  return (
    <div style={{ ...cardStyle, padding: '14px 16px', flex: 1, minWidth: 150 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{title}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: color ?? 'var(--color-text-primary)', letterSpacing: '-0.01em' }}>{value}</div>
    </div>
  )
}

export default function MomRunrate() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)

  const [tab, setTab] = useState<Tab>('mom')
  const [basis, setBasis] = useState<RevenueBasis>('net')
  const [scope, setScope] = useState<ScopeBasis>('retention')
  // 'omzet' = the figure the team's spreadsheet tracks, and the one Sinetrack compares against.
  // GMV_VALUE defaults to 'finance' elsewhere, but finance_value can be NULL for orders imported
  // since the last CLTV refresh, so 'omzet' is both the parity choice and the stable one here.
  const [value] = useState<GmvBasis>('omzet')

  const [months, setMonths] = useState<string[]>([])
  const [curMonth, setCurMonth] = useState<string>('')
  const [cmpMonth, setCmpMonth] = useState<string>('')
  // True sekali user memilih bulan "Banding" sendiri; sejak itu auto-derive berhenti menyentuhnya.
  const [cmpTouched, setCmpTouched] = useState(false)

  const [momRows, setMomRows] = useState<MomDayRow[] | null>(null)
  const [momLoading, setMomLoading] = useState(false)

  const [rr, setRr] = useState<RunrateResult | null>(null)
  const [rrTrend, setRrTrend] = useState<RunrateTrendPoint[]>([])
  const [rrTarget, setRrTarget] = useState<string>('')
  const [rrLoading, setRrLoading] = useState(false)
  const [rrError, setRrError] = useState(false)
  const [monthError, setMonthError] = useState(false)

  // Load the month list once per brand/basis/scope, pick a default month that actually has data
  // (avoids picking Amura's stray future months 2026-12/2026-11 which have 0 retention orders).
  useEffect(() => {
    if (!brand) return
    let alive = true
    setCurMonth('')
    setCmpMonth('')
    setMomRows(null)
    setMomLoading(false)
    setRr(null)
    setRrTrend([])
    setRrLoading(false)
    setRrError(false)
    setMonthError(false)
    setCmpTouched(false)
    Promise.all([
      getAvailableMonths(brand),
      getDefaultMonth(brand, basis, scope),
    ]).then(([ms, def]) => {
      if (!alive) return
      setMonths(ms)
      setCurMonth(def || ms[0] || '')
    }).catch(() => { if (alive) setMonthError(true) })
    return () => { alive = false }
  }, [brand, basis, scope])

  // Bulan "Banding" selalu diturunkan dari bulan ini: bulan DESC setelah `curMonth` (yaitu bulan
  // kalender SEBELUMNYA). Dijalankan ulang setiap `curMonth`/`months` berubah, supaya mengganti
  // "Bulan Ini" tidak meninggalkan pembanding lama yang bisa jadi bulan SETELAHNYA (perbandingan
  // terbalik). Berhenti ikut-ikutan begitu user memilih pembanding sendiri (`cmpTouched`).
  useEffect(() => {
    if (cmpTouched || !curMonth || months.length === 0) return
    setCmpMonth(prev => {
      const idx = months.indexOf(curMonth)
      const derived = idx >= 0 && months[idx + 1] ? months[idx + 1] : (months[1] ?? curMonth)
      return derived === prev ? prev : derived
    })
  }, [curMonth, months, cmpTouched])

  // Prefill the Runrate target from gmv_targets (persistent), overridable locally like Sinetrack.
  useEffect(() => {
    if (!brand || !curMonth) return
    let alive = true
    getGmvTarget(brand, curMonth).then(t => {
      if (!alive) return
      setRrTarget(t.amount != null ? String(t.amount) : '')
    }).catch(() => { if (alive) setRrTarget('') })
    return () => { alive = false }
  }, [brand, curMonth])

  useEffect(() => {
    if (!brand || !curMonth || !cmpMonth) return
    let alive = true
    setMomLoading(true)
    getMomDailyComparison(brand, curMonth, cmpMonth, value, basis, scope)
      .then(rows => { if (alive) { setMomRows(rows); setMomLoading(false) } })
      .catch(() => { if (alive) { setMomRows([]); setMomLoading(false) } })
    return () => { alive = false }
  }, [brand, curMonth, cmpMonth, value, basis, scope])

  useEffect(() => {
    if (!brand || !curMonth) return
    let alive = true
    setRrLoading(true)
    setRrError(false)
    const target = Number(rrTarget.replace(/[^\d]/g, '')) || 0
    Promise.all([
      getRunrate(brand, curMonth, target, value, basis, scope),
      getDailyRunrateTrend(brand, curMonth, value, basis, scope),
    ]).then(([r, trend]) => {
      if (!alive) return
      setRr(r); setRrTrend(trend); setRrLoading(false)
    }).catch(() => { if (alive) { setRr(null); setRrTrend([]); setRrError(true); setRrLoading(false) } })
    return () => { alive = false }
  }, [brand, curMonth, rrTarget, value, basis, scope])

  const curSeries: ComparisonPoint[] = useMemo(
    () => (momRows ?? []).map(r => ({ dayOfMonth: r.day, value: r.currentCumulativeGmv })),
    [momRows]
  )
  const cmpSeries: ComparisonPoint[] = useMemo(
    () => (momRows ?? []).map(r => ({ dayOfMonth: r.day, value: r.compareCumulativeGmv })),
    [momRows]
  )

  const rrActual: ComparisonPoint[] = useMemo(
    () => rrTrend.map((p, i) => ({ dayOfMonth: i + 1, value: p.actualCumulative })),
    [rrTrend]
  )
  const rrProj: ComparisonPoint[] = useMemo(
    () => rrTrend.map((p, i) => ({ dayOfMonth: i + 1, value: p.projectedCumulative })),
    [rrTrend]
  )

  if (!brand) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)' }}>Pilih workspace dulu.</div>
  }

  const scopeNote = scope === 'retention'
    ? 'Order yang dipegang CS retention (seperti Dashboard)'
    : scope === 'repeat'
      ? 'Hanya order leads=REPEAT (setara Sinetrack)'
      : 'Semua order brand, semua leads'
  const basisNote = basis === 'gross'
    ? 'termasuk order retur/cancel'
    : 'retur/cancel tidak dihitung'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--color-border)' }}>
        {(['mom', 'runrate'] as Tab[]).map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
            padding: '10px 16px', fontSize: 13, fontWeight: 600,
            color: tab === t ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            borderBottom: tab === t ? '2px solid var(--color-primary)' : '2px solid transparent',
          }}>{t === 'mom' ? 'Month-over-Month' : 'Runrate'}</button>
        ))}
      </div>

      {/* Controls: month pickers + basis/scope toggles */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Bulan Ini:</span>
          <Select value={curMonth} onChange={m => { setCmpTouched(false); setCurMonth(m) }} style={{ width: 170 }}>
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </Select>
        </div>
        {tab === 'mom' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Banding:</span>
            <Select value={cmpMonth} onChange={m => { setCmpTouched(true); setCmpMonth(m) }} style={{ width: 170 }}>
              {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </Select>
          </div>
        )}
        {tab === 'runrate' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Target GMV (Rp):</span>
            <input
              value={rrTarget}
              onChange={e => setRrTarget(e.target.value)}
              placeholder="Contoh: 715000000"
              style={{
                width: 170, height: 38, padding: '0 12px', border: '1px solid var(--color-border)',
                borderRadius: 9, fontSize: 14, fontFamily: 'inherit', color: 'var(--color-text-primary)',
                background: 'var(--color-surface)', outline: 'none',
              }}
            />
          </div>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center' }}>
          <PillToggle value={basis} onChange={setBasis} options={[{ value: 'net', label: 'Net' }, { value: 'gross', label: 'Gross' }]} />
          <PillToggle value={scope} onChange={setScope} options={[
            { value: 'retention', label: 'Tim Repeat' },
            { value: 'repeat', label: 'Repeat (Sinetrack)' },
            { value: 'brand', label: 'Semua Brand' },
          ]} />
        </div>
      </div>

      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '-6px 0 0' }}>
        Tanggal efektif cutoff 14:00 WIB · {scopeNote} · {basisNote}
      </p>

      {tab === 'mom' && (
        <>
          {monthError ? (
            <div style={{ ...cardStyle, padding: 24, color: 'var(--color-danger, #d33)' }}>
              Gagal memuat daftar bulan. Coba pilih brand lain lalu kembali.
            </div>
          ) : momLoading ? (
            <Skeleton style={{ width: '100%', height: 260, borderRadius: 12 }} />
          ) : !momRows || momRows.length === 0 ? (
            <div style={{ ...cardStyle, padding: 24, color: 'var(--color-text-secondary)' }}>
              Belum ada data untuk {monthLabel(curMonth)}.
            </div>
          ) : (
            <>
              <MomSummary rows={momRows} curLabel={monthLabel(curMonth)} cmpLabel={monthLabel(cmpMonth)} />
              <div style={{ ...cardStyle, padding: 16 }}>
                <KpiComparisonChart
                  currentLabel={monthLabel(curMonth)}
                  currentSeries={curSeries}
                  compareLabel={monthLabel(cmpMonth)}
                  compareSeries={cmpSeries}
                  formatValue={compact}
                />
              </div>
              <MomTable rows={momRows} curLabel={monthLabel(curMonth)} cmpLabel={monthLabel(cmpMonth)} />
            </>
          )}
        </>
      )}

      {tab === 'runrate' && (
        <>
          {!curMonth ? (
            <div style={{ ...cardStyle, padding: 24, color: 'var(--color-text-secondary)' }}>
              Belum ada bulan berdata untuk brand ini.
            </div>
          ) : rrError ? (
            <div style={{ ...cardStyle, padding: 24, color: 'var(--color-danger, #d33)' }}>
              Gagal memuat runrate. Coba pilih bulan lain.
            </div>
          ) : rrLoading || !rr ? (
            <Skeleton style={{ width: '100%', height: 260, borderRadius: 12 }} />
          ) : (
            <>
              <RunrateKpis rr={rr} />
              {rr.targetGmv > 0 && rr.projectedEomGmv < rr.targetGmv && (
                <div style={{ ...cardStyle, padding: '12px 16px', color: 'var(--color-danger, #d33)', fontWeight: 600 }}>
                  Gap: proyeksi kurang {formatRupiah(rr.targetGmv - rr.projectedEomGmv)} dari target
                </div>
              )}
              <div style={{ ...cardStyle, padding: 16 }}>
                <KpiComparisonChart
                  currentLabel="Aktual"
                  currentSeries={rrActual}
                  compareLabel="Proyeksi Linear"
                  compareSeries={rrProj}
                  formatValue={compact}
                  referenceLabel={rr.targetGmv > 0 ? `Target (${compact(rr.targetGmv)})` : undefined}
                  referenceSeries={rr.targetGmv > 0 ? rrTrend.map((_, i) => ({ dayOfMonth: i + 1, value: rr.targetGmv })) : undefined}
                />
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

function MomSummary({ rows, curLabel, cmpLabel }: { rows: MomDayRow[], curLabel: string, cmpLabel: string }) {
  const curTotal = rows[rows.length - 1].currentCumulativeGmv
  const cmpTotal = rows[rows.length - 1].compareCumulativeGmv
  const delta = curTotal - cmpTotal
  const pct = cmpTotal > 0 ? (delta / cmpTotal) * 100 : 0
  const positive = delta >= 0
  const color = positive ? 'var(--color-success, #1a7f37)' : 'var(--color-danger, #d33)'
  const sign = positive ? '+' : ''
  const arrow = positive ? '▲' : '▼'
  const range = `${rows[0].day}–${rows[rows.length - 1].day}`

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      <SummaryCard title={`${curLabel} (${range})`} value={formatRupiah(curTotal)} />
      <SummaryCard title={`${cmpLabel} (${range})`} value={formatRupiah(cmpTotal)} />
      <SummaryCard title="Selisih" value={`${sign}${formatRupiah(delta)}`} color={color} />
      <SummaryCard title="% Perubahan" value={`${arrow} ${sign}${pct.toFixed(1)}%`} color={color} />
    </div>
  )
}

function MomTable({ rows, curLabel, cmpLabel }: { rows: MomDayRow[], curLabel: string, cmpLabel: string }) {
  const [open, setOpen] = useState(false)
  const range = `${rows[0].day}–${rows[rows.length - 1].day}`

  const th: React.CSSProperties = { textAlign: 'right', padding: '6px 8px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }
  const td: React.CSSProperties = { textAlign: 'right', padding: '5px 8px', fontSize: 12 }

  return (
    <div style={cardStyle}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%',
          border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
          padding: '12px 16px', fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)',
        }}
      >
        <span>Lihat Detail ({range})</span>
        <span style={{ color: 'var(--color-text-secondary)' }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{ maxHeight: 360, overflowY: 'auto', borderTop: '1px solid var(--color-border)' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ position: 'sticky', top: 0, background: 'var(--color-surface)' }}>
                <th style={{ ...th, textAlign: 'left' }}>Hari</th>
                <th style={th}>Bulan Ini ({curLabel})</th>
                <th style={th}>Bulan Lalu ({cmpLabel})</th>
                <th style={th}>Selisih</th>
                <th style={th}>%</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const d = r.currentDailyGmv - r.compareDailyGmv
                const p = r.compareDailyGmv > 0 ? (d / r.compareDailyGmv) * 100 : 0
                const positive = r.currentDailyGmv >= r.compareDailyGmv
                const color = positive ? 'var(--color-success, #1a7f37)' : 'var(--color-danger, #d33)'
                const sign = d >= 0 ? '+' : ''
                return (
                  <tr key={r.day} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ ...td, textAlign: 'left' }}>{r.day}</td>
                    <td style={td}>{compact(r.currentDailyGmv)}</td>
                    <td style={td}>{compact(r.compareDailyGmv)}</td>
                    <td style={{ ...td, color }}>{sign}{compact(d)}</td>
                    <td style={{ ...td, color }}>{sign}{p.toFixed(1)}%</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function RunrateKpis({ rr }: { rr: RunrateResult }) {
  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      <SummaryCard title="GMV Saat Ini" value={formatRupiah(rr.currentGmv)} />
      <SummaryCard title="Hari Berjalan" value={`${rr.daysElapsed} / ${rr.daysInMonth}`} />
      <SummaryCard title="Rate Harian Dibutuhkan" value={rr.requiredDailyRate > 0 ? formatRupiah(rr.requiredDailyRate) : '—'} />
      <SummaryCard title="Proyeksi EOM" value={formatRupiah(rr.projectedEomGmv)} />
      <SummaryCard
        title="% Target"
        value={rr.targetGmv > 0 ? `${rr.pctOfTarget.toFixed(1)}%` : '—'}
        color={rr.targetGmv > 0 && rr.pctOfTarget >= 100 ? 'var(--color-success, #1a7f37)' : undefined}
      />
    </div>
  )
}
