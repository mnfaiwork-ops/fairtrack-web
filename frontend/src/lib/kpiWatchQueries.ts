import { getDB } from './db'
import {
  currentBusinessDayWindow,
  toLocalDateString, toLocalDateTimeString, daysInMonth,
} from './kpiDateUtils'
import { RETENTION_SCOPE, VALID_ORDER_SCOPE, BUSINESS_DAY } from './orderScopeSql'
// The gap floor, the pre-data exclusion and the core cohort SQL are imported, not re-typed: this
// file used to keep its OWN copy of the `valid_orders` cohort rule, and a second definition of it
// is the exact defect this refactor removes. The dashboard funnel and this chart could disagree
// about the same cohort the moment either copy was tuned. Both files now interpolate the same
// `cohortCte()` and the same constants, so there is one producer of the cohort rule. The curve is
// shared for the same reason: the Dashboard's KPI card and this chart must grade a cohort of a
// given age against the same expectation.
import {
  cohortCte, IS_PRE_DATA_REPEAT_ANCHOR, expectedRateForAge,
} from './conversionFunnelQueries'

// Same scope getDailyRevenue applies, so KPI Watch reconciles with the Dashboard. Both now come
// from orderScopeSql.ts rather than each file keeping its own copy — this one had already
// inherited the broken mapping-fallback filter verbatim.
const ORDERS_SCOPE_SQL = `
  AND ${RETENTION_SCOPE()}
  AND ${VALID_ORDER_SCOPE()}
`

export interface RunningBusinessDay {
  business_day: string
  window_start: string
  window_end: string
  gmv: number
  order_count: number
  aov: number
}

