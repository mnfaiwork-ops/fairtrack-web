import { getDB, getConfig } from './db'
import type { Brand } from './brandStore'
import { VALID_ORDER_SCOPE } from './orderScopeSql'
import { MIN_REPEAT_GAP_DAYS } from './conversionFunnelQueries'
import { splitItemsCte } from './cltvSql'
import type { CohortTrendRow, SimulatorInputs, QualityGroupRow } from './cltvMath'

export type CltvStatus = 'baru' | 'aktif' | 'telat' | 'berhenti'

// A cohort month gets a window value only when EVERY customer in it is mature for that window
// (COUNT(col) = COUNT(*)): half-mature months would show a falsely low average.
export const COHORT_TREND_SQL = `
  SELECT substr(first_order_at, 1, 7) AS month, COUNT(*) AS customers,
    CASE WHEN COUNT(cltv_3m) = COUNT(*) THEN AVG(cltv_3m) END AS cltv_3m,
    CASE WHEN COUNT(cltv_6m) = COUNT(*) THEN AVG(cltv_6m) END AS cltv_6m,
    CASE WHEN COUNT(cltv_12m) = COUNT(*) THEN AVG(cltv_12m) END AS cltv_12m,
    CASE WHEN COUNT(cltv_12m) = COUNT(*) THEN SUM(purchases_12m) * 1.0 / COUNT(*) END AS freq_12m,
    CASE WHEN COUNT(cltv_12m) = COUNT(*) THEN SUM(cltv_12m) / NULLIF(SUM(purchases_12m), 0) END AS aov_12m,
    CASE WHEN COUNT(cltv_3m) = COUNT(*) THEN AVG(CASE WHEN purchases_3m >= 2 THEN 1.0 ELSE 0 END) END AS repeat_3m
  FROM customer_cltv
  WHERE brand = $1 AND is_pre_data = 0
  GROUP BY month
  ORDER BY month`

export const STATUS_COUNTS_SQL = `
  SELECT status, COUNT(*) AS n FROM customer_cltv WHERE brand = $1 GROUP BY status`

export const CONCENTRATION_SQL = `
  WITH r AS (
    SELECT cltv_to_date AS v,
      ROW_NUMBER() OVER (ORDER BY cltv_to_date DESC, customer_id) AS rn,
      COUNT(*) OVER () AS n,
      SUM(cltv_to_date) OVER () AS total
    FROM customer_cltv WHERE brand = $1
  )
  SELECT
    SUM(CASE WHEN rn <= (n + 9) / 10 THEN v ELSE 0 END) / NULLIF(MAX(total), 0) AS top10,
    SUM(CASE WHEN rn <= (n + 4) / 5 THEN v ELSE 0 END) / NULLIF(MAX(total), 0) AS top20,
    SUM(CASE WHEN rn <= (n + 1) / 2 THEN v ELSE 0 END) / NULLIF(MAX(total), 0) AS top50
  FROM r`

export const SIMULATOR_INPUTS_SQL = `
  SELECT COUNT(*) AS n,
    AVG(CASE WHEN purchases_12m >= 2 THEN 1.0 ELSE 0 END) AS p2,
    AVG(CASE WHEN purchases_12m = 1 THEN cltv_12m END) AS v1,
    AVG(CASE WHEN purchases_12m >= 2 THEN cltv_12m END) AS v2,
    AVG(CASE WHEN purchases_12m >= 2 THEN purchases_12m END) AS repeatPurchases,
    SUM(CASE WHEN purchases_12m >= 2 THEN cltv_12m END)
      / NULLIF(SUM(CASE WHEN purchases_12m >= 2 THEN purchases_12m END), 0) AS repeatAov,
    AVG(CASE WHEN purchases_12m >= 2 THEN median_gap_days END) AS gapDays
  FROM customer_cltv
  WHERE brand = $1 AND is_pre_data = 0 AND cltv_12m IS NOT NULL
    AND substr(first_order_at, 1, 7) BETWEEN $2 AND $3`

