import { getDB } from './db'
import type { Brand } from './brandStore'

// Conversion funnel: of the customers a New-team CS closed inside a period, how many came back
// for a 2nd, 3rd and 4th purchase — and which CS-New → CS-Retention pair owns them.
//
// The cohort is always anchored on the customer's FIRST purchase (seq = 1) falling inside the
// selected period, never on the later purchase. That matches how the retention team actually
// works: "Team New closed in August, so we start following those customers up in September" —
// the August cohort is a fixed set of people whose conversion keeps maturing month after month.
// It also means the CS-New attribution is unambiguous: it's whoever closed that first order.

// Same exclusion as buyingPatternQueries.ts — cancelled/returned orders must not count as a
// purchase in the sequence, otherwise a returned order would read as a successful conversion.
//
// COALESCE, unlike the copy in buyingPatternQueries.ts: both status columns are nullable, and a
// bare `NULL NOT IN (...)` is NULL, which drops the order. Here that is not a rounding error —
// dropping a customer's genuine first order renumbers their second one to seq = 1, putting them
// in the wrong cohort month, crediting the wrong CS-New, and counting their real 2nd purchase as
// the conversion. (Both columns are fully populated in the current database; this keeps a future
// import with a blank status from silently shifting every sequence.)
export const VALID_ORDER_EXCLUSION = `
  COALESCE(status_order, '') NOT IN ('cancelled','returned')
  AND COALESCE(status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return')
`

export const CONVERSION_PAGE_SIZE = 50

// Funnel stops at the 4th purchase — beyond that the per-pair counts get too thin to act on.
export const MAX_PURCHASE_STEP = 4
/** 1 = first→second, 2 = second→third, 3 = third→fourth. */
export type ConversionStep = 1 | 2 | 3
export const CONVERSION_STEPS: ConversionStep[] = [1, 2, 3]

export const UNMAPPED_LABEL = '(belum dipetakan)'
export const NO_CS_NEW_LABEL = '(tanpa CS New)'

// The pair shown is the MAPPED one (cs_new_mappings), not whoever happens to be tagged on the
// repeat order: the user's question is "how well is this New→Retention pairing converting", and
// credit follows the pairing even when a repeat order got logged under a different CS. Mapping
// changes in Pengaturan → "Mapping CS New" therefore move the numbers with no code change.
// Falls back to the first order's own cs_retention_name, then to an explicit "not mapped yet"
// bucket so unmapped CS-New names stay visible instead of silently vanishing into NULL.
const CS_NEW_EXPR = `COALESCE(NULLIF(TRIM(c.cs_new_name), ''), '${NO_CS_NEW_LABEL}')`
// ORDER BY id DESC LIMIT 1: addCsNewMapping keeps only one active row per CS-New, but the table
// carries no unique constraint and older databases may already hold duplicates — without this a
// scalar subquery would pick an arbitrary one and could split a pair's cohort between renders.
const CS_RETENTION_EXPR = `COALESCE(
  (SELECT m.cs_retention_name FROM cs_new_mappings m
    WHERE m.cs_new_name = c.cs_new_name AND m.is_active = 1 ORDER BY m.id DESC LIMIT 1),
  NULLIF(TRIM(c.cs_retention_name), ''),
  '${UNMAPPED_LABEL}'
)`

// An order the warehouse already flagged as a repeat purchase can never be a customer's FIRST
// purchase — when it shows up as seq = 1 it means their real first order predates the import
// window (amura data starts 2025-09, reglow 2025-10-14) and simply is not in this database.
// Measured 2026-09-03: 4,534 of 43,959 amura anchors (10.3%) and 1,181 of 18,663 reglow anchors
// (6.3%) were exactly this.
//
// Those customers are dropped from the cohort rather than re-anchored to a later order —
// re-anchoring would invent a first purchase that never happened, and would credit a CS-New for
// a customer nobody acquired in this period.
//
// It is also what put retention CS names in a new-to-repeat table: these rows carry
// cs_new_name IS NULL, so CS_NEW_EXPR fell back to '(tanpa CS New)' and, because the mapping
// subquery joins on that same null name, CS_RETENTION_EXPR fell through to the retention CS's
// own name.
// Written as a positive test on a `leads` column that must already be in scope. Note the brand
// literals rather than a $1 comparison: this is evaluated inside valid_orders, which is already
// scoped to one brand, and spelling both rules out keeps the reglow/amura difference readable.
//
// Exported, and imported by kpiWatchQueries.ts, for the same reason MIN_REPEAT_GAP_DAYS is: the
// pre-data exclusion is part of the one cohort definition. A second inline copy of it there is how
// the Dashboard and the KPI Watch chart drifted apart before (two answers for one metric), so the
// expression has exactly one producer and every consumer interpolates the same constant.
export const IS_PRE_DATA_REPEAT_ANCHOR = `
  (
    (brand = 'reglow' AND UPPER(TRIM(COALESCE(leads, ''))) = 'RO')
    OR (brand = 'amura' AND UPPER(TRIM(COALESCE(leads, ''))) = 'REPEAT')
  )
`

