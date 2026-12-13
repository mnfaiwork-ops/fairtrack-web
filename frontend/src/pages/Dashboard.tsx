import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react'
import { getDB } from '../lib/db'
import { subscribeActiveBrand, getActiveBrand } from '../lib/brandStore'
import { getEverproDataRange, type EverproDataRange } from '../lib/roasEngine' // khusus web: computeRoas diganti ROAS gabungan
import { computeCombinedRoas, type CombinedRoas } from '../lib/roasCombined' // khusus web
import { kirimdevDataWarning } from '../lib/roasCombinedMath' // khusus web
import {
  getDailyRevenue, getMonitorCsKpi,
  type DailyRevenuePoint, type MonitorCsKpiRow,
} from '../lib/laporanQueries'
import {
  getSegmentBreakdownForCs, getReturnAlertsByCsPeriod, getCsActivityDetail,
  SEGMENT_BUCKET_LABEL,
  type SegmentBreakdownRow, type ReturnAlertPeriodRow, type CsActivityDetailRow,
} from '../lib/dashboardQueries'
import {
  getRepeatKpiByRetentionCs, shiftMonth, sumKpiTotal, type RepeatKpiRow,
} from '../lib/conversionFunnelQueries'
import { getCohortTrend, getDataQuality, fallbackHint, type DataQuality } from '../lib/cltvQueries'
import { subscribeCltvStatus, getCltvStatus } from '../lib/cltvEngine'
import { summarizeTrend, type TrendSummary } from '../lib/cltvMath'
import { businessDayOf, previousBusinessDay } from '../lib/kpiDateUtils'
import { cardStyle, ghostBtnStyle } from '../lib/styles'
import { useNarrow } from '../lib/useNarrow'
import type { GmvBasis } from '../lib/gmvValue'
import { getGmvBasis, getGmvTarget, getCsTargetMap, type TargetBrand } from '../lib/gmvTargets'
import { gmvPace, monthOf } from '../lib/gmvPace'
import { csTargetRows, remainingBusinessDays, type CsTargetRow } from '../lib/targetCompare'
import RevenueTrendChart from '../components/RevenueTrendChart'
import LeadDailyRevenueWidget from '../components/LeadDailyRevenueWidget'
import { Skeleton } from '../components/Skeleton'
import CardTable from '../components/mobile/CardTable'
import DatePicker from '../components/DatePicker'

// The purchase must land within this many days after a blast to count as Everpro-attributed
// revenue in ROAS — confirmed business rule, not a technical default.
const ROAS_WINDOW_DAYS = 14
const BRAND_LABEL = { amura: 'Amura', reglow: 'Reglow' } as const // khusus web

type PeriodPreset = 'month' | 'last-month' | '30d' | 'custom'

// Local calendar date as YYYY-MM-DD. NOT `.toISOString().slice(0, 10)` — that serializes in UTC,
// which silently shifts the date backward by a day in any positive-offset timezone (e.g. WIB,
// UTC+7) whenever the Date was built from local (year, month, day) components. That off-by-one
// pulled in an extra day of orders at the start of every period, inflating Dashboard revenue.
function toLocalDateString(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// "Today" for the daily-tracker checks, with the team's 14:00 WIB operating-day cutoff.
function todayWithCutoff(cutoffHour: number): string {
  const d = new Date()
  if (d.getHours() < cutoffHour) d.setDate(d.getDate() - 1)
  return toLocalDateString(d)
}

function resolvePeriod(preset: PeriodPreset, customFrom?: string, customTo?: string): { from: string, to: string, label: string } {
  const now = new Date()
  const today = toLocalDateString(now)
  if (preset === 'custom' && customFrom && customTo) {
    const from = customFrom <= customTo ? customFrom : customTo
    const to = customFrom <= customTo ? customTo : customFrom
    return { from, to, label: 'Custom' }
  }
  if (preset === 'last-month') {
    const from = toLocalDateString(new Date(now.getFullYear(), now.getMonth() - 1, 1))
    const to = toLocalDateString(new Date(now.getFullYear(), now.getMonth(), 0))
    return { from, to, label: 'Bulan lalu' }
  }
  if (preset === '30d') {
    const from = toLocalDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30))
    return { from, to: today, label: '30 hari terakhir' }
  }
  const from = toLocalDateString(new Date(now.getFullYear(), now.getMonth(), 1))
  return { from, to: today, label: 'Bulan ini' }
}

/** 'YYYY-MM-DD' one calendar month earlier, clamped to the shorter month (31 Mar → 28 Feb). */
function shiftBackOneMonth(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  // Day 0 of month m is the last day of month m-1, which is the month we are shifting into.
  const lastDayOfTarget = new Date(y, m - 1, 0).getDate()
  return toLocalDateString(new Date(y, m - 2, Math.min(d, lastDayOfTarget)))
}

/**
 * The comparison period: the same dates one month back, NOT the equal-length window immediately
 * before this one.
 *
 * "Per tanggal 14 September dibandingkan dengan 14 Agustus" (Fai, 2026-09-14) — a month-to-date
 * figure has to be read against the same slice of the previous month, because the previous 14 days
 * of the SAME month are not a month's worth of anything. The equal-span-immediately-before rule
 * this replaces compared 1–14 Sep against 18–31 Aug, which is neither a month nor a like period.
 *
 * Calendar dates, deliberately, not the team's last-Saturday cut-off month (monthRange.ts): the
 * Dashboard's own period presets are calendar-based, and the comparison has to bracket the same
 * days the headline already covers. Confirmed 2026-09-14.
 */
function resolvePreviousPeriod(from: string, to: string): { from: string, to: string } {
  return { from: shiftBackOneMonth(from), to: shiftBackOneMonth(to) }
}

// Cut the period back to the last business day closed at 14:00, so an open day never faces a full
// one a month back. The first morning of a month keeps its open day rather than showing nothing.
function clampToClosedDays(period: { from: string, to: string, label: string }): { from: string, to: string, label: string } {
  const lastClosed = toLocalDateString(previousBusinessDay(businessDayOf(new Date())))
  const to = lastClosed < period.to ? lastClosed : period.to
  return { ...period, to: to < period.from ? period.from : to }
}

const PERIOD_OPTIONS: { value: PeriodPreset, label: string, shortLabel?: string }[] = [
  { value: 'month', label: 'Bulan Ini' },
  { value: 'last-month', label: 'Bulan Lalu' },
  { value: '30d', label: '30 Hari Terakhir', shortLabel: '30 Hari' },
  { value: 'custom', label: 'Custom' },
]

function formatRupiah(n: number): string {
  return 'Rp ' + Math.round(n).toLocaleString('id-ID')
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

function formatPercent(n: number): string {
  return `${n >= 0 ? '+' : ''}${Math.round(n * 100)}%`
}

/** 'YYYY-MM' as e.g. "Juli 2026". */
function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
}

