import { getDB } from './db'
import type { Brand } from './brandStore'
import { VALID_ORDER_SCOPE, BUSINESS_DAY } from './orderScopeSql'
import type { RevenueBasis } from './laporanQueries'
import { GMV_VALUE, type GmvBasis } from './gmvValue'

/**
 * "Whose book is this customer in" — the retention CS who owns the customer, falling back to the
 * CS-New's mapped retention pair. Same rule (and same reasoning) as csActivityQueries.OWNER_CS:
 * return handling and activity logging are work done ON a customer, so they belong to whoever
 * owns that customer. Never used for revenue — see orderScopeSql.RETENTION_SCOPE.
 */
const OWNER_CS = `COALESCE(o.cs_retention_name,
  (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name = o.cs_new_name AND m.is_active = 1))`

// ── RFM breakdown per CS ──────────────────────────────────────────────────────

/**
 * The buckets the Dashboard grades a CS's book on, named and split exactly like the RFM segments on
 * the Segmentasi page (rfmSegment.ts). at_risk and lost used to be folded into one 'churn' column
 * (2026-09-14); Fai asked for them apart again on 2026-11-02, because "cooling" (91-180 days) can
 * still be won back while "gone" (>180 days) mostly cannot.
 *
 * 'unsegmented' is not one of them: it means the customer has no rfm_segment yet (never
 * ordered under a resolvable customer_id, or RFM has not been recalculated since their first
 * order). It is reported separately so a stale RFM run reads as a stale RFM run rather than
 * shrinking every real bucket.
 */
export type SegmentBucket = 'new' | 'developing' | 'active' | 'loyal' | 'at_risk' | 'lost' | 'unsegmented'

export const SEGMENT_BUCKETS: SegmentBucket[] = ['new', 'developing', 'active', 'loyal', 'at_risk', 'lost']

export const SEGMENT_BUCKET_LABEL: Record<SegmentBucket, string> = {
  new: 'New Customer',
  developing: 'Developing',
  active: 'Active',
  loyal: 'Loyal',
  at_risk: 'At-Risk',
  lost: 'Lost',
  unsegmented: 'Belum tersegmentasi',
}

export interface SegmentBreakdownRow {
  bucket: SegmentBucket
  order_count: number
  gmv: number
}

// rfm_segment values come from rfmSegment.ts:assignSegment. Anything unrecognised lands in 'unsegmented'
// rather than being silently dropped, so a future segment name shows up as an unexplained bucket
// instead of quietly shrinking the totals.
const BUCKET_CASE = `CASE c.rfm_segment
    WHEN 'new_customer' THEN 'new'
    WHEN 'developing' THEN 'developing'
    WHEN 'active' THEN 'active'
    WHEN 'loyal' THEN 'loyal'
    WHEN 'at_risk' THEN 'at_risk'
    WHEN 'lost' THEN 'lost'
    ELSE 'unsegmented'
  END`

/**
 * Where one CS's revenue for the period came from, by the customer's current RFM segment.
 *
 * Scoped exactly like getMonitorCsKpi's GMV bar — `cs_retention_name = $cs` (revenue the CS
 * personally booked, not the size of their book), the same revenue basis, and the 14:00 WIB
 * business day — so the buckets sum back to the bar this drills down from. That reconciliation is
 * the whole point of the drill-down; if it stops holding, the panel is lying about the bar above it.
 *
 * The segment is the customer's CURRENT one, not what they were when the order was placed
 * (customers carries a single rfm_segment, recalculated in bulk). So this answers "the customers
 * behind this month's revenue are today mostly Loyal", not "they were Loyal at purchase time".
 */