// The minimum gap, in days, between a customer's FIRST purchase and the repeat that counts as a
// conversion. Two orders hours or a day apart are a split/administrative pair (one purchase logged
// twice), not a customer choosing to come back — counting them inflates every conversion rate.
//
// The number is 7 because of the measured gap distribution in the real data: gap 0 days = 74
// orders (0.9%), gap 1-3 days = 182 (2.2%), gap 4-7 days = 354 (4.3%), gap 15+ days = 6951
// (the genuine repeats — a real customer coming back). A 7-day floor preserves 92.6% of those
// genuine repeats while discarding the 7.4% that are administrative noise.
//
// Exported, and imported by kpiWatchQueries.ts rather than re-typed there: that file keeps its OWN
// copy of `valid_orders`, and when the two numbers drift apart the dashboard and the KPI Watch
// chart disagree about the same cohort — the exact defect this change removes.
export const MIN_REPEAT_GAP_DAYS = 7

// Shared by every query here: sequence a customer's valid orders within ONE brand, then keep the
// customers whose first one lands in the period. `total_seq` is how far that customer ever got,
// which is what "reached the Nth purchase" reduces to.
//
// The gap rule has to live here, in `valid_orders`, and not in the `cohort` CTE: the anchor list
// and the conversion count must come from the SAME filtered sequence.
//
// Two SQLite constraints force the multi-CTE shape. `valid_orders_raw` computes `seq` and
// `first_at` but cannot reference either in its own WHERE — `misuse of aliased window function
// seq`. And `first_at` cannot be recomputed inside `valid_orders` as `MIN(...) OVER (...)` —
// `misuse of window function MIN()`, since a window function cannot nest inside another. Staging
// the raw windows, then filtering AND renumbering in a second CTE, is the only shape that
// satisfies both.
//
// Task 6 FOUND (on production data): the funnel and the KPI still disagreed — 253/107 vs 241/104 —
// because `seq` and `total_seq` were computed over DIFFERENT sets. `seq` was the unfiltered
// ROW_NUMBER carried through from the raw windows (the filter renumbered nothing), while
// `total_seq` was a fresh COUNT(*) over the FILTERED survivors. A customer whose dropped short-gap
// order happened to hold seq = 2 then had `total_seq = 2` AND no seq = 2 row at all: the funnel's
// `total_seq >= 2` said "converted", the KPI's `LEFT JOIN valid_orders o2 ON o2.seq = 2` said
// "not". 12 amura + 3 reglow customers fell in that gap. That is the ORIGINAL defect — two
// definitions of "repeat" — surviving in a second, subtler form inside this CTE.
//
// The fix is to renumber the survivors, so `seq = n` exists IF AND ONLY IF `total_seq >= n`, by
// construction rather than by convention. A later real repeat is not deleted along with the split
// order in front of it: dropping the 2-hour duplicate removes that ROW, and the rows after it move
// down one ordinal, exactly as a list of purchases should behave.
//
// The renumbering has to land IN `valid_orders`, not in a later CTE. Every consumer of `seq` reads
// `valid_orders` directly — REPEAT_KPI_SQL and REPEAT_CONVERSION_SERIES_SQL join `valid_orders o2
// ON o2.seq = 2`, getConversionCustomers joins `valid_orders os ON os.seq = ${step}`, and
// getConversionByCsPair joins `o2`/`o3`/`o4` the same way. Renumbering anywhere else would leave
// those joins reading the old unfiltered ordinals and the divergence would survive untouched
// (verified against production: the funnels' 253/107 and the KPI's 241/104 both unchanged).
// Renumbering here means one set of ordinals backs both the `total_seq` predicate and every
// `seq = n` join, so they cannot disagree.
//
// The core two-CTE block (`valid_orders_raw` + `valid_orders`) is produced by `cohortCte()` below so
// there is exactly ONE producer of it. The `cohort` CTE is NOT part of the builder: it is the one
// thing the two consumers legitimately disagree on. This file anchors on a DATE RANGE (`$2`/`$3`,
// used by the Konversi Repeat page), while kpiWatchQueries.ts anchors on a MONTH (`$2` as
// 'YYYY-MM', used by the KPI Watch chart). Everything above that point is shared.
export function cohortCte(): string {
  return `
  WITH valid_orders_raw AS (
    SELECT customer_id, order_at, total, product_summary, cs_new_name, cs_retention_name,
           brand, leads,
           ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq,
           MIN(order_at) OVER (PARTITION BY customer_id) AS first_at
    FROM orders
    WHERE customer_id IS NOT NULL AND brand = $1 AND ${VALID_ORDER_EXCLUSION}
  ),
  valid_orders AS (
    SELECT customer_id, order_at, total, product_summary, cs_new_name, cs_retention_name,
           brand, leads,
           ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq,
           COUNT(*) OVER (PARTITION BY customer_id) AS total_seq
    FROM valid_orders_raw
    WHERE seq = 1 OR julianday(order_at) - julianday(first_at) >= ${MIN_REPEAT_GAP_DAYS}
  ),
`
}

