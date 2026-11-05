import { getDB } from './db'
import type { Brand } from './brandStore'
import { parseProductSummary } from './analisisProdukQueries'

// Shared across all Buying Pattern queries — a customer is "churned" once this many days have
// passed since their most recent (per-brand) valid order with no next order.
export const CHURN_THRESHOLD_DAYS = 30

// Single source of truth for bucket boundaries — used both to build the SQL-independent JS
// bucketing pass and to render consistent labels in the UI. `max: null` means open-ended.
export const GAP_BUCKETS: { key: string, min: number, max: number | null }[] = [
  { key: '0-9', min: 0, max: 9 },
  { key: '10-15', min: 10, max: 15 },
  { key: '16-30', min: 16, max: 30 },
  { key: '31-45', min: 31, max: 45 },
  { key: '46+', min: 46, max: null },
]

// Every query in this file scopes by `o.brand = $1` directly (never `customers.brand`) — this is
// what avoids the cross-brand inflation the 2026-08-20 analysis note flagged: sequencing a
// customer's purchases only over this brand's own orders means a customer who also buys the
// other brand doesn't have their sequence/churn signal polluted by orders that don't belong to
// the brand currently being viewed.
const VALID_ORDER_EXCLUSION = `
  status_order NOT IN ('cancelled','returned')
  AND status_fulfillment NOT IN ('cancelled','request_cancel','request_return')
`

// Matches the per-feature-module convention (CUSTOMERS_PAGE_SIZE, FOLLOW_UP_BULANAN_PAGE_SIZE) —
// each query module exports its own page-size constant rather than sharing one app-wide.
export const BUYING_PATTERN_PAGE_SIZE = 50

// Per-order CS resolution — matches laporanQueries.ts's/analisisProdukQueries.ts's pattern for
// attributing a specific order to a CS (own cs_retention_name first, falling back to the CS-New→
// CS-Retention mapping table for orders logged under a New-team CS who's since handed off).
// Deliberately NOT customersQueries.ts's CURRENT_CS_SUBQUERY pattern (which resolves off a
// customer's single most-recent order across all time) — every row surfaced here is already
// anchored to one specific order (the gap's later purchase, or the last order before churn), so
// resolving CS off that same order is the correct scope, not a separate "current CS" lookup.
//
// Last fallback (found investigating why some rows showed no CS at all): 51,355 of 77,009 Amura
// orders have no cs_retention_name at all and rely entirely on the cs_new_mappings lookup — but
// 21+ distinct CS-New names (e.g. "Agnes") have no active mapping row yet, a pre-existing gap in
// cs_new_mappings shared by every other CS-attribution feature in this app (Laporan, Analisis
// Produk, Monitor CS), not something specific to this query. Rather than show blank for those,
// fall back to the raw cs_new_name suffixed " (CS New)" so it's visibly a not-yet-handed-off New
// team customer rather than indistinguishable from "no CS data at all".
// Takes explicit column expressions rather than a fixed table alias — needed once queries started
// resolving CS for two different orders in the same row (purchase-N and purchase-N+1), which means
// two differently-named cs_retention_name/cs_new_name columns in the same SELECT, not one alias.
function csResolutionSql(retentionCol: string, newCol: string): string {
  return `COALESCE(
    ${retentionCol},
    (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=${newCol} AND m.is_active=1),
    CASE WHEN ${newCol} IS NOT NULL AND ${newCol} != '' THEN ${newCol} || ' (CS New)' ELSE NULL END
  )`
}

// "Team" a given order was tagged under at import time — literal cs_retention_name presence, NOT
// the resolved/mapped CS from csResolutionSql above. Deliberately the raw definition: this is what
// answers "did this order's OWN tagging cross from New to Repeat between two purchases", which is
// a different question from "who does this order attribute to for reporting" (the mapping fallback
// can resolve a real Retention name for an order that was still raw-tagged New at import time).
export type CsTeam = 'new' | 'repeat'
function csTeamOf(csRetentionName: string | null): CsTeam {
  return csRetentionName && csRetentionName !== '' ? 'repeat' : 'new'
}

