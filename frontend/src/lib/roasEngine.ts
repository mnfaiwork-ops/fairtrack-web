import { getDB } from './db'

// everpro_blasts.created_at_wib is stored as 'DD-MM-YYYY HH:MM:SS' (not ISO), so it must be
// reformatted before any date comparison or MAX() — otherwise both sort and comparisons are wrong.
const WIB_NORM = (alias = 'eb') => `datetime(substr(${alias}.created_at_wib,7,4)||'-'||substr(${alias}.created_at_wib,4,2)||'-'||substr(${alias}.created_at_wib,1,2)||' '||substr(${alias}.created_at_wib,12))`

const BILLABLE_STATUSES = `('success','delivered','read')`

export type BlastCategory = 'marketing' | 'utility' | 'otp'

export interface BroadcastCategoryRow {
  broadcast_name: string
  category: BlastCategory | null
  message_count: number
  last_sent_at: string | null
}

export async function getBroadcastCategories(): Promise<BroadcastCategoryRow[]> {
  const d = getDB()
  return d.select<BroadcastCategoryRow[]>(
    `SELECT eb.broadcast_name, bc.category, COUNT(*) as message_count, MAX(${WIB_NORM('eb')}) as last_sent_at
     FROM everpro_blasts eb
     LEFT JOIN everpro_broadcast_categories bc ON bc.broadcast_name = eb.broadcast_name
     GROUP BY eb.broadcast_name
     ORDER BY last_sent_at DESC`
  )
}

export async function setBroadcastCategory(broadcastName: string, category: BlastCategory | null): Promise<void> {
  const d = getDB()
  if (category === null) {
    await d.execute(`DELETE FROM everpro_broadcast_categories WHERE broadcast_name=$1`, [broadcastName])
    return
  }
  await d.execute(
    `INSERT INTO everpro_broadcast_categories (broadcast_name, category, updated_at) VALUES ($1,$2,datetime('now','localtime'))
     ON CONFLICT(broadcast_name) DO UPDATE SET category=excluded.category, updated_at=excluded.updated_at`,
    [broadcastName, category]
  )
}

export interface BlastRates {
  marketing: number
  utility: number
  otp: number
}

export async function getBlastRates(): Promise<BlastRates> {
  const d = getDB()
  const rows = await d.select<{ key: string, value: string }[]>(
    `SELECT key, value FROM app_config WHERE key IN ('blast_rate_marketing','blast_rate_utility','blast_rate_otp')`
  )
  const map = Object.fromEntries(rows.map(r => [r.key, Number(r.value)]))
  return {
    marketing: map.blast_rate_marketing ?? 650,
    utility: map.blast_rate_utility ?? 350,
    otp: map.blast_rate_otp ?? 438,
  }
}

export async function setBlastRates(rates: BlastRates): Promise<void> {
  const d = getDB()
  await d.execute(`INSERT OR REPLACE INTO app_config (key,value) VALUES ('blast_rate_marketing',$1)`, [String(rates.marketing)])
  await d.execute(`INSERT OR REPLACE INTO app_config (key,value) VALUES ('blast_rate_utility',$1)`, [String(rates.utility)])
  await d.execute(`INSERT OR REPLACE INTO app_config (key,value) VALUES ('blast_rate_otp',$1)`, [String(rates.otp)])
}

export interface RoasSummary {
  cost: number
  revenue: number
  roas: number | null
  billedBlastCount: number
  uncategorizedBlastCount: number
  attributedOrderCount: number
}