// Built from cohortCte() so this file and kpiWatchQueries.ts share one definition of the cohort
// sequence. The `cohort` CTE below is this file's own: the Dashboard filters by a date range.
// Column choice for `valid_orders`: these are exactly the columns COHORT_CTE used before the
// extraction, kept unchanged so the shared block is byte-for-byte identical in both consumers. The
// extra columns are harmless to KPI Watch (it reads none of them), and the shared `total_seq` is
// what makes the two consumers genuinely share one definition rather than two look-alikes.
export const COHORT_CTE = `${cohortCte()}
  cohort AS (
    SELECT customer_id, order_at, total, product_summary, cs_new_name, cs_retention_name, total_seq
    FROM valid_orders
    WHERE seq = 1 AND order_at >= $2 AND date(order_at) <= $3
      AND NOT ${IS_PRE_DATA_REPEAT_ANCHOR}
  )
`

export interface ConversionPairRow {
  csNew: string
  csRetention: string
  /** Customers whose first purchase landed in the period. */
  cohortCount: number
  /** reached[n] = how many of them ever made an nth purchase (n = 2, 3, 4). */
  reached: Record<number, number>
  /** gmv[n] = revenue booked on those nth purchases. */
  gmv: Record<number, number>
}

/**
 * One row per CS-New → CS-Retention pair, carrying every step at once so switching the step
 * selector in the UI is pure client-side arithmetic rather than another round-trip.
 */
export async function getConversionByCsPair(brand: Brand, from: string, to: string): Promise<ConversionPairRow[]> {
  const d = getDB()
  const rows = await d.select<{
    cs_new: string, cs_retention: string, cohort_count: number,
    reached_2: number, reached_3: number, reached_4: number,
    gmv_2: number | null, gmv_3: number | null, gmv_4: number | null,
  }[]>(
    `${COHORT_CTE}
     SELECT ${CS_NEW_EXPR} AS cs_new,
            ${CS_RETENTION_EXPR} AS cs_retention,
            COUNT(*) AS cohort_count,
            SUM(CASE WHEN c.total_seq >= 2 THEN 1 ELSE 0 END) AS reached_2,
            SUM(CASE WHEN c.total_seq >= 3 THEN 1 ELSE 0 END) AS reached_3,
            SUM(CASE WHEN c.total_seq >= 4 THEN 1 ELSE 0 END) AS reached_4,
            SUM(COALESCE(o2.total, 0)) AS gmv_2,
            SUM(COALESCE(o3.total, 0)) AS gmv_3,
            SUM(COALESCE(o4.total, 0)) AS gmv_4
     FROM cohort c
     LEFT JOIN valid_orders o2 ON o2.customer_id = c.customer_id AND o2.seq = 2
     LEFT JOIN valid_orders o3 ON o3.customer_id = c.customer_id AND o3.seq = 3
     LEFT JOIN valid_orders o4 ON o4.customer_id = c.customer_id AND o4.seq = 4
     GROUP BY cs_new, cs_retention
     ORDER BY cohort_count DESC`,
    [brand, from, to]
  )
  return rows.map(r => ({
    csNew: r.cs_new,
    csRetention: r.cs_retention,
    cohortCount: r.cohort_count,
    reached: { 2: r.reached_2, 3: r.reached_3, 4: r.reached_4 },
    gmv: { 2: r.gmv_2 ?? 0, 3: r.gmv_3 ?? 0, 4: r.gmv_4 ?? 0 },
  }))
}

export interface FunnelStage { purchaseNumber: number, customers: number, rateFromPrevious: number }

/**
 * Collapses pair rows into the overall funnel (1st → 2nd → 3rd → 4th). Derived in JS from the
 * rows the table already has rather than issuing a second aggregate query.
 */
export function funnelFromPairRows(rows: ConversionPairRow[]): FunnelStage[] {
  const counts = [
    rows.reduce((sum, r) => sum + r.cohortCount, 0),
    ...[2, 3, 4].map(n => rows.reduce((sum, r) => sum + r.reached[n], 0)),
  ]
  return counts.map((customers, i) => ({
    purchaseNumber: i + 1,
    customers,
    rateFromPrevious: i === 0 || counts[i - 1] === 0 ? 100 : Math.round((customers / counts[i - 1]) * 1000) / 10,
  }))
}

