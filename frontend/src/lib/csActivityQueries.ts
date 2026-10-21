import { getDB } from './db'
import type { Brand } from './brandStore'

/**
 * "Whose book is this order in" — the retention CS who owns the customer, falling back to the
 * CS-New's mapped retention pair for an order the New team booked.
 *
 * Deliberately the ownership form, not orderScopeSql.ts's RETENTION_SCOPE: return handling and
 * activity logging are work done on a customer, so they belong to whoever owns that customer.
 * The fallback is wrong for revenue only (see the comment on RETENTION_SCOPE), never for this.
 */
const OWNER_CS = `COALESCE(o.cs_retention_name,
  (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name = o.cs_new_name AND m.is_active = 1))`

export interface ReturHandlingRow {
  cs: string
  /** resolution='delivery_attempt' logged this period — alert stays open for the next attempt. */
  attempt: number
  delivered: number
  warehouse: number
  /** Still open right now and with no delivery attempt logged this period. */
  pending: number
  /** Closed but with no resolution recorded — pre-`resolution` rows, and CS closes that skipped it. */
  unknown: number
  /**
   * Delivery attempts LOGGED in the period, from return_handling_events — the answer to "berapa
   * kali sudah dicoba kirim ulang". Distinct from `attempt`, which counts alerts whose current
   * state is a delivery attempt: one order retried three times is 1 there and 3 here.
   *
   * Reads 0 for any period before fairtrack-cs 1.0.22, which is when the event log started. Every
   * earlier attempt was overwritten in the CS's own database and cannot be recovered.
   */
  attemptEvents: number
}

/**
 * The day the escalation rule starts counting.
 *
 * Everything older is backlog: 2.145 of the 2.790 open `problem` alerts on the day this shipped
 * were already past 14 days, accumulated in months when nobody was being asked to work them. Let
 * the thresholds apply to those and the first render is ~2.775 overdue rows — a list nobody can
 * act on, dismissed once and ignored forever, plus a CS "failure" count that is really a
 * reporting gap being billed to the people who never saw it.
 *
 * So the backlog is counted and shown, but in its own column, and it never raises the overdue
 * figure. Move this date forward only with a deliberate decision, never to make a number look
 * better.
 */
export const ESCALATION_START = '2026-09-14'

/**
 * Thresholds in days, measured on the ORDER date (see ageInDays in ReturnAlert.tsx for why never
 * on detected_at).
 *
 * Derived from the cohort curve rather than picked: the first `request_return` in the data appears
 * on day 7, so the window where a package can still be talked into a delivery sits below that.
 * `warn` is the half-way mark inside it, `overdue` the point where the stage is normally gone.
 * They are proposals until Fai confirms them — which is also why they live here as one named
 * constant rather than scattered through the SQL.
 */
export const ESCALATION_DAYS = { warn: 3, overdue: 7 } as const

/** One CS's stale `problem` queue. Counts ALERTS, and only ones nobody has closed. */
export interface ProblemEscalationRow {
  cs: string
  /** Past `warn` but not yet `overdue`, order placed on/after ESCALATION_START. */
  warn: number
  warnValue: number
  /** Past `overdue`, order placed on/after ESCALATION_START — this is the escalation proper. */
  overdue: number
  overdueValue: number
  /** Open and older than ESCALATION_START. Shown, never folded into the two above. */
  backlog: number
  backlogValue: number
}

export interface ProblemEscalation {
  rows: ProblemEscalationRow[]
  /** Echoed back so the UI can state the rule it is applying instead of hardcoding it twice. */
  start: string
  warnDays: number
  overdueDays: number
}

/**
 * Stale `problem` alerts per CS — "whose book has packages quietly dying in transit".
 *
 * Open only (`is_handled = 0`). A `delivery_attempt` deliberately leaves the alert open, so a case
 * being actively retried still appears here: that is correct, it is still unresolved, and the
 * attempt count on the Return Alert page is where the effort shows.
 *
 * Ownership uses OWNER_CS — the retention CS, falling back to the CS-New mapping — the same rule
 * the rest of Monitor CS uses, so a lead cannot see a case here that is missing from that CS's
 * other columns.
 */