function formatDateShort(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

/** 'YYYY-MM-DD HH:MM:SS' as e.g. "8 Sep 08:49". Null reads as "never". */
function formatDateTimeShort(raw: string | null): string {
  if (!raw) return 'Belum pernah'
  const d = new Date(raw.replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return raw
  return `${d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** '1–14 Agu' from a from/to pair inside one month, '18 Agu–3 Sep' when it straddles two. */
function rangeLabel(from: string, to: string): string {
  const f = new Date(`${from}T00:00:00`)
  const t = new Date(`${to}T00:00:00`)
  const month = (d: Date) => d.toLocaleDateString('id-ID', { month: 'short' })
  if (f.getMonth() === t.getMonth() && f.getFullYear() === t.getFullYear()) {
    return `${f.getDate()}–${t.getDate()} ${month(t)}`
  }
  return `${f.getDate()} ${month(f)}–${t.getDate()} ${month(t)}`
}

/** How many days a CS's report is behind, or null when it has never been imported. */
function daysSince(raw: string | null): number | null {
  if (!raw) return null
  const d = new Date(raw.replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return null
  return Math.floor((Date.now() - d.getTime()) / 86400000)
}

const PERIOD_STORAGE_KEY = 'ft_dashboard_period_v1'
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

interface SavedPeriod {
  preset: PeriodPreset
  customFrom: string
  customTo: string
}

function loadSavedPeriod(): SavedPeriod {
  const fallback = resolvePeriod('month')
  try {
    const raw = sessionStorage.getItem(PERIOD_STORAGE_KEY)
    if (!raw) return { preset: 'month', customFrom: fallback.from, customTo: fallback.to }
    const parsed = JSON.parse(raw) as Partial<SavedPeriod>
    const preset: PeriodPreset =
      parsed.preset === 'month' || parsed.preset === 'last-month' || parsed.preset === '30d' || parsed.preset === 'custom'
        ? parsed.preset
        : 'month'
    const customFrom = typeof parsed.customFrom === 'string' && ISO_DATE_RE.test(parsed.customFrom) ? parsed.customFrom : fallback.from
    const customTo = typeof parsed.customTo === 'string' && ISO_DATE_RE.test(parsed.customTo) ? parsed.customTo : fallback.to
    return { preset, customFrom, customTo }
  } catch {
    return { preset: 'month', customFrom: fallback.from, customTo: fallback.to }
  }
}

export default function Dashboard() {
  const narrow = useNarrow()
  const brand = useSyncExternalStore(subscribeActiveBrand, getActiveBrand)
  const navigate = useNavigate()
  const [stats, setStats] = useState({ returnActive: 0, csNotTrackedToday: 0 })
  const [returnAlerts, setReturnAlerts] = useState<ReturnAlertPeriodRow[] | null>(null)
  const [activity, setActivity] = useState<CsActivityDetailRow[] | null>(null)
  const [repeatKpi, setRepeatKpi] = useState<RepeatKpiRow[] | null>(null)
  const [roas, setRoas] = useState<CombinedRoas[] | null>(null) // khusus web: satu baris per brand
  const [everproRange, setEverproRange] = useState<EverproDataRange | null>(null)
  const [dailyRevenue, setDailyRevenue] = useState<DailyRevenuePoint[] | null>(null)
  const [prevRevenue, setPrevRevenue] = useState<number | null>(null)
  const [netRevenue, setNetRevenue] = useState<number | null>(null)
  const [csBreakdown, setCsBreakdown] = useState<MonitorCsKpiRow[] | null>(null)
  const [prevCsBreakdown, setPrevCsBreakdown] = useState<MonitorCsKpiRow[] | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [expandedCs, setExpandedCs] = useState<string | null>(null)
  const [segmentsByCs, setSegmentsByCs] = useState<Record<string, SegmentBreakdownRow[]>>({})
  const [loadingCs, setLoadingCs] = useState<string | null>(null)
  const savedPeriod = useMemo(() => loadSavedPeriod(), [])
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>(savedPeriod.preset)
  const [customFrom, setCustomFrom] = useState(savedPeriod.customFrom)
  const [customTo, setCustomTo] = useState(savedPeriod.customTo)
  useEffect(() => {
    try {
      sessionStorage.setItem(PERIOD_STORAGE_KEY, JSON.stringify({ preset: periodPreset, customFrom, customTo }))
    } catch {
      // Abaikan jika sessionStorage tidak tersedia (mode private ketat).
    }
  }, [periodPreset, customFrom, customTo])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // null until read from Pengaturan: the revenue queries wait for it rather than flash the other basis.
  const [gmvBasis, setGmvBasisState] = useState<GmvBasis | null>(null)
  const [target, setTarget] = useState<{ amount: number | null, missing: TargetBrand[] } | null>(null)
  const [csTargets, setCsTargets] = useState<Map<string, number>>(new Map())
  const [cltvSummary, setCltvSummary] = useState<TrendSummary | null>(null)
  const [cltvLoading, setCltvLoading] = useState(true)
  const [cltvError, setCltvError] = useState<string | null>(null)
  const [cltvEmpty, setCltvEmpty] = useState(false)
  const [cltvQuality, setCltvQuality] = useState<DataQuality | null>(null)
  const { running: cltvRunning, version: cltvVersion } = useSyncExternalStore(subscribeCltvStatus, getCltvStatus)
  useEffect(() => {
    if (!brand) return
    setCltvLoading(true)
    setCltvError(null)
    let cancelled = false
    ;(async () => {
      try {
        const [rows, q] = await Promise.all([getCohortTrend(brand), getDataQuality(brand)])
        if (cancelled) return
        setCltvSummary(summarizeTrend(rows))
        setCltvEmpty(rows.length === 0)
        setCltvQuality(q)
        setCltvLoading(false)
      } catch (err) {
        if (!cancelled) {
          setCltvError(err instanceof Error ? err.message : String(err))
          setCltvLoading(false)
        }
      }
    })()
    return () => { cancelled = true }
  }, [brand, cltvVersion])
  const period = useMemo(
    () => resolvePeriod(periodPreset, customFrom, customTo),
    [periodPreset, customFrom, customTo],
  )
  function selectPreset(next: PeriodPreset) {
    if (next === 'custom' && periodPreset !== 'custom') {
      // Mulai dari rentang aktif saat ini supaya pemilihan tanggal langsung terisi wajar.
      setCustomFrom(period.from)
      setCustomTo(period.to)
    }
    setPeriodPreset(next)
  }
  function handleCustomFrom(next: string) {
    setCustomFrom(next)
    if (next > customTo) setCustomTo(next)
  }
  function handleCustomTo(next: string) {
    setCustomTo(next)
    if (next < customFrom) setCustomFrom(next)
  }
  // Revenue, the CS bars and ROAS stop at the last closed day; Perlu Perhatian keeps today.
  const revenuePeriod = useMemo(() => clampToClosedDays(period), [period])
  const prevPeriod = useMemo(() => resolvePreviousPeriod(revenuePeriod.from, revenuePeriod.to), [revenuePeriod.from, revenuePeriod.to])

  useEffect(() => { getGmvBasis().then(setGmvBasisState) }, [])

  useEffect(() => {
    if (!gmvBasis) return
    // Without this guard, rapid period-preset switching can interleave two runs and leave
    // csBreakdown and prevCsBreakdown coming from *different* periods — which doesn't just show a
    // stale number, it makes every ± figure in CS Performa compare the wrong two windows.
    let cancelled = false
    setLoadError(null)
    ;(async () => {
      const d = getDB()
      const today = todayWithCutoff(14)

      // ── Revenue & Cost (the thing this page leads with) ──
      // Both halves fetched together so the headline and its comparison can never come from
      // different periods.
      // Gross on both sides: last month's returns have had longer to land, so net favours this month.
      const [dailyRevenueRows, prevRevenueRows, netRevenueRows] = await Promise.all([
        getDailyRevenue(brand ?? undefined, revenuePeriod.from, revenuePeriod.to, 'gross', gmvBasis),
        getDailyRevenue(brand ?? undefined, prevPeriod.from, prevPeriod.to, 'gross', gmvBasis),
        getDailyRevenue(brand ?? undefined, revenuePeriod.from, revenuePeriod.to, 'net', gmvBasis),
      ])
      if (cancelled) return
      setDailyRevenue(dailyRevenueRows)
      setPrevRevenue(prevRevenueRows.reduce((s, p) => s + p.gmv, 0))
      setNetRevenue(netRevenueRows.reduce((s, p) => s + p.gmv, 0))

      // The two halves are independent; serialising them doubled the wait for the CS Performa card.
      const [csRows, prevCsRows] = await Promise.all([
        getMonitorCsKpi(brand ?? undefined, revenuePeriod.from, revenuePeriod.to, gmvBasis),
        getMonitorCsKpi(brand ?? undefined, prevPeriod.from, prevPeriod.to, gmvBasis),
      ])
      if (cancelled) return
      setCsBreakdown(csRows)
      setPrevCsBreakdown(prevCsRows)

      // khusus web: Everpro + Kirimdev per brand; mode semua brand = dua baris, tidak dijumlah.
      const roasRows = await Promise.all((brand ? [brand] : (['amura', 'reglow'] as const)).map(b => // khusus web
        computeCombinedRoas({ from: revenuePeriod.from, to: revenuePeriod.to, windowDays: ROAS_WINDOW_DAYS, brand: b }))) // khusus web
      if (cancelled) return
      setRoas(roasRows) // khusus web
      const range = await getEverproDataRange(brand)
      if (cancelled) return
      setEverproRange(range)

      // ── Perlu Perhatian ──
      const [alerts, activityRows] = await Promise.all([
        getReturnAlertsByCsPeriod(brand, period.from, period.to),
        getCsActivityDetail(brand, period.from, period.to),
      ])
      if (cancelled) return
      setReturnAlerts(alerts)
      setActivity(activityRows)

      // Return Alert Aktif — the live open backlog, not this period's. Kept as the section
      // header's urgency number because "still open right now" is what needs action today.
      let returnActive: number
      if (brand) {
        const [{ c }] = await d.select<{ c: number }[]>(
          `SELECT COUNT(*) as c FROM return_alerts ra JOIN orders o ON o.id=ra.order_id WHERE ra.is_handled=0 AND o.brand=$1`, [brand]
        )
        returnActive = c
      } else {
        const [{ c }] = await d.select<{ c: number }[]>('SELECT COUNT(*) as c FROM return_alerts WHERE is_handled=0')
        returnActive = c
      }

      const csList = await d.select<{ name: string }[]>(
        brand
          ? `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL AND brand=$1
             UNION SELECT DISTINCT dt.cs_name as name FROM daily_tracker dt LEFT JOIN customers c ON c.id=dt.customer_id WHERE dt.cs_name IS NOT NULL AND c.brand=$1`
          : `SELECT DISTINCT cs_retention_name as name FROM orders WHERE cs_retention_name IS NOT NULL
             UNION SELECT DISTINCT cs_name FROM daily_tracker WHERE cs_name IS NOT NULL`,
        brand ? [brand] : []
      )
      const trackedToday = await d.select<{ cs_name: string }[]>('SELECT DISTINCT cs_name FROM daily_tracker WHERE track_date=$1', [today])
      const trackedSet = new Set(trackedToday.map(t => t.cs_name))
      const csNotTrackedToday = csList.filter(c => !trackedSet.has(c.name)).length

      if (cancelled) return
      setStats({ returnActive, csNotTrackedToday })

      setUpdatedAt(new Date())
      setExpandedCs(null)
      setSegmentsByCs({})
    })().catch(err => {
      if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err))
    })
    return () => { cancelled = true }
  }, [brand, gmvBasis, period.from, period.to, revenuePeriod.from, revenuePeriod.to, prevPeriod.from, prevPeriod.to, reloadKey])

  // Targets are per calendar month, so only a period that IS one month gets one. "30 hari
  // terakhir" and custom ranges can straddle months and have no monthly target to read against.
  const targetMonth = periodPreset === '30d' || periodPreset === 'custom' ? null : monthOf(revenuePeriod.from)
  useEffect(() => {
    if (!targetMonth) { setTarget(null); return }
    let cancelled = false
    getGmvTarget(brand, targetMonth).then(t => { if (!cancelled) setTarget(t) })
    return () => { cancelled = true }
  }, [brand, targetMonth])

  useEffect(() => {
    if (!targetMonth) { setCsTargets(new Map()); return }
    let cancelled = false
    getCsTargetMap(targetMonth, brand).then(m => { if (!cancelled) setCsTargets(m) })
    return () => { cancelled = true }
  }, [brand, targetMonth])

  // The repeat KPI is inherently monthly and does not follow the period preset above — the team is
  // judged on whole calendar months, so a "30 hari terakhir" view of it would not be the KPI. Kept
  // in its own effect for that reason: switching the preset must not refetch it.
  const workingMonth = useMemo(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  }, [])

  useEffect(() => {
    if (!brand) { setRepeatKpi(null); return }
    let cancelled = false
    ;(async () => {
      // One call: the previous cohort month used to be fetched too, but only to fill a "Bulan lalu"
      // column that showed an "any time" rate against a month-bounded one. That column is gone — the
      // age-adjusted expectation replaces it — so the query would have run with nobody reading it.
      const current = await getRepeatKpiByRetentionCs(brand, workingMonth)
      if (cancelled) return
      setRepeatKpi(current)
    })()
    return () => { cancelled = true }
  }, [brand, workingMonth])

  async function toggleCsExpand(cs: string) {
    if (expandedCs === cs) { setExpandedCs(null); return }
    setExpandedCs(cs)
    if (!segmentsByCs[cs]) {
      setLoadingCs(cs)
      const rows = await getSegmentBreakdownForCs(cs, brand, revenuePeriod.from, revenuePeriod.to, 'gross', gmvBasis ?? 'finance')
      setSegmentsByCs(prev => ({ ...prev, [cs]: rows }))
      setLoadingCs(null)
    }
  }

  const totalRevenue = dailyRevenue?.reduce((s, p) => s + p.gmv, 0) ?? null
  const blastCost = roas ? roas.reduce((s, r) => s + r.cost, 0) : null // khusus web
  const uncategorizedEverpro = roas?.reduce((s, r) => s + r.uncategorizedEverpro, 0) ?? 0 // khusus web
  const returnedRevenue = totalRevenue != null && netRevenue != null ? totalRevenue - netRevenue : null
  const net = netRevenue != null && blastCost != null ? netRevenue - blastCost : null
  const totalOrderCount = dailyRevenue?.reduce((s, p) => s + p.orders, 0) ?? 0
  const teamAOV = totalOrderCount > 0 && totalRevenue != null ? totalRevenue / totalOrderCount : null
  const csBars = useMemo(
    () => (csBreakdown ?? []).slice().sort((a, b) => b.gmv_gross - a.gmv_gross),
    [csBreakdown],
  )

  // Only mapped CS are graded. The unmapped bucket is a settings gap, not a person's performance,
  // so it is shown apart from the table and excluded from the "n dari m" count.
  const gradedKpi = useMemo(
    () => (repeatKpi ?? []).filter(r => r.mapped).sort((a, b) => a.rate - b.rate),
    [repeatKpi],
  )
  const unmappedKpi = useMemo(() => (repeatKpi ?? []).find(r => !r.mapped) ?? null, [repeatKpi])
  // The brand-level total behind the per-CS rows, shown as the table's TOTAL line so the figure a CS
  // is graded on and the figure the brand is judged on sit on the same screen. Summed from the rows
  // (not a second query), so it cannot disagree with them.
  const kpiTotal = useMemo(() => sumKpiTotal(gradedKpi), [gradedKpi])
  // Graded against the cohort's own age, not a flat bar: a mature cohort is expected to have
  // converted more than a young one, so 1.0 of its own curve is the passing grade for both.
  const kpiOnTarget = gradedKpi.filter(r => r.gradeable && r.ageAdjustedRate !== null && r.ageAdjustedRate >= 1).length
  const cohortMonth = shiftMonth(workingMonth, -1)

  /**
   * Every CS's standing versus the same dates last month — not just the ones who slipped.
   *
   * The card this replaces listed only CS down ≥5%, which answered "who do I need to talk to" and
   * nothing else: a CS holding flat and a CS up 40% were equally invisible, and an empty card was
   * ambiguous between "everyone is fine" and "no data". Union of both periods, so a CS who booked
   * nothing this period still appears (with their whole previous figure as the drop) instead of
   * silently leaving the table.
   */
  const csPerformance = useMemo<CsTargetRow[]>(() => {
    if (!csBreakdown || !prevCsBreakdown) return []
    const nowByName = new Map(csBreakdown.map(r => [r.cs, r.gmv_gross]))
    const prevByName = new Map(prevCsBreakdown.map(r => [r.cs, r.gmv_gross]))
    const names = new Set([...nowByName.keys(), ...prevByName.keys()])
    const rows = Array.from(names).map(cs => ({ cs, now: nowByName.get(cs) ?? 0, prev: prevByName.get(cs) ?? 0 }))
    // Bulan Ini: the share of the month due by the last closed day. Bulan Lalu: the whole month.
    const pace = targetMonth && periodPreset === 'month' ? gmvPace(1, targetMonth, revenuePeriod.to) : null
    const share = !targetMonth ? 0 : pace ? (pace.total > 0 ? pace.elapsed / pace.total : 0) : 1
    const daysLeft = targetMonth && periodPreset === 'month' ? remainingBusinessDays(targetMonth, revenuePeriod.to) : 0
    return csTargetRows(rows, targetMonth ? csTargets : new Map(), { share, daysLeft })
  }, [csBreakdown, prevCsBreakdown, csTargets, targetMonth, periodPreset, revenuePeriod.to])

  const returnTotals = useMemo(() => {
    const rows = returnAlerts ?? []
    return {
      total: rows.reduce((s, r) => s + r.total, 0),
      value: rows.reduce((s, r) => s + r.value, 0),
      warehouse: rows.reduce((s, r) => s + r.warehouse, 0),
      lostValue: rows.reduce((s, r) => s + r.lostValue, 0),
    }
  }, [returnAlerts])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: narrow ? 'stretch' : 'center', flexDirection: narrow ? 'column' : 'row', gap: narrow ? 8 : 12 }}>
        <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={narrow
            ? { display: 'grid', gridTemplateColumns: `repeat(${PERIOD_OPTIONS.length}, minmax(0, 1fr))`, gap: 4, padding: 4, background: 'var(--color-surface-alt)', borderRadius: 12, width: '100%', boxSizing: 'border-box' }
            : { display: 'flex', gap: 4, padding: 3, background: 'var(--color-surface-alt)', borderRadius: 9 }}>
            {PERIOD_OPTIONS.map(opt => (
              <button
                key={opt.value}
                onClick={() => selectPreset(opt.value)}
                style={{
                  border: 'none', borderRadius: narrow ? 9 : 7, padding: narrow ? '0 4px' : '5px 12px', minHeight: narrow ? 40 : undefined, fontSize: narrow ? 12 : 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
                  background: periodPreset === opt.value ? 'var(--color-surface)' : 'transparent',
                  color: periodPreset === opt.value ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                  boxShadow: periodPreset === opt.value ? 'var(--shadow-sm)' : 'none',
                }}
              >{narrow ? (opt.shortLabel ?? opt.label) : opt.label}</button>
            ))}
          </div>
          {periodPreset === 'custom' && (
            <div style={{
              display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
              alignItems: 'center', gap: 8, width: narrow ? '100%' : 'auto',
            }}>
              <DatePicker
                value={customFrom}
                onChange={handleCustomFrom}
                placeholder="Dari"
                style={{ width: narrow ? '100%' : 138, height: narrow ? 40 : 32, padding: '0 10px', fontSize: 13, borderRadius: 9 }}
              />
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>–</span>
              <DatePicker
                value={customTo}
                onChange={handleCustomTo}
                placeholder="Sampai"
                style={{ width: narrow ? '100%' : 138, height: narrow ? 40 : 32, padding: '0 10px', fontSize: 13, borderRadius: 9 }}
              />
            </div>
          )}
        </div>
        <span style={{ fontSize: 11, color: 'var(--color-text-muted)', textAlign: narrow ? 'center' : undefined }}>
          {updatedAt ? `Diperbarui pukul ${formatTime(updatedAt)}` : <Skeleton style={{ width: 110, height: 11, display: 'inline-block' }} />}
        </span>
      </div>

      {loadError && (
        <div role="alert" style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px',
          borderRadius: 10, background: 'var(--color-danger-subtle)', color: 'var(--color-danger-text)', fontSize: 13,
        }}>
          <span>Gagal memuat sebagian data dashboard: {loadError}</span>
          <button type="button" onClick={() => setReloadKey(k => k + 1)} style={{ ...ghostBtnStyle, padding: '4px 10px', fontSize: 12 }}>
            Coba lagi
          </button>
        </div>
      )}

      {/* ── Revenue & Cost (hero) ───────────────────────────────────── */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SectionHeader title="Revenue & Cost" detail={`${period.label} · ${rangeLabel(revenuePeriod.from, revenuePeriod.to)}`} />
        {narrow ? (
          <details style={{ padding: '0 4px' }}>
            <summary style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-primary)', cursor: 'pointer', minHeight: 32, display: 'flex', alignItems: 'center' }}>Cara angka ini dihitung</summary>
            <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--color-text-secondary)', margin: '6px 0 0' }}>
          Revenue tim repeat saja (order yang dipegang CS retention) · tanggal efektif cutoff 14:00 WIB,
          hari ini baru masuk setelah jam 14:00 ·
          order hari Minggu masuk ke hari Senin, jadi bar Minggu selalu Rp 0 ·
          {gmvBasis === 'omzet'
            ? 'omzet kotor seperti spreadsheet: order yang retur atau cancel tetap dihitung'
            : 'GMV versi Finance (harga End User per SKU, tanpa ongkir): order yang retur atau cancel tetap dihitung'}
          {' · ganti di Pengaturan › Target & GMV'}
        </p>
          </details>
        ) : (
        <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '-6px 0 10px' }}>
          Revenue tim repeat saja (order yang dipegang CS retention) · tanggal efektif cutoff 14:00 WIB,
          hari ini baru masuk setelah jam 14:00 ·
          order hari Minggu masuk ke hari Senin, jadi bar Minggu selalu Rp 0 ·
          {gmvBasis === 'omzet'
            ? 'omzet kotor seperti spreadsheet: order yang retur atau cancel tetap dihitung'
            : 'GMV versi Finance (harga End User per SKU, tanpa ongkir): order yang retur atau cancel tetap dihitung'}
          {' · ganti di Pengaturan › Target & GMV'}
        </p>
        )}

        {/* Layar sempit: angka GMV dan daftar biaya ditumpuk, bukan dua kolom sempit. */}
        <div style={{ ...cardStyle, padding: narrow ? 16 : 20, display: 'grid', gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : '1.3fr 1fr', gap: narrow ? 20 : 24, alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 6 }}>{gmvBasis === 'omzet' ? 'Omzet Kotor' : 'GMV Finance'} · Tim Repeat</div>
            <div style={{ fontSize: narrow ? 36 : 48, fontWeight: 700, color: 'var(--color-text-primary)', lineHeight: 1, letterSpacing: '-0.02em', marginBottom: 8 }}>
              {totalRevenue != null ? formatRupiah(totalRevenue) : '—'}
            </div>

            {/* Target first, last month beside it (Fai, 2026-10-06): the team is judged on the
                month target, so that is the headline gap; the same dates last month stay as context. */}
            <TargetComparison
              month={targetMonth}
              preset={periodPreset}
              target={target}
              actual={totalRevenue}
              prevActual={prevRevenue}
              prevLabel={rangeLabel(prevPeriod.from, prevPeriod.to)}
              closedThrough={revenuePeriod.to}
              brandFilter={brand}
              onFill={() => navigate('/pengaturan', { state: { tab: 'target_gmv' } })}
            />

            {dailyRevenue ? <RevenueTrendChart points={dailyRevenue} /> : <Skeleton style={{ width: '100%', height: 180, borderRadius: 10 }} />}
          </div>

          <div style={narrow
            ? { display: 'flex', flexDirection: 'column', gap: 14, borderTop: '1px solid var(--color-border)', paddingTop: 20 }
            : { display: 'flex', flexDirection: 'column', gap: 14, borderLeft: '1px solid var(--color-border)', paddingLeft: 24 }}>
            <StatLine
              label="Biaya Blast (Everpro + Kirimdev)" // khusus web
              value={blastCost != null ? formatRupiah(blastCost) : '—'}
              hint={[ // khusus web: rincian per channel di mode brand
                roas?.length === 1 ? `Everpro ${formatRupiah(roas[0].costEverpro)} · Kirimdev ${formatRupiah(roas[0].costKirimdev)}` : null,
                roas && roas.length > 1 ? `Total dua brand: ${roas.map(r => `${BRAND_LABEL[r.brand]} ${formatRupiah(r.cost)}`).join(' · ')}` : null, // khusus web
                everproRange?.minDate && everproRange?.maxDate ? `Data Everpro: ${formatDateShort(everproRange.minDate)} – ${formatDateShort(everproRange.maxDate)}` : 'Belum ada data Everpro diimport.',
              ].filter(Boolean).join('. ')}
            />
            <StatLine
              label="AOV Tim"
              value={teamAOV != null ? formatRupiah(teamAOV) : '—'}
              hint="Rata-rata nilai order, seluruh CS periode ini"
            />
            <StatLine
              label="Retur & Cancel"
              value={returnedRevenue != null ? formatRupiah(returnedRevenue) : '—'}
              hint="Order periode ini yang retur atau batal. Angkanya masih bisa naik selama paket belum sampai."
            />
            <StatLine
              label="Net (GMV − Retur − Biaya Blast)"
              value={net != null ? formatRupiah(net) : '—'}
              hint="Hanya mengurangi biaya blast WA — belum termasuk modal produk/ongkir/biaya operasional lain."
            />
            {/* khusus web: ROAS gabungan Everpro + Kirimdev, per brand, label Beta */}
            {(roas ?? [null]).map((r, i) => (
              <StatLine
                key={r?.brand ?? i}
                label={!brand && r ? `ROAS Blast ${BRAND_LABEL[r.brand]}` : 'ROAS Blast'}
                badge="Beta"
                value={r?.roas != null ? `${r.roas.toFixed(1)}x` : '—'}
                hint={`Tracker Beta: biaya service per bubble Everpro belum termasuk. Order dihitung jika terjadi ≤${ROAS_WINDOW_DAYS} hari setelah blast.${!brand && r ? ` Biaya ${formatRupiah(r.cost)} (Everpro ${formatRupiah(r.costEverpro)} · Kirimdev ${formatRupiah(r.costKirimdev)}).` : ''}`}
              />
            ))}
            {everproRange?.maxDate && revenuePeriod.to > everproRange.maxDate && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '8px 10px', background: 'var(--color-danger-subtle)', color: 'var(--color-danger)', borderRadius: 8, fontSize: 11 }}>
                <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
                Data blast cuma sampai {formatDateShort(everproRange.maxDate)}, tapi periode ini sampai {formatDateShort(revenuePeriod.to)} — Biaya Blast &amp; ROAS di bawah kemungkinan tidak lengkap (revenue penuh dibagi biaya sebagian). Import file Everpro terbaru untuk perbaiki ini.
              </div>
            )}
            {uncategorizedEverpro > 0 && ( // khusus web
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '8px 10px', background: 'var(--color-warning-subtle)', color: 'var(--color-warning)', borderRadius: 8, fontSize: 11 }}>
                <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
                {uncategorizedEverpro} pesan broadcast "Survey..." belum ditag — biaya belum termasuk, tag di Pengaturan jika seharusnya dihitung.
              </div>
            )}
            {/* khusus web: peringatan Kirimdev per brand */}
            {roas?.filter(r => r.uncategorizedKirimdev > 0).map(r => (
              <div key={`kd-cat-${r.brand}`} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '8px 10px', background: 'var(--color-warning-subtle)', color: 'var(--color-warning)', borderRadius: 8, fontSize: 11 }}>
                <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
                {r.uncategorizedKirimdev} pesan template Kirimdev {BRAND_LABEL[r.brand]} belum punya kategori — biayanya belum termasuk.
              </div>
            ))}
            {roas?.map(r => ({ r, w: kirimdevDataWarning(r.kirimdevMaxDate, revenuePeriod.to) })).filter(x => x.w).map(({ r, w }) => (
              <div key={`kd-range-${r.brand}`} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '8px 10px', background: w === 'stale' ? 'var(--color-danger-subtle)' : 'var(--color-warning-subtle)', color: w === 'stale' ? 'var(--color-danger)' : 'var(--color-warning)', borderRadius: 8, fontSize: 11 }}>
                <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
                {w === 'stale'
                  ? <>Data Kirimdev {BRAND_LABEL[r.brand]} cuma sampai {formatDateShort(r.kirimdevMaxDate!)} — Biaya Blast &amp; ROAS kemungkinan tidak lengkap.</>
                  : <>Belum ada data Kirimdev {BRAND_LABEL[r.brand]} — biaya hanya dari Everpro. Cek key dan sinkron Kirimdev kalau brand ini memakai Kirimdev.</>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Breakdown per CS ────────────────────────────────────────── */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SectionHeader title="Breakdown per CS" detail="Klik CS untuk lihat segmen RFM pelanggannya" />
        <div style={{ ...cardStyle, padding: 16 }}>
          {csBreakdown === null ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px' }}>
                  <Skeleton style={{ width: 130, height: 14, flexShrink: 0 }} />
                  <Skeleton style={{ flex: 1, height: 18, borderRadius: 4 }} />
                  <Skeleton style={{ width: 90, height: 14, flexShrink: 0 }} />
                </div>
              ))}
            </div>
          ) : csBreakdown.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Belum ada data.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {(() => {
                const maxGmv = Math.max(...csBars.map(r => r.gmv_gross), 1)
                return csBars.map(r => (
                  <div key={r.cs}>
                    <div
                      onClick={() => toggleCsExpand(r.cs)}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px', cursor: 'pointer', borderRadius: 6 }}
                    >
                      {expandedCs === r.cs ? <ChevronDown size={13} color="var(--color-text-muted)" /> : <ChevronRight size={13} color="var(--color-text-muted)" />}
                      <div style={{ width: 130, flexShrink: 0, fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.cs}</div>
                      <div style={{ flex: 1, background: 'var(--color-surface-alt)', borderRadius: 4, height: 18 }}>
                        <div style={{ width: `${Math.max((r.gmv_gross / maxGmv) * 100, 2)}%`, height: '100%', borderRadius: 4, background: 'var(--color-primary)' }} />
                      </div>
                      <div style={{ width: 130, flexShrink: 0, textAlign: 'right', fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)' }}>{formatRupiah(r.gmv_gross)}</div>
                    </div>

                    {expandedCs === r.cs && (
                      <div style={{ margin: '4px 0 8px 23px', padding: '10px 12px', background: 'var(--color-surface-alt)', borderRadius: 8 }}>
                        {loadingCs === r.cs ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                            {Array.from({ length: 5 }).map((_, i) => (
                              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0' }}>
                                <Skeleton style={{ width: 140, height: 12 }} />
                                <Skeleton style={{ width: 70, height: 12 }} />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <SegmentBreakdown rows={segmentsByCs[r.cs] ?? []} />
                        )}
                      </div>
                    )}
                  </div>
                ))
              })()}
            </div>
          )}
        </div>
      </section>

      {/* ── Omzet Harian (Live) ─────────────────────────────────────── */}
      {brand && <LeadDailyRevenueWidget brand={brand} gmvBasis={gmvBasis} />}

      {/* ── Perlu Perhatian ─────────────────────────────────────────── */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SectionHeader
          title="Perlu Perhatian"
          detail={[
            stats.returnActive > 0 ? `${stats.returnActive} return alert masih terbuka` : null,
            stats.csNotTrackedToday > 0 ? `${stats.csNotTrackedToday} CS belum isi tracker` : null,
          ].filter(Boolean).join(' · ') || 'Semua bersih hari ini'}
        />

        <div style={{ display: 'grid', gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : '1fr 1fr', gap: 14, alignItems: 'flex-start' }}>
          {/* ── Return Alert per CS ── */}
          <div style={{ ...cardStyle, padding: 16 }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>Return Alert per CS</h3>
            <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 10px' }}>
              Return yang <b>muncul</b> di {rangeLabel(period.from, period.to)}, per CS pemilik customer.
              {returnAlerts != null && returnTotals.total > 0 && (
                <> Total {returnTotals.total} alert · {formatRupiah(returnTotals.value)} berisiko, {returnTotals.warehouse} sudah balik gudang ({formatRupiah(returnTotals.lostValue)} hilang).</>
              )}
            </p>
            {returnAlerts === null ? (
              <Skeleton style={{ width: '100%', height: 120, borderRadius: 8 }} />
            ) : returnAlerts.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Tidak ada return alert pada periode ini.</div>
            ) : (
              <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '4px 6px', textAlign: 'left' }}>CS</th>
                    <th style={{ padding: '4px 6px' }}>Total</th>
                    <th style={{ padding: '4px 6px' }} title="Sudah ditangani dan barangnya tetap diterima customer">Selamat</th>
                    <th style={{ padding: '4px 6px' }} title="Sedang dicoba kirim ulang, alert masih terbuka">Retry</th>
                    <th style={{ padding: '4px 6px' }} title="Balik ke gudang — penjualan hilang">Gudang</th>
                    <th style={{ padding: '4px 6px' }} title="Belum disentuh sama sekali">Belum</th>
                    <th style={{ padding: '4px 6px' }}>Nilai</th>
                  </tr>
                </thead>
                <tbody>
                  {returnAlerts.map(row => (
                    <tr key={row.cs} style={{ borderTop: '1px solid var(--color-border)', textAlign: 'right' }}>
                      <td style={{ padding: '6px', textAlign: 'left', fontWeight: 600, color: 'var(--color-text-primary)' }}>{row.cs}</td>
                      <td style={{ padding: '6px', color: 'var(--color-text-primary)', fontWeight: 600 }}>{row.total}</td>
                      <td style={{ padding: '6px', color: row.delivered > 0 ? 'var(--color-success)' : 'var(--color-text-muted)' }}>{row.delivered}</td>
                      <td style={{ padding: '6px', color: 'var(--color-text-secondary)' }}>{row.attempt}</td>
                      <td style={{ padding: '6px', color: row.warehouse > 0 ? 'var(--color-danger)' : 'var(--color-text-muted)' }}>{row.warehouse}</td>
                      <td style={{ padding: '6px', color: row.pending > 0 ? 'var(--color-warning)' : 'var(--color-text-muted)', fontWeight: row.pending > 0 ? 600 : 400 }}>{row.pending}</td>
                      <td style={{ padding: '6px', color: 'var(--color-text-secondary)' }}>{formatRupiah(row.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></CardTable>
            )}
          </div>

          {/* ── CLTV, beside Return Alert: CS Performa went full width, which left this cell empty ── */}
          <div style={{ ...cardStyle, padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>CLTV (versi Finance)</h3>
              <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: 0 }}>Per bulan order pertama{fallbackHint(cltvQuality)}</p>
            </div>
            {cltvError ? (
              <div style={{ fontSize: 12, color: 'var(--color-danger)' }}>Gagal memuat</div>
            ) : cltvLoading ? (
              <Skeleton style={{ width: '100%', height: 160 }} />
            ) : cltvEmpty ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                {cltvRunning ? 'CLTV sedang dihitung… (±20 detik)' : 'Belum ada data CLTV'}
              </div>
            ) : (
              <>
                {cltvRunning && <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>CLTV sedang dihitung… (±20 detik)</div>}
                <StatLine
                  label="CLTV 12 bulan"
                  value={cltvSummary?.latest12m ? formatRupiah(cltvSummary.latest12m.cltv) : 'Belum matang'}
                  hint={cltvSummary?.latest12m
                    ? `Cohort ${monthLabel(cltvSummary.latest12m.month)}${cltvSummary.prev12mAvg != null ? ` · rata-rata 3 bulan sebelumnya ${formatRupiah(cltvSummary.prev12mAvg)}` : ''}`
                    : 'Belum ada cohort yang genap 12 bulan'}
                />
                <StatLine
                  label="Beli lagi dalam 3 bulan"
                  value={cltvSummary?.latestRepeat3m ? `${(cltvSummary.latestRepeat3m.rate * 100).toFixed(1).replace('.', ',')}%` : '—'}
                  hint={cltvSummary?.latestRepeat3m ? `Cohort ${monthLabel(cltvSummary.latestRepeat3m.month)}` : undefined}
                />
                <StatLine
                  label="Nilai per pembelian"
                  value={cltvSummary?.latest12m ? formatRupiah(cltvSummary.latest12m.aov) : '—'}
                />
                <button type="button" onClick={() => navigate('/cltv')} style={{ alignSelf: 'flex-start', border: 'none', background: 'transparent', padding: 0, color: 'var(--color-primary)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                  Lihat detail di menu CLTV
                </button>
              </>
            )}
          </div>

          {/* ── CS Performa: vs target first, last month beside it ── */}
          <div style={{ ...cardStyle, padding: 16, gridColumn: '1 / -1' }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>CS Performa</h3>
            <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', margin: '0 0 10px' }}>
              {gmvBasis === 'omzet' ? 'Omzet kotor' : 'GMV Finance'} {rangeLabel(revenuePeriod.from, revenuePeriod.to)}
              {targetMonth ? ' dibanding target bulanan tiap CS (Pengaturan › Target & GMV). Yang paling tertinggal di atas.' : `. Target hanya untuk Bulan Ini dan Bulan Lalu; urut dari omzet terbesar.`}
            </p>
            {csBreakdown === null || prevCsBreakdown === null ? (
              <Skeleton style={{ width: '100%', height: 120, borderRadius: 8 }} />
            ) : csPerformance.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Belum ada data.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
              <CardTable><table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', minWidth: 760 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                    <th style={{ padding: '6px 8px', fontWeight: 600 }}>CS</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600, textAlign: 'right' }}>Vs target</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600, textAlign: 'right' }}>Perlu per hari kerja</th>
                    <th style={{ padding: '6px 8px', fontWeight: 600, textAlign: 'right' }}>Vs {rangeLabel(prevPeriod.from, prevPeriod.to)}</th>
                  </tr>
                </thead>
                <tbody>
                  {csPerformance.map(row => {
                    const good = row.vsTarget != null && row.vsTarget >= 0
                    const prevPct = row.prev > 0 ? row.vsPrev / row.prev : null
                    return (
                      <tr
                        key={row.cs}
                        onClick={() => navigate(`/monitor-cs?mode=compare&cs=${encodeURIComponent(row.cs)}&month=${revenuePeriod.to.slice(0, 7)}`)}
                        style={{ borderTop: '1px solid var(--color-border)', cursor: 'pointer' }}
                      >
                        <td style={{ padding: '8px', color: 'var(--color-text-primary)' }}>
                          <div style={{ fontWeight: 600 }}>{row.cs}</div>
                          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                            {formatRupiah(row.now)}{row.monthTarget != null ? ` dari target ${formatRupiah(row.monthTarget)}` : targetMonth ? ' · belum ada target' : ''}
                          </div>
                          {row.monthTarget != null && (
                            <div style={{ marginTop: 5, height: 6, borderRadius: 3, background: 'var(--color-surface-alt)', maxWidth: 260, overflow: 'hidden' }}>
                              <div style={{ height: '100%', width: `${Math.min(100, (row.now / row.monthTarget) * 100)}%`, background: good ? 'var(--color-success)' : 'var(--color-warning)' }} />
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '8px', textAlign: 'right', verticalAlign: 'top' }}>
                          {row.vsTarget != null ? (
                            <>
                              <div style={{ fontSize: 14, fontWeight: 700, color: good ? 'var(--color-success)' : 'var(--color-danger)' }}>
                                {good ? 'Plus' : 'Minus'} {formatRupiah(Math.abs(row.vsTarget))}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                                {periodPreset === 'month' ? `seharusnya ${formatRupiah(row.periodTarget ?? 0)}` : `target ${formatRupiah(row.periodTarget ?? 0)}`}
                              </div>
                            </>
                          ) : <span style={{ color: 'var(--color-text-secondary)' }}>-</span>}
                        </td>
                        <td style={{ padding: '8px', textAlign: 'right', verticalAlign: 'top', fontWeight: 600 }}>
                          {row.needPerDay != null ? formatRupiah(row.needPerDay) : '-'}
                        </td>
                        <td style={{ padding: '8px', textAlign: 'right', verticalAlign: 'top', color: row.vsPrev >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                          {row.vsPrev >= 0 ? 'Plus' : 'Minus'} {formatRupiah(Math.abs(row.vsPrev))}
                          <span style={{ marginLeft: 4 }}>{prevPct != null ? `(${formatPercent(prevPct)})` : '(baru)'}</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table></CardTable>
              </div>
            )}
          </div>
        </div>

        {/* ── Aktivitas CS (moved in from its own section) ── */}
        <div style={{ ...cardStyle, padding: 16 }}>
          <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 4px' }}>Aktivitas CS</h3>
          <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 10px' }}>
            Kontak yang tercatat di {rangeLabel(period.from, period.to)}. Angka di dalam kurung = yang lewat blast Everpro.
            Data ini datang dari file database masing-masing CS, jadi kolom terakhir menentukan seberapa segar angkanya.
          </p>
          {activity === null ? (
            <Skeleton style={{ width: '100%', height: 120, borderRadius: 8 }} />
          ) : activity.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Belum ada aktivitas tercatat pada periode ini.</div>
          ) : (
            <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '4px 6px', textAlign: 'left' }}>CS</th>
                  <th style={{ padding: '4px 6px' }}>Onboarding</th>
                  <th style={{ padding: '4px 6px' }}>Follow Up</th>
                  <th style={{ padding: '4px 6px' }} title="Baris yang diisi manual di daily tracker">Manual</th>
                  <th style={{ padding: '4px 6px' }} title="Customer yang dikerjakan dari list To Do">To Do</th>
                  <th style={{ padding: '4px 6px' }}>Total</th>
                  <th style={{ padding: '4px 6px' }}>Update Report</th>
                </tr>
              </thead>
              <tbody>
                {activity.map(row => {
                  const stale = daysSince(row.lastReportAt)
                  return (
                    <tr key={row.cs} style={{ borderTop: '1px solid var(--color-border)', textAlign: 'right' }}>
                      <td style={{ padding: '6px', textAlign: 'left', fontWeight: 600, color: 'var(--color-text-primary)' }}>{row.cs}</td>
                      <td style={{ padding: '6px', color: 'var(--color-text-primary)' }}>
                        {row.onboarding}
                        <span style={{ color: 'var(--color-text-muted)' }}> ({row.onboardingEverpro} EP)</span>
                      </td>
                      <td style={{ padding: '6px', color: 'var(--color-text-primary)' }}>
                        {row.followUp}
                        <span style={{ color: 'var(--color-text-muted)' }}> ({row.followUpEverpro} EP)</span>
                      </td>
                      <td style={{ padding: '6px', color: 'var(--color-text-secondary)' }}>{row.manual}</td>
                      <td style={{ padding: '6px', color: 'var(--color-text-secondary)' }}>{row.todo}</td>
                      <td style={{ padding: '6px', fontWeight: 700, color: 'var(--color-text-primary)' }}>{row.total}</td>
                      <td style={{
                        padding: '6px',
                        // 7 days is roughly one import cycle; past that the CS's numbers above are
                        // stale rather than low, and the two must not read the same.
                        color: stale == null || stale > 7 ? 'var(--color-warning)' : 'var(--color-text-secondary)',
                        fontWeight: stale == null || stale > 7 ? 600 : 400,
                      }}>
                        {formatDateTimeShort(row.lastReportAt)}
                        {stale != null && stale > 7 && <div style={{ fontSize: 10, fontWeight: 400 }}>{stale} hari lalu</div>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table></CardTable>
          )}
        </div>
      </section>

      {/* ── KPI Konversi Repeat ────────────────────────────── */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <SectionHeader
          title="KPI Konversi Repeat"
          detail={
            repeatKpi === null ? 'Memuat…'
              : gradedKpi.length === 0 ? 'Belum ada cohort bulan lalu'
              : `${kpiOnTarget} dari ${gradedKpi.length} CS capai ekspektasi usia cohort`
          }
        />
        <div style={{ ...cardStyle, padding: 16 }}>
          <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '0 0 10px' }}>
            Customer yang di-closing Team New <b>{monthLabel(cohortMonth)}</b>, repeat kapan pun. Dinilai
            terhadap ekspektasi usia cohort. <b>Rate di tiap baris adalah milik CS itu sendiri</b>
            (konversi CS ini ÷ cohort CS ini), jadi angkanya wajar berbeda antar baris — dan berbeda dari
            angka total di halaman Konversi Repeat, yang menjumlahkan seluruh CS jadi satu rata-rata.
          </p>

          {repeatKpi === null ? (
            <Skeleton style={{ width: '100%', height: 120, borderRadius: 10 }} />
          ) : gradedKpi.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
              Belum ada cohort {monthLabel(cohortMonth)} untuk brand ini.
            </div>
          ) : (
            <CardTable><table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--color-text-secondary)' }}>
                  <th style={{ padding: '4px 6px' }}>CS Retention</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Cohort</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Konversi</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }} title="Rate per CS ini = konversi CS ini dibagi cohort CS ini. Bukan angka total brand — itu ada di halaman Konversi Repeat.">Rate (CS ini)</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Umur cohort</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Ekspektasi</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Vs ekspektasi</th>
                  <th style={{ padding: '4px 6px', textAlign: 'right' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {/* Worst first: the row that needs a conversation is the one at the top. */}
                {gradedKpi.map(row => {
                  // Graded as the ratio against this cohort's own age expectation; a raw rate can only
                  // be read next to the age and expectation shown in the two columns before it.
                  const onTarget = row.gradeable && row.ageAdjustedRate !== null && row.ageAdjustedRate >= 1
                  return (
                    <tr
                      key={row.csRetention}
                      onClick={() => navigate('/konversi-repeat')}
                      style={{ borderTop: '1px solid var(--color-border)', cursor: 'pointer' }}
                    >
                      <td style={{ padding: '6px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{row.csRetention}</td>
                      <td style={{ padding: '6px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{row.cohortCount.toLocaleString('id-ID')}</td>
                      <td style={{ padding: '6px', textAlign: 'right', color: 'var(--color-text-secondary)' }}>{row.converted.toLocaleString('id-ID')}</td>
                      <td style={{ padding: '6px', textAlign: 'right', fontWeight: 700, color: onTarget ? 'var(--color-success)' : 'var(--color-warning)' }}>
                        {row.rate}%
                      </td>
                      <td style={{ padding: '6px', textAlign: 'right', color: 'var(--color-text-muted)' }}>{row.cohortAgeDays} hari</td>
                      <td style={{ padding: '6px', textAlign: 'right', color: 'var(--color-text-muted)' }}>{row.expectedRate}%</td>
                      <td style={{ padding: '6px', textAlign: 'right', fontWeight: 700, color: row.ageAdjustedRate === null ? 'var(--color-text-muted)' : onTarget ? 'var(--color-success)' : 'var(--color-warning)' }}>
                        {row.ageAdjustedRate === null ? '—' : `${row.ageAdjustedRate.toFixed(2)}×`}
                      </td>
                      <td style={{ padding: '6px', textAlign: 'right' }}>
                        {/* Too young (or unowned) to judge: no Tercapai/Belum either way, so the record
                            reads as "not measured yet" rather than as a failed month. */}
                        {!row.gradeable ? (
                          <span style={{ fontSize: 10, fontStyle: 'italic', color: 'var(--color-text-muted)' }}>terlalu muda untuk dinilai</span>
                        ) : (
                          <span style={{
                            padding: '2px 7px', borderRadius: 6, fontSize: 10, fontWeight: 700,
                            background: onTarget ? 'var(--color-success-subtle)' : 'var(--color-surface-alt)',
                            color: onTarget ? 'var(--color-success)' : 'var(--color-warning)',
                          }}>{onTarget ? 'Tercapai' : 'Belum'}</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
                {/* The brand total. It is deliberately NOT the mean of the rates above: cohort sizes
                    differ by a factor of two, so the pooled `Σconverted / Σcohort` is the honest
                    brand figure. Shown here so a CS's own ratio and the brand's ratio are read
                    together instead of from two different screens. */}
                {kpiTotal && (() => {
                  const onTarget = kpiTotal.gradeable && kpiTotal.ageAdjustedRate !== null && kpiTotal.ageAdjustedRate >= 1
                  return (
                    <tr style={{ borderTop: '2px solid var(--color-border-strong, var(--color-border))' }}>
                      <td style={{ padding: '7px 6px', fontWeight: 700, color: 'var(--color-text-primary)' }}>TOTAL (brand)</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 700, color: 'var(--color-text-secondary)' }}>{kpiTotal.cohortCount.toLocaleString('id-ID')}</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 700, color: 'var(--color-text-secondary)' }}>{kpiTotal.converted.toLocaleString('id-ID')}</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 700, color: onTarget ? 'var(--color-success)' : 'var(--color-warning)' }}>{kpiTotal.rate}%</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', color: 'var(--color-text-muted)' }}>{kpiTotal.cohortAgeDays} hari</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', color: 'var(--color-text-muted)' }}>{kpiTotal.expectedRate}%</td>
                      <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 700, color: kpiTotal.ageAdjustedRate === null ? 'var(--color-text-muted)' : onTarget ? 'var(--color-success)' : 'var(--color-warning)' }}>
                        {kpiTotal.ageAdjustedRate === null ? '—' : `${kpiTotal.ageAdjustedRate.toFixed(2)}×`}
                      </td>
                      <td style={{ padding: '7px 6px', textAlign: 'right' }}>
                        {!kpiTotal.gradeable ? (
                          <span style={{ fontSize: 10, fontStyle: 'italic', color: 'var(--color-text-muted)' }}>terlalu muda untuk dinilai</span>
                        ) : (
                          <span style={{
                            padding: '2px 7px', borderRadius: 6, fontSize: 10, fontWeight: 700,
                            background: onTarget ? 'var(--color-success-subtle)' : 'var(--color-surface-alt)',
                            color: onTarget ? 'var(--color-success)' : 'var(--color-warning)',
                          }}>{onTarget ? 'Tercapai' : 'Belum'}</span>
                        )}
                      </td>
                    </tr>
                  )
                })()}
              </tbody>
            </table></CardTable>
          )}

          {/* A cohort with no pairing has no owner to grade. Saying so keeps a settings gap from
              reading as a CS who converted nobody. */}
          {unmappedKpi && unmappedKpi.cohortCount > 0 && (
            <p style={{ fontSize: 11, color: 'var(--color-text-muted)', margin: '10px 0 0' }}>
              {unmappedKpi.cohortCount.toLocaleString('id-ID')} customer cohort {monthLabel(cohortMonth)} belum punya
              pasangan CS Retention, jadi tidak masuk KPI siapa pun. Isi di <b>Pengaturan → Mapping CS New</b>.
            </p>
          )}
        </div>
      </section>
    </div>
  )
}

/**
 * Where one CS's revenue came from, by customer segment — the drill-down on a GMV bar.
 *
 * Both order count and value are shown because they answer different questions: 40 orders worth
 * Rp 8jt from Developing and 6 orders worth Rp 8jt from Loyal are the same revenue and completely
 * different books. The bar is scaled on value, since that is what the row above it is measuring.
 */
function SegmentBreakdown({ rows }: { rows: SegmentBreakdownRow[] }) {
  const totalOrders = rows.reduce((s, r) => s + r.order_count, 0)
  if (totalOrders === 0) {
    return <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Tidak ada order pada periode ini.</div>
  }
  const totalGmv = rows.reduce((s, r) => s + r.gmv, 0)
  const maxGmv = Math.max(...rows.map(r => r.gmv), 1)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <div style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)', marginBottom: 4 }}>
        Segmen RFM Pelanggan · {totalOrders} order · {formatRupiah(totalGmv)}
      </div>
      {rows.map(r => (
        <div key={r.bucket} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <span style={{ width: 130, flexShrink: 0, color: r.order_count > 0 ? 'var(--color-text-primary)' : 'var(--color-text-muted)' }}>
            {SEGMENT_BUCKET_LABEL[r.bucket]}
          </span>
          <span style={{ width: 62, flexShrink: 0, textAlign: 'right', color: 'var(--color-text-secondary)' }}>{r.order_count} order</span>
          <div style={{ flex: 1, background: 'var(--color-surface)', borderRadius: 3, height: 10 }}>
            <div style={{ width: `${(r.gmv / maxGmv) * 100}%`, height: '100%', borderRadius: 3, background: 'var(--color-primary)' }} />
          </div>
          <span style={{ width: 110, flexShrink: 0, textAlign: 'right', fontWeight: 600, color: 'var(--color-text-primary)' }}>{formatRupiah(r.gmv)}</span>
        </div>
      ))}
    </div>
  )
}

function StatLine({ label, value, hint, badge }: { label: string, value: string, hint?: string, badge?: string }) { // khusus web: badge
  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', marginBottom: 4 }}>
        {label}
        {badge && <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 4, fontSize: 10, letterSpacing: 0, textTransform: 'none', background: 'var(--color-warning-subtle)', color: 'var(--color-warning)' }}>{badge}</span>/* khusus web */}
      </div>
      <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>{value}</div>
      {hint && <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 2 }}>{hint}</div>}
    </div>
  )
}

function SectionHeader({ title, detail }: { title: string, detail: string }) {
  const narrow = useNarrow()
  // Layar sempit (desain HP v2): judul bagian besar tanpa huruf kapital, keterangan di bawahnya.
  if (narrow) {
    return (
      <div style={{ padding: '0 4px' }}>
        <h2 style={{ fontSize: 17, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>{title}</h2>
        {detail && <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '2px 0 0' }}>{detail}</p>}
      </div>
    )
  }
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', borderBottom: '1px solid var(--color-border)', paddingBottom: 8 }}>
      <h2 style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-secondary)', margin: 0 }}>{title}</h2>
      <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>{detail}</span>
    </div>
  )
}

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const BRAND_NAMES: Record<TargetBrand, string> = { amura: 'Amura', reglow: 'Reglow' }

/**
 * The headline comparison (Fai, 2026-10-06): vs target first, the same dates last month beside it.
 * Bulan Ini reads the target at pace (business days closed so far) and says what each remaining
 * business day needs; Bulan Lalu reads it against the whole month. 30 hari terakhir straddles two
 * months, so it has no target and keeps last month as its only comparison.
 */
function TargetComparison({ month, preset, target, actual, prevActual, prevLabel, closedThrough, brandFilter, onFill }: {
  month: string | null
  preset: PeriodPreset
  target: { amount: number | null, missing: TargetBrand[] } | null
  actual: number | null
  prevActual: number | null
  prevLabel: string
  closedThrough: string
  brandFilter: TargetBrand | null
  onFill: () => void
}) {
  const muted = { fontSize: 12, color: 'var(--color-text-secondary)' } as const
  const box = (bg: string) => ({ padding: '14px 16px', borderRadius: 11, background: bg, display: 'flex', flexDirection: 'column' as const, gap: 4 })
  const signed = (n: number) => `${n >= 0 ? 'Plus' : 'Minus'} ${formatRupiah(Math.abs(n))}`
  const tone = (n: number) => (n >= 0 ? 'var(--color-success)' : 'var(--color-danger)')

  const vsPrev = actual != null && prevActual != null ? actual - prevActual : null
  const prevBox = (
    <div style={{ ...box('var(--color-surface-alt)'), flex: '1 1 240px' }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Vs bulan lalu ({prevLabel})</span>
      {vsPrev != null && prevActual != null ? (
        <>
          <span style={{ fontSize: 18, fontWeight: 700, color: tone(vsPrev) }}>
            {signed(vsPrev)} {prevActual > 0 && <span style={{ fontSize: 13 }}>{formatPercent(vsPrev / prevActual)}</span>}
          </span>
          <span style={muted}>{prevLabel}: {formatRupiah(prevActual)}</span>
        </>
      ) : <Skeleton style={{ width: 160, height: 18 }} />}
    </div>
  )

  if (!month) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>{prevBox}</div>
        <div style={muted}>Target hanya untuk periode Bulan Ini dan Bulan Lalu.</div>
      </div>
    )
  }
  const monthName = MONTH_NAMES[Number(month.slice(5, 7)) - 1]
  const running = preset === 'month'

  let targetBox: ReactNode
  let after: ReactNode = null
  if (!target || actual == null) {
    targetBox = <div style={{ ...box('var(--color-surface-alt)'), flex: '2 1 360px' }}><Skeleton style={{ width: 260, height: 24 }} /></div>
  } else if (target.amount == null) {
    targetBox = (
      <div style={{ ...box('var(--color-surface-alt)'), flex: '2 1 360px' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Vs target</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 14, color: 'var(--color-text-primary)' }}>Target {monthName} belum diisi.</span>
          <button type="button" onClick={onFill} style={{ ...ghostBtnStyle, height: 34, fontSize: 13 }}>Isi target</button>
        </div>
      </div>
    )
  } else {
    const t = target.amount
    const pace = running ? gmvPace(t, month, closedThrough) : null
    const due = pace ? pace.expected : t
    const vs = actual - due
    const daysLeft = running ? remainingBusinessDays(month, closedThrough) : 0
    const share = actual / t
    targetBox = (
      <div style={{ ...box(vs >= 0 ? 'var(--color-success-subtle)' : 'var(--color-danger-subtle)'), flex: '2 1 360px' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{running ? 'Vs target (sampai hari ini)' : `Vs target ${monthName}`}</span>
        <span style={{ fontSize: 24, fontWeight: 700, color: tone(vs) }}>{signed(vs)}</span>
        <span style={muted}>
          {pace ? `Seharusnya sudah ${formatRupiah(pace.expected)} · hari kerja ${pace.elapsed} dari ${pace.total} · ` : ''}target {monthName} {formatRupiah(t)}
        </span>
      </div>
    )
    after = (
      <>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ position: 'relative', height: 10, borderRadius: 5, background: 'var(--color-surface-alt)', overflow: 'hidden' }}
            role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(share, 1) * 100)} aria-label={`Capaian target ${monthName}`}>
            <div style={{ width: `${Math.min(share, 1) * 100}%`, height: '100%', background: vs >= 0 ? 'var(--color-success)' : 'var(--color-warning)' }} />
            {pace && pace.total > 0 && (
              <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${Math.min(pace.elapsed / pace.total, 1) * 100}%`, width: 2, background: 'var(--color-text-primary)' }} />
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
            <span><b>{Math.round(share * 100)}% dari target {monthName}</b>{pace ? ' · garis hitam = seharusnya hari ini' : ''}</span>
            {running && <span style={{ color: 'var(--color-text-secondary)' }}>Sisa {formatRupiah(Math.max(0, t - actual))} dalam {daysLeft} hari kerja</span>}
          </div>
        </div>
        {running && daysLeft > 0 && pace && (
          <div style={{ padding: '12px 16px', borderRadius: 11, background: 'var(--color-primary-subtle)', display: 'flex', flexWrap: 'wrap', gap: '6px 24px', alignItems: 'center', fontSize: 14, color: 'var(--color-text-primary)' }}>
            <b>Untuk kejar target</b>
            <span>Perlu <b>{formatRupiah(Math.max(0, t - actual) / daysLeft)} per hari kerja</b></span>
            {pace.elapsed > 0 && <span style={{ color: 'var(--color-text-secondary)' }}>Rata-rata sejauh ini {formatRupiah(actual / pace.elapsed)} per hari kerja</span>}
          </div>
        )}
        {!brandFilter && target.missing.length > 0 && (
          <div style={muted}>
            Target {target.missing.map(b => BRAND_NAMES[b]).join(' dan ')} {monthName} belum diisi, jadi target di atas hanya {(['amura', 'reglow'] as TargetBrand[]).filter(b => !target.missing.includes(b)).map(b => BRAND_NAMES[b]).join(' dan ')}.
          </div>
        )}
      </>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>{targetBox}{prevBox}</div>
      {after}
    </div>
  )
}