export function stepRate(row: ConversionPairRow, step: ConversionStep): number {
  const base = step === 1 ? row.cohortCount : row.reached[step]
  if (base === 0) return 0
  return Math.round((row.reached[step + 1] / base) * 1000) / 10
}

export type ConversionStatusFilter = 'all' | 'converted' | 'not_converted'
export type ConversionSortColumn = 'name' | 'firstOrderAt' | 'nextOrderAt' | 'gapDays' | 'stepTotal'
export type SortDirection = 'asc' | 'desc'

export interface ConversionCustomerRow {
  name: string
  phone: string | null
  csNew: string
  csRetention: string
  /** The step-th purchase — the one the customer has to repeat from. */
  stepOrderAt: string
  stepProduct: string | null
  stepTotal: number | null
  /** The (step+1)-th purchase, null when they never converted. */
  nextOrderAt: string | null
  nextProduct: string | null
  nextTotal: number | null
  gapDays: number | null
  converted: boolean
}

export interface ConversionCustomerResult { rows: ConversionCustomerRow[], total: number }

// Fixed whitelist mapping sort column -> SQL expression, never built from unvalidated input —
// same guard buyingPatternQueries.ts's CHURN_SORT_EXPR uses.
// Every sort is followed by `cu.id` as a tiebreaker at the call site. Without it, LIMIT/OFFSET
// paging over a column full of ties (the default sort is the purchase date, and dozens of cohort
// customers share one) lets SQLite order tied rows differently per page — the same customer shows
// up twice while another is never rendered.
const SORT_EXPR: Record<ConversionSortColumn, string> = {
  name: 'cu.customer_name',
  firstOrderAt: 'step_order_at',
  nextOrderAt: 'next_order_at',
  gapDays: 'gap_days',
  stepTotal: 'step_total',
}

/**
 * Drill-down list for one cell of the table. Deliberately a separate call the page only makes on
 * click — the aggregate above is cheap, this one is not, and most sessions never open it.
 *
 * `csNew`/`csRetention` null means "every pair" (the page's summary row).
 */