export type CsTransitionFilter = 'all' | 'new_new' | 'new_repeat' | 'repeat_new' | 'repeat_repeat'
function matchesCsTransitionFilter(teamN: CsTeam, teamN1: CsTeam, filter: CsTransitionFilter): boolean {
  return filter === 'all' || filter === `${teamN}_${teamN1}`
}

export type SortDirection = 'asc' | 'desc'

export interface GapBucketCount { bucket: string, count: number }

// Whether a customer's purchase-N and purchase-N+1 products count as "the same" — comparison
// happens in JS (not SQL) since it needs parseProductSummary's "qty sku, qty sku" parsing.
// 'same_sku' ignores quantity (buying the same product again, regardless of how many); 'same_exact'
// also requires matching quantity per SKU; 'different' is the SKU-set complement of 'same_sku'
// (any SKU-set mismatch counts as different, not just a total-mismatch).
export type ProductFilter = 'all' | 'same_sku' | 'same_exact' | 'different'

function matchesProductFilter(productN: string | null, productN1: string | null, filter: ProductFilter): boolean {
  if (filter === 'all') return true
  if (!productN || !productN1) return false
  const itemsN = parseProductSummary(productN)
  const itemsN1 = parseProductSummary(productN1)
  const skuSetN = new Set(itemsN.map(i => i.sku))
  const skuSetN1 = new Set(itemsN1.map(i => i.sku))
  const sameSkuSet = skuSetN.size === skuSetN1.size && [...skuSetN].every(sku => skuSetN1.has(sku))
  if (filter === 'different') return !sameSkuSet
  if (filter === 'same_sku') return sameSkuSet
  if (!sameSkuSet) return false
  const qtyMapN1 = new Map(itemsN1.map(i => [i.sku, i.qty]))
  return itemsN.every(i => qtyMapN1.get(i.sku) === i.qty)
}

// gapNumber=1 means the gap between a customer's 1st and 2nd purchase (of this brand), 2 means
// 2nd→3rd, etc.
export async function getGapDistribution(
  brand: Brand, gapNumber: number, productFilter: ProductFilter = 'all', csTransitionFilter: CsTransitionFilter = 'all',
): Promise<GapBucketCount[]> {
  const d = getDB()
  const rows = await d.select<{
    gap_days: number, product_n: string | null, product_n1: string | null,
    cs_retention_name_n: string | null, cs_retention_name_n1: string | null,
  }[]>(
    `WITH valid_orders AS (
       SELECT customer_id, order_at, product_summary, cs_retention_name,
              ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq
       FROM orders
       WHERE customer_id IS NOT NULL AND brand = $1 AND ${VALID_ORDER_EXCLUSION}
     )
     SELECT CAST(julianday(b.order_at) - julianday(a.order_at) AS INTEGER) AS gap_days,
            a.product_summary AS product_n, b.product_summary AS product_n1,
            a.cs_retention_name AS cs_retention_name_n, b.cs_retention_name AS cs_retention_name_n1
     FROM valid_orders a
     JOIN valid_orders b ON b.customer_id = a.customer_id AND b.seq = a.seq + 1
     WHERE a.seq = $2`,
    [brand, gapNumber]
  )
  const counts = new Map(GAP_BUCKETS.map(b => [b.key, 0]))
  for (const r of rows) {
    if (!matchesProductFilter(r.product_n, r.product_n1, productFilter)) continue
    if (!matchesCsTransitionFilter(csTeamOf(r.cs_retention_name_n), csTeamOf(r.cs_retention_name_n1), csTransitionFilter)) continue
    const bucket = GAP_BUCKETS.find(b => r.gap_days >= b.min && (b.max === null || r.gap_days <= b.max))
    if (bucket) counts.set(bucket.key, (counts.get(bucket.key) ?? 0) + 1)
  }
  return GAP_BUCKETS.map(b => ({ bucket: b.key, count: counts.get(b.key)! }))
}