// GMV/AOV accumulated so far in the business day currently in progress
// (14:00 cutoff, Sunday skipped) — see kpiDateUtils.currentBusinessDayWindow.
export async function getRunningBusinessDay(brand: 'amura' | 'reglow' | undefined): Promise<RunningBusinessDay> {
  const d = getDB()
  const { businessDay, windowStart, windowEnd } = currentBusinessDayWindow(new Date())
  const params: unknown[] = [toLocalDateTimeString(windowStart), toLocalDateTimeString(windowEnd)]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND brand=$${params.length}` }
  const rows = await d.select<{ gmv: number | null, order_count: number }[]>(
    `SELECT COALESCE(SUM(total),0) as gmv, COUNT(*) as order_count
     FROM orders WHERE order_at >= $1 AND order_at < $2${brandClause}${ORDERS_SCOPE_SQL}`,
    params
  )
  const gmv = rows[0]?.gmv ?? 0
  const orderCount = rows[0]?.order_count ?? 0
  return {
    business_day: toLocalDateString(businessDay),
    window_start: toLocalDateTimeString(windowStart),
    window_end: toLocalDateTimeString(windowEnd),
    gmv,
    order_count: orderCount,
    aov: orderCount > 0 ? gmv / orderCount : 0,
  }
}

/**
 * An order the customer sent back, or asked to. `status_order='returned'` covers both halves —
 * status_fulfillment splits them into 'request_return' (still in flight) and 'returned'
 * (finalised), and for a return-rate tracker both are a return.
 *
 * Deliberately not "everything VALID_ORDER_SCOPE excludes": that also drops cancellations, which
 * are an order that never shipped, not a product that came back. Folding the two together would
 * make the return rate move when the CS team cancels a duplicate.
 */
const RETURNED_SCOPE = `COALESCE(status_order, '') = 'returned'`

/**
 * A package that hit trouble in transit and has NOT come back — the courier reports it, the order
 * is still `sent`, and it can still be saved. Kept as its own scope rather than widened into
 * RETURNED_SCOPE, because the two are consecutive stages of one parcel, not alternatives: the same
 * package moves problem -> request_return -> returned, and folding them together would count it
 * twice the moment it moved on.
 *
 * Read `problem_gmv` differently from `returned_gmv`, or the numbers will be misused:
 *
 * - `returned_gmv` is DISJOINT from `gmv`. VALID_ORDER_SCOPE throws returns away, so returned
 *   revenue is money that left the `gmv` column — which is why the return rate adds it back in
 *   the denominator.
 * - `problem_gmv` is a SUBSET of `gmv`. VALID_ORDER_SCOPE deliberately does not exclude
 *   `problem`, because most of these packages recover to `complete` — the cohort curve shows the
 *   stage draining to nothing by day 21. So this is exposure, not loss, and adding it to the
 *   return-rate denominator would double-count revenue that is already there.
 *
 * Measured 2026-09-14: every one of the 613 `problem` orders in the db is `status_order='sent'`,
 * so the two scopes do not overlap today. That is a property of the data, not a guarantee — hence
 * two columns rather than one.
 */
const PROBLEM_SCOPE = `COALESCE(status_fulfillment, '') = 'problem'`

export interface DailyKpiPoint {
  day: string
  gmv: number
  order_count: number
  /** GMV on orders returned or requested-return that day — excluded from `gmv`, not part of it. */
  returned_gmv: number
  returned_count: number
  /**
   * GMV on orders stuck in transit that day — a package that may still be delivered. Unlike
   * `returned_gmv` this is a SUBSET of `gmv`, not a sibling of it: see PROBLEM_SCOPE. Exposure,
   * never loss, and never part of a rate whose denominator already contains `gmv`.
   */
  problem_gmv: number
  problem_count: number
}

// Per-day GMV/order-count for a calendar month, zero-filled for days with no
// orders. For the current month, stops at today (no data for future days) —
// for any past month, covers every day. Buckets by BUSINESS_DAY() (14:00
// cutoff, Sunday skipped), to match the Dashboard's trend chart — otherwise
// an order placed after 14:00 WIB lands on tomorrow there and today here.
// getRunningBusinessDay above applies the same rule but in TypeScript, via
// currentBusinessDayWindow, so it must NOT also use this SQL fragment —
// doing so would double-shift it.
export async function getMonthlyDailySeries(brand: 'amura' | 'reglow' | undefined, year: number, month: number): Promise<DailyKpiPoint[]> {
  const d = getDB()
  const now = new Date()
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1
  const lastDay = isCurrentMonth ? now.getDate() : daysInMonth(year, month)
  const mm = String(month).padStart(2, '0')
  const dateFrom = `${year}-${mm}-01`
  const dateTo = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`
  const params: unknown[] = [dateFrom, dateTo]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND brand=$${params.length}` }
  // The returned columns select the rows VALID_ORDER_SCOPE throws away, so that scope cannot stay
  // in the WHERE clause — it moves into the two revenue aggregates as a CASE, exactly as
  // getMonitorCsKpi does. RETENTION_SCOPE stays at WHERE level: a New-team order is out of scope
  // for this page whether it came back or not. gmv/order_count are unchanged by the rewrite.
  const rows = await d.select<{ day: string, gmv: number, order_count: number, returned_gmv: number, returned_count: number, problem_gmv: number, problem_count: number }[]>(
    `SELECT ${BUSINESS_DAY()} as day,
       COALESCE(SUM(CASE WHEN ${VALID_ORDER_SCOPE()} THEN total ELSE 0 END),0) as gmv,
       COALESCE(SUM(CASE WHEN ${VALID_ORDER_SCOPE()} THEN 1 ELSE 0 END),0) as order_count,
       COALESCE(SUM(CASE WHEN ${RETURNED_SCOPE} THEN total ELSE 0 END),0) as returned_gmv,
       COALESCE(SUM(CASE WHEN ${RETURNED_SCOPE} THEN 1 ELSE 0 END),0) as returned_count,
       COALESCE(SUM(CASE WHEN ${PROBLEM_SCOPE} THEN total ELSE 0 END),0) as problem_gmv,
       COALESCE(SUM(CASE WHEN ${PROBLEM_SCOPE} THEN 1 ELSE 0 END),0) as problem_count
     FROM orders WHERE ${BUSINESS_DAY()} >= $1 AND ${BUSINESS_DAY()} <= $2${brandClause}
       AND ${RETENTION_SCOPE()}
     GROUP BY day ORDER BY day`,
    params
  )
  const byDay = new Map(rows.map(r => [r.day, r]))
  const points: DailyKpiPoint[] = []
  for (let day = 1; day <= lastDay; day++) {
    const key = `${year}-${mm}-${String(day).padStart(2, '0')}`
    const found = byDay.get(key)
    points.push({
      day: key,
      gmv: found?.gmv ?? 0,
      order_count: found?.order_count ?? 0,
      returned_gmv: found?.returned_gmv ?? 0,
      returned_count: found?.returned_count ?? 0,
      problem_gmv: found?.problem_gmv ?? 0,
      problem_count: found?.problem_count ?? 0,
    })
  }
  return points
}

export interface RepeatConversionPoint {
  /**
   * Days since the cohort month ended — the cohort's AGE, not the day of the working month.
   *
   * See the block comment on REPEAT_CONVERSION_SERIES_SQL: once a conversion may land in any later
   * month, "day of the working month" stops being a meaningful axis, so this is the cohort-age day.
   */
  ageDays: number
  /** Cohort members whose 2nd purchase landed on or before this cohort age. */
  convertedCumulative: number
}

export interface RepeatConversionSeries {
  /** Customers whose FIRST purchase landed in the month before the working month. */
  cohortCount: number
  points: RepeatConversionPoint[]
  /**
   * What a cohort of the current age normally reaches, per EXPECTED_REPEAT_CURVE (percent). Drawn
   * as a flat comparison line so "this cohort is young, not failing" is visible on the chart
   * instead of being read as a collapse. Null for a brand with no curve (nothing to compare to).
   */
  expectedRate: number | null
}

/** A point on the Konversi Repeat chart: x = cohort age in days, y = a value the caller formats. */
export interface RepeatChartPoint {
  ageDays: number
  value: number
}

export interface RepeatChartWindow {
  /** The current cohort's curve, read up to its own age. */
  current: RepeatChartPoint[]
  /** The comparison cohort's curve, cut to the SAME age so both are read at one age. */
  compare: RepeatChartPoint[]
  /** The flat expectation line over the current cohort's window. Empty when there is no curve. */
  expected: RepeatChartPoint[]
  /**
   * The age (in days) both lines are read up to — the CURRENT cohort's age. `0` when there is no
   * current cohort to read, which the caller renders as "no cohort yet".
   */
  ageBound: number
}

/**
 * Cut both repeat cohort curves to the SAME cohort age so the chart compares like with like.
 *
 * WHY THIS IS NOT THE GMV POINT COUNT (the bug this function exists to remove):
 * `conversionRateSeries` used to be called with `days = n`, and `n` is
 * `min(currentSeries.length, compareSeries.length)` over the GMV daily series — a count bounded by
 * DAYS IN A MONTH (28-31, or today's day-of-month for the current month). But a repeat series'
 * `points` are indexed by COHORT AGE, not day-of-month: getRepeatConversionSeries builds them with
 * `for (let day = 0; day <= ageDays; day++)`, so a series has `ageDays + 1` points and keeps
 * growing as its cohort matures. Slicing an age-indexed curve by a day-of-month count is a category
 * error, and it was measurable on production: the May 2026 amura cohort (age 115) was cut to 30
 * points and the chart read 366 at age 29, while its true value was 693 at age 115 — one metric,
 * two numbers on one page.
 *
 * The correct bound is the CURRENT cohort's own age (`currentRepeat.points.length`), because the
 * chart's stated intent (its axis label reads "umur 0-N hari") is to compare the current cohort and
 * the comparison cohort AT THE SAME AGE. So the comparison cohort is cut to the same count; a
 * comparison cohort YOUNGER than that bound simply contributes the points it has (never
 * fabricated), which keeps a partial month readable instead of drawing future ages as zero.
 */
export function repeatChartWindow(
  currentRepeat: RepeatConversionSeries | null,
  compareRepeat: RepeatConversionSeries | null,
): RepeatChartWindow {
  const empty: RepeatChartWindow = { current: [], compare: [], expected: [], ageBound: 0 }
  if (!currentRepeat || currentRepeat.cohortCount === 0) return empty

  const ageBound = currentRepeat.points.length
  const rate = (series: RepeatConversionSeries, point: RepeatConversionPoint) =>
    (point.convertedCumulative / series.cohortCount) * 100

  const current = currentRepeat.points.map(p => ({ ageDays: p.ageDays, value: rate(currentRepeat, p) }))
  // Slice to the current cohort's age so the two lines are read at the same age; never pad a
  // shorter comparison series — a fabricated point would read as "this month converted nobody".
  const compare = compareRepeat && compareRepeat.cohortCount > 0
    ? compareRepeat.points.slice(0, ageBound).map(p => ({ ageDays: p.ageDays, value: rate(compareRepeat, p) }))
    : []
  const expected = currentRepeat.expectedRate == null
    ? []
    : currentRepeat.points.map(p => ({ ageDays: p.ageDays, value: currentRepeat.expectedRate! }))

  return { current, compare, expected, ageBound }
}

/**
 * The Konversi Repeat cohort curve SQL, exported so a test can run the REAL query instead of a
 * copy of it.
 *
 * This query used to carry the SECOND copy of the `valid_orders` cohort rule (the dashboard's lived
 * in conversionFunnelQueries.ts's COHORT_CTE) and that duplication was the defect: deleting
 * the gap floor from THIS copy left every test green while the Dashboard and KPI Watch drifted back
 * to reporting different numbers for the same cohort. Two definitions of "repeat" meant two answers
 * for one metric. It no longer has its own copy: it builds on `cohortCte()`, the single producer of
 * the cohort sequence, so the Dashboard and this chart agree by construction. The Funnel and the
 * KPI Watch curve now share one `valid_orders`, one gap floor and one pre-data exclusion.
 *
 * `valid_orders` applies the gap floor AND renumbers the survivors. SQLite forbids an aliased
 * window function in the same SELECT's WHERE and forbids nesting one window function inside
 * another, so the rule cannot be applied in a single pass; that staging lives in `cohortCte()`.
 *
 * The renumbering (Task 7) is load-bearing HERE too: this query joins `valid_orders o2 ON o2.seq =
 * 2`. With `seq` left as the unfiltered ordinal, a customer whose dropped short-gap order held seq 2
 * kept no seq = 2 row while the funnel's `total_seq >= 2` counted them — the 253-vs-241 divergence
 * Task 6 measured. Renumbering in `valid_orders` gives the `seq = 2` join and the funnel's count the
 * same set of ordinals, so the two screens agree by construction rather than by coincidence.
 *
 * The `cohort` CTE below is this file's own and stays its own: KPI Watch anchors on a MONTH
 * (`substr(order_at, 1, 7) = $2`), while the funnel anchors on a DATE RANGE (`$2`/`$3`). That
 * difference is legitimate and is why `cohort` is not part of the shared builder.
 *
 * Params: `$1` = brand, `$2` = cohort month as 'YYYY-MM'.
 *
 * The conversion is counted ANY TIME (no month filter on o2), matching the Dashboard — a repeat in
 * a later month is still that cohort's conversion. The x-axis is therefore the cohort's AGE in
 * days, not the day of the working month: `converted_age_days` is the whole days from the last day
 * of the cohort month to the 2nd purchase, clamped to 0 (see below). Bucketing by working-month
 * day would have hidden every conversion that arrived after that month — the graph would have
 * flattened and read as a collapse when the cohort was simply still maturing.
 *
 * Age 0 is the LAST DAY of the cohort month, the same anchor `cohortAgeDays` uses on the
 * Dashboard, so the two screens agree on "age". A 2nd purchase placed earlier that same month (a
 * customer who bought twice in the cohort month) would compute a negative age; it is clamped to 0
 * because the curve starts at the month's close — such a customer had already converted when the
 * clock started, which is exactly what age 0 means.
 *
 * Returns one row per cohort age on which a cohort member's 2nd purchase landed
 * (`cohort_count` / `converted_age_days` / `converted`).
 */
export const REPEAT_CONVERSION_SERIES_SQL = `${cohortCte()}
  cohort AS (
    SELECT customer_id FROM valid_orders
    WHERE seq = 1 AND substr(order_at, 1, 7) = $2
      -- Same exclusion conversionFunnelQueries documents: an order the warehouse already
      -- flagged as a repeat cannot be a first purchase, it just predates the import window.
      AND NOT ${IS_PRE_DATA_REPEAT_ANCHOR}
  )
  SELECT (SELECT COUNT(*) FROM cohort) AS cohort_count,
         MAX(0, CAST(julianday(o2.order_at) - julianday(date($2 || '-01', '+1 month', '-1 day')) AS INTEGER)) AS converted_age_days,
         COUNT(o2.customer_id) AS converted
  FROM cohort c
  LEFT JOIN valid_orders o2
    ON o2.customer_id = c.customer_id AND o2.seq = 2
  GROUP BY converted_age_days
`

/**
 * The Konversi Repeat KPI as it accumulates through a working month: of last month's new
 * customers, how many had come back by age N.
 *
 * Same cohort rule as conversionFunnelQueries.getRepeatKpiByRetentionCs — first purchase in the
 * previous calendar month, pre-data repeat anchors dropped, conversion counted any time — summed
 * across all CS and cut by the cohort's age in days, so it can be laid over another month the way
 * GMV is. A cumulative curve therefore only ever climbs, because every conversion the cohort will
 * ever have is included once its age day arrives.
 *
 * Deliberately on calendar days, not BUSINESS_DAY: this KPI is judged on whole calendar months
 * (the cohort is 'customers acquired in August'), and bucketing the numerator by a 14:00 cut-off
 * while the cohort uses calendar months would put a conversion in a different month from the
 * purchase that caused it.
 */
export async function getRepeatConversionSeries(
  brand: 'amura' | 'reglow' | undefined, year: number, month: number,
): Promise<RepeatConversionSeries> {
  if (!brand) return { cohortCount: 0, points: [], expectedRate: null }
  const d = getDB()
  const cohortDate = new Date(year, month - 2, 1)
  const cohortMonth = `${cohortDate.getFullYear()}-${String(cohortDate.getMonth() + 1).padStart(2, '0')}`

  const rows = await d.select<{ cohort_count: number, converted_age_days: number | null, converted: number }[]>(
    REPEAT_CONVERSION_SERIES_SQL,
    [brand, cohortMonth],
  )

  const cohortCount = rows[0]?.cohort_count ?? 0
  const byAgeDay = new Map<number, number>()
  for (const r of rows) {
    if (r.converted_age_days != null) byAgeDay.set(r.converted_age_days, r.converted)
  }

  // The curve runs to the cohort's CURRENT age (whole days since the last day of its month), not
  // to the end of the working month: a conversion may now land in a later month, and clamping to
  // the working month would draw every such conversion as if it happened on the last plotted day.
  const [, mLast] = cohortMonth.split('-').map(Number)
  const cohortMonthEnd = new Date(cohortDate.getFullYear(), mLast, 0)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const ageDays = Math.max(0, Math.floor((today.getTime() - cohortMonthEnd.getTime()) / 86400000))

  let running = 0
  const points: RepeatConversionPoint[] = []
  for (let day = 0; day <= ageDays; day++) {
    running += byAgeDay.get(day) ?? 0
    points.push({ ageDays: day, convertedCumulative: running })
  }
  return { cohortCount, points, expectedRate: expectedRateForAge(brand, ageDays) }
}

// Bounds the custom month picker: the earliest month with any order data.
// Deliberately unfiltered by the cancelled/CS-retention scope above — this
// only bounds a date picker, not a revenue total, so the widest reasonable
// lower bound is correct.
export async function getOldestOrderMonth(brand: 'amura' | 'reglow' | undefined): Promise<{ year: number, month: number } | null> {
  const d = getDB()
  const params: unknown[] = []
  const brandClause = brand ? ' WHERE brand=$1' : ''
  if (brand) params.push(brand)
  const rows = await d.select<{ min_order_at: string | null }[]>(
    `SELECT MIN(order_at) as min_order_at FROM orders${brandClause}`,
    params
  )
  const raw = rows[0]?.min_order_at
  if (!raw) return null
  const year = Number(raw.slice(0, 4))
  const month = Number(raw.slice(5, 7))
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null
  return { year, month }
}
