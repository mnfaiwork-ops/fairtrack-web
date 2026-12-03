import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import {
  getForecast, getCsForecast,
  type ForecastMethod, type ForecastOutcome, type ForecastResult, type CsForecastRow,
} from '../lib/forecastQueries'
import { getAvailableMonths, getDefaultMonth, type ScopeBasis } from '../lib/momRunrateQueries'
import { getGmvTarget } from '../lib/gmvTargets'
import type { GmvBasis } from '../lib/gmvValue'
import type { RevenueBasis } from '../lib/laporanQueries'
import { cardStyle } from '../lib/styles'
import ForecastChart from '../components/ForecastChart'
import Select from '../components/Select'
import { Skeleton } from '../components/Skeleton'
import CardTable from '../components/mobile/CardTable'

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

function SummaryCard({ title, value, delta, color }: { title: string, value: string, delta?: string, color?: string }) {
  return (
    <div style={{ ...cardStyle, padding: '14px 16px', flex: 1, minWidth: 150 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{title}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: color ?? 'var(--color-text-primary)', letterSpacing: '-0.01em' }}>{value}</div>
      {delta && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>{delta}</div>}
    </div>
  )
}

const CONFIDENCE_COLOR: Record<string, string> = {
  green: 'var(--color-success, #1a7f37)',
  orange: 'var(--color-warning, #b7791f)',
  red: 'var(--color-danger, #d33)',
}

export default function Forecast() {
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)

  const [basis, setBasis] = useState<RevenueBasis>('net')
  const [scope, setScope] = useState<ScopeBasis>('retention')
  const [method, setMethod] = useState<ForecastMethod>('hybrid')
  const [value] = useState<GmvBasis>('omzet')

  const [months, setMonths] = useState<string[]>([])
  const [month, setMonth] = useState('')
  const [target, setTarget] = useState('')

  const [forecast, setForecast] = useState<ForecastOutcome | null>(null)
  const [csRows, setCsRows] = useState<CsForecastRow[]>([])
  const [loading, setLoading] = useState(false)
  const [monthError, setMonthError] = useState(false)

  useEffect(() => {
    if (!brand) return
    let alive = true
    // Clear the month FIRST so the forecast effect below never fires with this brand's data but
    // the previous brand's month (the switch-reglow-to-amura race). Then pick a default month that
    // actually has data for the current scope — Amura's newest raw order_at month (2026-12) is empty
    // for the Tim Repeat scope, which used to leave the page stuck on "Data terlalu sedikit".
    setMonth('')
    setForecast(null)
    setCsRows([])
    setMonthError(false)
    Promise.all([
      getAvailableMonths(brand),
      getDefaultMonth(brand, basis, scope),
    ]).then(([ms, def]) => {
      if (!alive) return
      setMonths(ms)
      setMonth(def || ms[0] || '')
    }).catch(() => { if (alive) setMonthError(true) })
    return () => { alive = false }
  }, [brand, basis, scope])

  // Prefill target from gmv_targets (persistent), overridable locally like Sinetrack.
  useEffect(() => {
    if (!brand || !month) return
    let alive = true
    getGmvTarget(brand, month).then(t => {
      if (!alive) return
      setTarget(t.amount != null ? String(t.amount) : '')
    }).catch(() => { if (alive) setTarget('') })
    return () => { alive = false }
  }, [brand, month])

  useEffect(() => {
    if (!brand || !month) return
    let alive = true
    setLoading(true)
    const tgt = Number(target.replace(/[^\d]/g, '')) || 0
    getForecast(brand, month, tgt, value, basis, scope, method).then(async f => {
      if (!alive) return
      setForecast(f)
      if (f.ok) {
        const rows = await getCsForecast(brand, month, f.daysElapsed, f.daysInMonth, value, basis, scope)
        if (alive) { setCsRows(rows); setLoading(false) }
      } else {
        setCsRows([]); setLoading(false)
      }
    }).catch(() => { if (alive) { setForecast({ ok: false, error: 'Gagal memuat forecast' }); setCsRows([]); setLoading(false) } })
    return () => { alive = false }
  }, [brand, month, target, value, basis, scope, method])

  const scopeNote = scope === 'retention'
    ? 'Order yang dipegang CS retention (seperti Dashboard)'
    : scope === 'repeat'
      ? 'Hanya order leads=REPEAT (setara Sinetrack)'
      : 'Semua order brand, semua leads'
  const basisNote = basis === 'gross' ? 'termasuk order retur/cancel' : 'retur/cancel tidak dihitung'

  if (!brand) {
    return <div style={{ padding: 24, color: 'var(--color-text-secondary)' }}>Pilih workspace dulu.</div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Bulan:</span>
          <Select value={month} onChange={setMonth} style={{ width: 170 }}>
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </Select>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>Target GMV (Rp):</span>
          <input
            value={target}
            onChange={e => setTarget(e.target.value)}
            placeholder="Contoh: 715000000"
            style={{
              width: 170, height: 38, padding: '0 12px', border: '1px solid var(--color-border)',
              borderRadius: 9, fontSize: 14, fontFamily: 'inherit', color: 'var(--color-text-primary)',
              background: 'var(--color-surface)', outline: 'none',
            }}
          />
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <PillToggle value={method} onChange={setMethod} options={[
            { value: 'hybrid', label: 'Hybrid Historis' },
            { value: 'linear', label: 'Regresi Linear' },
          ]} />
          <PillToggle value={basis} onChange={setBasis} options={[{ value: 'net', label: 'Net' }, { value: 'gross', label: 'Gross' }]} />
          <PillToggle value={scope} onChange={setScope} options={[
            { value: 'retention', label: 'Tim Repeat' },
            { value: 'repeat', label: 'Repeat (Sinetrack)' },
            { value: 'brand', label: 'Semua Brand' },
          ]} />
        </div>
      </div>

      <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '-6px 0 0' }}>
        {method === 'hybrid'
          ? 'Proyeksi = pola kumulatif 3 bulan terakhir + bobot hari kerja (Senin–Sabtu, Minggu libur)'
          : 'Proyeksi = regresi linear GMV kumulatif → ditambatkan ke titik terakhir'} · {scopeNote} · {basisNote}
      </p>

      {monthError ? (
        <div style={{ ...cardStyle, padding: 24, color: 'var(--color-danger, #d33)' }}>
          Gagal memuat daftar bulan. Coba pilih brand lain lalu kembali.
        </div>
      ) : !month ? (
        <div style={{ ...cardStyle, padding: 24, color: 'var(--color-text-secondary)' }}>
          Belum ada bulan berdata untuk brand ini.
        </div>
      ) : loading || !forecast ? (
        <Skeleton style={{ width: '100%', height: 300, borderRadius: 12 }} />
      ) : !forecast.ok ? (
        <div style={{ ...cardStyle, padding: 24, color: 'var(--color-text-secondary)' }}>
          {forecast.error}
        </div>
      ) : (
        <ForecastBody forecast={forecast} csRows={csRows} />
      )}
    </div>
  )
}