// Month k = days (30.4375 * (k - 1), 30.4375 * k] after the first purchase. Row 0 is the cohort size.
// Uses the same purchase rule as customer_cltv (>= MIN_REPEAT_GAP_DAYS after the first).
export const SURVIVAL_SQL = `
  WITH cohort AS (
    SELECT customer_id, first_order_at FROM customer_cltv
    WHERE brand = $1 AND is_pre_data = 0 AND cltv_12m IS NOT NULL
      AND substr(first_order_at, 1, 7) BETWEEN $2 AND $3
  ),
  later AS (
    SELECT DISTINCT o.customer_id,
      MIN(12, CAST((julianday(o.order_at) - julianday(c.first_order_at)) / 30.4375 AS INTEGER) + 1) AS month_index
    FROM orders o JOIN cohort c ON c.customer_id = o.customer_id AND o.brand = $1
    WHERE ${VALID_ORDER_SCOPE('o')}
      AND julianday(o.order_at) - julianday(c.first_order_at) >= ${MIN_REPEAT_GAP_DAYS}
      AND o.order_at < datetime(c.first_order_at, '+12 months')
  )
  SELECT 0 AS month_index, COUNT(*) AS active FROM cohort
  UNION ALL
  SELECT month_index, COUNT(*) AS active FROM later GROUP BY month_index
  ORDER BY month_index`

// Each customer's purchases numbered 1, 2, 3, ... ($1 brand, $2 as_of). Pre-data customers are left
// out, and an order within ${MIN_REPEAT_GAP_DAYS} days of the first is not a new purchase (the repeat rule).
const NUMBERED_PURCHASES_CTE = `
  base AS (SELECT customer_id FROM customer_cltv WHERE brand = $1 AND is_pre_data = 0),
  vo_raw AS (
    SELECT o.id, o.customer_id, o.order_at, o.finance_value,
      ROW_NUMBER() OVER (PARTITION BY o.customer_id ORDER BY o.order_at, o.id) AS seq,
      MIN(o.order_at) OVER (PARTITION BY o.customer_id) AS first_at
    FROM orders o JOIN base b ON b.customer_id = o.customer_id AND o.brand = $1
    WHERE o.order_at IS NOT NULL AND o.order_at <= $2 AND ${VALID_ORDER_SCOPE('o')}
  ),
  p AS (
    SELECT customer_id, order_at, finance_value,
      ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at, id) AS n,
      LEAD(order_at) OVER (PARTITION BY customer_id ORDER BY order_at, id) AS next_at
    FROM vo_raw
    WHERE seq = 1 OR julianday(order_at) - julianday(first_at) >= ${MIN_REPEAT_GAP_DAYS}
  )`

// P(purchase n+1 | purchase n) for n = 1..5. Only customers whose nth purchase is at least 180
// days before as_of are judged, so recent buyers do not drag the rate down for lack of time.
export const ORDER_STEP_SQL = `
  WITH ${NUMBERED_PURCHASES_CTE},
  eligible AS (
    SELECT n, next_at, julianday(next_at) - julianday(order_at) AS gap
    FROM p WHERE n <= 5 AND julianday($2) - julianday(order_at) >= 180
  ),
  ranked AS (
    SELECT n, gap, ROW_NUMBER() OVER (PARTITION BY n ORDER BY gap) AS rn, COUNT(*) OVER (PARTITION BY n) AS k
    FROM eligible WHERE gap IS NOT NULL
  ),
  medians AS (
    SELECT n, AVG(gap) AS median_gap_days FROM ranked WHERE rn IN ((k + 1) / 2, (k + 2) / 2) GROUP BY n
  )
  SELECT e.n AS step, COUNT(*) AS reached, COUNT(e.next_at) AS converted, m.median_gap_days
  FROM eligible e LEFT JOIN medians m ON m.n = e.n
  GROUP BY e.n, m.median_gap_days ORDER BY e.n`

export const LADDER_MAX_STEP = 6

// The repeat ladder: how many customers reached their 1st, 2nd, 3rd ... purchase, and the value of
// the orders at that step. Unlike ORDER_STEP_SQL every customer counts, recent buyers included,
// because this answers "how many people are at each step today", not "how many move on".
export const ORDER_LADDER_SQL = `
  WITH ${NUMBERED_PURCHASES_CTE}
  SELECT n AS step, COUNT(*) AS reached, COALESCE(SUM(finance_value), 0) AS revenue
  FROM p WHERE n <= ${LADDER_MAX_STEP}
  GROUP BY n ORDER BY n`

export const DATA_QUALITY_SQL = `
  SELECT
    SUM(CASE WHEN order_at <= $2 THEN 1 ELSE 0 END) AS valid_orders,
    SUM(CASE WHEN order_at <= $2 AND finance_source = 'fallback' THEN 1 ELSE 0 END) AS fallback_orders,
    SUM(CASE WHEN order_at > $2 THEN 1 ELSE 0 END) AS future_orders
  FROM orders
  WHERE brand = $1 AND customer_id IS NOT NULL AND order_at IS NOT NULL AND ${VALID_ORDER_SCOPE()}`

