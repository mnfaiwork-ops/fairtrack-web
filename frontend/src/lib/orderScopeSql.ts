// The three scope rules every revenue-attribution query must share. They live in one module
// because they have already drifted apart once: getDailyRevenue, getMonitorCsKpi and
// kpiWatchQueries.ORDERS_SCOPE_SQL each carried their own copy, with comments in each saying it
// existed to stay consistent with the others.

/**
 * Revenue belongs to the CS who actually handled the order.
 *
 * Deliberately NOT the `COALESCE(cs_retention_name, <cs_new_mappings lookup>)` form used
 * elsewhere. That form answers "whose book is this customer in", which is the right question for
 * blast targeting, follow-up queues and return handling — and the wrong one for revenue, because
 * it credits the retention team with the New team's acquisition orders.
 *
 * As an `IS NOT NULL` existence filter it was also outright broken: once cs_new_mappings covered
 * every CS-New name (16 active rows, added after 2026-09-01 via Pengaturan's "Isi preset
 * pasangan"), the fallback resolved for every order and the filter became a no-op. The Dashboard
 * silently began reporting every order as repeat-team revenue — amura 124.341.264 instead of
 * 65.846.760 for September 2026 (the figure the shipped business-day bucketing yields; the raw
 * calendar-date reading of the same scope is 62.651.660).
 */
export function RETENTION_SCOPE(alias = ''): string {
  const p = alias ? `${alias}.` : ''
  return `${p}cs_retention_name IS NOT NULL`
}

/**
 * A cancelled or returned order is not revenue.
 *
 * Replaces `status_order != 'cancelled'`, which ignored 'returned' entirely, never looked at
 * status_fulfillment, and was NULL-unsafe. Measured 2026-09-03: since 2026-08-01 that let
 * ~63.7M (amura) and ~77.2M (reglow) of returned orders count as revenue.
 *
 * COALESCE, not a bare NOT IN: `NULL NOT IN (...)` evaluates to NULL, which drops the row. Both
 * columns are fully populated today, but a future import with a blank status must not silently
 * delete orders from every revenue figure. Same rule and reasoning as
 * conversionFunnelQueries.ts:14-24.
 */
export function VALID_ORDER_SCOPE(alias = ''): string {
  const p = alias ? `${alias}.` : ''
  // Parenthesized: every current interpolation site is a conjunctive context, so the bare
  // `A AND B` was safe, but a future `OR`/`NOT` context would silently rebind it.
  return `(COALESCE(${p}status_order, '') NOT IN ('cancelled','returned')
    AND COALESCE(${p}status_fulfillment, '') NOT IN ('cancelled','request_cancel','request_return'))`
}

/**
 * The business day an order attributes to: the team's operating day ends at 14:00 WIB, so an
 * order placed after that belongs to the next day, and Sunday is never a business day.
 *
 * The SQL twin of businessDayOf() in kpiDateUtils.ts:23-28. Unlike the TypeScript version this
 * needs no loop — Sunday only ever rolls forward one day, to Monday.
 *
 * Verified 2026-09-03: bucketing amura's retention-tagged September orders this way yields
 * 236 orders / 65.846.760, against the reference dashboard's 237 / 66.035.287.
 */
export function BUSINESS_DAY(alias = ''): string {
  const p = alias ? `${alias}.` : ''
  const shifted = `date(${p}order_at, CASE WHEN CAST(strftime('%H', ${p}order_at) AS INTEGER) >= 14 THEN '+1 day' ELSE '+0 days' END)`
  return `date(${shifted}, CASE WHEN strftime('%w', ${shifted}) = '0' THEN '+1 day' ELSE '+0 days' END)`
}
