import { getDB } from './db'
import { VALID_ORDER_SCOPE } from './orderScopeSql'
import { provinceSql, citySql } from './districtSql'

/**
 * Geographic breakdown of orders, read straight out of `orders.customer_district`.
 *
 * That column is not free text: the warehouse export writes it as a three-part comma list,
 * "Province,City/Regency,Subdistrict" — e.g. "Jawa Barat,Kota Depok,Beji". 116,927 of 116,939 rows
 * measured 2026-09-07 carry exactly three parts and none is empty, so province and city come out
 * of a split, not out of parsing `customer_address` (which really is free text, complete with
 * courier notes and typo'd province names).
 *
 * Deliberately no new columns and no migration. Splitting on the fly costs a full scan of orders,
 * which measures well under a second at ~117k rows, and it cannot drift out of sync with the
 * imports the way a denormalized province column would. If the scan ever becomes the bottleneck,
 * the fix is an indexed generated column — not a different query shape.
 */

export type GeoMetric = 'orders' | 'gmv' | 'qty'

export interface GeoRow {
  /** Province name, or "Province — City" depending on which query produced the row. */
  name: string
  /** Parent province. Same as `name` for province rows. */
  province: string
  orders: number
  gmv: number
  qty: number
}

export interface GeoFilters {
  brand: string | null
  dateFrom: string | null
  dateTo: string | null
}

// Province and city cut from customer_district: shared with CLTV (Kualitas Customer) through
// districtSql.ts, so both pages name a customer's area the same way.
const PROVINCE_SQL = provinceSql('o.customer_district')
const CITY_SQL = citySql('o.customer_district')

/**
 * Rows worth counting: a valid order (see orderScopeSql.ts — cancelled and returned are not
 * revenue) that actually carries a district.
 *
 * No CS filter, by design. "Which province buys the most" is a question about customers, not about
 * whose book an order sits in, so the retention scope that governs revenue attribution elsewhere
 * would only throw away the New team's orders for no reason.
 */
function buildWhere(filters: GeoFilters): { sql: string, params: unknown[] } {
  const clauses = [
    VALID_ORDER_SCOPE('o'),
    `o.customer_district IS NOT NULL`,
    `trim(o.customer_district) <> ''`,
  ]
  const params: unknown[] = []
  if (filters.brand) {
    params.push(filters.brand)
    clauses.push(`o.brand = $${params.length}`)
  }
  if (filters.dateFrom) {
    params.push(filters.dateFrom)
    clauses.push(`date(o.order_at) >= date($${params.length})`)
  }
  if (filters.dateTo) {
    params.push(filters.dateTo)
    clauses.push(`date(o.order_at) <= date($${params.length})`)
  }
  return { sql: clauses.join(' AND '), params }
}

const METRICS_SQL = `
  COUNT(*) as orders,
  COALESCE(SUM(o.total), 0) as gmv,
  COALESCE(SUM(o.qty), 0) as qty`

export async function getProvinceBreakdown(filters: GeoFilters): Promise<GeoRow[]> {
  const { sql, params } = buildWhere(filters)
  const rows = await getDB().select<{ name: string, orders: number, gmv: number, qty: number }[]>(
    `SELECT ${PROVINCE_SQL} as name, ${METRICS_SQL}
     FROM orders o
     WHERE ${sql}
     GROUP BY name
     HAVING name <> ''
     ORDER BY orders DESC`,
    params
  )
  return rows.map(r => ({ ...r, province: r.name }))
}

/**
 * Folds prefix-less city names into their canonical row, but only where that is unambiguous.
 *
 * A small share of rows name the regency without its administrative prefix — "Manokwari" rather
 * than "Kabupaten Manokwari", 114 distinct names over 272 orders measured 2026-09-07. Left alone
 * each one ranks as a separate city and splits a real market in two.
 *
 * The merge only fires when exactly one canonical row exists in the same province. "Bogor" is the
 * case that makes this rule necessary: both Kota Bogor and Kabupaten Bogor exist, they are
 * different markets, and nothing in the record says which one the address meant — so it stays its
 * own row rather than being guessed into one of them. Same for a bare name with no canonical
 * counterpart at all.
 *
 * Runs in TypeScript rather than SQL because it is a second pass over the grouped result (~640
 * rows), not over the 117k orders: expressing "is there exactly one sibling" inside the aggregate
 * would cost a self-join over the whole table to fix 0.3% of it.
 */
function mergeBareCityNames(rows: GeoRow[]): GeoRow[] {
  const canonical = new Map<string, GeoRow[]>()
  for (const row of rows) {
    const match = /^(Kota|Kabupaten)\s+(.+)$/i.exec(row.name)
    if (!match) continue
    const key = `${row.province.toLowerCase()}|${match[2].trim().toLowerCase()}`
    const bucket = canonical.get(key)
    if (bucket) bucket.push(row)
    else canonical.set(key, [row])
  }

  const merged: GeoRow[] = []
  for (const row of rows) {
    if (/^(Kota|Kabupaten)\s+/i.test(row.name)) {
      merged.push(row)
      continue
    }
    const targets = canonical.get(`${row.province.toLowerCase()}|${row.name.trim().toLowerCase()}`)
    if (targets?.length === 1) {
      const target = targets[0]
      target.orders += row.orders
      target.gmv += row.gmv
      target.qty += row.qty
    } else {
      merged.push(row)
    }
  }
  return merged.sort((a, b) => b.orders - a.orders)
}