// Cost: sum(rate[category]) over billable blasts sent in [from,to]. Category resolves as
// manual tag first (everpro_broadcast_categories, set in Pengaturan), then an automatic rule:
// any broadcast NOT named "Survey..." is marketing spend by default — only broadcasts starting
// with "Survey" fall outside that default and need a manual tag (e.g. utility/otp) to be billed.
// This closes the "hundreds of untagged messages" backlog for ordinary marketing blasts while
// still letting a manual tag override the default for any specific broadcast.
const EFFECTIVE_CATEGORY = `COALESCE(bc.category, CASE WHEN eb.broadcast_name NOT LIKE 'Survey%' THEN 'marketing' ELSE NULL END)`
//
// Revenue: for each completed order, find its single most-recent qualifying blast to that
// customer (any time before the order) — if that blast landed within `windowDays` of the order
// AND falls inside [from,to], the order's revenue counts. Using "most recent prior blast" (not
// "any blast in range") avoids double-counting one order's revenue across several close blasts.
export async function computeRoas(params: { from: string, to: string, windowDays: number, brand: 'amura' | 'reglow' | null }): Promise<RoasSummary> {
  const d = getDB()
  const { from, to, windowDays, brand } = params

  const costBrandJoin = brand ? `JOIN customers c ON c.id=eb.customer_id AND c.brand=$3` : ''
  const costParams: unknown[] = brand ? [from, to, brand] : [from, to]
  // Wrapped in a subquery so the outer `category` is the subquery's output column, not
  // `everpro_broadcast_categories.category` — SQLite resolves a bare HAVING identifier against
  // a same-named joined table column before the SELECT-list alias, so an inline (non-subquery)
  // `GROUP BY category HAVING category IS NOT NULL` silently bound to `bc.category` instead of
  // the COALESCE alias. Since nobody had ever manually tagged a broadcast, `bc.category` was
  // NULL for every row, so HAVING discarded every group and cost always computed as Rp 0.
  const costRows = await d.select<{ category: BlastCategory, cnt: number }[]>(
    `SELECT category, COUNT(*) as cnt FROM (
       SELECT ${EFFECTIVE_CATEGORY} as category
       FROM everpro_blasts eb
       LEFT JOIN everpro_broadcast_categories bc ON bc.broadcast_name=eb.broadcast_name
       ${costBrandJoin}
       WHERE eb.blast_status IN ${BILLABLE_STATUSES} AND ${WIB_NORM('eb')} >= $1 AND ${WIB_NORM('eb')} < date($2, '+1 day')
     )
     GROUP BY category HAVING category IS NOT NULL`,
    costParams
  )
  const rates = await getBlastRates()
  const cost = costRows.reduce((sum, r) => sum + r.cnt * rates[r.category], 0)
  const billedBlastCount = costRows.reduce((sum, r) => sum + r.cnt, 0)

  // With the auto-marketing rule, this now only ever counts Survey-prefixed broadcasts that
  // haven't been manually tagged — genuinely excluded-by-default, not "forgotten," but still
  // surfaced so a lead can override one that shouldn't be excluded.
  const [{ c: uncategorizedBlastCount }] = await d.select<{ c: number }[]>(
    `SELECT COUNT(*) as c FROM everpro_blasts eb
     LEFT JOIN everpro_broadcast_categories bc ON bc.broadcast_name=eb.broadcast_name
     ${costBrandJoin}
     WHERE eb.blast_status IN ${BILLABLE_STATUSES} AND ${WIB_NORM('eb')} >= $1 AND ${WIB_NORM('eb')} < date($2, '+1 day') AND ${EFFECTIVE_CATEGORY} IS NULL`,
    costParams
  )

  const revBrandWhere = brand ? `AND o.brand=$4` : ''
  const revParams: unknown[] = brand ? [from, to, windowDays, brand] : [from, to, windowDays]
  const [{ revenue, order_count: attributedOrderCount }] = await d.select<{ revenue: number | null, order_count: number }[]>(
    `SELECT COALESCE(SUM(o.total),0) as revenue, COUNT(*) as order_count
     FROM orders o
     WHERE o.status_fulfillment='complete' ${revBrandWhere}
     AND EXISTS (
       SELECT 1 FROM everpro_blasts eb
       WHERE eb.customer_id=o.customer_id
         AND eb.blast_status IN ${BILLABLE_STATUSES}
         AND ${WIB_NORM('eb')} <= o.order_at
         AND ${WIB_NORM('eb')} >= date(o.order_at, '-' || $3 || ' days')
         AND ${WIB_NORM('eb')} >= $1 AND ${WIB_NORM('eb')} < date($2, '+1 day')
         AND ${WIB_NORM('eb')} = (
           SELECT MAX(${WIB_NORM('eb2')}) FROM everpro_blasts eb2
           WHERE eb2.customer_id=o.customer_id AND eb2.blast_status IN ${BILLABLE_STATUSES}
             AND ${WIB_NORM('eb2')} <= o.order_at
         )
     )`,
    revParams
  )

  return {
    cost,
    revenue: revenue ?? 0,
    roas: cost > 0 ? (revenue ?? 0) / cost : null,
    billedBlastCount,
    uncategorizedBlastCount,
    attributedOrderCount,
  }
}

export interface EverproDataRange {
  minDate: string | null
  maxDate: string | null
}

// The Everpro CSV is a one-off export, imported separately from (and less often than) warehouse
// orders — a ROAS period that outruns this range is comparing a full period of revenue against
// only part of a period's blast cost, which reads as a wildly inflated ROAS rather than what it
// actually is: incomplete blast data. Surfaced next to Biaya Blast so that's visible, not silent.
export async function getEverproDataRange(brand: 'amura' | 'reglow' | null): Promise<EverproDataRange> {
  const d = getDB()
  const brandJoin = brand ? `JOIN customers c ON c.id=eb.customer_id AND c.brand=$1` : ''
  const [row] = await d.select<{ minDate: string | null, maxDate: string | null }[]>(
    `SELECT MIN(date(${WIB_NORM('eb')})) as minDate, MAX(date(${WIB_NORM('eb')})) as maxDate
     FROM everpro_blasts eb ${brandJoin}`,
    brand ? [brand] : []
  )
  return row ?? { minDate: null, maxDate: null }
}

// Everpro's per-message marketing price (Rp610 + PPN 11%), used only to turn a budget into a message
// count in Blast List Builder. ROAS keeps blast_rate_marketing; moving Everpro ROAS is a separate change.
export async function getEverproMarketingRate(): Promise<number> {
  const rows = await getDB().select<{ value: string }[]>(
    `SELECT value FROM app_config WHERE key = 'blast_rate_marketing_everpro'`
  )
  return rows.length > 0 ? Number(rows[0].value) : 677.1
}

export async function setEverproMarketingRate(rate: number): Promise<void> {
  await getDB().execute(
    `INSERT OR REPLACE INTO app_config (key, value) VALUES ('blast_rate_marketing_everpro', $1)`, [String(rate)]
  )
}