export async function getSegmentBreakdownForCs(
  cs: string, brand: Brand | null, dateFrom: string, dateTo: string, basis: RevenueBasis = 'net', value: GmvBasis = 'omzet',
): Promise<SegmentBreakdownRow[]> {
  const d = getDB()
  const params: unknown[] = [cs]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND o.brand=$${params.length}` }
  params.push(dateFrom)
  const fromClause = `${BUSINESS_DAY('o')} >= $${params.length}`
  params.push(dateTo)
  const toClause = `${BUSINESS_DAY('o')} <= $${params.length}`

  const rows = await d.select<{ bucket: SegmentBucket, order_count: number, gmv: number }[]>(
    `SELECT ${BUCKET_CASE} AS bucket, COUNT(*) AS order_count, COALESCE(SUM(${GMV_VALUE(value, 'o')}),0) AS gmv
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.cs_retention_name=$1${brandClause} AND ${fromClause} AND ${toClause}${basis === 'net' ? ` AND ${VALID_ORDER_SCOPE('o')}` : ''}
     GROUP BY bucket`,
    params,
  )

  const byBucket = new Map(rows.map(r => [r.bucket, r]))
  const out: SegmentBreakdownRow[] = SEGMENT_BUCKETS.map(bucket => ({
    bucket,
    order_count: byBucket.get(bucket)?.order_count ?? 0,
    gmv: byBucket.get(bucket)?.gmv ?? 0,
  }))
  // Only shown when it is non-zero, so an up-to-date RFM run costs no row.
  const unsegmented = byBucket.get('unsegmented')
  if (unsegmented && unsegmented.order_count > 0) {
    out.push({ bucket: 'unsegmented', order_count: unsegmented.order_count, gmv: unsegmented.gmv })
  }
  return out
}

// ── Return alerts per CS, for a period ────────────────────────────────────────

export interface ReturnAlertPeriodRow {
  cs: string
  /** Alerts raised (detected_at) inside the period. */
  total: number
  /** GMV on the orders behind them — what is at stake, not what is lost. */
  value: number
  /** Handled inside the period, resolution='delivered' — the sale was saved. */
  delivered: number
  /** Handled inside the period, resolution='returned_warehouse' — the sale is gone. */
  warehouse: number
  /** GMV on those returned-to-warehouse orders: the part actually lost. */
  lostValue: number
  /** Last logged state is a delivery attempt — still open, retry in flight. */
  attempt: number
  /** Raised in the period and still untouched today. */
  pending: number
}

/**
 * Return alerts raised in a period, per owning CS, with what happened to them.
 *
 * COHORT basis, not activity basis: every column counts alerts DETECTED inside the period, so
 * `delivered + warehouse + attempt + pending` always equals `total` and the row reads as "of the
 * N returns thrown at this CS this month, here is where they ended up". That is the opposite
 * choice from csActivityQueries.getReturHandlingByCs, which keys the worked buckets on
 * `handled_at` to grade what a CS DID inside the period. Both are correct for their own question;
 * mixing them in one table is what makes a return panel impossible to reconcile.
 *
 * COALESCE on resolution throughout: `NULL = 'delivered'` is NULL, not false, so an alert closed
 * without a resolution (pre-`resolution` rows, and CS closes that skipped it) would otherwise fall
 * out of every bucket and break the total.
 */
export async function getReturnAlertsByCsPeriod(
  brand: Brand | null, dateFrom: string, dateTo: string,
): Promise<ReturnAlertPeriodRow[]> {
  const d = getDB()
  const params: unknown[] = [dateFrom, dateTo]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND o.brand=$${params.length}` }

  const res = (v: string) => `COALESCE(ra.resolution, '') = '${v}'`

  return d.select<ReturnAlertPeriodRow[]>(
    `SELECT COALESCE(${OWNER_CS}, 'Tidak diketahui') AS cs,
       COUNT(*) AS total,
       COALESCE(SUM(o.total),0) AS value,
       SUM(CASE WHEN ra.is_handled = 1 AND ${res('delivered')} THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN ra.is_handled = 1 AND ${res('returned_warehouse')} THEN 1 ELSE 0 END) AS warehouse,
       COALESCE(SUM(CASE WHEN ra.is_handled = 1 AND ${res('returned_warehouse')} THEN o.total ELSE 0 END),0) AS lostValue,
       SUM(CASE WHEN ra.is_handled = 0 AND ${res('delivery_attempt')} THEN 1 ELSE 0 END) AS attempt,
       -- Everything not covered above: still open with no attempt logged, or closed with no
       -- resolution recorded. Written as the complement so the four buckets always sum to total.
       SUM(CASE
         WHEN ra.is_handled = 1 AND (${res('delivered')} OR ${res('returned_warehouse')}) THEN 0
         WHEN ra.is_handled = 0 AND ${res('delivery_attempt')} THEN 0
         ELSE 1 END) AS pending
     FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
     WHERE date(ra.detected_at) >= $1 AND date(ra.detected_at) <= $2${brandClause}
     GROUP BY cs
     ORDER BY total DESC, value DESC`,
    params,
  )
}

// ── CS activity, in detail ────────────────────────────────────────────────────

export interface CsActivityDetailRow {
  cs: string
  onboarding: number
  /** Of those, logged through an Everpro blast rather than the jadwal/organic tab. */
  onboardingEverpro: number
  followUp: number
  followUpEverpro: number
  /** Rows the CS logged by hand in the daily tracker. */
  manual: number
  /** Customers worked off a to-do list. */
  todo: number
  total: number
  /** Last time this CS's database file reached FT Lead (cs_db_imports), or null if never. */
  lastReportAt: string | null
}