const DOW_LABELS: [number, string][] = [
  [1, 'Sen'], [2, 'Sel'], [3, 'Rab'], [4, 'Kam'], [5, 'Jum'], [6, 'Sab'],
]

function ForecastBody({ forecast, csRows }: { forecast: ForecastResult, csRows: CsForecastRow[] }) {
  const confColor = CONFIDENCE_COLOR[forecast.confidenceColor]
  const onTrack = forecast.targetGmv > 0 && forecast.pctOfTarget >= 100

  const csTable = useMemo(() => csRows.filter(r => r.currentGmv > 0 || r.targetGmv > 0), [csRows])
  const isHybrid = forecast.method === 'hybrid'
  const marginText = forecast.errorMarginPct != null ? `±${Math.round(forecast.errorMarginPct * 100)}%` : ''

  return (
    <>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <SummaryCard
          title="Proyeksi EOM"
          value={formatRupiah(forecast.projectedEomGmv)}
          delta={isHybrid
            ? `${forecast.confidenceLabel} · rentang ${marginText || '—'}`
            : `${forecast.confidenceLabel} · R²=${forecast.rSquared.toFixed(2)}`}
        />
        <SummaryCard title="Hari Kerja Berjalan" value={`${forecast.daysElapsed} / ${forecast.daysInMonth}`} delta={`${forecast.daysRemaining} hari kerja tersisa`} />
        <SummaryCard
          title="Perlu per Hari Kerja"
          value={forecast.targetGmv > 0 && forecast.daysRemaining > 0 ? formatRupiah(forecast.requiredDailyRate) : '—'}
          delta={forecast.targetGmv > 0 && forecast.daysRemaining > 0 ? `untuk ${forecast.daysRemaining} hari kerja tersisa` : 'Set target untuk melihat'}
        />
        <SummaryCard
          title="% Target"
          value={forecast.targetGmv > 0 ? `${forecast.pctOfTarget.toFixed(1)}%` : '—'}
          delta={forecast.targetGmv > 0 ? (onTrack ? 'On track' : 'Di bawah target') : 'Set target untuk melihat'}
          color={forecast.targetGmv > 0 ? (onTrack ? 'var(--color-success, #1a7f37)' : 'var(--color-danger, #d33)') : undefined}
        />
      </div>

      <div style={{ ...cardStyle, padding: 16 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>Proyeksi GMV Kumulatif</div>
        <ForecastChart
          actualSeries={forecast.actualSeries}
          futureSeries={forecast.futureSeries}
          upperSeries={forecast.upperSeries}
          lowerSeries={forecast.lowerSeries}
          targetLine={forecast.targetLine}
          targetGmv={forecast.targetGmv}
        />
      </div>

      <div style={{ ...cardStyle, padding: '12px 16px' }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Akurasi Model</div>
        {isHybrid ? (
          <>
            <div style={{ fontSize: 13 }}>
              Rentang estimasi: <b>{marginText || '±0%'}</b> →{' '}
              <span style={{ color: confColor, fontWeight: 700 }}>{forecast.confidenceLabel}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
              Berdasarkan {forecast.daysElapsed} hari kerja & pola {forecast.historyMonthsUsed?.length ?? 0} bulan sebelumnya
              {forecast.historyMonthsUsed && forecast.historyMonthsUsed.length > 0
                ? ` (${forecast.historyMonthsUsed.map(monthLabel).join(', ')})`
                : ''}
            </div>
            {forecast.dowWeights && (
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                Bobot hari kerja:{' '}
                {DOW_LABELS.map(([k, lbl]) => `${lbl} ${(forecast.dowWeights?.[k] ?? 1).toFixed(2).replace('.', ',')}×`).join(' · ')}
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ fontSize: 13 }}>
              R² score: <b>{forecast.rSquared.toFixed(4)}</b> →{' '}
              <span style={{ color: confColor, fontWeight: 700 }}>{forecast.confidenceLabel}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
              Berdasarkan {forecast.daysElapsed} hari kerja
              {forecast.fallbackNote ? ` · ${forecast.fallbackNote}` : ''}
            </div>
          </>
        )}
      </div>

      <div style={cardStyle}>
        <div style={{ padding: '12px 16px', fontSize: 13, fontWeight: 600 }}>Proyeksi per CS</div>
        {csTable.length === 0 ? (
          <div style={{ padding: '0 16px 16px', color: 'var(--color-text-secondary)', fontSize: 13 }}>
            Belum ada data CS untuk bulan ini.
          </div>
        ) : (
          <div style={{ maxHeight: 380, overflowY: 'auto', borderTop: '1px solid var(--color-border)' }}>
            <CardTable><table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ position: 'sticky', top: 0, background: 'var(--color-surface)' }}>
                  <th style={{ ...thStyle, textAlign: 'left' }}>CS</th>
                  <th style={thStyle}>GMV Saat Ini</th>
                  <th style={thStyle}>Proyeksi EOM</th>
                  <th style={thStyle}>Target</th>
                  <th style={thStyle}>% Target</th>
                </tr>
              </thead>
              <tbody>
                {csTable.map(r => {
                  const c = r.pctOfTarget >= 100 ? 'var(--color-success, #1a7f37)'
                    : r.pctOfTarget >= 70 ? 'var(--color-warning, #b7791f)'
                    : 'var(--color-danger, #d33)'
                  return (
                    <tr key={r.cs} style={{ borderTop: '1px solid var(--color-border)' }}>
                      <td style={{ ...tdStyle, textAlign: 'left' }}>{r.cs}</td>
                      <td style={tdStyle}>{compact(r.currentGmv)}</td>
                      <td style={tdStyle}>{compact(r.projectedEomGmv)}</td>
                      <td style={tdStyle}>{r.targetGmv > 0 ? compact(r.targetGmv) : '—'}</td>
                      <td style={{ ...tdStyle, color: r.targetGmv > 0 ? c : 'var(--color-text-muted)', fontWeight: 600 }}>
                        {r.targetGmv > 0 ? `${r.pctOfTarget.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table></CardTable>
          </div>
        )}
      </div>
    </>
  )
}

const thStyle: React.CSSProperties = { textAlign: 'right', padding: '6px 8px', fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }
const tdStyle: React.CSSProperties = { textAlign: 'right', padding: '5px 8px', fontSize: 12 }
