import { getDB } from './db'
import { getBlastRates, type BlastCategory } from './roasEngine'

type BrandId = 'amura' | 'reglow'

export interface KirimdevAccountStat {
  phone_number_id: string
  brand: BrandId
  cs_name: string
  phone_number: string | null
  status: string | null
  messages: number
  conversations: number
  broadcasts: number
  broadcast_recipients: number
  last_run_at: string | null
  last_error: string | null
}

export async function getKirimdevAccountStats(): Promise<KirimdevAccountStat[]> {
  return getDB().select<KirimdevAccountStat[]>(
    `SELECT a.phone_number_id, a.brand, a.cs_name, a.phone_number, a.status,
            (SELECT COUNT(*) FROM kirimdev_messages m WHERE m.phone_number_id = a.phone_number_id) AS messages,
            (SELECT COUNT(*) FROM kirimdev_conversations c WHERE c.phone_number_id = a.phone_number_id) AS conversations,
            (SELECT COUNT(*) FROM kirimdev_broadcasts b WHERE b.phone_number_id = a.phone_number_id) AS broadcasts,
            (SELECT COUNT(*) FROM kirimdev_broadcast_recipients r JOIN kirimdev_broadcasts b ON b.id = r.broadcast_id
              WHERE b.phone_number_id = a.phone_number_id) AS broadcast_recipients,
            s.last_run_at, s.last_error
     FROM kirimdev_accounts a
     LEFT JOIN kirimdev_sync_state s ON s.phone_number_id = a.phone_number_id AND s.resource = 'messages'
     ORDER BY a.brand, a.cs_name`
  )
}

// Blasts come from the kirimdev_blasts view (db.ts): broadcast recipients plus template sends found
// among chat messages. Times are stored as UTC ISO; reports run in WIB. Pending and queued sends
// have not left Kirimdev yet, so they are not blasts.
export const WIB = (alias = 'm') => `datetime(${alias}.created_at, '+7 hours')`
export const IS_BLAST = (alias = 'm') => `${alias}.status NOT IN ('pending','queued')`
export const DELIVERED_OR_BETTER = `('sent','delivered','read')`
const CAMPAIGN = 'm.campaign'

export type KirimdevStatus = 'read' | 'delivered' | 'sent' | 'failed'

export interface KirimdevFilters {
  brand: BrandId
  phoneNumberId?: string
  dateFrom?: string
  dateTo?: string
  status?: KirimdevStatus
  template?: string
}

function blastWhere(f: KirimdevFilters, params: unknown[], withStatus = true): string {
  const conds = [IS_BLAST()]
  params.push(f.brand); conds.push(`m.brand = $${params.length}`)
  if (f.phoneNumberId) { params.push(f.phoneNumberId); conds.push(`m.phone_number_id = $${params.length}`) }
  if (f.dateFrom) { params.push(f.dateFrom); conds.push(`${WIB()} >= $${params.length}`) }
  if (f.dateTo) { params.push(f.dateTo); conds.push(`date(${WIB()}) <= $${params.length}`) }
  if (f.template) { params.push(`%${f.template}%`); conds.push(`(m.template_name LIKE $${params.length} OR m.campaign LIKE $${params.length})`) }
  if (withStatus && f.status) { params.push(f.status); conds.push(`m.status = $${params.length}`) }
  return `WHERE ${conds.join(' AND ')}`
}

export interface KirimdevCsOption { phone_number_id: string, cs_name: string }

export async function getKirimdevCsOptions(brand: BrandId): Promise<KirimdevCsOption[]> {
  return getDB().select<KirimdevCsOption[]>(
    'SELECT phone_number_id, cs_name FROM kirimdev_accounts WHERE brand=$1 ORDER BY cs_name', [brand])
}

export interface KirimdevSummary { total: number, terkirim: number, gagal: number, cocok: number }

export async function getKirimdevSummary(f: KirimdevFilters): Promise<KirimdevSummary> {
  const params: unknown[] = []
  const [row] = await getDB().select<KirimdevSummary[]>(
    `SELECT COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN m.status IN ${DELIVERED_OR_BETTER} THEN 1 ELSE 0 END),0) AS terkirim,
       COALESCE(SUM(CASE WHEN m.status = 'failed' THEN 1 ELSE 0 END),0) AS gagal,
       COALESCE(SUM(CASE WHEN m.customer_id IS NOT NULL THEN 1 ELSE 0 END),0) AS cocok
     FROM kirimdev_blasts m ${blastWhere(f, params)}`,
    params
  )
  return row ?? { total: 0, terkirim: 0, gagal: 0, cocok: 0 }
}

export interface KirimdevCampaignRow {
  campaign_key: string
  source: 'broadcast' | 'template'
  campaign: string
  cs_name: string
  template_name: string | null
  category: string | null
  send_date: string
  total: number
  read: number
  delivered: number
  sent: number
  failed: number
  matched: number
}

