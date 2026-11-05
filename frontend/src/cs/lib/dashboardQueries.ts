// Padanan dashboardQueries.ts FT CS: rumus dan bentuk data sama, angka mentahnya dari /api/cs/dashboard.
// Server membatasi order milik akun; rentang tanggal dan bulan dihitung di sini seperti di desktop.
import { api, qs } from '../../web/api'
import { businessDayOf, previousBusinessDay, toLocalDateString } from '../../lib/kpiDateUtils'
import { gmvPace } from '../../lib/gmvPace'
import { csTargetRows, remainingBusinessDays } from '../../lib/targetCompare'
import type { CohortTrendRow } from '../../lib/cltvMath'

export type Brand = 'amura' | 'reglow'
export type DashboardPeriod = 'today' | 'this_month' | 'all_time' | { from: string, to: string }

export interface CSPerformance {
  /** GMV Finance of every order this CS handled, returns and cancels included (Lead's CS Performa figure). */
  gmv: number
  /** GMV Finance of valid orders / closings. */
  aov: number
  /** Valid orders only. */
  closingCount: number
}

interface SummaryResponse { closing_count: number, gmv: number, gmv_valid: number }

function periodRange(period: DashboardPeriod, now = new Date()): { from?: string, to?: string } {
  if (period === 'today') {
    const day = toLocalDateString(businessDayOf(now))
    return { from: day, to: day }
  }
  if (period === 'this_month') {
    const month = toLocalDateString(now).slice(0, 7)
    return { from: `${month}-01`, to: `${month}-${String(daysInMonth(month)).padStart(2, '0')}` }
  }
  if (period === 'all_time') return {}
  return { from: period.from.slice(0, 10) || undefined, to: period.to.slice(0, 10) || undefined }
}

export async function getCSPerformance(filters: { period: DashboardPeriod, brand?: Brand }): Promise<CSPerformance> {
  const r = await api.get<SummaryResponse>(`/cs/dashboard/summary${qs({ brand: filters.brand, ...periodRange(filters.period) })}`)
  return { gmv: r.gmv, aov: r.closing_count > 0 ? r.gmv_valid / r.closing_count : 0, closingCount: r.closing_count }
}

/** 'YYYY-MM-DD' one calendar month earlier, clamped to the shorter month (31 Mar -> 28 Feb). Lead's rule. */
export function shiftBackOneMonth(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const lastDayOfTarget = new Date(y, m - 1, 0).getDate()
  return toLocalDateString(new Date(y, m - 2, Math.min(d, lastDayOfTarget)))
}

export interface TargetStatus {
  month: string
  /** Business days covered: the 1st up to the last day closed at 14:00. */
  from: string
  to: string
  /** This CS's month target; null when none is set. */
  monthTarget: number | null
  actual: number
  /** Same dates one month back. */
  prev: number
  /** The part of the month target due by `to`. */
  expected: number | null
  vsTarget: number | null
  needPerDay: number | null
  daysLeft: number
  elapsedDays: number
  totalDays: number
}

// Lead's Dashboard window for "Bulan Ini": cut back to the last business day closed at 14:00, so an
// open day is never counted against a full one; the first morning of a month keeps its open day.
export function targetWindow(now: Date = new Date()): { month: string, from: string, to: string } {
  const today = toLocalDateString(now)
  const month = today.slice(0, 7)
  const from = `${month}-01`
  const lastClosed = toLocalDateString(previousBusinessDay(businessDayOf(now)))
  const clamped = lastClosed < today ? lastClosed : today
  return { month, from, to: clamped < from ? from : clamped }
}

async function sumGmv(from: string, to: string, brand?: Brand): Promise<number> {
  return (await api.get<SummaryResponse>(`/cs/dashboard/summary${qs({ brand, from, to })}`)).gmv
}

