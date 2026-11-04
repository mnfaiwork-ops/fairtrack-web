import { everproWibSql } from './everproDate'
import { getDB } from './db'

export interface CustomerListRow {
  id: number
  customer_name: string | null
  customer_phone: string | null
  customer_address: string | null
  customer_district: string | null
  brand: string | null
  rfm_r: number | null
  rfm_f: number | null
  rfm_m: number | null
  rfm_segment: string | null
  total_orders: number
  total_spend: number
  last_order_at: string | null
  has_return_alert: number
  has_open_onboarding: number
  current_cs: string | null
  btyd_label: string | null
}

// A customer can only have one "current" CS at a time, even if they've been handled by
// several over time (e.g. after a leads->retention handoff) — we take whichever CS is on
// their most recent order, since that's who's actually responsible for them now. Two orders at the
// same order_at go to the later id, as SQLite picked them (184 customers on 2026-10-21 data).
const CURRENT_CS_SUBQUERY = `(SELECT COALESCE(o.cs_new_name, o.cs_retention_name, o.cs_raw)
   FROM orders o WHERE o.customer_id = c.id ORDER BY o.order_at DESC, o.id DESC LIMIT 1)`

export interface CustomerSearchFilters {
  brand?: 'amura' | 'reglow'
  rfmSegment?: string
  hasReturnAlert?: boolean
  hasOpenOnboarding?: boolean
  currentCs?: string
  sort?: 'spend' | 'peluang'
}

export const CUSTOMERS_PAGE_SIZE = 50

export interface CustomerSearchResult {
  rows: CustomerListRow[]
  total: number
}

function buildCustomerSearchWhere(query: string, filters: CustomerSearchFilters): { whereClause: string, params: unknown[] } {
  const conditions: string[] = []
  const params: unknown[] = []

  if (query.trim()) {
    const q = `%${query.trim()}%`
    params.push(q, q, q)
    conditions.push(`(c.customer_name LIKE $${params.length - 2} OR c.customer_phone LIKE $${params.length - 1} OR c.customer_address LIKE $${params.length})`)
  }
  if (filters.brand) { params.push(filters.brand); conditions.push(`c.brand = $${params.length}`) }
  if (filters.rfmSegment) { params.push(filters.rfmSegment); conditions.push(`c.rfm_segment = $${params.length}`) }
  if (filters.hasReturnAlert) conditions.push(`EXISTS (SELECT 1 FROM return_alerts WHERE customer_id=c.id AND is_handled=0)`)
  if (filters.hasOpenOnboarding) conditions.push(`EXISTS (SELECT 1 FROM onboarding WHERE customer_id=c.id AND status='belum')`)
  if (filters.currentCs) { params.push(filters.currentCs); conditions.push(`${CURRENT_CS_SUBQUERY} = $${params.length}`) }

  return { whereClause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '', params }
}

// "Peluang beli lagi" (BTYD) for the customer's own brand. Customers without a score sort last.
const BTYD_JOIN = `LEFT JOIN customer_btyd b ON b.customer_id = c.id AND b.brand = c.brand`
// c.id breaks ties so LIMIT/OFFSET pages (list and batched export) never repeat or skip a customer.
function customerOrderBy(filters: CustomerSearchFilters): string {
  return filters.sort === 'peluang' ? 'b.rank IS NULL, b.rank ASC, c.total_spend DESC, c.id ASC' : 'c.total_spend DESC, c.id ASC'
}

const CUSTOMER_LIST_SELECT = `SELECT c.id, c.customer_name, c.customer_phone, c.customer_address, c.customer_district, c.brand,
      c.rfm_r, c.rfm_f, c.rfm_m, c.rfm_segment, c.total_orders, c.total_spend, c.last_order_at,
      b.label as btyd_label,
      EXISTS (SELECT 1 FROM return_alerts WHERE customer_id=c.id AND is_handled=0) as has_return_alert,
      EXISTS (SELECT 1 FROM onboarding WHERE customer_id=c.id AND status='belum') as has_open_onboarding,
      ${CURRENT_CS_SUBQUERY} as current_cs
     FROM customers c ${BTYD_JOIN}`

