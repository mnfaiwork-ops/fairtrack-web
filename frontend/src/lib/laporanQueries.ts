import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { getDB } from './db'
import { getScheduleList, type ScheduleListResult } from './scheduleQueries'
import { getEntriesInRange, type TrackerEntry } from './trackerQueries'
import { getReturnAlerts, type ReturnAlertSearchResult } from './returnAlertQueries'
import { getSegmentCounts, type SegmentCount } from './segmentasiQueries'
import { getTodos, type TodoRow } from './todosQueries'
import { RETENTION_SCOPE, VALID_ORDER_SCOPE, BUSINESS_DAY } from './orderScopeSql'
import { toLocalDateString } from './kpiDateUtils'
import { GMV_VALUE, type GmvBasis } from './gmvValue'

export interface LaporanFilters {
  dateFrom?: string
  dateTo?: string
  brand?: 'amura' | 'reglow'
  cs?: string
}

export async function getLaporanOnboarding(filters: LaporanFilters = {}, page = 0, pageSize?: number): Promise<ScheduleListResult> {
  return getScheduleList('onboarding', { dateFrom: filters.dateFrom, dateTo: filters.dateTo, brand: filters.brand, cs: filters.cs }, page, pageSize)
}

export async function getLaporanFollowUp(filters: LaporanFilters = {}, page = 0, pageSize?: number): Promise<ScheduleListResult> {
  return getScheduleList('follow_ups', { dateFrom: filters.dateFrom, dateTo: filters.dateTo, brand: filters.brand, cs: filters.cs }, page, pageSize)
}

export async function getLaporanTracker(filters: LaporanFilters = {}): Promise<TrackerEntry[]> {
  return getEntriesInRange(filters.dateFrom, filters.dateTo, filters.cs, filters.brand)
}

export async function getLaporanReturnAlert(filters: LaporanFilters = {}, page = 0, pageSize?: number): Promise<ReturnAlertSearchResult> {
  return getReturnAlerts({ dateFrom: filters.dateFrom, dateTo: filters.dateTo, brand: filters.brand, cs: filters.cs }, page, pageSize)
}

export async function getLaporanSegmentasi(filters: LaporanFilters = {}): Promise<SegmentCount[]> {
  return getSegmentCounts(filters.brand)
}

export async function getLaporanTodo(filters: LaporanFilters = {}): Promise<TodoRow[]> {
  return getTodos({ brand: filters.brand, deadlineFrom: filters.dateFrom, deadlineTo: filters.dateTo })
}

export interface PerformaCsRow {
  cs: string
  total_customer: number
  gmv: number
  order_count: number
  conversion_rate: number
  onboarding_done_pct: number
  fu_done_pct: number
  closing_rate: number
  tracker_consistency_pct: number
  last_export_date: string | null
}

// SQLite returns a UNION already sorted (binary, NULL first); Postgres does not, and ORDER BY there
// would follow the database's en_US collation. Sorting here keeps web rows (and gmv ties) in desktop order.
function sortCsList(csList: { name: string }[]): void {
  csList.sort((a, b) => (a.name === b.name ? 0 : a.name == null ? -1 : b.name == null ? 1 : a.name < b.name ? -1 : 1))
}

// GROUP BY replacement for the per-CS loops: a CS with no group gets the zero row the per-CS
// query returned. A NULL name (inactive-mapping UNION branch) matched nothing per CS either.
function rowFor<T>(rows: Map<string, T>, name: string | null): T | undefined {
  return name == null ? undefined : rows.get(name)
}

