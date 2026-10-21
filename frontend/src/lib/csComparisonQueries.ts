import { getDB } from './db'
import { GMV_VALUE, type GmvBasis } from './gmvValue'
import type { Brand } from './brandStore'
import { RETENTION_SCOPE, VALID_ORDER_SCOPE, BUSINESS_DAY } from './orderScopeSql'

// Period-over-period comparison for the CS team: GMV, follow-up throughput and return handling,
// each as "this period vs the one before". Everything here takes both ranges explicitly rather
// than deriving them, so the same functions serve the month toggle and the week toggle.

export interface PeriodRange { from: string, to: string, label: string }

export interface Delta { now: number, prev: number, diff: number, pct: number | null }

/**
 * `pct` is null when the previous period was zero — a rise from nothing is not "+100%", and
 * rendering it as a percentage would be a lie the UI then has to un-tell. Callers show the
 * absolute value in that case.
 */
export function toDelta(now: number, prev: number): Delta {
  return {
    now, prev,
    diff: now - prev,
    pct: prev === 0 ? null : Math.round(((now - prev) / prev) * 1000) / 10,
  }
}

// Same CS resolution as laporanQueries/buyingPatternQueries: the order's own retention name, else
// the CS-New → CS-Retention mapping, else the raw New name flagged as such so unhanded-off rows
// stay visible instead of disappearing into a NULL bucket.
//
// Only the activity and return-handling comparisons still reach those fallback branches, and they
// are the two that should: neither is a revenue query, so "whose book is this customer in" is the
// right question for both. getGmvComparison is not — since it gained RETENTION_SCOPE('o') in its
// WHERE, every row it sees already has a non-null o.cs_retention_name, so the mapping lookup and
// the `|| ' (CS New)'` branch are unreachable there and its `HAVING cs IS NOT NULL` is always
// true. Unhanded-off rows do disappear from the GMV comparison, by design: an acquisition order
// the New team closed is not the retention team's revenue.
const CS_EXPR = `COALESCE(
  o.cs_retention_name,
  (SELECT m.cs_retention_name FROM cs_new_mappings m
    WHERE m.cs_new_name = o.cs_new_name AND m.is_active = 1 ORDER BY m.id DESC LIMIT 1),
  CASE WHEN o.cs_new_name IS NOT NULL AND TRIM(o.cs_new_name) != '' THEN o.cs_new_name || ' (CS New)' ELSE NULL END
)`

export interface CsGmvComparisonRow { cs: string, gmv: Delta, orders: Delta }

/**
 * GMV and order count per CS across both periods in one pass. One query with CASE-per-period
 * rather than two calls to getCsGmvRanking: that one loops a query per CS name, which at ~30 CS
 * and two periods is 60 round-trips for a table that is one GROUP BY.
 */