export interface CadenceCustomerRow {
  name: string
  phone: string | null
  csN: string | null
  csN1: string | null
  dateN: string
  productN: string | null
  totalN: number | null
  dateN1: string
  productN1: string | null
  totalN1: number | null
  gapDays: number
}

export interface CadenceCustomerResult { rows: CadenceCustomerRow[], total: number }

export type CadenceSortColumn = 'name' | 'csN' | 'csN1' | 'totalN' | 'totalN1' | 'gapDays'

// Sorting happens in JS (not SQL) for the same reason pagination does: the product-match filter
// already requires a JS pass, so by the time we'd sort, we're already working with a plain array.
function sortCadenceRows(rows: CadenceCustomerRow[], sortBy: CadenceSortColumn, sortDir: SortDirection): CadenceCustomerRow[] {
  const dir = sortDir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (sortBy === 'name') return dir * a.name.localeCompare(b.name)
    if (sortBy === 'csN') return dir * (a.csN ?? '').localeCompare(b.csN ?? '')
    if (sortBy === 'csN1') return dir * (a.csN1 ?? '').localeCompare(b.csN1 ?? '')
    if (sortBy === 'totalN') return dir * ((a.totalN ?? 0) - (b.totalN ?? 0))
    if (sortBy === 'totalN1') return dir * ((a.totalN1 ?? 0) - (b.totalN1 ?? 0))
    return dir * (a.gapDays - b.gapDays)
  })
}

// CS is shown for BOTH purchase-N and purchase-N+1 (each row is anchored to a specific pair of
// orders) — added after investigating whether a customer's first and second purchase can be
// handled by different CS teams (New vs Repeat): confirmed yes, at real scale (thousands of
// customers per brand). `csTransitionFilter` filters on the RAW team each order was tagged under
// (csTeamOf, cs_retention_name presence only — not the resolved/mapped display name), matching
// the definition used to investigate this in the first place. The product-match filter needs
// parseProductSummary's JS-side parsing (SQL can't do it), so pagination/sorting happen in JS too,
// after both filters: total = filtered.length, and the page window is sliced from the
// sorted+filtered array rather than a SQL LIMIT/OFFSET (which would paginate the wrong,
// unfiltered/unsorted set). `pageSize` is overridable so export can pass `total` to fetch every
// filtered row in one call, same as ReturnAlert.tsx's `getReturnAlerts(filters, 0, Math.max(total, 1))`.
export async function getCustomersInGapBucket(
  brand: Brand, gapNumber: number, bucketKey: string,
  productFilter: ProductFilter = 'all', csTransitionFilter: CsTransitionFilter = 'all',
  page = 0, pageSize = BUYING_PATTERN_PAGE_SIZE,
  sortBy: CadenceSortColumn = 'gapDays', sortDir: SortDirection = 'asc',
): Promise<CadenceCustomerResult> {
  const bucket = GAP_BUCKETS.find(b => b.key === bucketKey)
  if (!bucket) return { rows: [], total: 0 }
  const d = getDB()
  const rows = await d.select<{
    name: string, phone: string | null, cs_n: string | null, cs_n1: string | null,
    date_n: string, product_n: string | null, total_n: number | null,
    date_n1: string, product_n1: string | null, total_n1: number | null,
    gap_days: number,
    cs_retention_name_n: string | null, cs_retention_name_n1: string | null,
  }[]>(
    `WITH valid_orders AS (
       SELECT customer_id, order_at, product_summary, total, cs_retention_name, cs_new_name,
              ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq
       FROM orders
       WHERE customer_id IS NOT NULL AND brand = $1 AND ${VALID_ORDER_EXCLUSION}
     ),
     gaps AS (
       SELECT a.customer_id,
              a.order_at AS date_n, a.product_summary AS product_n, a.total AS total_n,
              a.cs_retention_name AS cs_retention_name_n, a.cs_new_name AS cs_new_name_n,
              b.order_at AS date_n1, b.product_summary AS product_n1, b.total AS total_n1,
              b.cs_retention_name AS cs_retention_name_n1, b.cs_new_name AS cs_new_name_n1,
              CAST(julianday(b.order_at) - julianday(a.order_at) AS INTEGER) AS gap_days
       FROM valid_orders a
       JOIN valid_orders b ON b.customer_id = a.customer_id AND b.seq = a.seq + 1
       WHERE a.seq = $2
     )
     SELECT c.customer_name AS name, c.customer_phone AS phone,
            ${csResolutionSql('g.cs_retention_name_n', 'g.cs_new_name_n')} AS cs_n,
            ${csResolutionSql('g.cs_retention_name_n1', 'g.cs_new_name_n1')} AS cs_n1,
            g.date_n, g.product_n, g.total_n, g.date_n1, g.product_n1, g.total_n1, g.gap_days,
            g.cs_retention_name_n, g.cs_retention_name_n1
     FROM gaps g
     JOIN customers c ON c.id = g.customer_id
     WHERE g.gap_days >= $3 AND g.gap_days <= COALESCE($4, g.gap_days)`,
    [brand, gapNumber, bucket.min, bucket.max]
  )
  const withTeam = rows.map(r => ({
    row: {
      name: r.name, phone: r.phone, csN: r.cs_n, csN1: r.cs_n1,
      dateN: r.date_n, productN: r.product_n, totalN: r.total_n,
      dateN1: r.date_n1, productN1: r.product_n1, totalN1: r.total_n1,
      gapDays: r.gap_days,
    },
    teamN: csTeamOf(r.cs_retention_name_n),
    teamN1: csTeamOf(r.cs_retention_name_n1),
  }))
  const filtered = withTeam
    .filter(x => productFilter === 'all' || matchesProductFilter(x.row.productN, x.row.productN1, productFilter))
    .filter(x => matchesCsTransitionFilter(x.teamN, x.teamN1, csTransitionFilter))
    .map(x => x.row)
  const sorted = sortCadenceRows(filtered, sortBy, sortDir)
  return { rows: sorted.slice(page * pageSize, page * pageSize + pageSize), total: filtered.length }
}