export async function getKirimdevCampaigns(f: KirimdevFilters): Promise<KirimdevCampaignRow[]> {
  const params: unknown[] = []
  return getDB().select<KirimdevCampaignRow[]>(
    `SELECT m.campaign_key, m.source, ${CAMPAIGN} AS campaign, a.cs_name, m.template_name,
       (SELECT t.category FROM kirimdev_templates t WHERE t.phone_number_id = m.phone_number_id AND t.name = m.template_name LIMIT 1) AS category,
       MIN(date(${WIB()})) AS send_date,
       COUNT(*) AS total,
       SUM(CASE WHEN m.status = 'read' THEN 1 ELSE 0 END) AS read, SUM(CASE WHEN m.status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN m.status = 'sent' THEN 1 ELSE 0 END) AS sent, SUM(CASE WHEN m.status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN m.customer_id IS NOT NULL THEN 1 ELSE 0 END) AS matched
     FROM kirimdev_blasts m JOIN kirimdev_accounts a ON a.phone_number_id = m.phone_number_id
     ${blastWhere(f, params)}
     GROUP BY m.campaign_key, m.source, m.campaign, a.cs_name, m.template_name, m.phone_number_id
     ORDER BY MAX(m.created_at) DESC`,
    params
  )
}

export interface KirimdevReadByCsRow { cs: string, total: number, read: number, delivered: number, sent: number, failed: number }

export async function getKirimdevReadByCs(f: KirimdevFilters): Promise<KirimdevReadByCsRow[]> {
  const params: unknown[] = []
  return getDB().select<KirimdevReadByCsRow[]>(
    `SELECT a.cs_name AS cs, COUNT(*) AS total,
       SUM(CASE WHEN m.status = 'read' THEN 1 ELSE 0 END) AS read, SUM(CASE WHEN m.status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN m.status = 'sent' THEN 1 ELSE 0 END) AS sent, SUM(CASE WHEN m.status = 'failed' THEN 1 ELSE 0 END) AS failed
     FROM kirimdev_blasts m JOIN kirimdev_accounts a ON a.phone_number_id = m.phone_number_id
     ${blastWhere(f, params, false)}
     GROUP BY m.phone_number_id, a.cs_name
     ORDER BY total DESC`,
    params
  )
}

export interface KirimdevBlastRow {
  id: string
  cs: string
  campaign: string
  customer_name: string | null
  customer_phone: string | null
  status: string
  error_code: string | null
  error_message: string | null
  sent_at: string
  rfm_segment: string | null
  last_order_at: string | null
}

export async function getKirimdevBlastRows(f: KirimdevFilters): Promise<KirimdevBlastRow[]> {
  const params: unknown[] = []
  return getDB().select<KirimdevBlastRow[]>(
    `SELECT m.id, a.cs_name AS cs, ${CAMPAIGN} AS campaign, c.customer_name,
       COALESCE(m.to_number, c.customer_phone) AS customer_phone, m.status, m.error_code, m.error_message,
       ${WIB()} AS sent_at, c.rfm_segment, c.last_order_at
     FROM kirimdev_blasts m
     JOIN kirimdev_accounts a ON a.phone_number_id = m.phone_number_id
     LEFT JOIN customers c ON c.id = m.customer_id
     ${blastWhere(f, params)}
     ORDER BY m.created_at DESC`,
    params
  )
}

/** One row per recipient in the Everpro export layout, so the same scripts and sheets can read both. */
export interface KirimdevEverproRow {
  broadcast: string
  from: string
  to: string
  status: string
  reason: string
  msg: string
  created_at_wib: string
}

export async function getKirimdevEverproRows(f: KirimdevFilters): Promise<KirimdevEverproRow[]> {
  const params: unknown[] = []
  // Everpro calls "accepted by Meta, no receipt yet" success; it writes the literal NULL when there is no reason.
  // A cell must not hold a line break: FT Lead's Everpro importer reads the file line by line.
  return getDB().select<KirimdevEverproRow[]>(
    `SELECT m.campaign AS broadcast, replace(replace(replace(COALESCE(a.phone_number, ''), '+', ''), ' ', ''), '-', '') AS "from", COALESCE(m.to_number, '') AS "to",
       CASE m.status WHEN 'sent' THEN 'success' ELSE m.status END AS status,
       COALESCE(m.error_message, m.error_code, 'NULL') AS reason,
       COALESCE(replace(replace((SELECT t.content FROM kirimdev_templates t WHERE t.phone_number_id = m.phone_number_id AND t.name = m.template_name LIMIT 1),
         char(13), ''), char(10), ' '), '') AS msg,
       strftime('%d-%m-%Y %H:%M:%S', ${WIB()}) AS created_at_wib
     FROM kirimdev_blasts m JOIN kirimdev_accounts a ON a.phone_number_id = m.phone_number_id
     ${blastWhere(f, params)}
     ORDER BY m.created_at, m.campaign`,
    params
  )
}

export interface KirimdevNotClosingRow {
  customer_name: string | null
  customer_phone: string | null
  rfm_segment: string | null
  last_blast: string
  campaign: string | null
  last_closing_at: string | null
  status: 'belum_pernah_beli' | 'belum_closing_lagi'
}