export async function getProblemEscalation(brand: Brand | null): Promise<ProblemEscalation> {
  const d = getDB()
  const params: unknown[] = [ESCALATION_START, ESCALATION_DAYS.warn, ESCALATION_DAYS.overdue]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND o.brand = $${params.length}` }

  // julianday('now') is UTC while order_at is local, so the fractional part would drift the
  // boundary by the timezone offset. date() on both sides makes it whole days, matching the badge
  // the CS sees on the Return Alert page — the two must never disagree about "sudah 4 hari".
  const age = `(julianday(date('now','localtime')) - julianday(date(o.order_at)))`
  const isNew = `date(o.order_at) >= $1`

  const rows = await d.select<ProblemEscalationRow[]>(
    `SELECT COALESCE(${OWNER_CS}, 'Tidak diketahui') AS cs,
       SUM(CASE WHEN ${isNew} AND ${age} > $2 AND ${age} <= $3 THEN 1 ELSE 0 END) AS warn,
       COALESCE(SUM(CASE WHEN ${isNew} AND ${age} > $2 AND ${age} <= $3 THEN o.total ELSE 0 END),0) AS warnValue,
       SUM(CASE WHEN ${isNew} AND ${age} > $3 THEN 1 ELSE 0 END) AS overdue,
       COALESCE(SUM(CASE WHEN ${isNew} AND ${age} > $3 THEN o.total ELSE 0 END),0) AS overdueValue,
       SUM(CASE WHEN NOT (${isNew}) THEN 1 ELSE 0 END) AS backlog,
       COALESCE(SUM(CASE WHEN NOT (${isNew}) THEN o.total ELSE 0 END),0) AS backlogValue
     FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
     WHERE ra.category = 'problem' AND ra.is_handled = 0
       AND o.order_at IS NOT NULL${brandClause}
     GROUP BY cs
     HAVING warn > 0 OR overdue > 0 OR backlog > 0
     ORDER BY overdue DESC, warn DESC, backlog DESC`,
    params
  )

  return { rows, start: ESCALATION_START, warnDays: ESCALATION_DAYS.warn, overdueDays: ESCALATION_DAYS.overdue }
}

/** How a month's `problem` alerts actually ended up — the rescue rate, on a cohort basis. */
export interface ProblemOutcome {
  /** Alerts in the mature cohort: raised on orders old enough to have finished their attempts. */
  total: number
  /** Of those, the packages that reached the customer anyway. */
  saved: number
  /** Of those, the packages that ended up coming back. */
  lost: number
  /** Still in the air: neither delivered nor returned yet. */
  open: number
  /** Value still exposed on the open ones. */
  openValue: number
  /** Cohort cut-off actually used, so the caller can state the basis on screen. */
  maturityCutoff: string
}

/**
 * The rescue rate: of the packages the courier flagged as stuck, how many did CS still get
 * delivered.
 *
 * This is the number the team never got credit for. Reporting only counted the failures, so the
 * ~40% of flagged parcels that CS talked back into a successful delivery were invisible, and the
 * stage they belong to was invisible too.
 *
 * COHORT basis, not activity basis — deliberately the opposite of getReturHandlingByCs above.
 * "What share did we save" is only answerable once the packages have had time to land, so orders
 * younger than `maturityDays` are excluded outright rather than counted as unsaved. Include them
 * and today's orders drag the rate down every morning and recover every afternoon.
 *
 * Four days is the same maturity cut the Lincah analysis uses for its baseline rates. It is a
 * floor, not a guarantee: the cohort curve only fully drains around day 21, so a recent month
 * still has a large `open` tail. The caller must show `maturityCutoff` next to the number.
 *
 * Compute the rate over `saved + lost`, NOT over `total`. On a running month most of the cohort is
 * still in the air — measured 2026-09-14 for September: 573 total, 165 saved, 37 lost, 371 still
 * open — so dividing by `total` reports 29% when the real answer among decided cases is 82%, and
 * it would climb all month for no operational reason. `open` is shown beside it, not folded in.
 */
export async function getProblemOutcome(
  brand: Brand | null,
  from: string,
  to: string,
  maturityDays = 4,
): Promise<ProblemOutcome> {
  const d = getDB()
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - maturityDays)
  const maturityCutoff = cutoff.toISOString().slice(0, 10)

  const params: unknown[] = [from, to, maturityCutoff]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND o.brand = $${params.length}` }

  // Keyed on the ORDER date, not ra.detected_at: detected_at records when an import ran, so a
  // backlog import would drop thousands of old cases into whichever month it was run in.
  const [row] = await d.select<{ total: number, saved: number, lost: number, open: number, openValue: number }[]>(
    `SELECT COUNT(*) AS total,
       SUM(CASE WHEN COALESCE(o.status_fulfillment,'') = 'complete' THEN 1 ELSE 0 END) AS saved,
       SUM(CASE WHEN COALESCE(o.status_order,'') = 'returned' THEN 1 ELSE 0 END) AS lost,
       SUM(CASE WHEN COALESCE(o.status_fulfillment,'') <> 'complete'
                 AND COALESCE(o.status_order,'') <> 'returned' THEN 1 ELSE 0 END) AS open,
       COALESCE(SUM(CASE WHEN COALESCE(o.status_fulfillment,'') <> 'complete'
                 AND COALESCE(o.status_order,'') <> 'returned' THEN o.total ELSE 0 END),0) AS openValue
     FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
     WHERE ra.category = 'problem'
       AND o.order_at IS NOT NULL
       AND date(o.order_at) >= $1 AND date(o.order_at) <= $2
       AND date(o.order_at) <= $3${brandClause}`,
    params
  )

  return {
    total: row?.total ?? 0,
    saved: row?.saved ?? 0,
    lost: row?.lost ?? 0,
    open: row?.open ?? 0,
    openValue: row?.openValue ?? 0,
    maturityCutoff,
  }
}