export async function getLaporanPerformaCs(brand?: 'amura' | 'reglow', dateFrom?: string, dateTo?: string): Promise<PerformaCsRow[]> {
  const d = getDB()

  // Scope the distinct-name list to the same date range used for the aggregation below —
  // otherwise a CS name that only appears in orders outside this window (e.g. an old team
  // pairing that has since split into solo names) shows up as a ghost 0/0 row.
  const listConds: string[] = ['cs_retention_name IS NOT NULL']
  const listParams: unknown[] = []
  if (brand) { listParams.push(brand); listConds.push(`brand=$${listParams.length}`) }
  // BUSINESS_DAY(), not raw order_at: the aggregates below all bucket by the 14:00 WIB business
  // day, so windowing the name list on the calendar date would orphan a CS whose only in-window
  // revenue is a carry-in order (measured 2026-09-03: 11 orders / Rp 3.195.100 have an August
  // order_at and a September business day). Unaliased — this query selects from `orders` bare.
  if (dateFrom) { listParams.push(dateFrom); listConds.push(`${BUSINESS_DAY()} >= $${listParams.length}`) }
  if (dateTo) { listParams.push(dateTo); listConds.push(`${BUSINESS_DAY()} <= $${listParams.length}`) }

  const mappingConds: string[] = ['is_active=1']
  if (brand) { listParams.push(brand); mappingConds.push(`brand=$${listParams.length}`) }

  const csList = await d.select<{ name: string }[]>(
    `SELECT DISTINCT cs_retention_name as name FROM orders WHERE ${listConds.join(' AND ')}
     UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE ${mappingConds.join(' AND ')}`,
    listParams
  )
  sortCsList(csList)
  const today = toLocalDateString(new Date())
  const monthStart = today.slice(0, 7) + '-01'
  const monthDays = new Date().getDate()

  // One grouped query per metric instead of nine queries per CS: over the web gateway each query is
  // an HTTP round trip, and 76 Amura CS made this report take minutes. Every query keeps the
  // per-CS filter it replaced as its GROUP BY key.
  const brandParams: unknown[] = brand ? [brand] : []
  const orderBrand = brand ? ` AND o.brand=$1` : ''
  const csMapped = `COALESCE(o.cs_retention_name, (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=o.cs_new_name AND m.is_active=1))`

  // Book size (customers, onboarding, follow-ups) keeps the mapping: a retention CS owns the
  // customers handed over from the CS-New they are paired with. Revenue does not: an
  // acquisition order the New team closed is not the retention team's revenue.
  const customersQ = d.select<{ cs: string, c: number }[]>(
    `SELECT ${csMapped} as cs, COUNT(DISTINCT o.customer_id) as c FROM orders o WHERE 1=1${orderBrand} GROUP BY 1`, brandParams
  )
  const onboardingQ = d.select<{ cs: string, total: number, done: number }[]>(
    `SELECT ${csMapped} as cs, COUNT(*) as total, SUM(CASE WHEN ob.status='sudah' THEN 1 ELSE 0 END) as done
     FROM onboarding ob JOIN orders o ON o.id=ob.order_id WHERE 1=1${orderBrand} GROUP BY 1`, brandParams
  )
  const followUpQ = d.select<{ cs: string, total: number, done: number }[]>(
    `SELECT ${csMapped} as cs, COUNT(*) as total, SUM(CASE WHEN fu.status='sudah' THEN 1 ELSE 0 END) as done
     FROM follow_ups fu JOIN orders o ON o.id=fu.order_id WHERE 1=1${orderBrand} GROUP BY 1`, brandParams
  )

  // GMV & order count, scoped to [dateFrom, dateTo] on the 14:00 WIB business day (both absent = all-time)
  const gmvParams: unknown[] = [...brandParams]
  const gmvConds: string[] = []
  if (dateFrom) { gmvParams.push(dateFrom); gmvConds.push(`${BUSINESS_DAY('o')} >= $${gmvParams.length}`) }
  if (dateTo) { gmvParams.push(dateTo); gmvConds.push(`${BUSINESS_DAY('o')} <= $${gmvParams.length}`) }
  const gmvClause = gmvConds.length ? ` AND ${gmvConds.join(' AND ')}` : ''
  const gmvQ = d.select<{ cs: string, gmv: number, orderCount: number }[]>(
    `SELECT o.cs_retention_name as cs, COALESCE(SUM(o.total),0) as gmv, COUNT(*) as orderCount
     FROM orders o WHERE o.cs_retention_name IS NOT NULL${orderBrand}${gmvClause} AND ${VALID_ORDER_SCOPE('o')}
     GROUP BY o.cs_retention_name`, gmvParams
  )

  // Closing rate (self-report), scoped to the same [dateFrom, dateTo] range on daily_tracker.track_date
  // (independent of tracker_consistency_pct below, which intentionally keeps its existing "this month" scope).
  const dtJoin = brand ? ' LEFT JOIN customers c ON c.id=dt.customer_id' : ''
  const dtConds: string[] = ['dt.cs_name IS NOT NULL']
  const dtParams: unknown[] = [...brandParams]
  if (brand) dtConds.push(`c.brand=$1`)
  if (dateFrom) { dtParams.push(dateFrom); dtConds.push(`dt.track_date >= $${dtParams.length}`) }
  if (dateTo) { dtParams.push(dateTo); dtConds.push(`dt.track_date <= $${dtParams.length}`) }
  const closingQ = d.select<{ cs: string, total: number, closing: number }[]>(
    `SELECT dt.cs_name as cs, COUNT(*) as total, SUM(CASE WHEN dt.status='closing' THEN 1 ELSE 0 END) as closing
     FROM daily_tracker dt${dtJoin} WHERE ${dtConds.join(' AND ')} GROUP BY dt.cs_name`, dtParams
  )

  // Conversion rate: of the distinct customers this CS actively tracked in range (daily_tracker),
  // how many ended up with a real order (attributed to the same CS) placed on/after that tracking started.
  const conversionQ = d.select<{ cs: string, denominator: number, numerator: number }[]>(
    `WITH tracked AS (
       SELECT dt.cs_name as cs, dt.customer_id as customer_id, MIN(dt.track_date) as first_tracked
       FROM daily_tracker dt${dtJoin}
       WHERE ${dtConds.join(' AND ')} AND dt.customer_id IS NOT NULL
       GROUP BY dt.cs_name, dt.customer_id
     )
     SELECT tracked.cs as cs, COUNT(*) as denominator,
       SUM(CASE WHEN EXISTS (
         SELECT 1 FROM orders o WHERE o.customer_id=tracked.customer_id AND ${csMapped}=tracked.cs${orderBrand} AND o.order_at >= tracked.first_tracked
       ) THEN 1 ELSE 0 END) as numerator
     FROM tracked GROUP BY tracked.cs`, dtParams
  )

  // Tracker consistency stays scoped to "this month" — unchanged from prior behavior, own query.
  const trackerParams: unknown[] = brand ? [monthStart, brand] : [monthStart]
  const trackerQ = d.select<{ cs: string, c: number }[]>(
    `SELECT dt.cs_name as cs, COUNT(DISTINCT dt.track_date) as c FROM daily_tracker dt${dtJoin}
     WHERE dt.cs_name IS NOT NULL AND dt.track_date >= $1${brand ? ' AND c.brand=$2' : ''} GROUP BY dt.cs_name`,
    trackerParams
  )
  const exportQ = d.select<{ cs: string, imported_at: string }[]>(
    `SELECT cs_name as cs, MAX(imported_at) as imported_at FROM cs_db_imports WHERE cs_name IS NOT NULL GROUP BY cs_name`, []
  )

  const byCs = async <T extends { cs: string }>(q: Promise<T[]>) => new Map((await q).map(r => [r.cs, r]))
  const [customers, onboarding, followUps, gmvs, closings, conversions, trackers, exports] = await Promise.all([
    byCs(customersQ), byCs(onboardingQ), byCs(followUpQ), byCs(gmvQ),
    byCs(closingQ), byCs(conversionQ), byCs(trackerQ), byCs(exportQ),
  ])

  const result: PerformaCsRow[] = []
  for (const { name } of csList) {
    const get = <T>(m: Map<string, T>) => rowFor(m, name)
    const obRow = get(onboarding), fuRow = get(followUps), gmvRow = get(gmvs)
    const closingRow = get(closings), convRow = get(conversions)
    const obTotal = obRow?.total ?? 0, fuTotal = fuRow?.total ?? 0
    const closingTotal = closingRow?.total ?? 0, denominator = convRow?.denominator ?? 0
    result.push({
      cs: name,
      total_customer: get(customers)?.c ?? 0,
      gmv: gmvRow?.gmv ?? 0,
      order_count: gmvRow?.orderCount ?? 0,
      conversion_rate: denominator > 0 ? Math.round(((convRow?.numerator ?? 0) / denominator) * 100) : 0,
      onboarding_done_pct: obTotal > 0 ? Math.round(((obRow?.done ?? 0) / obTotal) * 100) : 0,
      fu_done_pct: fuTotal > 0 ? Math.round(((fuRow?.done ?? 0) / fuTotal) * 100) : 0,
      closing_rate: closingTotal > 0 ? Math.round(((closingRow?.closing ?? 0) / closingTotal) * 100) : 0,
      tracker_consistency_pct: Math.round(((get(trackers)?.c ?? 0) / monthDays) * 100),
      last_export_date: get(exports)?.imported_at ?? null,
    })
  }
  return result
}