export async function getKirimdevBlastedNotClosing(f: KirimdevFilters & { closingStatus?: KirimdevNotClosingRow['status'] }): Promise<KirimdevNotClosingRow[]> {
  const params: unknown[] = []
  const where = blastWhere({ ...f, status: undefined }, params)
  const having = [`(c.last_closing_at IS NULL OR c.last_closing_at < MAX(${WIB()}))`]
  if (f.closingStatus) { params.push(f.closingStatus); having.push(`status = $${params.length}`) }
  // A failed send never reached the customer, so it cannot be the blast they did not answer.
  return getDB().select<KirimdevNotClosingRow[]>(
    `SELECT c.customer_name, c.customer_phone, c.rfm_segment, MAX(${WIB()}) AS last_blast, c.last_closing_at,
       (SELECT m2.campaign FROM kirimdev_blasts m2
          WHERE m2.customer_id = c.id AND ${IS_BLAST('m2')} AND m2.status IN ${DELIVERED_OR_BETTER} AND m2.brand = m.brand
          ORDER BY m2.created_at DESC LIMIT 1) AS campaign,
       CASE WHEN c.last_closing_at IS NULL THEN 'belum_pernah_beli' ELSE 'belum_closing_lagi' END AS status
     FROM kirimdev_blasts m JOIN customers c ON c.id = m.customer_id
     ${where} AND m.status IN ${DELIVERED_OR_BETTER}
     GROUP BY c.id, m.brand
     HAVING ${having.join(' AND ')}
     ORDER BY last_blast IS NULL, last_blast DESC`,
    params
  )
}

export const CATEGORY_FROM_META: Record<string, BlastCategory> = { MARKETING: 'marketing', UTILITY: 'utility', AUTHENTICATION: 'otp' }

export interface KirimdevRoas {
  cost: number
  revenue: number
  roas: number | null
  billedBlastCount: number
  uncategorizedBlastCount: number
  attributedOrderCount: number
}

/**
 * Same attribution rule as the Everpro ROAS: an order counts when its most recent prior Kirimdev
 * blast of the same brand landed within `windowDays` and inside [from, to].
 */
export async function computeKirimdevRoas(p: { from: string, to: string, windowDays: number, brand: BrandId }): Promise<KirimdevRoas> {
  const d = getDB()
  const costRows = await d.select<{ category: string | null, cnt: number }[]>(
    `SELECT (SELECT t.category FROM kirimdev_templates t WHERE t.phone_number_id = m.phone_number_id AND t.name = m.template_name LIMIT 1) AS category,
            COUNT(*) AS cnt
     FROM kirimdev_blasts m
     WHERE ${IS_BLAST()} AND m.status IN ${DELIVERED_OR_BETTER} AND m.brand = $3
       AND ${WIB()} >= $1 AND ${WIB()} < date($2, '+1 day')
     GROUP BY category`,
    [p.from, p.to, p.brand]
  )
  const rates = await getBlastRates()
  let cost = 0, billedBlastCount = 0, uncategorizedBlastCount = 0
  for (const r of costRows) {
    const cat = r.category ? CATEGORY_FROM_META[r.category] : undefined
    if (cat) { cost += r.cnt * rates[cat]; billedBlastCount += r.cnt } else uncategorizedBlastCount += r.cnt
  }
  const [rev] = await d.select<{ revenue: number | null, order_count: number }[]>(
    `SELECT COALESCE(SUM(o.total),0) AS revenue, COUNT(*) AS order_count
     FROM orders o
     WHERE o.status_fulfillment = 'complete' AND o.brand = $4
     AND EXISTS (
       SELECT 1 FROM kirimdev_blasts m
       WHERE m.customer_id = o.customer_id AND m.brand = $4 AND ${IS_BLAST()} AND m.status IN ${DELIVERED_OR_BETTER}
         AND ${WIB()} <= o.order_at AND ${WIB()} >= date(o.order_at, '-' || $3 || ' days')
         AND ${WIB()} >= $1 AND ${WIB()} < date($2, '+1 day')
         AND m.created_at = (
           SELECT MAX(m2.created_at) FROM kirimdev_blasts m2
           WHERE m2.customer_id = o.customer_id AND m2.brand = $4 AND ${IS_BLAST('m2')} AND m2.status IN ${DELIVERED_OR_BETTER}
             AND ${WIB('m2')} <= o.order_at
         )
     )`,
    [p.from, p.to, p.windowDays, p.brand]
  )
  const revenue = rev?.revenue ?? 0
  return { cost, revenue, roas: cost > 0 ? revenue / cost : null, billedBlastCount, uncategorizedBlastCount, attributedOrderCount: rev?.order_count ?? 0 }
}

export async function getKirimdevDataRange(brand: BrandId): Promise<{ minDate: string | null, maxDate: string | null }> {
  const [row] = await getDB().select<{ minDate: string | null, maxDate: string | null }[]>(
    `SELECT MIN(date(${WIB()})) AS minDate, MAX(date(${WIB()})) AS maxDate FROM kirimdev_blasts m WHERE m.brand = $1`, [brand])
  return row ?? { minDate: null, maxDate: null }
}
