import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import type { Brand } from '../lib/brandStore'
import { getDailyRevenue } from '../lib/laporanQueries'
import {
  getGmvComparison, getActivityComparison, getReturnHandlingComparison, toDelta,
  type PeriodRange, type Delta, type CsGmvComparisonRow, type ActivityComparisonRow, type ReturnHandlingComparison,
} from '../lib/csComparisonQueries'
import type { GmvBasis } from '../lib/gmvValue'
import { getGmvBasis, getCsTargetsByMonth, getTeamTargetsByMonth } from '../lib/gmvTargets'
import { periodTarget, monthsInRange } from '../lib/targetCompare'
import KpiComparisonChart, { type ComparisonPoint } from './KpiComparisonChart'
import DatePicker from './DatePicker'
import { cardStyle, infoBoxStyle } from '../lib/styles'
import CardTable from './mobile/CardTable'

type Granularity = 'month' | 'week' | 'custom'

const GRANULARITY_LABEL: Record<Granularity, string> = {
  month: 'Bulan ini vs bulan lalu',
  week: 'Minggu ini vs minggu lalu',
  custom: 'Rentang custom',
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

function pad2(n: number): string { return n < 10 ? `0${n}` : String(n) }

// Local calendar date, never toISOString() — that serializes in UTC and shifts the boundary a day
// backwards in WIB, the same off-by-one Dashboard.tsx documents.
function toLocalDateString(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function formatShort(iso: string): string {
  const d = new Date(iso)
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`
}

/** Monday-anchored, matching the team's working week (Sunday is the only day off). */
function startOfWeek(d: Date): Date {
  const out = new Date(d)
  out.setDate(out.getDate() - ((out.getDay() + 6) % 7))
  return out
}

/** month/week only — a custom range is read from the pickers, not derived from today. */
function resolvePeriods(granularity: 'month' | 'week'): { cur: PeriodRange, prev: PeriodRange } {
  const now = new Date()
  if (granularity === 'week') {
    const curStart = startOfWeek(now)
    const prevStart = new Date(curStart); prevStart.setDate(prevStart.getDate() - 7)
    const prevEnd = new Date(curStart); prevEnd.setDate(prevEnd.getDate() - 1)
    return {
      cur: { from: toLocalDateString(curStart), to: toLocalDateString(now), label: 'Minggu ini' },
      prev: { from: toLocalDateString(prevStart), to: toLocalDateString(prevEnd), label: 'Minggu lalu' },
    }
  }
  const curStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0)
  return {
    cur: { from: toLocalDateString(curStart), to: toLocalDateString(now), label: 'Bulan ini' },
    prev: { from: toLocalDateString(prevStart), to: toLocalDateString(prevEnd), label: 'Bulan lalu' },
  }
}

function rupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function signedRupiah(n: number): string {
  return `${n >= 0 ? '+' : '−'}${rupiah(Math.abs(n))}`
}

function signedCount(n: number): string {
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toLocaleString('id-ID')}`
}

/**
 * A delta reads as good or bad depending on the metric — more GMV is good, more returns is not —
 * so direction is passed in rather than assumed from the sign.
 */
function DeltaChip({ delta, kind, higherIsBetter = true }: { delta: Delta, kind: 'currency' | 'count', higherIsBetter?: boolean }) {
  const flat = delta.diff === 0
  const good = higherIsBetter ? delta.diff > 0 : delta.diff < 0
  const color = flat ? 'var(--color-text-muted)' : good ? 'var(--color-success)' : 'var(--color-danger)'
  const Icon = flat ? Minus : delta.diff > 0 ? ArrowUp : ArrowDown
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color }}>
      <Icon size={12} />
      {kind === 'currency' ? signedRupiah(delta.diff) : signedCount(delta.diff)}
      <span style={{ fontWeight: 500, color: 'var(--color-text-muted)' }}>
        {delta.pct === null ? '(baru)' : `(${delta.pct >= 0 ? '+' : ''}${delta.pct}%)`}
      </span>
    </span>
  )
}