export interface CsGmvRankRow {
  cs: string
  order_count: number
  gmv: number
}

// Lighter-weight than getLaporanPerformaCs (skips onboarding/FU/closing/conversion queries) —
// just CS, order count and GMV for a period, sorted by GMV descending. Used for the CS
// Performance ranking table.
export async function getCsGmvRanking(brand?: 'amura' | 'reglow', dateFrom?: string, dateTo?: string): Promise<CsGmvRankRow[]> {
  const d = getDB()

  // Scope the distinct-name list to the same date range used for the GMV/order aggregation
  // below — otherwise a CS name that only appears in orders outside this window (e.g. an old
  // team pairing that has since split into solo names) shows up as a ghost 0/0 row.
  const listConds: string[] = ['cs_retention_name IS NOT NULL']
  const listParams: unknown[] = []
  if (brand) { listParams.push(brand); listConds.push(`brand=$${listParams.length}`) }
  // BUSINESS_DAY(), not raw order_at: the aggregates below all bucket by the 14:00 WIB business
  // day, so windowing the name list on the calendar date would orphan a CS whose only in-window
  // revenue is a carry-in order (measured 2026-09-03: 11 orders / Rp 3.195.100 have an August
  // order_at and a September business day). Unaliased — this query selects from `orders` bare.
  if (dateFrom) { listParams.push(dateFrom); listConds.push(`${BUSINESS_DAY()} >= $${listParams.length}`) }
  if (dateTo) { listParams.push(dateTo); listConds.push(`${BUSINESS_DAY()} <= $${listParams.length}`) }

  const mappingConds: string[] = ['is_active=1']
  if (brand) { listParams.push(brand); mappingConds.push(`brand=$${listParams.length}`) }

  const csList = await d.select<{ name: string }[]>(
    `SELECT DISTINCT cs_retention_name as name FROM orders WHERE ${listConds.join(' AND ')}
     UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE ${mappingConds.join(' AND ')}`,
    listParams
  )

  sortCsList(csList)

  // Retention-tagged only, unlike the mapping-aware csList above: this is revenue the CS
  // personally booked, not the size of the book they own. One GROUP BY instead of a query per CS.
  const params: unknown[] = brand ? [brand] : []
  const dateConds: string[] = []
  if (dateFrom) { params.push(dateFrom); dateConds.push(`${BUSINESS_DAY('o')} >= $${params.length}`) }
  if (dateTo) { params.push(dateTo); dateConds.push(`${BUSINESS_DAY('o')} <= $${params.length}`) }
  const dateClause = dateConds.length ? ` AND ${dateConds.join(' AND ')}` : ''
  const rows = new Map((await d.select<{ cs: string, gmv: number, orderCount: number }[]>(
    `SELECT o.cs_retention_name as cs, COALESCE(SUM(o.total),0) as gmv, COUNT(*) as orderCount
     FROM orders o WHERE o.cs_retention_name IS NOT NULL${brand ? ' AND o.brand=$1' : ''}${dateClause} AND ${VALID_ORDER_SCOPE('o')}
     GROUP BY o.cs_retention_name`, params
  )).map(r => [r.cs, r]))

  const result: CsGmvRankRow[] = csList.map(({ name }) => {
    const r = rowFor(rows, name)
    return { cs: name, gmv: r?.gmv ?? 0, order_count: r?.orderCount ?? 0 }
  })
  return result.sort((a, b) => b.gmv - a.gmv)
}