// The "Vs target" block. Same arithmetic as Lead's CS Performa row (targetCompare.csTargetRows),
// so this CS reads the very numbers the Lead sees for her.
export async function getTargetStatus(brand?: Brand, now: Date = new Date()): Promise<TargetStatus> {
  const { month, from, to } = targetWindow(now)
  const [actual, prev, target] = await Promise.all([
    sumGmv(from, to, brand),
    sumGmv(shiftBackOneMonth(from), shiftBackOneMonth(to), brand),
    api.get<{ amount: number | null }>(`/cs/dashboard/target${qs({ month, brand })}`),
  ])
  const monthTarget = target.amount
  const pace = gmvPace(1, month, to)
  const share = pace.total > 0 ? pace.elapsed / pace.total : 0
  const daysLeft = remainingBusinessDays(month, to)
  const targets = new Map<string, number>()
  if (monthTarget != null) targets.set('me', monthTarget)
  const [row] = csTargetRows([{ cs: 'me', now: actual, prev }], targets, { share, daysLeft })
  return {
    month, from, to, monthTarget, actual, prev,
    expected: row.periodTarget, vsTarget: row.vsTarget, needPerDay: row.needPerDay,
    daysLeft, elapsedDays: pace.elapsed, totalDays: pace.total,
  }
}

export async function getOmzetTerancam(filters: { brand?: Brand }): Promise<number> {
  return (await api.get<{ value: number }>(`/cs/dashboard/terancam${qs({ brand: filters.brand })}`)).value
}

export interface DayPoint {
  day: number
  /** GMV Finance, every order (returns and cancels included). */
  gmv: number
  /** Valid orders. */
  count: number
  /** GMV Finance of the valid orders: the AOV numerator. */
  gmvValid: number
}

export interface MoMSeries {
  currentMonth: string
  previousMonth: string
  today: number
  current: DayPoint[]
  previous: DayPoint[]
}

function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

function zeroFilled(rows: { day: number, c: number, gmv: number, gmv_valid: number }[], ym: string): DayPoint[] {
  const byDay = new Map(rows.map(r => [r.day, r]))
  return Array.from({ length: daysInMonth(ym) }, (_, i) => {
    const r = byDay.get(i + 1)
    return { day: i + 1, gmv: r?.gmv ?? 0, count: r?.c ?? 0, gmvValid: r?.gmv_valid ?? 0 }
  })
}

export async function getMoMDailySeries(filters: { brand?: Brand } = {}): Promise<MoMSeries> {
  const now = new Date()
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const previousMonth = shiftMonth(currentMonth, -1)
  const { rows } = await api.get<{ rows: { ym: string, day: number, c: number, gmv: number, gmv_valid: number }[] }>(
    `/cs/dashboard/daily${qs({ brand: filters.brand, from: `${previousMonth}-01`, to: `${currentMonth}-${String(daysInMonth(currentMonth)).padStart(2, '0')}` })}`
  )
  return {
    currentMonth,
    previousMonth,
    today: now.getDate(),
    current: zeroFilled(rows.filter(r => r.ym === currentMonth), currentMonth),
    previous: zeroFilled(rows.filter(r => r.ym === previousMonth), previousMonth),
  }
}

export interface CumulativePoint { day: number, gmv: number, closingCount: number, aov: number }

// Running totals per day. AOV is cumulative valid GMV / cumulative closings (not the mean of the
// daily AOVs), so the last point of the current line always equals the AOV stat card.
export function toCumulative(points: DayPoint[]): CumulativePoint[] {
  let gmv = 0
  let gmvValid = 0
  let closingCount = 0
  return points.map(p => {
    gmv += p.gmv
    gmvValid += p.gmvValid
    closingCount += p.count
    return { day: p.day, gmv, closingCount, aov: closingCount > 0 ? gmvValid / closingCount : 0 }
  })
}

export interface SameDayDelta {
  current: number
  previous: number
  diff: number
  pct: number | null
}