export async function searchCustomers(query: string, filters: CustomerSearchFilters = {}, page = 0): Promise<CustomerSearchResult> {
  const d = getDB()
  const { whereClause, params } = buildCustomerSearchWhere(query, filters)

  const [countRow] = await d.select<{ total: number }[]>(
    `SELECT COUNT(*) as total FROM customers c ${whereClause}`,
    params
  )

  const rows = await d.select<CustomerListRow[]>(
    `${CUSTOMER_LIST_SELECT}
     ${whereClause}
     ORDER BY ${customerOrderBy(filters)}
     LIMIT ${CUSTOMERS_PAGE_SIZE} OFFSET ${page * CUSTOMERS_PAGE_SIZE}`,
    params
  )

  return { rows, total: countRow.total }
}

const EXPORT_BATCH_SIZE = 1000

// Used by "Export .xlsx" to dump every customer matching the current search/filters, not just
// the current page. Fetched in batches (rather than one unbounded query) so onProgress can report
// a real done/total percentage — large customer bases can take a while even with the indexes
// CURRENT_CS_SUBQUERY/EXISTS checks rely on.
export async function searchCustomersAll(
  query: string, filters: CustomerSearchFilters = {}, onProgress?: (done: number, total: number) => void
): Promise<CustomerListRow[]> {
  const d = getDB()
  const { whereClause, params } = buildCustomerSearchWhere(query, filters)

  const [countRow] = await d.select<{ total: number }[]>(
    `SELECT COUNT(*) as total FROM customers c ${whereClause}`,
    params
  )
  const total = countRow.total
  onProgress?.(0, total)

  const allRows: CustomerListRow[] = []
  for (let offset = 0; offset < total; offset += EXPORT_BATCH_SIZE) {
    const batch = await d.select<CustomerListRow[]>(
      `${CUSTOMER_LIST_SELECT}
       ${whereClause}
       ORDER BY ${customerOrderBy(filters)}
       LIMIT ${EXPORT_BATCH_SIZE} OFFSET ${offset}`,
      params
    )
    allRows.push(...batch)
    onProgress?.(allRows.length, total)
  }
  return allRows
}

// Distinct current_cs values across all customers, for the Pelanggan CS filter dropdown.
// Uses the same CURRENT_CS_SUBQUERY resolution as the list/export so the options always
// match what's actually filterable (cs_new_name/cs_retention_name/cs_raw fallback chain).
export async function getCurrentCsOptions(): Promise<string[]> {
  const d = getDB()
  const rows = await d.select<{ name: string | null }[]>(
    `SELECT DISTINCT ${CURRENT_CS_SUBQUERY} as name FROM customers c`
  )
  return rows.map(r => r.name).filter((n): n is string => !!n).sort()
}

export interface ContactHistoryItem {
  date: string
  channel: string | null
  broadcast_name: string | null
  stage: string
  note: string | null
}

export interface OrderHistoryItem {
  order_id: string | null
  order_at: string | null
  product_summary: string | null
  total: number | null
  status_order: string | null
  status_fulfillment: string | null
}

export interface CustomerDetail {
  customer: CustomerListRow & { customer_address: string | null, first_order_at: string | null, last_followup_at: string | null, last_closing_at: string | null, btyd_label: string | null, btyd_p_alive: number | null }
  contactHistory: ContactHistoryItem[]
  onboarding: { stage: number, status: string, scheduled_date: string, channel: string | null }[]
  followUps: { stage: number, status: string, scheduled_date: string, channel: string | null, last_organic_contact: string | null }[]
  orders: OrderHistoryItem[]
  returnAlerts: { id: number, category: string, reason_return: string | null, is_handled: number }[]
}

// Riwayat kontak diurutkan sebagai teks, jadi tanggalnya harus satu format dengan sumber lain.
const everproSortable = `COALESCE(${everproWibSql('created_at_wib')}, created_at_wib)`