/**
 * Return handling per CS for a period, on an ACTIVITY basis: the three worked buckets count what
 * the CS actually did inside the period (`handled_at`), and `pending` is the backlog as it stands
 * today, carry-over from earlier months included. So `attempt + pending` is always the full open
 * queue, and the two never double-count the same alert.
 *
 * The cohort reading ("of the returns raised this month, where did they end up") is a different
 * question and deliberately not what this returns — a September alert resolved in October would
 * count under October here, which is the point when the number is used to judge a CS's month.
 *
 * COALESCE on both resolution and date(handled_at): `NULL = 'delivery_attempt'` is NULL, not
 * false, so without it the NOT() in `pending` evaluates to NULL and every untouched alert — the
 * bulk of the backlog — silently vanishes from the totals. Same trap csComparisonQueries.ts:160
 * documents.
 */
export async function getReturHandlingByCs(brand: Brand | null, from: string, to: string): Promise<ReturHandlingRow[]> {
  const d = getDB()
  const params: unknown[] = [from, to]
  let brandClause = ''
  if (brand) { params.push(brand); brandClause = ` AND o.brand = $${params.length}` }

  const inPeriod = `COALESCE(date(ra.handled_at), '') >= $1 AND COALESCE(date(ra.handled_at), '') <= $2`
  const attempt = `COALESCE(ra.resolution, '') = 'delivery_attempt' AND ${inPeriod}`

  const rows = await d.select<ReturHandlingRow[]>(
    `SELECT COALESCE(${OWNER_CS}, 'Tidak diketahui') AS cs,
       SUM(CASE WHEN ra.is_handled = 0 AND ${attempt} THEN 1 ELSE 0 END) AS attempt,
       SUM(CASE WHEN ra.is_handled = 1 AND COALESCE(ra.resolution, '') = 'delivered' AND ${inPeriod} THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN ra.is_handled = 1 AND COALESCE(ra.resolution, '') = 'returned_warehouse' AND ${inPeriod} THEN 1 ELSE 0 END) AS warehouse,
       SUM(CASE WHEN ra.is_handled = 0 AND NOT (${attempt}) THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN ra.is_handled = 1 AND COALESCE(ra.resolution, '') = '' AND ${inPeriod} THEN 1 ELSE 0 END) AS unknown
     FROM return_alerts ra JOIN orders o ON o.id = ra.order_id
     WHERE 1 = 1${brandClause}
     GROUP BY cs
     ORDER BY (attempt + delivered + warehouse + pending) DESC`,
    params
  )

  // Counted in its own pass rather than as another SUM(CASE...) above: the events table has many
  // rows per alert, so joining it into that query would multiply every other column by the number
  // of attempts. Merged back by CS name, which both queries derive with the same OWNER_CS rule.
  const eventParams: unknown[] = [from, to]
  let eventBrand = ''
  if (brand) { eventParams.push(brand); eventBrand = ` AND o.brand = $${eventParams.length}` }
  const events = await d.select<{ cs: string, c: number }[]>(
    `SELECT COALESCE(${OWNER_CS}, 'Tidak diketahui') AS cs, COUNT(*) AS c
     FROM return_handling_events e JOIN orders o ON o.id = e.order_id
     WHERE e.resolution = 'delivery_attempt'
       AND date(e.handled_at) >= $1 AND date(e.handled_at) <= $2${eventBrand}
     GROUP BY cs`,
    eventParams
  )
  const byCs = new Map(events.map(e => [e.cs, e.c]))
  return rows.map(r => ({ ...r, attemptEvents: byCs.get(r.cs) ?? 0 }))
}