/**
 * Every city nationally, or every city within one province when `province` is given.
 *
 * `name` carries the bare city so the table reads cleanly; `province` rides along as its own
 * column so the national listing can show which province a city belongs to (there are two
 * Kabupaten Bogor-adjacent names and several repeated regency names across islands).
 */
export async function getCityBreakdown(filters: GeoFilters, province?: string | null): Promise<GeoRow[]> {
  const { sql, params } = buildWhere(filters)
  const clauses = [sql]
  if (province) {
    params.push(province)
    clauses.push(`${PROVINCE_SQL} = $${params.length}`)
  }
  const rows = await getDB().select<{ name: string, province: string, orders: number, gmv: number, qty: number }[]>(
    `SELECT ${CITY_SQL} as name, ${PROVINCE_SQL} as province, ${METRICS_SQL}
     FROM orders o
     WHERE ${clauses.join(' AND ')}
     GROUP BY name, province
     HAVING name <> ''
     ORDER BY orders DESC`,
    params
  )
  return mergeBareCityNames(rows)
}

export interface GeoTotals {
  orders: number
  gmv: number
  qty: number
  /** Valid orders in scope whose customer_district is missing or blank — excluded from every row above. */
  withoutLocation: number
}

export async function getGeoTotals(filters: GeoFilters): Promise<GeoTotals> {
  const { sql, params } = buildWhere(filters)
  const [totals] = await getDB().select<{ orders: number, gmv: number, qty: number }[]>(
    `SELECT ${METRICS_SQL} FROM orders o WHERE ${sql}`,
    params
  )

  // Same filters minus the district requirement, so the two counts are comparable and the page can
  // state plainly how many orders it could not place on the map.
  const scoped: string[] = [VALID_ORDER_SCOPE('o')]
  const scopedParams: unknown[] = []
  if (filters.brand) {
    scopedParams.push(filters.brand)
    scoped.push(`o.brand = $${scopedParams.length}`)
  }
  if (filters.dateFrom) {
    scopedParams.push(filters.dateFrom)
    scoped.push(`date(o.order_at) >= date($${scopedParams.length})`)
  }
  if (filters.dateTo) {
    scopedParams.push(filters.dateTo)
    scoped.push(`date(o.order_at) <= date($${scopedParams.length})`)
  }
  const [all] = await getDB().select<{ orders: number }[]>(
    `SELECT COUNT(*) as orders FROM orders o WHERE ${scoped.join(' AND ')}`,
    scopedParams
  )

  return {
    orders: totals?.orders ?? 0,
    gmv: totals?.gmv ?? 0,
    qty: totals?.qty ?? 0,
    withoutLocation: (all?.orders ?? 0) - (totals?.orders ?? 0),
  }
}

export function metricValue(row: GeoRow, metric: GeoMetric): number {
  if (metric === 'gmv') return row.gmv
  if (metric === 'qty') return row.qty
  return row.orders
}

export const METRIC_LABEL: Record<GeoMetric, string> = {
  orders: 'Jumlah Order',
  gmv: 'GMV',
  qty: 'Kuantiti',
}

/**
 * Quantile break points for the choropleth, as upper bounds of each class.
 *
 * Equal-interval bins are unusable on this data. Order volume by province spans Jawa Barat's
 * 23,195 down to Bengkulu's 457 — a 50x range with a very long tail — so five equal slices put 33
 * of 34 provinces in the lightest class and paint the country blank except Java. Quantile classing
 * puts an equal *number of provinces* in each class instead, which is what makes the ranking
 * visible; the legend prints the real value range of every class so the uneven widths stay honest.
 *
 * Provinces with no orders at all are excluded from the classing and drawn in the "no data" fill —
 * a zero is not the bottom of the scale, it is the absence of one.
 */
export function quantileBreaks(values: number[], classes = 5): number[] {
  const sorted = values.filter(v => v > 0).sort((a, b) => a - b)
  if (sorted.length === 0) return []
  const breaks: number[] = []
  for (let i = 1; i <= classes; i++) {
    const idx = Math.ceil((sorted.length * i) / classes) - 1
    breaks.push(sorted[Math.min(idx, sorted.length - 1)])
  }
  // Ties can collapse two classes onto the same bound; a strictly increasing list keeps the legend
  // from showing an empty band.
  return breaks.filter((b, i) => i === 0 || b > breaks[i - 1])
}

/** Index of the class `value` falls in, or -1 when there is nothing to colour. */
export function classOf(value: number, breaks: number[]): number {
  if (value <= 0 || breaks.length === 0) return -1
  for (let i = 0; i < breaks.length; i++) {
    if (value <= breaks[i]) return i
  }
  return breaks.length - 1
}