// Lines of fallback orders whose SKU has no price row (and is not a free item), most frequent
// first: the to-do list for Pengaturan > Harga SKU.
export const UNPRICED_SKUS_SQL = `
  ${splitItemsCte(`brand = $1 AND finance_source = 'fallback'`)}
  SELECT i.sku AS sku, COUNT(*) AS lines
  FROM items i
  WHERE i.sku NOT LIKE 'free%'
    AND instr(i.sku, ' ') = 0
    AND NOT EXISTS (SELECT 1 FROM sku_prices p WHERE p.brand = i.brand AND p.sku = i.sku)
  GROUP BY i.sku
  ORDER BY lines DESC, i.sku
  LIMIT 30`

export const EARLIEST_COHORT_SQL = `
  SELECT MIN(substr(first_order_at, 1, 7)) AS month FROM customer_cltv WHERE brand = $1 AND is_pre_data = 0`

export interface OrderStepRow { step: number, reached: number, converted: number, median_gap_days: number | null }
export interface DataQuality { valid_orders: number, fallback_orders: number, future_orders: number, as_of: string | null }

// Above this share of fallback orders the "versi Finance" label alone would overstate accuracy.
export function fallbackHint(q: DataQuality | null): string {
  if (!q || q.valid_orders <= 0) return ''
  const share = (q.fallback_orders / q.valid_orders) * 100
  return share > 20 ? ` · ${Math.round(share)}% order pakai nilai cadangan` : ''
}

export async function getCohortTrend(brand: Brand): Promise<CohortTrendRow[]> {
  return getDB().select<CohortTrendRow[]>(COHORT_TREND_SQL, [brand])
}

export async function getStatusCounts(brand: Brand): Promise<{ status: CltvStatus, n: number }[]> {
  return getDB().select<{ status: CltvStatus, n: number }[]>(STATUS_COUNTS_SQL, [brand])
}

export async function getConcentration(brand: Brand): Promise<{ top10: number | null, top20: number | null, top50: number | null }> {
  const [r] = await getDB().select<{ top10: number | null, top20: number | null, top50: number | null }[]>(CONCENTRATION_SQL, [brand])
  return r ?? { top10: null, top20: null, top50: null }
}

export async function getSimulatorInputs(brand: Brand, fromMonth: string, toMonth: string): Promise<SimulatorInputs | null> {
  const [r] = await getDB().select<(SimulatorInputs & { n: number })[]>(SIMULATOR_INPUTS_SQL, [brand, fromMonth, toMonth])
  if (!r || r.n === 0 || r.v1 == null || r.v2 == null) return null
  return r
}

export async function getSurvival(brand: Brand, fromMonth: string, toMonth: string): Promise<{ cohort: number, months: { month: number, active: number }[] }> {
  const rows = await getDB().select<{ month_index: number, active: number }[]>(SURVIVAL_SQL, [brand, fromMonth, toMonth])
  const cohort = rows.find(r => r.month_index === 0)?.active ?? 0
  const byMonth = new Map(rows.filter(r => r.month_index > 0).map(r => [r.month_index, r.active]))
  return { cohort, months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, active: byMonth.get(i + 1) ?? 0 })) }
}

export async function getOrderSteps(brand: Brand): Promise<OrderStepRow[]> {
  const asOf = await getConfig('cltv_as_of')
  if (!asOf) return []
  return getDB().select<OrderStepRow[]>(ORDER_STEP_SQL, [brand, asOf])
}

export interface LadderRow { step: number, reached: number, revenue: number }

export async function getOrderLadder(brand: Brand): Promise<LadderRow[]> {
  const asOf = await getConfig('cltv_as_of')
  if (!asOf) return []
  return getDB().select<LadderRow[]>(ORDER_LADDER_SQL, [brand, asOf])
}

export async function getDataQuality(brand: Brand): Promise<DataQuality> {
  const asOf = await getConfig('cltv_as_of')
  if (!asOf) return { valid_orders: 0, fallback_orders: 0, future_orders: 0, as_of: null }
  const [r] = await getDB().select<Omit<DataQuality, 'as_of'>[]>(DATA_QUALITY_SQL, [brand, asOf])
  return { valid_orders: r?.valid_orders ?? 0, fallback_orders: r?.fallback_orders ?? 0, future_orders: r?.future_orders ?? 0, as_of: asOf }
}

export async function getUnpricedSkus(brand: Brand): Promise<{ sku: string, lines: number }[]> {
  return getDB().select<{ sku: string, lines: number }[]>(UNPRICED_SKUS_SQL, [brand])
}