function StatCard({ label, value, delta, kind, higherIsBetter, hint }: {
  label: string, value: string, delta: Delta, kind: 'currency' | 'count', higherIsBetter?: boolean, hint?: string,
}) {
  return (
    <div style={{ ...cardStyle, padding: 16, flex: 1, minWidth: 190 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</div>
      <div style={{ marginTop: 6 }}><DeltaChip delta={delta} kind={kind} higherIsBetter={higherIsBetter} /></div>
      {hint && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>{hint}</div>}
    </div>
  )
}

/** Vs target, the first number of the panel (Fai, 2026-10-06). */
function TargetCard({ actual, target, label }: { actual: number, target: number | null, label: string }) {
  const vs = target != null ? actual - target : null
  return (
    <div style={{ ...cardStyle, padding: 16, flex: 1, minWidth: 220, background: vs == null ? 'var(--color-surface)' : vs >= 0 ? 'var(--color-success-subtle)' : 'var(--color-danger-subtle)' }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{label}</div>
      {vs == null ? (
        <div style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>Target belum diisi di Pengaturan › Target &amp; GMV.</div>
      ) : (
        <>
          <div style={{ fontSize: 22, fontWeight: 700, color: vs >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>{vs >= 0 ? 'Plus' : 'Minus'} {rupiah(Math.abs(vs))}</div>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 4 }}>Target periode ini {rupiah(target ?? 0)}</div>
        </>
      )}
    </div>
  )
}

const ACTIVITY_LABELS: Record<string, string> = {
  'onboarding|jadwal': 'Onboarding — tab Jadwal',
  'onboarding|everpro': 'Onboarding — Everpro',
  'follow_up|jadwal': 'Follow Up — tab Jadwal',
  'follow_up|everpro': 'Follow Up — Everpro',
}

export default function CsComparisonPanel({ brand, csFilter }: {
  brand: Brand | null,
  /**
   * The CS selected on the page above, or null for "Semua CS". The per-CS breakdown table only
   * earns its space while the question is still "which CS should I look at" — once one is named,
   * it is a one-row table restating the cards above it, so it is dropped and the headline figures
   * narrow to that CS instead.
   */
  csFilter?: string | null,
}) {
  const [granularity, setGranularity] = useState<Granularity>('month')
  // Seeded from the month preset so switching to Custom shows a working comparison straight away
  // instead of four empty boxes the user has to fill before anything renders.
  const monthPreset = useMemo(() => resolvePeriods('month'), [])
  const [curFrom, setCurFrom] = useState(monthPreset.cur.from)
  const [curTo, setCurTo] = useState(monthPreset.cur.to)
  const [prevFrom, setPrevFrom] = useState(monthPreset.prev.from)
  const [prevTo, setPrevTo] = useState(monthPreset.prev.to)

  // null only while a custom range is half-filled — an open-ended range would silently widen to
  // every order ever placed rather than showing nothing.
  const periods = useMemo<{ cur: PeriodRange, prev: PeriodRange } | null>(() => {
    if (granularity !== 'custom') return resolvePeriods(granularity)
    if (!curFrom || !curTo || !prevFrom || !prevTo) return null
    return {
      cur: { from: curFrom, to: curTo, label: 'Periode A' },
      prev: { from: prevFrom, to: prevTo, label: 'Periode B' },
    }
  }, [granularity, curFrom, curTo, prevFrom, prevTo])

  const [gmvRows, setGmvRows] = useState<CsGmvComparisonRow[]>([])
  const [activity, setActivity] = useState<ActivityComparisonRow[]>([])
  const [returns, setReturns] = useState<ReturnHandlingComparison | null>(null)
  const [curSeries, setCurSeries] = useState<ComparisonPoint[]>([])
  const [prevSeries, setPrevSeries] = useState<ComparisonPoint[]>([])
  const [loading, setLoading] = useState(true)
  const [basis, setBasis] = useState<GmvBasis | null>(null)
  // Month -> cs -> target, and month -> team target, for every month the current period touches.
  const [csTargets, setCsTargets] = useState<Map<string, Map<string, number>>>(new Map())
  const [teamTargets, setTeamTargets] = useState<Map<string, number>>(new Map())

  useEffect(() => { getGmvBasis().then(setBasis) }, [])

  useEffect(() => {
    if (!periods || !basis) return
    const { cur, prev } = periods
    let cancelled = false
    setLoading(true)
    ;(async () => {
      const [gmv, act, ret, curDaily, prevDaily] = await Promise.all([
        getGmvComparison(brand, cur, prev, basis),
        getActivityComparison(brand, cur, prev),
        getReturnHandlingComparison(brand, cur, prev),
        getDailyRevenue(brand ?? undefined, cur.from, cur.to, 'gross', basis),
        getDailyRevenue(brand ?? undefined, prev.from, prev.to, 'gross', basis),
      ])
      const months = monthsInRange(cur.from, cur.to)
      const tb = brand === 'amura' || brand === 'reglow' ? brand : null
      const [ct, tt] = await Promise.all([getCsTargetsByMonth(months, tb), getTeamTargetsByMonth(months, tb)])
      if (cancelled) return
      setGmvRows(gmv); setActivity(act); setReturns(ret); setCsTargets(ct); setTeamTargets(tt)
      // Both series are indexed by position within their own period, not by calendar date, so a
      // 30-day month lines up against a 31-day one (and this week against last week).
      setCurSeries(curDaily.map((p, i) => ({ dayOfMonth: i + 1, value: p.gmv })))
      setPrevSeries(prevDaily.map((p, i) => ({ dayOfMonth: i + 1, value: p.gmv })))
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [brand, periods, basis])

  // The GMV query already returns one row per CS, so narrowing to the selected CS is a filter on
  // what is in hand — no second round-trip.
  const scopedRows = useMemo(
    () => csFilter ? gmvRows.filter(r => r.cs === csFilter) : gmvRows,
    [gmvRows, csFilter],
  )
  const teamGmv = useMemo(
    () => toDelta(scopedRows.reduce((s, r) => s + r.gmv.now, 0), scopedRows.reduce((s, r) => s + r.gmv.prev, 0)),
    [scopedRows],
  )
  // Targets are monthly; a week or custom range gets the business-day share of each month it touches.
  const csPeriodTarget = (cs: string) => periods ? periodTarget(periods.cur.from, periods.cur.to, m => csTargets.get(m)?.get(cs) ?? null) : null
  const teamTarget = useMemo(() => {
    if (!periods) return null
    if (csFilter) return periodTarget(periods.cur.from, periods.cur.to, m => csTargets.get(m)?.get(csFilter) ?? null)
    return periodTarget(periods.cur.from, periods.cur.to, m => teamTargets.get(m) ?? null)
  }, [periods, csFilter, csTargets, teamTargets])
  const sortedRows = useMemo(() => {
    const withT = gmvRows.map(r => {
      const t = csPeriodTarget(r.cs)
      return { ...r, target: t, vsTarget: t != null ? r.gmv.now - t : null }
    })
    return withT.sort((a, b) => {
      if ((a.vsTarget == null) !== (b.vsTarget == null)) return a.vsTarget == null ? 1 : -1
      if (a.vsTarget != null && b.vsTarget != null) return a.vsTarget - b.vsTarget
      return b.gmv.now - a.gmv.now
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gmvRows, csTargets, periods])

  const teamOrders = useMemo(
    () => toDelta(scopedRows.reduce((s, r) => s + r.orders.now, 0), scopedRows.reduce((s, r) => s + r.orders.prev, 0)),
    [scopedRows],
  )

  const controls = (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {(['month', 'week', 'custom'] as Granularity[]).map(g => (
          <button
            key={g}
            onClick={() => setGranularity(g)}
            style={{
              padding: '7px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
              border: `1px solid ${granularity === g ? 'var(--color-primary)' : 'var(--color-border)'}`,
              background: granularity === g ? 'var(--color-primary-subtle)' : 'transparent',
              color: granularity === g ? 'var(--color-primary)' : 'var(--color-text-secondary)',
            }}
          >{GRANULARITY_LABEL[g]}</button>
        ))}
        {periods && (
          <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
            {formatShort(periods.cur.from)}–{formatShort(periods.cur.to)} vs {formatShort(periods.prev.from)}–{formatShort(periods.prev.to)}
          </span>
        )}
      </div>
      {granularity === 'custom' && (
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 5 }}>Periode A</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <DatePicker value={curFrom} onChange={setCurFrom} placeholder="Dari" style={{ width: 145 }} />
              <DatePicker value={curTo} onChange={setCurTo} placeholder="Sampai" style={{ width: 145 }} />
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 5 }}>Dibandingkan dengan — Periode B</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <DatePicker value={prevFrom} onChange={setPrevFrom} placeholder="Dari" style={{ width: 145 }} />
              <DatePicker value={prevTo} onChange={setPrevTo} placeholder="Sampai" style={{ width: 145 }} />
            </div>
          </div>
        </div>
      )}
    </>
  )

  if (!periods) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {controls}
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
          Lengkapi tanggal awal dan akhir untuk kedua periode.
        </div>
      </div>
    )
  }

  const { cur, prev } = periods

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {controls}

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <TargetCard actual={teamGmv.now} target={teamTarget} label={`Vs target ${cur.label.toLowerCase()}${csFilter ? ` · ${csFilter}` : ''}`} />
        <StatCard label={`${basis === 'omzet' ? 'Omzet' : 'GMV Finance'} ${cur.label}${csFilter ? ` · ${csFilter}` : ''}`} value={rupiah(teamGmv.now)} delta={teamGmv} kind="currency" hint={`Vs ${prev.label.toLowerCase()} · ${prev.label}: ${rupiah(teamGmv.prev)}`} />
        <StatCard label="Closingan" value={teamOrders.now.toLocaleString('id-ID')} delta={teamOrders} kind="count" hint={`${prev.label}: ${teamOrders.prev.toLocaleString('id-ID')}`} />
      </div>

      {/* Team-wide series only. Per-CS trend lines are the Compare CS tab's whole job, so drawing
          a team chart under a CS-specific heading here would just be a second, worse version. */}
      {!csFilter && (
        <div style={{ ...cardStyle, padding: 20 }}>
          <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 12px' }}>GMV Harian — {cur.label} vs {prev.label}</h2>
          {loading ? <SkeletonRow /> : (
            <KpiComparisonChart currentLabel={cur.label} currentSeries={curSeries} compareLabel={prev.label} compareSeries={prevSeries} />
          )}
        </div>
      )}

      {!csFilter && (
      <div style={{ ...cardStyle, padding: 4 }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0, padding: '14px 18px 2px' }}>{basis === 'omzet' ? 'Omzet' : 'GMV Finance'} per CS vs target</h2>
        <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 18px 10px' }}>
          Target periode = target bulanan CS (Pengaturan › Target &amp; GMV) dikali porsi hari kerja periode ini. Yang paling tertinggal di atas.
        </p>
        {loading ? <SkeletonRow /> : gmvRows.length === 0 ? <Empty /> : (
          <div style={{ overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', minWidth: 820 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>CS</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>{cur.label}</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Target periode ini</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Vs target</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Vs {prev.label.toLowerCase()}</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Closingan</th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map(r => (
                  <tr key={r.cs} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ padding: '9px 10px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{r.cs}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600 }}>{rupiah(r.gmv.now)}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{r.target != null ? rupiah(r.target) : 'Belum ada target'}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 700, color: r.vsTarget == null ? 'var(--color-text-secondary)' : r.vsTarget >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                      {r.vsTarget == null ? '-' : `${r.vsTarget >= 0 ? 'Plus' : 'Minus'} ${rupiah(Math.abs(r.vsTarget))}`}
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}><DeltaChip delta={r.gmv} kind="currency" /></td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                      {r.orders.now.toLocaleString('id-ID')} <span>({signedCount(r.orders.diff)})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
        )}
      </div>
      )}

      <div style={{ ...cardStyle, padding: 4 }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0, padding: '14px 18px 4px' }}>Performa Follow Up Tim</h2>
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 18px 10px' }}>
          Jumlah kontak yang selesai dikerjakan per periode. Data onboarding/follow-up masuk lewat Import CS DB.
          {csFilter && ' Angka ini seluruh tim, belum bisa dipecah per CS.'}
        </p>
        {loading ? <SkeletonRow /> : (
          <div style={{ overflowX: 'auto' }}>
            <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 600 }}>Aktivitas</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>{cur.label}</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>{prev.label}</th>
                  <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Selisih</th>
                </tr>
              </thead>
              <tbody>
                {activity.map(r => (
                  <tr key={`${r.source}|${r.channel}`} style={{ borderTop: '1px solid var(--color-border)' }}>
                    <td style={{ padding: '9px 10px' }}>{ACTIVITY_LABELS[`${r.source}|${r.channel}`]}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600 }}>{r.done.now.toLocaleString('id-ID')}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{r.done.prev.toLocaleString('id-ID')}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}><DeltaChip delta={r.done} kind="count" /></td>
                  </tr>
                ))}
              </tbody>
            </table></CardTable>
          </div>
        )}
      </div>

      <div>
        <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 10px' }}>Handling Return</h2>
        {loading || !returns ? <SkeletonRow /> : (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <StatCard label="Teratasi" value={returns.resolved.now.toLocaleString('id-ID')} delta={returns.resolved} kind="count" hint="Ditangani, tidak balik gudang" />
            <StatCard label="Masih Pending" value={returns.pending.now.toLocaleString('id-ID')} delta={returns.pending} kind="count" higherIsBetter={false} hint="Muncul di periode ini, belum kelar saat periode ditutup" />
            <StatCard label="Kembali Gudang" value={returns.returnedWarehouse.now.toLocaleString('id-ID')} delta={returns.returnedWarehouse} kind="count" higherIsBetter={false} />
            <StatCard label="Nilai Kembali Gudang" value={rupiah(returns.returnedValue.now)} delta={returns.returnedValue} kind="currency" higherIsBetter={false} />
          </div>
        )}
      </div>

      {/* Only the presets compare a running period against a finished one; a custom range is
          whatever the user picked, so the warning would be wrong there. */}
      {granularity !== 'custom' && (
        <div style={infoBoxStyle}>
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
            Periode berjalan belum penuh — {cur.label.toLowerCase()} dihitung sampai hari ini, sedangkan {prev.label.toLowerCase()} sudah lengkap.
            Selisih di awal periode wajar terlihat negatif.
          </span>
        </div>
      )}
    </div>
  )
}

function SkeletonRow() {
  return <div className="skeleton" style={{ height: 40, borderRadius: 8, margin: 12 }} />
}

function Empty() {
  return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Tidak ada data.</div>
}