export interface CsActivityRow {
  cs: string
  onboarding: number
  follow_up: number
  manual: number
  todo: number
}

/**
 * Per-CS activity count for a period, one row per contact made — the same four sources Monitor
 * CS's heatmap and day drill-down blend, so a CS's row here equals the sum of their cells in the
 * calendar above it.
 *
 * Each source keeps the CS resolution the drill-down already uses rather than a single shared
 * expression, so the two views can never disagree:
 * - onboarding is New-team work, so the CS-New's mapped retention pair wins over the order's own
 *   retention name (a New order usually has none).
 * - follow_up and return handling are retention work, keyed on the order's retention CS.
 * - manual and todo carry the CS name stamped at import time, since neither table has an order.
 */
export async function getCsActivityByCs(brand: Brand | null, from: string, to: string): Promise<CsActivityRow[]> {
  const d = getDB()
  const params: unknown[] = []
  const p = (v: unknown) => { params.push(v); return `$${params.length}` }
  const range = (col: string) => `date(${col}) >= ${p(from)} AND date(${col}) <= ${p(to)}`
  const brandCond = (alias: string) => brand ? ` AND ${alias}.brand = ${p(brand)}` : ''

  const parts = [
    `SELECT COALESCE(m.cs_retention_name, o.cs_retention_name) AS cs, 'onboarding' AS src
     FROM onboarding ob
     JOIN orders o ON o.id = ob.order_id
     LEFT JOIN cs_new_mappings m ON m.cs_new_name = o.cs_new_name AND m.is_active = 1
     JOIN customers c ON c.id = ob.customer_id
     WHERE ob.contact_status IS NOT NULL AND ${range('ob.completed_at')}${brandCond('c')}`,

    `SELECT o.cs_retention_name AS cs, 'follow_up' AS src
     FROM follow_ups fu
     JOIN orders o ON o.id = fu.order_id
     JOIN customers c ON c.id = fu.customer_id
     WHERE fu.contact_status IS NOT NULL AND ${range('fu.completed_at')}${brandCond('c')}`,

    `SELECT dt.cs_name AS cs, 'manual' AS src
     FROM daily_tracker dt
     LEFT JOIN customers c ON c.id = dt.customer_id
     WHERE ${range('dt.track_date')}${brandCond('c')}`,

    // todo_customers.contacted_at is set the moment CS logs the contact (fairtrack-cs's
    // addCustomerContact), so one row here is one customer worked off a to-do list — the same
    // unit as the three sources above, not a count of lists.
    `SELECT tc.cs_name AS cs, 'todo' AS src
     FROM todo_customers tc
     LEFT JOIN customers c ON c.id = tc.customer_id
     WHERE tc.contacted_at IS NOT NULL AND ${range('tc.contacted_at')}${brandCond('c')}`,
  ]

  return d.select<CsActivityRow[]>(
    `SELECT COALESCE(cs, 'Tidak diketahui') AS cs,
       SUM(CASE WHEN src = 'onboarding' THEN 1 ELSE 0 END) AS onboarding,
       SUM(CASE WHEN src = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
       SUM(CASE WHEN src = 'manual' THEN 1 ELSE 0 END) AS manual,
       SUM(CASE WHEN src = 'todo' THEN 1 ELSE 0 END) AS todo
     FROM (${parts.join(' UNION ALL ')})
     GROUP BY cs
     ORDER BY (onboarding + follow_up + manual + todo) DESC`,
    params
  )
}