export async function getCustomerDetail(id: number): Promise<CustomerDetail | null> {
  const d = getDB()
  const [customer] = await d.select<CustomerDetail['customer'][]>(
    `SELECT c.id, c.customer_name, c.customer_phone, c.customer_address, c.customer_district, c.brand,
      c.rfm_r, c.rfm_f, c.rfm_m, c.rfm_segment, c.total_orders, c.total_spend, c.first_order_at, c.last_order_at,
      c.last_followup_at, c.last_closing_at,
      (SELECT label FROM customer_btyd WHERE customer_id = c.id AND brand = c.brand) as btyd_label,
      (SELECT p_alive FROM customer_btyd WHERE customer_id = c.id AND brand = c.brand) as btyd_p_alive,
      0 as has_return_alert, 0 as has_open_onboarding,
      ${CURRENT_CS_SUBQUERY} as current_cs
     FROM customers c WHERE c.id=$1`,
    [id]
  )
  if (!customer) return null

  const onboarding = await d.select<CustomerDetail['onboarding']>(
    `SELECT stage, status, scheduled_date, channel FROM onboarding WHERE customer_id=$1 ORDER BY stage, scheduled_date, id`, [id]
  )
  const followUps = await d.select<CustomerDetail['followUps']>(
    `SELECT stage, status, scheduled_date, channel, last_organic_contact FROM follow_ups WHERE customer_id=$1 ORDER BY stage, scheduled_date, id`, [id]
  )
  const orders = await d.select<OrderHistoryItem[]>(
    `SELECT order_id, order_at, product_summary, total, status_order, status_fulfillment
     FROM orders WHERE customer_id=$1 ORDER BY order_at DESC`, [id]
  )
  const returnAlerts = await d.select<CustomerDetail['returnAlerts']>(
    `SELECT id, category, reason_return, is_handled FROM return_alerts WHERE customer_id=$1 AND is_handled=0 ORDER BY detected_at DESC`, [id]
  )

  const contactHistory: ContactHistoryItem[] = []
  for (const o of onboarding) {
    if (o.status === 'sudah') contactHistory.push({ date: o.scheduled_date, channel: o.channel, broadcast_name: null, stage: `Onboarding Day ${o.stage}`, note: null })
  }
  for (const f of followUps) {
    if (f.status === 'sudah') contactHistory.push({ date: f.scheduled_date, channel: f.channel, broadcast_name: null, stage: `Follow Up Day ${f.stage}`, note: null })
  }
  const blasts = await d.select<{ created_at_wib: string, broadcast_name: string }[]>(
    `SELECT ${everproSortable} AS created_at_wib, broadcast_name FROM everpro_blasts WHERE customer_id=$1 AND blast_status IN ('success','delivered','read')`, [id]
  )
  for (const b of blasts) {
    contactHistory.push({ date: b.created_at_wib, channel: 'everpro', broadcast_name: b.broadcast_name, stage: 'Everpro Blast', note: null })
  }
  // Kirimdev rows stay labelled as Kirimdev: blasts per message, chats rolled up to one line per CS per day.
  // Kirimdev logs a blank text a second before each image message (blast or chat); it carries nothing, so it is left out.
  // Grouped on a.phone_number_id (the accounts primary key, equal to m's by the join) so Postgres accepts the bare a.cs_name.
  const kdBlasts = await d.select<{ sent_at: string, campaign: string }[]>(
    `SELECT datetime(m.created_at, '+7 hours') AS sent_at, m.campaign
     FROM kirimdev_blasts m
     WHERE m.customer_id=$1 AND m.status IN ('sent','delivered','read')`, [id]
  )
  for (const b of kdBlasts) {
    contactHistory.push({ date: b.sent_at, channel: 'kirimdev', broadcast_name: b.campaign, stage: `Kirimdev Blast: ${b.campaign}`, note: null })
  }
  const kdChats = await d.select<{ last_at: string, cs_name: string, n: number }[]>(
    `SELECT MAX(datetime(m.created_at, '+7 hours')) AS last_at, a.cs_name, COUNT(*) AS n
     FROM kirimdev_messages m JOIN kirimdev_accounts a ON a.phone_number_id = m.phone_number_id
     WHERE m.customer_id=$1 AND m.template_name IS NULL
       AND NOT (m.type='text' AND trim(COALESCE(m.content,''), ' '||char(9)||char(10)||char(13))='')
     GROUP BY a.phone_number_id, date(m.created_at, '+7 hours')`, [id]
  )
  for (const c of kdChats) {
    contactHistory.push({ date: c.last_at, channel: 'kirimdev', broadcast_name: null, stage: `Kirimdev Chat dengan ${c.cs_name}: ${c.n} pesan`, note: null })
  }
  const trackerEntries = await d.select<{ created_at: string, channel: string, status: string, note: string | null }[]>(
    `SELECT created_at, channel, status, note FROM daily_tracker WHERE customer_id=$1`, [id]
  )
  for (const t of trackerEntries) {
    contactHistory.push({ date: t.created_at, channel: t.channel, broadcast_name: null, stage: `Tracker: ${t.status}`, note: t.note })
  }
  contactHistory.sort((a, b) => b.date.localeCompare(a.date))

  return { customer, contactHistory, onboarding, followUps, orders, returnAlerts }
}