export interface ChurnByPurchaseRow { purchaseNumber: string, churnedCount: number }

const PURCHASE_NUMBER_ORDER = ['1', '2', '3', '4', '5+']

export async function getChurnByPurchaseNumber(brand: Brand): Promise<ChurnByPurchaseRow[]> {
  const d = getDB()
  const rows = await d.select<{ purchase_number: string, churned_count: number }[]>(
    `WITH valid_orders AS (
       SELECT customer_id, order_at,
              ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq,
              COUNT(*) OVER (PARTITION BY customer_id) AS total_seq
       FROM orders
       WHERE customer_id IS NOT NULL AND brand = $1 AND ${VALID_ORDER_EXCLUSION}
     ),
     last_orders AS (
       SELECT customer_id, order_at, total_seq FROM valid_orders WHERE seq = total_seq
     )
     SELECT
       CASE WHEN total_seq >= 5 THEN '5+' ELSE CAST(total_seq AS TEXT) END AS purchase_number,
       COUNT(*) AS churned_count
     FROM last_orders
     WHERE julianday('now') - julianday(order_at) > ${CHURN_THRESHOLD_DAYS}
     GROUP BY purchase_number`,
    [brand]
  )
  const counts = new Map(rows.map(r => [r.purchase_number, r.churned_count]))
  return PURCHASE_NUMBER_ORDER.map(p => ({ purchaseNumber: p, churnedCount: counts.get(p) ?? 0 }))
}

export interface ChurnedCustomerRow {
  name: string
  phone: string | null
  cs: string | null
  lastOrderAt: string
  lastProduct: string | null
  daysSince: number
}

export interface ChurnedCustomerResult { rows: ChurnedCustomerRow[], total: number }

export type ChurnSortColumn = 'name' | 'cs' | 'lastOrderAt' | 'daysSince'