export async function getConversionCustomers(
  brand: Brand, from: string, to: string, step: ConversionStep,
  csNew: string | null, csRetention: string | null,
  status: ConversionStatusFilter = 'all',
  page = 0, pageSize = CONVERSION_PAGE_SIZE,
  sortBy: ConversionSortColumn = 'firstOrderAt', sortDir: SortDirection = 'desc',
): Promise<ConversionCustomerResult> {
  const d = getDB()
  const params: unknown[] = [brand, from, to]
  const conds: string[] = [`c.total_seq >= ${step}`]

  if (csNew !== null) { params.push(csNew); conds.push(`${CS_NEW_EXPR} = $${params.length}`) }
  if (csRetention !== null) { params.push(csRetention); conds.push(`${CS_RETENTION_EXPR} = $${params.length}`) }
  if (status === 'converted') conds.push(`c.total_seq >= ${step + 1}`)
  else if (status === 'not_converted') conds.push(`c.total_seq < ${step + 1}`)

  const where = conds.join(' AND ')

  const [{ total }] = await d.select<{ total: number }[]>(
    `${COHORT_CTE} SELECT COUNT(*) AS total FROM cohort c WHERE ${where}`, params
  )

  const pageParams = [...params, pageSize, page * pageSize]
  const rows = await d.select<{
    name: string, phone: string | null, cs_new: string, cs_retention: string,
    step_order_at: string, step_product: string | null, step_total: number | null,
    next_order_at: string | null, next_product: string | null, next_total: number | null,
    gap_days: number | null,
  }[]>(
    `${COHORT_CTE}
     SELECT cu.customer_name AS name, cu.customer_phone AS phone,
            ${CS_NEW_EXPR} AS cs_new, ${CS_RETENTION_EXPR} AS cs_retention,
            os.order_at AS step_order_at, os.product_summary AS step_product, os.total AS step_total,
            onx.order_at AS next_order_at, onx.product_summary AS next_product, onx.total AS next_total,
            CAST(julianday(onx.order_at) - julianday(os.order_at) AS INTEGER) AS gap_days
     FROM cohort c
     JOIN customers cu ON cu.id = c.customer_id
     JOIN valid_orders os ON os.customer_id = c.customer_id AND os.seq = ${step}
     LEFT JOIN valid_orders onx ON onx.customer_id = c.customer_id AND onx.seq = ${step + 1}
     WHERE ${where}
     ORDER BY ${SORT_EXPR[sortBy]} ${sortDir === 'asc' ? 'ASC' : 'DESC'}, cu.id ASC
     LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
    pageParams
  )

  return {
    rows: rows.map(r => ({
      name: r.name, phone: r.phone, csNew: r.cs_new, csRetention: r.cs_retention,
      stepOrderAt: r.step_order_at, stepProduct: r.step_product, stepTotal: r.step_total,
      nextOrderAt: r.next_order_at, nextProduct: r.next_product, nextTotal: r.next_total,
      gapDays: r.gap_days, converted: r.next_order_at !== null,
    })),
    total,
  }
}

/**
 * How many customers the period's cohort dropped because their first order in this database was
 * already flagged as a repeat purchase — i.e. their real first purchase predates the import
 * window. Surfaced on the page so a shrinking cohort is explained rather than mysterious.
 *
 * DELIBERATELY a minimal shape, not `cohortCte()`: it looks for `seq = 1` anchors, and an anchor is
 * never dropped by the gap floor (the floor only ever removes a REPEAT sitting too close to the
 * first order). So it needs neither the gap filter nor the renumbering, and its `valid_orders` is
 * the unfiltered first window. This is why it does not call the shared builder.
 */
export async function getExcludedPreDataAnchors(brand: Brand, from: string, to: string): Promise<number> {
  const d = getDB()
  const [{ c }] = await d.select<{ c: number }[]>(
    `WITH valid_orders AS (
       SELECT customer_id, order_at, leads, brand,
              ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq
       FROM orders
       WHERE customer_id IS NOT NULL AND brand = $1 AND ${VALID_ORDER_EXCLUSION}
     )
     SELECT COUNT(*) AS c FROM valid_orders
     WHERE seq = 1 AND order_at >= $2 AND date(order_at) <= $3
       AND ${IS_PRE_DATA_REPEAT_ANCHOR}`,
    [brand, from, to]
  )
  return c
}

// ── Monthly repeat KPI ────────────────────────────────────────────────────────
//
// A different measurement from the funnel above, deliberately kept separate rather than folded
// into getConversionByCsPair: the funnel breaks the same cohort down by CS New → Retention pair,
// this pools the credit per CS Retention. Both now count a conversion ANY TIME (the funnel's
// "kapan pun" definition, with the shared MIN_REPEAT_GAP_DAYS floor) — the old month-bound
// version here was the defect that made this card disagree with the Konversi Repeat page.
//
// Credit is pooled per CS Retention, not per pairing: three of them (Siti Asiah, Nurul Khadijah,
// CS Regina) are paired with two CS New each, and one target applies to the person, not to each
// of their handovers separately.
//
// Because "any time" keeps climbing for months, the KPI does NOT grade against a flat number: the
// raw rate is shown as-is and the grade is the ratio against what a cohort of this age normally
// reaches (EXPECTED_REPEAT_CURVE below).

// ── Age-adjusted expectation curve ────────────────────────────────────────────
//
// Why a curve at all: a cohort's repeat rate is a maturing number. amura's August cohort read
// 10.4% at age 30, 18.4% at 60, 22.5% at 90 and 28.0% at 180 — it keeps climbing for ~6 months.
// Grading a 23-day-old cohort against a mature cohort's 28% fails it for the crime of being young,
// and grading a mature one against 10% passes it for free. Instead the cohort's raw "any time"
// rate is DISPLAYED untouched and GRADED as a ratio against what a cohort of its own age normally
// reaches: ageAdjustedRate = rate / expectedRate, where >= 1 means "on track versus the cohorts
// this curve was built from".

/**
 * A cohort younger than this cannot be graded: below 14 days the data is too thin (a September
 * cohort read 3.5%), so "Belum tercapai" would blame a CS for the calendar rather than
 * performance. Marked "terlalu muda untuk dinilai" instead. Spec decision #2, 2026-09-23.
 *
 * Exported so a test can assert the boundary exists and pin which side of it a 10-day cohort
 * lands. Changing this number alone is enough to flip `gradeable` for a young cohort — which is
 * exactly the mutation the test guards against.
 */
export const MIN_GRADEABLE_COHORT_AGE_DAYS = 14

/**
 * Whole days between a local 'YYYY-MM-DD' and today's local date.
 *
 * Built from local calendar components, NOT `new Date(str)` + `toISOString()`: a bare date string
 * parses as UTC midnight, and comparing that to a local "now" shifts the age by a day in any
 * positive-offset timezone (WIB is UTC+7), which would silently mis-age every cohort by one day.
 * Floor, not round: age is whole completed days, so a cohort 13.9 days old is 13, not 14 — the
 * 14-day grading gate then means fourteen FULL days.
 *
 * Exported for tests: the age basis is the single input that silently mis-grades every cohort if
 * it is wrong, so it is worth pinning directly rather than only through the DB-backed query.
 */
export function wholeDaysSince(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  const end = new Date(y, m - 1, d)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.floor((today.getTime() - end.getTime()) / 86400000)
}

/**
 * Calibration date 2026-09-23 (spec `2026-09-23-konversi-repeat-satu-definisi-design.md`).
 *
 * `rate` is a PERCENT (10.4 means 10.4%), matching `RepeatKpiRow.rate`, so `rate / expectedRate`
 * is a unitless ratio and no conversion is needed at the call site.
 *
 * The numbers are measured conversion rates of MATURE cohorts at that age, per brand, not
 * month-to-month blips (amura at 30 days held 9.7-12.1% across 5 cohorts). If the underlying
 * repeat behaviour changes — a new campaign, a channel shift — this curve must be re-calibrated,
 * which is why the calibration date is pinned here rather than computed at render time.
 */
export const EXPECTED_REPEAT_CURVE: Record<Brand, { day: number, rate: number }[]> = {
  amura: [
    { day: 30, rate: 10.4 },
    { day: 60, rate: 18.4 },
    { day: 90, rate: 22.5 },
    { day: 180, rate: 28.0 },
  ],
  reglow: [
    { day: 30, rate: 7.2 },
    { day: 60, rate: 15.5 },
    { day: 90, rate: 21.2 },
    { day: 180, rate: 27.9 },
  ],
}

/**
 * The expected repeat rate (percent) for a cohort `ageDays` old, by LINEAR interpolation between
 * the curve's calibration points.
 *
 * Linear, not a fitted/log curve: with four points and only ~2 of them ever in play at once, a
 * fancier fit would be false precision. The straight line between day 30 and day 60 is the
 * honest reading of "the expected value between those two measurements".
 *
 * CLAMPED at both ends, deliberately, and this is a judgement call worth stating: a cohort younger
 * than 30 days is graded against the day-30 value (the earliest point the curve can justify),
 * and a cohort older than 180 days against the day-180 value (a mature cohort is mature — the
 * curve has no evidence it rises further, and extrapolating a straight line past the last
 * measurement would invent a target nobody measured). Callers gate the young end separately with
 * the 14-day "too young to grade" rule; clamping keeps the function total, so a 0 day-old cohort
 * still yields a number rather than NaN.
 */
export function expectedRateForAge(brand: Brand, ageDays: number): number {
  const curve = EXPECTED_REPEAT_CURVE[brand]
  // No curve points: no expectation can be stated, and the caller turns 0 into a null ratio rather
  // than the silent 0/0 of an ungraded-but-looking-graded cohort.
  if (curve.length === 0) return 0
  const first = curve[0]
  const last = curve[curve.length - 1]
  if (ageDays <= first.day) return first.rate
  if (ageDays >= last.day) return last.rate
  for (let i = 1; i < curve.length; i++) {
    const lo = curve[i - 1]
    const hi = curve[i]
    if (ageDays <= hi.day) {
      // hi.day > lo.day is guaranteed by the ordered curve, so this never divides by zero.
      const t = (ageDays - lo.day) / (hi.day - lo.day)
      return lo.rate + t * (hi.rate - lo.rate)
    }
  }
  return last.rate
}

export interface AgeAdjustedStatus {
  /** What a cohort this old normally reaches, per EXPECTED_REPEAT_CURVE (percent). */
  expectedRate: number
  /**
   * rate / expectedRate, where >= 1 is on track. Null when there is no expectation to divide by
   * (`expectedRate` 0) or no cohort to divide (`base` 0), so an ungradeable cohort never reads as a
   * real ratio.
   */
  ageAdjustedRate: number | null
  /** Whether the cohort is old enough (>= 14 days) AND has a ratio at all: the one grade gate. */
  gradeable: boolean
}

/**
 * The ONE definition of the cohort-level age-adjusted grade, extracted from the Dashboard's KPI row
 * arithmetic so a second page (Konversi Repeat) can show the same verdict instead of inventing its
 * own. Pure: no DB, no clock, no constants beyond the exported curve and floor.
 *
 * `base` is the cohort size and `converted` the number of repeats, both as raw counts. The internal
 * rate is `converted / base * 100`: PERCENT, because `expectedRateForAge` is also percent, so the
 * ratio is unitless. Dividing 100 in only one of the two would silently scale every grade by 100.
 * Sanity: base 100, converted 10, expected 10 => 10 / 10 = 1.00.
 *
 * `gradeable` deliberately does NOT fold in `mapped` (ownership). The Dashboard adds that itself
 * because only it knows which row is the unowned `(belum dipetakan)` bucket; a cohort-level caller
 * has no such row to exclude, so `mapped` stays the caller's business.
 *
 * `ageDays` is passed in rather than measured from `Date.now()` so the function is deterministic and
 * a test can drive the 14-day boundary without mocking the clock. Callers age the cohort with
 * `wholeDaysSince` (the shared basis), never a second date subtraction.
 */
export function ageAdjustedStatus(brand: Brand, ageDays: number, base: number, converted: number): AgeAdjustedStatus {
  const expectedRate = expectedRateForAge(brand, ageDays)
  const ageAdjustedRate = expectedRate > 0 && base > 0
    ? (converted / base * 100) / expectedRate
    : null
  return {
    expectedRate,
    ageAdjustedRate,
    gradeable: ageDays >= MIN_GRADEABLE_COHORT_AGE_DAYS && ageAdjustedRate !== null,
  }
}

export interface RepeatKpiRow {
  csRetention: string
  /** Customers whose first purchase landed in the cohort month. */
  cohortCount: number
  /**
   * How many of them ever made their 2nd purchase, at least MIN_REPEAT_GAP_DAYS after the first —
   * counted ANY TIME, not only inside the working month. See the block comment above.
   */
  converted: number
  /** converted / cohortCount as a percentage, one decimal — the raw, un-aged "any time" rate. */
  rate: number
  /** Revenue booked on those 2nd purchases. */
  gmv: number
  /**
   * False for the `(belum dipetakan)` bucket — a cohort whose CS New has no pairing yet. It has no
   * owner, so it must never be graded, but it must stay visible: silently dropping it would shrink
   * every real denominator without saying so.
   */
  mapped: boolean
  /** Whole days from the END of the cohort month to today — the cohort's current age. */
  cohortAgeDays: number
  /** What a cohort this old normally reaches, per EXPECTED_REPEAT_CURVE (percent). */
  expectedRate: number
  /**
   * rate / expectedRate — the graded number, where >= 1 is on track. Null when there is no
   * expectation to divide by, so an ungradeable cohort never reads as a real ratio.
   */
  ageAdjustedRate: number | null
  /**
   * Whether the cohort is old enough (>= 14 days) AND owned (mapped) to be graded at all. Below 14
   * days the data is too thin to judge, and showing "Belum" for a 3-day-old cohort would blame a
   * CS for the calendar.
   */
  gradeable: boolean
}

/** 'YYYY-MM' shifted by `delta` months, e.g. shiftMonth('2026-01', -1) === '2025-12'. */
export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  // Date normalises an out-of-range month index across the year boundary in both directions.
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** First and last calendar day of a 'YYYY-MM', as local YYYY-MM-DD. */
function monthRange(ym: string): { from: string, to: string } {
  const [y, m] = ym.split('-').map(Number)
  // Day 0 of the NEXT month is the last day of this one — no leap-year special case needed.
  const last = new Date(y, m, 0).getDate()
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` }
}