export interface MonitorCsKpiRow {
  cs: string
  gmv: number
  order_count: number
  aov: number
  /**
   * GMV on packages the courier flagged as stuck but which have NOT come back. Unlike the two
   * below, this is still inside `gmv` — VALID_ORDER_SCOPE keeps `problem` orders, because most of
   * them recover. Exposure, not loss: never subtract it from GMV, never add it to the other two.
   */
  gmv_problem: number
  gmv_at_risk: number
  gmv_lost: number
  /** Every closing, returns included; cancels too on the omzet basis, 0 on Finance. The Dashboard compares months on this. */
  gmv_gross: number
}

// Per-CS KPI row for Monitor CS's own tab (not Compare CS): GMV/order count/AOV alongside GMV
// exposure to returns. The three return columns are one parcel's journey, read left to right:
// "problem" = courier reported trouble, order still `sent`, can still be saved; "at risk" =
// request_return submitted but not finalized yet (still might come back); "lost" = returned and
// finalized. All three scoped to the same order_at range as GMV, so they read as "of this
// period's GMV, how much is stuck / at risk / already gone" rather than a separate unrelated
// window.
//
// `problem` was invisible here until 2026-09-14, and it is where most of the exposure lives:
// those orders are always still `status_order='sent'`, so the two columns below — both keyed on
// status_order='returned' — could never see them.
export async function getMonitorCsKpi(brand?: 'amura' | 'reglow', dateFrom?: string, dateTo?: string, value: GmvBasis = 'omzet'): Promise<MonitorCsKpiRow[]> {
  const d = getDB()
  // Every money column below uses the same per-order value, so the return columns stay a share of gmv.
  const v = GMV_VALUE(value, 'o')

  const listConds: string[] = ['cs_retention_name IS NOT NULL']
  const listParams: unknown[] = []
  if (brand) { listParams.push(brand); listConds.push(`brand=$${listParams.length}`) }
  // BUSINESS_DAY(), not raw order_at: the aggregates below all bucket by the 14:00 WIB business
  // day, so windowing the name list on the calendar date would orphan a CS whose only in-window
  // revenue is a carry-in order (measured 2026-09-03: 11 orders / Rp 3.195.100 have an August
  // order_at and a September business day). Unaliased — this query selects from `orders` bare.
  if (dateFrom) { listParams.push(dateFrom); listConds.push(`${BUSINESS_DAY()} >= $${listParams.length}`) }
  if (dateTo) { listParams.push(dateTo); listConds.push(`${BUSINESS_DAY()} <= $${listParams.length}`) }

  const mappingConds: string[] = ['is_active=1']
  if (brand) { listParams.push(brand); mappingConds.push(`brand=$${listParams.length}`) }

  const csList = await d.select<{ name: string }[]>(
    `SELECT DISTINCT cs_retention_name as name FROM orders WHERE ${listConds.join(' AND ')}
     UNION SELECT DISTINCT cs_retention_name as name FROM cs_new_mappings WHERE ${mappingConds.join(' AND ')}`,
    listParams
  )

  sortCsList(csList)

  // Retention-tagged only, unlike the mapping-aware csList above: this is revenue the CS
  // personally booked, not the size of the book they own. One GROUP BY instead of a query per CS.
  const params: unknown[] = brand ? [brand] : []
  const dateConds: string[] = []
  if (dateFrom) { params.push(dateFrom); dateConds.push(`${BUSINESS_DAY('o')} >= $${params.length}`) }
  if (dateTo) { params.push(dateTo); dateConds.push(`${BUSINESS_DAY('o')} <= $${params.length}`) }
  const dateClause = dateConds.length ? ` AND ${dateConds.join(' AND ')}` : ''

  // gmv/orderCount exclude returned orders; gmvAtRisk/gmvLost deliberately select them, so
  // VALID_ORDER_SCOPE must NOT be applied to the whole query — only to the two aggregates that
  // mean "revenue". Applying it at WHERE level would zero both return columns silently.
  const rows = new Map((await d.select<{ cs: string, gmv: number, orderCount: number, gmvProblem: number, gmvAtRisk: number, gmvLost: number, gmvGross: number }[]>(
    `SELECT
       o.cs_retention_name as cs,
       COALESCE(SUM(CASE WHEN ${VALID_ORDER_SCOPE('o')} THEN ${v} ELSE 0 END),0) as gmv,
       COALESCE(SUM(${v}),0) as gmvGross,
       COALESCE(SUM(CASE WHEN ${VALID_ORDER_SCOPE('o')} THEN 1 ELSE 0 END),0) as orderCount,
       COALESCE(SUM(CASE WHEN o.status_fulfillment='problem' THEN ${v} ELSE 0 END),0) as gmvProblem,
       COALESCE(SUM(CASE WHEN o.status_order='returned' AND o.status_fulfillment='request_return' THEN ${v} ELSE 0 END),0) as gmvAtRisk,
       COALESCE(SUM(CASE WHEN o.status_order='returned' AND o.status_fulfillment='returned' THEN ${v} ELSE 0 END),0) as gmvLost
     FROM orders o WHERE o.cs_retention_name IS NOT NULL${brand ? ' AND o.brand=$1' : ''}${dateClause}
     GROUP BY o.cs_retention_name`, params
  )).map(r => [r.cs, r]))

  const result: MonitorCsKpiRow[] = csList.map(({ name }) => {
    const r = rowFor(rows, name)
    const gmv = r?.gmv ?? 0, orderCount = r?.orderCount ?? 0
    return {
      cs: name, gmv, order_count: orderCount,
      aov: orderCount > 0 ? Math.round(gmv / orderCount) : 0,
      gmv_problem: r?.gmvProblem ?? 0, gmv_at_risk: r?.gmvAtRisk ?? 0, gmv_lost: r?.gmvLost ?? 0, gmv_gross: r?.gmvGross ?? 0,
    }
  })
  return result.sort((a, b) => b.gmv - a.gmv)
}