export async function getEarliestCohortMonth(brand: Brand): Promise<string | null> {
  const [r] = await getDB().select<{ month: string | null }[]>(EARLIEST_COHORT_SQL, [brand])
  return r?.month ?? null
}

export type QualityDimension =
  | 'lead' | 'product' | 'value_band' | 'cs_new' | 'cs_retention'
  | 'province' | 'city' | 'payment' | 'discount' | 'returned'

// Group-by options of Kualitas Customer (spec "Lead UI" > 3, amended R2-A6/A7). `expr` reads one
// customer_cltv row and never yields NULL: a missing value is its own named group, so the groups
// always add up to every customer of the brand.
export const QUALITY_DIMENSIONS: Record<QualityDimension, { label: string, expr: string, sortKey?: string }> = {
  lead: { label: 'Sumber lead pertama', expr: `COALESCE(NULLIF(TRIM(first_lead_source), ''), '(tanpa lead)')` },
  product: { label: 'Produk utama order pertama', expr: `COALESCE(first_product, '(tanpa produk berharga)')` },
  value_band: {
    label: 'Nilai order pertama',
    expr: `CASE WHEN first_order_value < 100000 THEN '< Rp100rb'
      WHEN first_order_value < 200000 THEN 'Rp100–199rb'
      WHEN first_order_value < 300000 THEN 'Rp200–299rb'
      WHEN first_order_value < 500000 THEN 'Rp300–499rb'
      ELSE '≥ Rp500rb' END`,
    sortKey: `CASE WHEN first_order_value < 100000 THEN 1 WHEN first_order_value < 200000 THEN 2
      WHEN first_order_value < 300000 THEN 3 WHEN first_order_value < 500000 THEN 4 ELSE 5 END`,
  },
  cs_new: { label: 'CS New (order pertama)', expr: `COALESCE(cs_new_name, '(tanpa CS New)')` },
  cs_retention: { label: 'CS Retensi (terakhir)', expr: `COALESCE(cs_retention_name, '(tanpa CS Retensi)')` },
  province: { label: 'Provinsi', expr: `COALESCE(first_province, '(tanpa provinsi)')` },
  city: { label: 'Kota/Kabupaten', expr: `COALESCE(first_city, '(tanpa kota)')` },
  payment: { label: 'Cara bayar order pertama', expr: `COALESCE(first_payment, 'Lainnya')` },
  discount: {
    label: 'Diskon order pertama',
    expr: `CASE first_order_discount WHEN 'harga' THEN 'Diskon harga' WHEN 'ongkir' THEN 'Potongan ongkir' ELSE 'Tanpa diskon' END`,
    sortKey: `CASE first_order_discount WHEN 'harga' THEN 1 WHEN 'ongkir' THEN 2 ELSE 3 END`,
  },
  returned: {
    label: 'Order pertama diretur',
    expr: `CASE WHEN first_order_returned = 1 THEN 'Order pertama diretur' ELSE 'Order pertama diterima' END`,
    sortKey: `first_order_returned`,
  },
}

// One row per group. Pre-data customers are left out (spec A3: their first order in the data is
// not their first purchase). CLTV-N averages only mature customers, with n alongside; repeat_3m is
// the share with a 2nd purchase within 3 months among customers 3 months in (spec A7).
export function qualityByGroupSql(dim: QualityDimension): string {
  const d = QUALITY_DIMENSIONS[dim]
  return `
  SELECT ${d.expr} AS grp, ${d.sortKey ? `MIN(${d.sortKey})` : 'NULL'} AS sort_key,
    COUNT(*) AS customers,
    COUNT(cltv_3m) AS n3, AVG(cltv_3m) AS cltv_3m,
    COUNT(cltv_6m) AS n6, AVG(cltv_6m) AS cltv_6m,
    COUNT(cltv_12m) AS n12, AVG(cltv_12m) AS cltv_12m,
    AVG(CASE WHEN cltv_3m IS NOT NULL THEN (CASE WHEN purchases_3m >= 2 THEN 1.0 ELSE 0.0 END) END) AS repeat_3m,
    SUM(cltv_to_date) / NULLIF(SUM(purchase_count), 0) AS aov
  FROM customer_cltv
  WHERE brand = $1 AND is_pre_data = 0
  GROUP BY grp`
}

export async function getQualityByGroup(brand: Brand, dim: QualityDimension): Promise<QualityGroupRow[]> {
  return getDB().select<QualityGroupRow[]>(qualityByGroupSql(dim), [brand])
}