// GMV here follows Pengaturan › Target & GMV (`value`) and counts every order, returns and cancels
// included, like the Dashboard and Finance (returns cost NPM later, not GMV). Closingan stays
// valid orders only. Before 2026-10-06 GMV was net omzet, which no target was set in.
export async function getGmvComparison(brand: Brand | null, cur: PeriodRange, prev: PeriodRange, value: GmvBasis = 'omzet'): Promise<CsGmvComparisonRow[]> {
  const d = getDB()
  const params: unknown[] = [cur.from, cur.to, prev.from, prev.to]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND o.brand = $${params.length}` }

  const v = GMV_VALUE(value, 'o')
  const inCur = `${BUSINESS_DAY('o')} >= $1 AND ${BUSINESS_DAY('o')} <= $2`
  const inPrev = `${BUSINESS_DAY('o')} >= $3 AND ${BUSINESS_DAY('o')} <= $4`
  const rows = await d.select<{ cs: string, gmv_now: number, gmv_prev: number, orders_now: number, orders_prev: number }[]>(
    `SELECT ${CS_EXPR} AS cs,
            COALESCE(SUM(CASE WHEN ${inCur} THEN ${v} ELSE 0 END), 0) AS gmv_now,
            COALESCE(SUM(CASE WHEN ${inPrev} THEN ${v} ELSE 0 END), 0) AS gmv_prev,
            SUM(CASE WHEN ${inCur} AND ${VALID_ORDER_SCOPE('o')} THEN 1 ELSE 0 END) AS orders_now,
            SUM(CASE WHEN ${inPrev} AND ${VALID_ORDER_SCOPE('o')} THEN 1 ELSE 0 END) AS orders_prev
     FROM orders o
     WHERE ${RETENTION_SCOPE('o')}${brandClause}
       AND ((${inCur}) OR (${inPrev}))
     GROUP BY cs
     HAVING cs IS NOT NULL
     ORDER BY gmv_now DESC`,
    params
  )
  return rows.map(r => ({
    cs: r.cs,
    gmv: toDelta(r.gmv_now, r.gmv_prev),
    orders: toDelta(r.orders_now, r.orders_prev),
  }))
}

export type ActivitySource = 'onboarding' | 'follow_up'
export type ActivityChannel = 'everpro' | 'jadwal'

export interface ActivityComparisonRow { source: ActivitySource, channel: ActivityChannel, done: Delta }

/**
 * Completed follow-up work per period, split by table (onboarding vs scheduled follow-up) and by
 * channel (Everpro blast vs the jadwal/organic tab).
 *
 * `completed_at`, `channel` and `contact_status` are all filled by the CS app and reach this
 * database through Import CS DB — before the first sync of a period these counts are legitimately
 * zero rather than broken. Anything not explicitly logged as 'everpro' counts as jadwal, since
 * that is the manual-schedule default the CS app writes.
 */
export async function getActivityComparison(brand: Brand | null, cur: PeriodRange, prev: PeriodRange): Promise<ActivityComparisonRow[]> {
  const d = getDB()
  const out: ActivityComparisonRow[] = []

  for (const [source, table] of [['onboarding', 'onboarding'], ['follow_up', 'follow_ups']] as const) {
    const params: unknown[] = [cur.from, cur.to, prev.from, prev.to]
    let brandClause = ''
    if (brand) { params.push(brand); brandClause = ` AND o.brand = $${params.length}` }

    const rows = await d.select<{ channel: string, now_count: number, prev_count: number }[]>(
      `SELECT CASE WHEN LOWER(COALESCE(t.channel, '')) = 'everpro' THEN 'everpro' ELSE 'jadwal' END AS channel,
              SUM(CASE WHEN date(t.completed_at) >= $1 AND date(t.completed_at) <= $2 THEN 1 ELSE 0 END) AS now_count,
              SUM(CASE WHEN date(t.completed_at) >= $3 AND date(t.completed_at) <= $4 THEN 1 ELSE 0 END) AS prev_count
       FROM ${table} t
       JOIN orders o ON o.id = t.order_id
       WHERE t.completed_at IS NOT NULL${brandClause}
         AND ((date(t.completed_at) >= $1 AND date(t.completed_at) <= $2)
           OR (date(t.completed_at) >= $3 AND date(t.completed_at) <= $4))
       GROUP BY channel`,
      params
    )
    const byChannel = new Map(rows.map(r => [r.channel, r]))
    for (const channel of ['jadwal', 'everpro'] as ActivityChannel[]) {
      const row = byChannel.get(channel)
      out.push({ source, channel, done: toDelta(row?.now_count ?? 0, row?.prev_count ?? 0) })
    }
  }
  return out
}

export interface ReturnHandlingComparison {
  /** Handled and NOT sent back to the warehouse — the complaint was saved. */
  resolved: Delta
  /** Raised in the period and still open at the END of that period. */
  pending: Delta
  returnedWarehouse: Delta
  /** GMV on the orders behind those returned-to-warehouse alerts. */
  returnedValue: Delta
}

/**
 * Resolved and returned-to-warehouse are keyed on `handled_at` (when the CS acted); pending is
 * keyed on `detected_at` (when the alert appeared), because an alert that is still open has no
 * handling date to sit under. Mixing the two is deliberate: "how much did we clear this period"
 * and "how much did this period throw at us that stayed open" are different questions.
 *
 * Pending is evaluated AS OF each period's own end, not as of today. Keying it on the live
 * `is_handled` flag for both periods would compare a half-worked current period against a fully
 * worked previous one: last month raising 100 alerts and clearing 95 would score 5, this month
 * raising 20 with 18 not yet touched would score 18, and the panel would paint a genuine
 * improvement as a +260% regression. An alert counts as pending for a period when it was raised
 * inside it and was either never handled or handled only after that period closed.
 */
export async function getReturnHandlingComparison(brand: Brand | null, cur: PeriodRange, prev: PeriodRange): Promise<ReturnHandlingComparison> {
  const d = getDB()
  const params: unknown[] = [cur.from, cur.to, prev.from, prev.to]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND o.brand = $${params.length}` }

  const inCur = `date(ra.handled_at) >= $1 AND date(ra.handled_at) <= $2`
  const inPrev = `date(ra.handled_at) >= $3 AND date(ra.handled_at) <= $4`
  // "Open as of the period's own end": raised inside the period, and either never handled or
  // handled only after that period had already closed.
  const openAtCurEnd = `(ra.is_handled = 0 OR date(ra.handled_at) > $2)`
  const openAtPrevEnd = `(ra.is_handled = 0 OR date(ra.handled_at) > $4)`
  const detectedCur = `date(ra.detected_at) >= $1 AND date(ra.detected_at) <= $2 AND ${openAtCurEnd}`
  const detectedPrev = `date(ra.detected_at) >= $3 AND date(ra.detected_at) <= $4 AND ${openAtPrevEnd}`
  // COALESCE, not a bare comparison: `NOT (NULL = 'returned_warehouse')` evaluates to NULL, so a
  // handled alert whose resolution was never filled in would silently count as neither resolved
  // nor returned and vanish from the totals.
  const isWarehouse = `COALESCE(ra.resolution, '') = 'returned_warehouse'`

  const [row] = await d.select<{
    resolved_now: number, resolved_prev: number,
    pending_now: number, pending_prev: number,
    warehouse_now: number, warehouse_prev: number,
    value_now: number, value_prev: number,
  }[]>(
    `SELECT
       SUM(CASE WHEN ra.is_handled = 1 AND NOT ${isWarehouse} AND ${inCur} THEN 1 ELSE 0 END) AS resolved_now,
       SUM(CASE WHEN ra.is_handled = 1 AND NOT ${isWarehouse} AND ${inPrev} THEN 1 ELSE 0 END) AS resolved_prev,
       SUM(CASE WHEN ${detectedCur} THEN 1 ELSE 0 END) AS pending_now,
       SUM(CASE WHEN ${detectedPrev} THEN 1 ELSE 0 END) AS pending_prev,
       SUM(CASE WHEN ${isWarehouse} AND ${inCur} THEN 1 ELSE 0 END) AS warehouse_now,
       SUM(CASE WHEN ${isWarehouse} AND ${inPrev} THEN 1 ELSE 0 END) AS warehouse_prev,
       COALESCE(SUM(CASE WHEN ${isWarehouse} AND ${inCur} THEN o.total ELSE 0 END), 0) AS value_now,
       COALESCE(SUM(CASE WHEN ${isWarehouse} AND ${inPrev} THEN o.total ELSE 0 END), 0) AS value_prev
     FROM return_alerts ra
     LEFT JOIN orders o ON o.id = ra.order_id
     WHERE 1 = 1${brandClause}`,
    params
  )

  return {
    resolved: toDelta(row?.resolved_now ?? 0, row?.resolved_prev ?? 0),
    pending: toDelta(row?.pending_now ?? 0, row?.pending_prev ?? 0),
    returnedWarehouse: toDelta(row?.warehouse_now ?? 0, row?.warehouse_prev ?? 0),
    returnedValue: toDelta(row?.value_now ?? 0, row?.value_prev ?? 0),
  }
}