// Month-to-date now vs the same stretch of last month (1st through the same day-of-month).
// Short months clamp: on the 31st against a 30-day month we compare against the full month.
export function sameDayDelta(series: MoMSeries, metric: 'gmv' | 'closingCount' | 'aov'): SameDayDelta {
  const cur = toCumulative(series.current)
  const prev = toCumulative(series.previous)
  const currentValue = cur[Math.min(series.today, cur.length) - 1]?.[metric] ?? 0
  const previousValue = prev[Math.min(series.today, prev.length) - 1]?.[metric] ?? 0
  const diff = currentValue - previousValue
  return { current: currentValue, previous: previousValue, diff, pct: previousValue > 0 ? (diff / previousValue) * 100 : null }
}

export interface ConversionCohort {
  cohortMonth: string
  conversionMonth: string
  cohortSize: number
  /** Cumulative converted-customer count per day 1..daysInMonth(conversionMonth). */
  convertedByDay: number[]
}

export interface ConversionSeries {
  current: ConversionCohort
  previous: ConversionCohort
  today: number
  kpiPercent: number
}

export const CONVERSION_KPI_PERCENT = 10

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function toCumulativeCounts(dayCounts: { day: number, c: number }[], days: number): number[] {
  const byDay = new Map(dayCounts.map(r => [r.day, r.c]))
  const out: number[] = []
  let running = 0
  for (let day = 1; day <= days; day++) {
    running += byDay.get(day) ?? 0
    out.push(running)
  }
  return out
}

export function toConversionPercent(cohort: ConversionCohort): number[] {
  if (cohort.cohortSize <= 0) return cohort.convertedByDay.map(() => 0)
  return cohort.convertedByDay.map(n => (n / cohort.cohortSize) * 100)
}

async function loadCohort(conversionMonth: string, brand?: Brand): Promise<ConversionCohort> {
  const cohortMonth = shiftMonth(conversionMonth, -1)
  const r = await api.get<{ cohort_size: number, rows: { day: number, c: number }[] }>(
    `/cs/dashboard/conversion${qs({ brand, cohort_month: cohortMonth, conversion_month: conversionMonth })}`
  )
  return { cohortMonth, conversionMonth, cohortSize: r.cohort_size, convertedByDay: toCumulativeCounts(r.rows, daysInMonth(conversionMonth)) }
}

export async function getConversionSeries(filters: { brand?: Brand } = {}): Promise<ConversionSeries> {
  const now = new Date()
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const [current, previous] = await Promise.all([loadCohort(currentMonth, filters.brand), loadCohort(shiftMonth(currentMonth, -1), filters.brand)])
  return { current, previous, today: now.getDate(), kpiPercent: CONVERSION_KPI_PERCENT }
}

export interface DataQuality { valid_orders: number, fallback_orders: number, future_orders: number, as_of: string | null }

// Above this share of fallback orders the "versi Finance" label alone would overstate accuracy.
export function fallbackHint(q: DataQuality | null): string {
  if (!q || q.valid_orders <= 0) return ''
  const share = (q.fallback_orders / q.valid_orders) * 100
  return share > 20 ? ` · ${Math.round(share)}% order pakai nilai cadangan` : ''
}

export async function getCltvCard(brand: Brand): Promise<{ trend: CohortTrendRow[], quality: DataQuality }> {
  return api.get(`/cs/dashboard/cltv${qs({ brand })}`)
}

export interface SegmentCount { segment: string, count: number, percentage: number, avg_spend: number, avg_orders: number }

export async function getSegmentCounts(brand?: string): Promise<SegmentCount[]> {
  const { rows } = await api.get<{ rows: { rfm_segment: string | null, c: number, avg_spend: number, avg_orders: number }[] }>(`/cs/dashboard/segments${qs({ brand })}`)
  const total = rows.reduce((sum, r) => sum + r.c, 0)
  return rows.map(r => ({
    segment: r.rfm_segment ?? 'unsegmented',
    count: r.c,
    percentage: total > 0 ? Math.round((r.c / total) * 1000) / 10 : 0,
    avg_spend: r.avg_spend,
    avg_orders: r.avg_orders,
  }))
}