export interface DailyRevenuePoint {
  day: string
  gmv: number
  orders: number
}

/**
 * 'net' drops cancelled and returned orders. 'gross' keeps every closing, the figure the team's
 * spreadsheet tracks, and the only fair basis for comparing a month against an older one.
 */
export type RevenueBasis = 'net' | 'gross'

// Revenue booked by the retention team, bucketed by the team's 14:00 WIB operating day.
//
// Both rules used to be wrong here. The scope was
// `COALESCE(cs_retention_name, <cs_new_mappings lookup>) IS NOT NULL`, which stopped filtering
// anything the moment the mapping table covered every CS-New name — the Dashboard reported
// 124.341.264 for amura in September 2026 where the retention team had booked 65.846.760. And
// the day bucket was the raw calendar date of order_at, which disagreed with every other
// operating-day figure the team reconciles against.
//
// getMonitorCsKpi and dashboardQueries.getSegmentBreakdownForCs share these fragments, so the
// headline still equals the sum of the CS breakdown bars beneath it, and each bar equals the sum
// of its own RFM drill-down. That reconciliation is what the owner checks; if a future change
// breaks it, scripts/verify-revenue-scope.sh will say so.
export async function getDailyRevenue(brand: 'amura' | 'reglow' | undefined, dateFrom: string, dateTo: string, basis: RevenueBasis = 'net', value: GmvBasis = 'omzet'): Promise<DailyRevenuePoint[]> {
  const d = getDB()
  const params: unknown[] = [dateFrom, dateTo]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND brand=$${params.length}` }
  const businessDay = BUSINESS_DAY()
  const validClause = basis === 'net' ? ` AND ${VALID_ORDER_SCOPE()}` : ''
  const rows = await d.select<DailyRevenuePoint[]>(
    `SELECT ${businessDay} as day, COALESCE(SUM(${GMV_VALUE(value)}),0) as gmv, COUNT(*) as orders
     FROM orders
     WHERE ${businessDay} >= $1 AND ${businessDay} <= $2${brandClause}
       AND ${RETENTION_SCOPE()}${validClause}
     GROUP BY day ORDER BY day`, params
  )
  const byDay = new Map(rows.map(r => [r.day, r]))
  const points: DailyRevenuePoint[] = []
  for (let d2 = new Date(`${dateFrom}T00:00:00`); toLocalDateString(d2) <= dateTo; d2.setDate(d2.getDate() + 1)) {
    const day = toLocalDateString(d2)
    points.push({ day, gmv: byDay.get(day)?.gmv ?? 0, orders: byDay.get(day)?.orders ?? 0 })
  }
  return points
}

export interface TrendPoint {
  cs: string
  bucket: string
  gmv: number
  order_count: number
}

export async function getPerformaCsDailyTrend(csNames: string[], dateFrom: string, dateTo: string, brand?: 'amura' | 'reglow'): Promise<TrendPoint[]> {
  const d = getDB()
  const result: TrendPoint[] = []
  for (const name of csNames) {
    const brandClause = brand ? ` AND o.brand=$4` : ''
    // Retention-tagged only, unlike the mapping-aware csList used elsewhere: this is revenue the
    // CS personally booked, not the size of the book they own.
    const csClause = `o.cs_retention_name=$1${brandClause}`
    const params: unknown[] = brand ? [name, dateFrom, dateTo, brand] : [name, dateFrom, dateTo]

    const rows = await d.select<{ day: string, gmv: number, order_count: number }[]>(
      `SELECT ${BUSINESS_DAY('o')} as day, COALESCE(SUM(o.total),0) as gmv, COUNT(*) as order_count
       FROM orders o WHERE ${csClause} AND ${BUSINESS_DAY('o')} >= $2 AND ${BUSINESS_DAY('o')} <= $3 AND ${VALID_ORDER_SCOPE('o')}
       GROUP BY day`, params
    )
    for (const r of rows) result.push({ cs: name, bucket: r.day, gmv: r.gmv, order_count: r.order_count })
  }
  return result
}

export interface CsDbImportRow {
  id: number
  cs_name: string | null
  filename: string
  imported_at: string
  is_valid: number
  rows_merged: number
}

export async function getCsDbImportHistory(): Promise<CsDbImportRow[]> {
  return getDB().select<CsDbImportRow[]>('SELECT id, cs_name, filename, imported_at, is_valid, rows_merged FROM cs_db_imports ORDER BY imported_at DESC')
}

const EXPORT_BATCH_SIZE = 2000

// Export ditarik per batch: satu query berisi semua baris kena batas 20 detik gateway.
export async function fetchAllPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<{ rows: T[], total: number }>,
  onProgress?: (done: number, total: number) => void,
): Promise<T[]> {
  const all: T[] = []
  for (let page = 0; ; page++) {
    const { rows, total } = await fetchPage(page, EXPORT_BATCH_SIZE)
    all.push(...rows)
    onProgress?.(all.length, total)
    if (rows.length < EXPORT_BATCH_SIZE || all.length >= total) return all
  }
}

export async function exportToXLSX(data: Record<string, unknown>[], filename: string, sheetName: string): Promise<void> {
  const ws = XLSX.utils.json_to_sheet(data)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, sheetName)
  const dest = await save({ defaultPath: filename, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  await writeFile(dest, new Uint8Array(out))
}

export async function getCompletionRate(table: 'onboarding' | 'follow_ups', brand?: 'amura' | 'reglow'): Promise<{ total: number, done: number, rate: number }> {
  const d = getDB()
  const join = brand ? ` t JOIN orders o ON o.id=t.order_id` : ` t`
  const brandClause = brand ? ` AND o.brand=$1` : ''
  const params = brand ? [brand] : []
  const [{ total }] = await d.select<{ total: number }[]>(`SELECT COUNT(*) as total FROM ${table}${join} WHERE 1=1${brandClause}`, params)
  const [{ done }] = await d.select<{ done: number }[]>(`SELECT COUNT(*) as done FROM ${table}${join} WHERE t.status='sudah'${brandClause}`, params)
  return { total, done, rate: total > 0 ? Math.round((done / total) * 1000) / 10 : 0 }
}