// Fixed whitelist mapping sort column -> the exact SQL expression to ORDER BY, never built from
// unvalidated input — `sortBy` is a TS union type, but this map is what actually keeps arbitrary
// strings out of the ORDER BY clause even if that constraint were ever loosened.
const CHURN_SORT_EXPR: Record<ChurnSortColumn, string> = {
  name: 'c.customer_name',
  cs: 'cs',
  lastOrderAt: 'lo.order_at',
  daysSince: 'days_since',
}

// CS shown is whoever owns the customer's last (churned) order — same per-order resolution as
// getCustomersInGapBucket. No JS-side filtering happens here (unlike the Cadence drill-down), so
// pagination is real SQL LIMIT/OFFSET plus a separate COUNT(*) query — the same two-query idiom
// customersQueries.ts's searchCustomers and followUpBulananQueries.ts's getFollowUpBulanan use
// (not a COUNT(*) OVER() window function — matching this repo's established pattern exactly).
// `pageSize` is overridable so export can fetch every matching row in one call.
export async function getChurnedCustomersAtPurchaseNumber(
  brand: Brand, purchaseNumber: string, page = 0, pageSize = BUYING_PATTERN_PAGE_SIZE,
  sortBy: ChurnSortColumn = 'daysSince', sortDir: SortDirection = 'desc',
): Promise<ChurnedCustomerResult> {
  const d = getDB()
  const params: unknown[] = [brand]
  let totalSeqCondition: string
  if (purchaseNumber === '5+') {
    totalSeqCondition = 'lo.total_seq >= 5'
  } else {
    params.push(Number(purchaseNumber))
    totalSeqCondition = `lo.total_seq = $${params.length}`
  }
  const coreCte = `
    WITH valid_orders AS (
      SELECT customer_id, order_at, product_summary, cs_retention_name, cs_new_name,
             ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq,
             COUNT(*) OVER (PARTITION BY customer_id) AS total_seq
      FROM orders
      WHERE customer_id IS NOT NULL AND brand = $1 AND ${VALID_ORDER_EXCLUSION}
    ),
    last_orders AS (
      SELECT customer_id, order_at, product_summary, cs_retention_name, cs_new_name, total_seq
      FROM valid_orders WHERE seq = total_seq
    )
  `
  const [{ c: total }] = await d.select<{ c: number }[]>(
    `${coreCte}
     SELECT COUNT(*) AS c
     FROM last_orders lo
     WHERE julianday('now') - julianday(lo.order_at) > ${CHURN_THRESHOLD_DAYS}
       AND ${totalSeqCondition}`,
    params
  )
  const pageParams = [...params, pageSize, page * pageSize]
  const rows = await d.select<{ name: string, phone: string | null, cs: string | null, order_at: string, product_summary: string | null, days_since: number }[]>(
    `${coreCte}
     SELECT c.customer_name AS name, c.customer_phone AS phone,
            ${csResolutionSql('lo.cs_retention_name', 'lo.cs_new_name')} AS cs,
            lo.order_at, lo.product_summary,
            CAST(julianday('now') - julianday(lo.order_at) AS INTEGER) AS days_since
     FROM last_orders lo
     JOIN customers c ON c.id = lo.customer_id
     WHERE julianday('now') - julianday(lo.order_at) > ${CHURN_THRESHOLD_DAYS}
       AND ${totalSeqCondition}
     ORDER BY ${CHURN_SORT_EXPR[sortBy]} ${sortDir === 'asc' ? 'ASC' : 'DESC'}, c.id ASC
     LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
    pageParams
  )
  return {
    rows: rows.map(r => ({ name: r.name, phone: r.phone, cs: r.cs, lastOrderAt: r.order_at, lastProduct: r.product_summary, daysSince: r.days_since })),
    total,
  }
}

export interface SkuChurnRow { sku: string, count: number, churned: number, churnRate: number }

// minVolume=1000 matches the note's own "(n≥1000)" cutoff for both brands' per-SKU churn tables
// — below that volume the rate is too noisy to act on.
//
// IMPORTANT divergence from getChurnByPurchaseNumber: both functions share CHURN_THRESHOLD_DAYS
// (the 30-day window) and that must never drift between them, but the *population* each counts
// as "churned" is deliberately NOT the same. getChurnByPurchaseNumber's Churn Pattern chart
// includes seq=1 (never-repurchased) customers by design — that's its biggest bar. This function
// is a repeat-customers-only metric (total_seq >= 2): it answers "what was in a customer's last
// order before they went quiet", which only makes sense for someone who had a prior order to
// compare against. Matches the 2026-08-20 analysis note's own definition. Unifying these two
// populations would be wrong, not a cleanup.
export async function getSkuChurnRates(brand: Brand, minVolume = 1000): Promise<SkuChurnRow[]> {
  const d = getDB()
  const rows = await d.select<{ product_summary: string, days_since: number, total_seq: number }[]>(
    `WITH valid_orders AS (
       SELECT customer_id, order_at, product_summary,
              ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq,
              COUNT(*) OVER (PARTITION BY customer_id) AS total_seq
       FROM orders
       WHERE customer_id IS NOT NULL AND brand = $1 AND product_summary IS NOT NULL AND ${VALID_ORDER_EXCLUSION}
     )
     SELECT product_summary,
            CAST(julianday('now') - julianday(order_at) AS INTEGER) AS days_since,
            total_seq
     FROM valid_orders
     WHERE seq = total_seq`,
    [brand]
  )
  const bySku = new Map<string, { count: number, churned: number }>()
  for (const r of rows) {
    const churned = r.total_seq >= 2 && r.days_since > CHURN_THRESHOLD_DAYS
    for (const item of parseProductSummary(r.product_summary)) {
      const entry = bySku.get(item.sku) ?? { count: 0, churned: 0 }
      entry.count += 1
      if (churned) entry.churned += 1
      bySku.set(item.sku, entry)
    }
  }
  return Array.from(bySku.entries())
    .filter(([, v]) => v.count >= minVolume)
    .map(([sku, v]) => ({ sku, count: v.count, churned: v.churned, churnRate: Math.round((v.churned / v.count) * 1000) / 10 }))
    .sort((a, b) => b.churnRate - a.churnRate)
}

export interface BundleVsSingleRow { firstPurchaseType: 'bundle' | 'single', count: number, repeated: number, repeatRate: number }

// Reglow returns an empty array on purpose — the 2026-08-20 note found Reglow's single-product
// first-purchase group has n=1,057 (vs Amura's 23,844), too small to be a reliable comparison,
// and the page renders an explanatory note instead of misleading tiles for that brand.
export async function getBundleVsSingleRepeatRate(brand: Brand): Promise<BundleVsSingleRow[]> {
  if (brand === 'reglow') return []
  const d = getDB()
  const rows = await d.select<{ product_summary: string, total_seq: number }[]>(
    `WITH valid_orders AS (
       SELECT customer_id, product_summary,
              ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY order_at) AS seq,
              COUNT(*) OVER (PARTITION BY customer_id) AS total_seq
       FROM orders
       WHERE customer_id IS NOT NULL AND brand = $1 AND product_summary IS NOT NULL AND ${VALID_ORDER_EXCLUSION}
     )
     SELECT product_summary, total_seq FROM valid_orders WHERE seq = 1`,
    [brand]
  )
  const buckets = { bundle: { count: 0, repeated: 0 }, single: { count: 0, repeated: 0 } }
  for (const r of rows) {
    const type = parseProductSummary(r.product_summary).length >= 2 ? 'bundle' as const : 'single' as const
    buckets[type].count += 1
    if (r.total_seq >= 2) buckets[type].repeated += 1
  }
  return (['bundle', 'single'] as const).map(t => ({
    firstPurchaseType: t,
    count: buckets[t].count,
    repeated: buckets[t].repeated,
    repeatRate: buckets[t].count > 0 ? Math.round((buckets[t].repeated / buckets[t].count) * 1000) / 10 : 0,
  }))
}