/**
 * Per-CS contact activity for a period, broken down far enough to answer "what did this person
 * actually do" — onboarding and follow-up each split by channel, plus manual tracker rows and
 * to-do contacts, plus when their report last landed.
 *
 * The four sources and their CS resolution are deliberately identical to
 * csActivityQueries.getCsActivityByCs (which Monitor CS's heatmap sums), so the same CS over the
 * same period reads the same on both pages. The only additions here are the everpro/jadwal split
 * and lastReportAt.
 *
 * `channel` is written by the CS app; anything not explicitly 'everpro' counts as jadwal, which
 * is that app's manual-schedule default. Same rule as csComparisonQueries.getActivityComparison.
 *
 * A CS whose report has not been imported yet legitimately shows zeros — the counts come from
 * their database file, not from FT Lead's own tables. lastReportAt is what tells those two apart,
 * which is why it is on the same row rather than in a separate import log.
 */
export async function getCsActivityDetail(
  brand: Brand | null, dateFrom: string, dateTo: string,
): Promise<CsActivityDetailRow[]> {
  const d = getDB()
  const params: unknown[] = []
  const p = (v: unknown) => { params.push(v); return `$${params.length}` }
  const range = (col: string) => `date(${col}) >= ${p(dateFrom)} AND date(${col}) <= ${p(dateTo)}`
  const brandCond = (alias: string) => brand ? ` AND ${alias}.brand = ${p(brand)}` : ''
  const isEverpro = (alias: string) => `CASE WHEN LOWER(COALESCE(${alias}.channel, '')) = 'everpro' THEN 1 ELSE 0 END`

  const parts = [
    // Onboarding is New-team work, so the CS-New's mapped retention pair wins over the order's own
    // retention name (a New order usually has none).
    `SELECT COALESCE(m.cs_retention_name, o.cs_retention_name) AS cs, 'onboarding' AS src, ${isEverpro('ob')} AS everpro
     FROM onboarding ob
     JOIN orders o ON o.id = ob.order_id
     LEFT JOIN cs_new_mappings m ON m.cs_new_name = o.cs_new_name AND m.is_active = 1
     JOIN customers c ON c.id = ob.customer_id
     WHERE ob.contact_status IS NOT NULL AND ${range('ob.completed_at')}${brandCond('c')}`,

    `SELECT o.cs_retention_name AS cs, 'follow_up' AS src, ${isEverpro('fu')} AS everpro
     FROM follow_ups fu
     JOIN orders o ON o.id = fu.order_id
     JOIN customers c ON c.id = fu.customer_id
     WHERE fu.contact_status IS NOT NULL AND ${range('fu.completed_at')}${brandCond('c')}`,

    `SELECT dt.cs_name AS cs, 'manual' AS src, 0 AS everpro
     FROM daily_tracker dt
     LEFT JOIN customers c ON c.id = dt.customer_id
     WHERE ${range('dt.track_date')}${brandCond('c')}`,

    `SELECT tc.cs_name AS cs, 'todo' AS src, 0 AS everpro
     FROM todo_customers tc
     LEFT JOIN customers c ON c.id = tc.customer_id
     WHERE tc.contacted_at IS NOT NULL AND ${range('tc.contacted_at')}${brandCond('c')}`,
  ]

  const rows = await d.select<Omit<CsActivityDetailRow, 'total' | 'lastReportAt'>[]>(
    `SELECT COALESCE(cs, 'Tidak diketahui') AS cs,
       SUM(CASE WHEN src = 'onboarding' THEN 1 ELSE 0 END) AS onboarding,
       SUM(CASE WHEN src = 'onboarding' THEN everpro ELSE 0 END) AS onboardingEverpro,
       SUM(CASE WHEN src = 'follow_up' THEN 1 ELSE 0 END) AS followUp,
       SUM(CASE WHEN src = 'follow_up' THEN everpro ELSE 0 END) AS followUpEverpro,
       SUM(CASE WHEN src = 'manual' THEN 1 ELSE 0 END) AS manual,
       SUM(CASE WHEN src = 'todo' THEN 1 ELSE 0 END) AS todo
     FROM (${parts.join(' UNION ALL ')})
     GROUP BY cs`,
    params,
  )

  // cs_db_imports has no brand column and one row per import, so the latest per CS is fetched
  // once for everyone rather than as a correlated subquery per row.
  const imports = await d.select<{ cs_name: string | null, last_at: string }[]>(
    `SELECT cs_name, MAX(imported_at) AS last_at FROM cs_db_imports WHERE cs_name IS NOT NULL GROUP BY cs_name`,
  )
  const lastByCs = new Map(imports.map(i => [i.cs_name as string, i.last_at]))

  return rows
    .map(r => ({
      ...r,
      total: r.onboarding + r.followUp + r.manual + r.todo,
      lastReportAt: lastByCs.get(r.cs) ?? null,
    }))
    .sort((a, b) => b.total - a.total)
}
