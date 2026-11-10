/**
 * Which money figure the Dashboard calls GMV (Pengaturan > Target & GMV).
 *
 * - 'finance': the order valued at End User price per SKU, the basis Finance reports on and the
 *   default (Fai, 2026-10-06). Returns stay in: Finance books GMV as it happened and takes returns
 *   out later, as a cost against NPM. Cancelled orders count 0 (Fai, 2026-11-09): Finance never
 *   books them, and keeping them put October Amura retention 4,5 jt above Finance's figure.
 * - 'omzet': the order total exactly as the warehouse file has it, the figure the team's
 *   spreadsheet tracks. This was the only figure before 1.10.0.
 */
export type GmvBasis = 'finance' | 'omzet'

/**
 * The per-order value for `basis`, as a SQL expression over `orders`.
 *
 * finance_value is filled by the CLTV refresh after each import, so an order imported since the
 * last refresh has none yet. It falls back to the same rule the refresh itself uses for an order
 * whose SKUs have no price (cltvSql.FINANCE_VALUE_STATEMENTS): total minus shipping and COD fee,
 * floored at 0. A headline that waited for the refresh would drop the newest orders.
 */
export function GMV_VALUE(basis: GmvBasis, alias = ''): string {
  const p = alias ? `${alias}.` : ''
  if (basis === 'omzet') return `COALESCE(${p}total, 0)`
  return `(CASE WHEN ${CANCELLED(alias)} THEN 0 ELSE COALESCE(${p}finance_value, MAX(0, COALESCE(${p}total, 0) - COALESCE(${p}shipping_fee, 0) - COALESCE(${p}cod_fee, 0))) END)`
}

/**
 * The order was cancelled, by the order status or by the warehouse. The same statuses
 * orderScopeSql.VALID_ORDER_SCOPE leaves out, minus the return ones: a returned order is still
 * Finance GMV. COALESCE so a blank status never reads as cancelled.
 */
export function CANCELLED(alias = ''): string {
  const p = alias ? `${alias}.` : ''
  return `(COALESCE(${p}status_order, '') = 'cancelled'
    OR COALESCE(${p}status_fulfillment, '') IN ('cancelled', 'request_cancel'))`
}

/** One monthly GMV target per brand for the repeat team, in Rupiah. month is 'YYYY-MM'. */
export const GMV_TARGETS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS gmv_targets (
  brand TEXT NOT NULL,
  month TEXT NOT NULL,
  amount REAL NOT NULL,
  updated_at TEXT DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (brand, month)
)`

/** One monthly omzet target per CS (cs_retention_name as the app shows it), per brand. */
export const CS_TARGETS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS cs_targets (
  brand TEXT NOT NULL,
  month TEXT NOT NULL,
  cs_name TEXT NOT NULL,
  amount REAL NOT NULL,
  updated_at TEXT DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (brand, month, cs_name)
)`