/**
 * The repeat-KPI SQL, exported so a test can assert the definition directly.
 *
 * The thing worth pinning is the ABSENCE of a month filter on o2: the LEFT JOIN used to carry a
 * `substr(o2.order_at, 1, 7) = $4` guard that bound the conversion to the working month, which
 * made this card report a different number from the Konversi Repeat page for the same cohort. A
 * test that runs the query cannot easily prove a filter is gone (the fixture's conversions may
 * fall in the working month anyway), so the guard is a string assertion on this constant.
 *
 * Params: `$1` = brand, `$2` = cohort month start (from), `$3` = cohort month end (to).
 */
export const REPEAT_KPI_SQL = `${COHORT_CTE}
     SELECT ${CS_RETENTION_EXPR} AS cs_retention,
            COUNT(*) AS cohort_count,
            SUM(CASE WHEN o2.customer_id IS NOT NULL THEN 1 ELSE 0 END) AS converted,
            SUM(COALESCE(o2.total, 0)) AS gmv
     FROM cohort c
     -- LEFT JOIN, not a WHERE: o2 is NULL for every customer who has not converted yet, and a
     -- WHERE o2.seq = 2 would drop those rows and turn this into an inner join that counts only
     -- converters — every rate would come out as 100%.
     --
     -- No month filter on o2: a repeat counts whenever it happens. A working-month bound used to
     -- sit here and is what made this card report a different number from the Konversi Repeat page
     -- for the same cohort; it is gone, and REPEAT_KPI_SQL's own test pins its absence.
     LEFT JOIN valid_orders o2
       ON o2.customer_id = c.customer_id AND o2.seq = 2
     GROUP BY cs_retention
     ORDER BY cohort_count DESC`

/**
 * Repeat KPI for one working month, one row per CS Retention.
 *
 * `workingMonth` is 'YYYY-MM' — the month the retention team is being judged on. The cohort is
 * taken from the month before it, and the conversion is counted ANY TIME after the cohort month
 * (not only inside `workingMonth`): that is the one definition the whole app now agrees on.
 *
 * The "working month" survives only as the age stamp — a cohort acquired in August grades
 * differently in September than in December, and `cohortAgeDays` is what carries that.
 */
export async function getRepeatKpiByRetentionCs(brand: Brand, workingMonth: string): Promise<RepeatKpiRow[]> {
  const cohortMonth = shiftMonth(workingMonth, -1)
  const { from, to } = monthRange(cohortMonth)
  const cohortAgeDays = wholeDaysSince(to)
  const expectedRate = expectedRateForAge(brand, cohortAgeDays)
  const rows = await getDB().select<{
    cs_retention: string, cohort_count: number, converted: number, gmv: number | null,
  }[]>(
    REPEAT_KPI_SQL,
    [brand, from, to]
  )
  return rows.map(r => {
    const rate = r.cohort_count === 0 ? 0 : Math.round((r.converted / r.cohort_count) * 1000) / 10
    const mapped = r.cs_retention !== UNMAPPED_LABEL
    return {
      csRetention: r.cs_retention,
      cohortCount: r.cohort_count,
      converted: r.converted,
      rate,
      gmv: r.gmv ?? 0,
      mapped,
      cohortAgeDays,
      expectedRate,
      ageAdjustedRate: expectedRate > 0 ? rate / expectedRate : null,
      gradeable: cohortAgeDays >= MIN_GRADEABLE_COHORT_AGE_DAYS && mapped,
    }
  })
}

/**
 * The brand-level total behind the per-CS KPI rows — what the Dashboard shows as its TOTAL line.
 *
 * WHY IT EXISTS: `getRepeatKpiByRetentionCs` returns one row per CS, and the Dashboard graded them
 * individually. Nothing on that screen said what the brand as a whole did, and the only brand-level
 * figure lived on a DIFFERENT page (Konversi Repeat's headline). So a per-CS rate and a brand rate
 * were read side by side with no way to tell which answered which question — the confusion that put
 * this line here.
 *
 * The total is the SUM OF THE ROWS, not a fresh aggregate query, so it cannot drift from them: if a
 * row is dropped or added, the total moves with it. `(belum dipetakan)` is excluded because it is a
 * settings gap, not a CS — folding its (tiny) cohort into the denominator would silently change the
 * number being graded.
 *
 * CRITICAL: the rate is NOT the mean of the per-CS rates. It is the pooled rate
 * (`Σconverted / Σcohort`), which is a different (correct) quantity whenever cohort sizes differ —
 * a CS with 580 customers must weigh more than one with 290. Averaging the rows would let a
 * two-customer bucket count as much as a 580-customer CS, which is exactly how a KPI stops meaning
 * anything.
 */
export interface RepeatKpiTotal {
  cohortCount: number
  converted: number
  /** Pooled rate: Σconverted / Σcohort as a percentage, one decimal. */
  rate: number
  /** The rows' shared expectedRate (same cohort age for all), or 0 when no curve applies. */
  expectedRate: number
  /** rate / expectedRate — the brand-level graded ratio. Null when there is nothing to divide by. */
  ageAdjustedRate: number | null
  /** The rows' shared cohort age in days; 0 when there are no rows. */
  cohortAgeDays: number
  /** True only when there is at least one mapped row AND the cohort is old enough to be judged. */
  gradeable: boolean
}

/**
 * Sum the KPI rows into the brand total. Pass the MAPPED rows only (the caller already filters the
 * unmapped bucket out of `gradedKpi`); passing every row would quietly reintroduce it here.
 */
export function sumKpiTotal(rows: RepeatKpiRow[]): RepeatKpiTotal | null {
  if (rows.length === 0) return null
  const cohortCount = rows.reduce((s, r) => s + r.cohortCount, 0)
  const converted = rows.reduce((s, r) => s + r.converted, 0)
  const rate = cohortCount === 0 ? 0 : Math.round((converted / cohortCount) * 1000) / 10
  // Every row was scored against the same cohort month, so the age and the curve are shared; taking
  // them from the first row keeps the total on the same curve the rows were graded on.
  const expectedRate = rows[0].expectedRate
  const cohortAgeDays = rows[0].cohortAgeDays
  return {
    cohortCount,
    converted,
    rate,
    expectedRate,
    ageAdjustedRate: expectedRate > 0 ? rate / expectedRate : null,
    cohortAgeDays,
    gradeable: cohortAgeDays >= MIN_GRADEABLE_COHORT_AGE_DAYS && expectedRate > 0,
  }
}
