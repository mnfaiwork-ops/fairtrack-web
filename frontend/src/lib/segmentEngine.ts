import { everproWibSql } from './everproDate'
import { getActiveBrand } from './brandStore'
import { VALID_ORDER_SCOPE } from './orderScopeSql'
import { UPSIDE_LISTS, isUpsideKind } from './cltvUpside'

export type FieldType =
  | 'brand_bought' | 'brand_not_bought' | 'product_bought' | 'sku_bought' | 'sku_not_bought'
  | 'period_last_order' | 'min_orders' | 'min_spend'
  | 'rfm_segment' | 'rfm_r' | 'rfm_f' | 'rfm_m'
  | 'kota' | 'provinsi'
  | 'has_onboarding' | 'has_return_alert' | 'blasted_everpro'
  | 'last_followup_days' | 'last_closing_days'
  | 'blasted_not_closing' | 'contacted_not_closing'
  | 'blasted_no_order_window'
  | 'closing_status'
  | 'cs_retention_name' | 'cs_new_name'
  | 'product_bought_period'
  | 'dead_customer_status' | 'dead_customer_category'
  | 'aov' | 'customer_age_days' | 'orders_in_period' | 'spend_in_period'
  | 'not_blasted_days' | 'return_count' | 'payment_method'
  | 'brand_count' | 'sku_count' | 'kecamatan'
  | 'everpro_read_status'
  | 'kirimdev_read_status' | 'blasted_kirimdev' | 'not_blasted_kirimdev_days' | 'blasted_kirimdev_not_closing'
  | 'blasted_kirimdev_no_order_window'
  | 'btyd_label' | 'btyd_p_alive' | 'btyd_percentile'
  | 'last_followup_channel' | 'everpro_last_status' | 'not_closed_after_contact'
  | 'cltv_status' | 'cltv_12m' | 'cltv_to_date' | 'cltv_below_peer_pct' | 'cltv_upside'
  | 'last_order_products' | 'broadcast_internal'

export type OperatorType =
  | 'dalam_x_hari' | 'lebih_dari_x_hari' | 'antara'
  | 'gte' | 'lte' | 'between' | 'in' | 'eq'
  | 'lebih_dari' | 'kurang_dari' | 'belum_pernah'
  | 'contains' | 'starts_with'
  | 'terakhir'

export interface SegmentCondition {
  id: string
  field: FieldType
  operator: OperatorType
  value: any
  /**
   * Negates this one row ("BUKAN ..."). Absent on every segment saved before the toggle existed,
   * which reads as false — an old saved segment compiles to exactly the SQL it always did.
   */
  not?: boolean
  /**
   * How this row joins the row BEFORE it. Ignored on the first row. Absent on every segment saved
   * before per-row joiners existed — those fall back to the segment-wide `logic`, so an old saved
   * segment compiles to exactly the SQL it always did.
   */
  joiner?: 'AND' | 'OR'
}

/** Everpro's per-message delivery states, as they arrive in the export's `status` column. */
export type EverproReadStatus = 'read' | 'delivered' | 'success' | 'failed'

interface CompiledFragment {
  sql: string
  params: unknown[]
}

const DAYS_AGO = (placeholder: string) => `date('now', '-' || ${placeholder} || ' days')`

/**
 * Compiles a numeric condition against `expr` for the gte/lte/between operator trio.
 *
 * `gte` is also the fallback for every other operator, which is what keeps segments saved before
 * these fields had operators working: they were stored with operator 'eq' (the builder's default
 * for a field with no operator list) and a bare number, and "Min. Jumlah Order 3" has always
 * meant `>= 3`. Anything not lte/between therefore still compiles to `>=`.
 */
function numericCompare(expr: string, operator: OperatorType, value: any): CompiledFragment {
  if (operator === 'lte') return { sql: `${expr} <= ?`, params: [value] }
  if (operator === 'between') return { sql: `${expr} BETWEEN ? AND ?`, params: [value?.from ?? 0, value?.to ?? 0] }
  return { sql: `${expr} >= ?`, params: [value] }
}

// A date range the user may leave half-open: "sejak 01-01" with no end, or "sampai 31-03" with no
// start. An empty bound compiles away rather than comparing against '' — which in SQLite sorts
// below every real date and would silently return nothing for the "sampai" case.
/**
 * The date window shared by orders_in_period / spend_in_period, in either of its two shapes:
 * a rolling `{ mode: 'days', days }` or a fixed `{ mode: 'range', from, to }`.
 *
 * Measured on `order_at` — when the customer ordered — not `complete_date`. "3 orders in the last
 * 90 days" is a statement about buying behaviour, and complete_date moves with the courier: an
 * order placed inside the window but delivered after it would drop out of a count the user reads
 * as theirs. product_bought_period stays on complete_date deliberately; it answers a revenue
 * question, not a behaviour one.
 */
function periodWindow(value: any): CompiledFragment {
  if (value?.mode === 'range') return periodBounds('o.order_at', value?.from, value?.to)
  return { sql: `o.order_at >= ${DAYS_AGO('?')}`, params: [value?.days ?? 30] }
}

// customer_district is a 'Provinsi,Kota,Kecamatan' triplet (see PRODUCT.md), so kecamatan is the
// text after the SECOND comma. Peeled one comma at a time because SQLite has no split(); each peel
// guards its own missing comma, where INSTR returns 0 and substr(x, 1) would hand back the whole
// string — an unguarded peel would match a two-part district's kota as if it were a kecamatan.
const AFTER_FIRST_COMMA = `CASE WHEN INSTR(c.customer_district, ',') = 0 THEN '' ELSE substr(c.customer_district, INSTR(c.customer_district, ',') + 1) END`
const KECAMATAN_EXPR = `TRIM(CASE WHEN INSTR(${AFTER_FIRST_COMMA}, ',') = 0 THEN '' ELSE substr(${AFTER_FIRST_COMMA}, INSTR(${AFTER_FIRST_COMMA}, ',') + 1) END)`

function periodBounds(col: string, from: string | null | undefined, to: string | null | undefined): CompiledFragment {
  const parts: string[] = []
  const params: unknown[] = []
  if (from) { parts.push(`${col} >= ?`); params.push(from) }
  // The columns hold 'YYYY-MM-DD HH:MM:SS', so `<= '2026-07-31'` would drop every order on the 31st.
  if (to) { parts.push(`${col} < date(?, '+1 day')`); params.push(to) }
  return { sql: parts.length > 0 ? parts.join(' AND ') : '1=1', params }
}

// A product row holds one product (saved segments before 1.7.22) or a list; the customer needs to
// have bought any one of them. An empty row keeps the old meaning: any completed order.
export function productList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value]
  return list.map(v => String(v ?? '').trim()).filter(Boolean)
}

/** How a "Produk di Order Terakhir" row reads its product list. */
export type LastOrderMode = 'semua' | 'salah_satu' | 'hanya' | 'persis'

/**
 * Who last handled the customer: the CS on their latest order in their own brand, any status, so a
 * shipping order already counts. A CS New order shows the retention CS it maps to, or the CS New
 * name when it has no mapping. Orders with no CS at all are skipped.
 */
export const LAST_CS_HANDLER = `(SELECT COALESCE(NULLIF(o.cs_retention_name, ''),
    (SELECT m.cs_retention_name FROM cs_new_mappings m WHERE m.cs_new_name=o.cs_new_name AND m.is_active=1 LIMIT 1),
    NULLIF(o.cs_new_name, ''))
  FROM orders o
  WHERE o.customer_id=c.id AND o.brand=c.brand AND (NULLIF(o.cs_retention_name, '') IS NOT NULL OR NULLIF(o.cs_new_name, '') IS NOT NULL)
  ORDER BY o.order_at DESC, o.rowid DESC LIMIT 1)`

// "Order terakhir" for Periode Pembelian Terakhir and Produk di Order Terakhir: the customer's latest
// order in their own brand that is not cancelled or returned (VALID_ORDER_SCOPE). Any other status
// counts, because Lincah often leaves a delivered order on shipping for days; waiting for complete
// let 45 customers of one 45-day list through on a newer order the SKU check never looked at
// (2026-10-12). Scoped to c.brand because 3.852 customers (2026-10-12) also hold an order of the
// other brand, and "Amura order terakhir" is the question a brand workspace asks.
const LAST_ORDER_SCOPE = `o.customer_id=c.id AND o.brand=c.brand AND ${VALID_ORDER_SCOPE('o')}`
const LAST_ORDER_AT = `(SELECT MAX(o.order_at) FROM orders o WHERE ${LAST_ORDER_SCOPE})`

// The items of that order as ",<qty> <SKU>,<qty> <SKU>," so every item sits between two commas.
// rowid breaks a tie between two orders stamped with the same order_at.
const LAST_ORDER_ITEMS = `SELECT ',' || REPLACE(COALESCE(o.product_summary, ''), ', ', ',') || ',' AS s FROM orders o
  WHERE ${LAST_ORDER_SCOPE}
  ORDER BY o.order_at DESC, o.rowid DESC LIMIT 1`

/**
 * Matches the SKUs of the last order exactly, by whole item, not with product_bought's LIKE '%x%':
 * that one lets "AM-SS50" match "Free-AM-SS50", and joins every product with OR, which is how a
 * week-1 list meant for NG + DSP + SS50 bundle buyers also took every NG-only buyer (2026-10-12).
 * An item is " SKU," after its quantity, or ",SKU," when the export carried no quantity.
 * Free items count as items, so "hanya AM-NG-20" fails an order that also holds a free TAS.
 */
function lastOrderProducts(value: any): CompiledFragment {
  const list = productList(value?.products)
  const mode: LastOrderMode = value?.mode ?? 'semua'
  if (list.length === 0) return { sql: `EXISTS (${LAST_ORDER_ITEMS})`, params: [] }

  const has = (sku: string): CompiledFragment => ({ sql: '(instr(lo.s, ?) > 0 OR instr(lo.s, ?) > 0)', params: [` ${sku},`, `,${sku},`] })
  const all = (): CompiledFragment => {
    const parts = list.map(has)
    return { sql: parts.map(p => p.sql).join(' AND '), params: parts.flatMap(p => p.params) }
  }
  const any = (): CompiledFragment => {
    const parts = list.map(has)
    return { sql: `(${parts.map(p => p.sql).join(' OR ')})`, params: parts.flatMap(p => p.params) }
  }
  // "Nothing else in the order": the picked items, counted by occurrence, add up to every item in
  // it. The item count is the comma count minus the one extra comma the wrapping adds.
  const only = (): CompiledFragment => {
    const occurrences = (pattern: string): CompiledFragment => ({
      sql: '((length(lo.s) - length(replace(lo.s, ?, \'\'))) / length(?))', params: [pattern, pattern],
    })
    const parts = list.flatMap(sku => [occurrences(` ${sku},`), occurrences(`,${sku},`)])
    return {
      sql: `(${parts.map(p => p.sql).join(' + ')}) = (length(lo.s) - length(replace(lo.s, ',', '')) - 1)`,
      params: parts.flatMap(p => p.params),
    }
  }

  let cond: CompiledFragment
  if (mode === 'salah_satu') cond = any()
  else if (mode === 'hanya') { const a = any(), o = only(); cond = { sql: `${a.sql} AND ${o.sql}`, params: [...a.params, ...o.params] } }
  else if (mode === 'persis') { const a = all(), o = only(); cond = { sql: `${a.sql} AND ${o.sql}`, params: [...a.params, ...o.params] } }
  else cond = all()
  return { sql: `EXISTS (SELECT 1 FROM (${LAST_ORDER_ITEMS}) lo WHERE ${cond.sql})`, params: cond.params }
}

/** Value of a "Broadcast Internal" row: was the number on a broadcast list of this brand inside the window. */
export interface BroadcastInternalValue {
  status: 'belum' | 'sudah'
  mode: 'days' | 'range'
  days?: number
  from?: string
  to?: string
}

// Broadcast lists (broadcast_lists / broadcast_list_members) are the files the team handed to
// Everpro or Kirimdev, so they exist the day the list goes out, not when Everpro's weekly report
// arrives. Matched on the phone number, which customers already store normalized (62...), so a
// list uploaded before the customer's first import still counts once the customer appears.
// broadcast_date is a plain YYYY-MM-DD in WIB, hence the 'localtime' modifier on "now".
function broadcastInternal(value: BroadcastInternalValue | null | undefined): CompiledFragment {
  const parts = ['m.phone = c.customer_phone', 'l.brand = c.brand']
  const params: unknown[] = []
  if (value?.mode === 'range') {
    if (value.from) { parts.push('l.broadcast_date >= ?'); params.push(value.from) }
    if (value.to) { parts.push('l.broadcast_date <= ?'); params.push(value.to) }
  } else {
    parts.push(`l.broadcast_date >= date('now', 'localtime', '-' || ? || ' days')`)
    params.push(value?.days ?? 14)
  }
  const exists = `EXISTS (SELECT 1 FROM broadcast_list_members m JOIN broadcast_lists l ON l.id = m.list_id WHERE ${parts.join(' AND ')})`
  return { sql: value?.status === 'sudah' ? exists : `NOT ${exists}`, params }
}

function productMatch(value: unknown): CompiledFragment {
  const list = productList(value)
  if (list.length === 0) return { sql: '1=1', params: [] }
  return { sql: `(${list.map(() => 'product_summary LIKE ?').join(' OR ')})`, params: list.map(p => `%${p}%`) }
}

// everpro_blasts.created_at_wib is stored as 'DD-MM-YYYY HH:MM:SS' (not ISO), so it must be
// reformatted before any date comparison or MAX() — otherwise both sort and comparisons are wrong.
// Kirimdev blasts come from the kirimdev_blasts view (broadcast recipients plus template sends
// found among chat messages); times are UTC ISO, compared in WIB.
// Scoped to the active workspace's Kirimdev account so a Reglow segment never counts an Amura blast.
const KD_WIB = `datetime(created_at, '+7 hours')`
const KD_BLAST = `status NOT IN ('pending','queued')`
const KD_REACHED = `${KD_BLAST} AND status IN ('sent','delivered','read')`
function kdBrand(): { sql: string, params: unknown[] } {
  const brand = getActiveBrand()
  return brand ? { sql: ' AND brand=?', params: [brand] } : { sql: '', params: [] }
}

const WIB_NORM = everproWibSql('created_at_wib')

// "Peluang beli lagi" (BTYD). customer_btyd holds one row per (customer, brand); the customer's own
// brand is the one Lead lists them under, the same c.brand every other brand filter here uses.
function btydExists(condition: CompiledFragment): CompiledFragment {
  return {
    sql: `EXISTS (SELECT 1 FROM customer_btyd b WHERE b.customer_id = c.id AND b.brand = c.brand AND ${condition.sql})`,
    params: condition.params,
  }
}

// CLTV (customer_cltv, one row per customer and brand). Same own-brand join as btydExists. A
// customer with no row yet (refresh still running, or no valid order) matches no CLTV condition.
function cltvExists(condition: CompiledFragment): CompiledFragment {
  return {
    sql: `EXISTS (SELECT 1 FROM customer_cltv cl WHERE cl.customer_id = c.id AND cl.brand = c.brand AND ${condition.sql})`,
    params: condition.params,
  }
}

function compileOne(cond: SegmentCondition): CompiledFragment {
  const { field, operator, value } = cond

  switch (field) {
    case 'brand_bought':
      return { sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND brand=? AND status_fulfillment='complete')`, params: [value] }
    case 'brand_not_bought':
      return { sql: `NOT EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND brand=? AND status_fulfillment='complete')`, params: [value] }
    case 'product_bought':
    case 'sku_bought': {
      const p = productMatch(value)
      return { sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete' AND ${p.sql})`, params: p.params }
    }
    case 'last_order_products':
      return lastOrderProducts(value)
    case 'broadcast_internal':
      return broadcastInternal(value)
    case 'sku_not_bought': {
      const p = productMatch(value)
      return { sql: `NOT EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete' AND ${p.sql})`, params: p.params }
    }

    case 'period_last_order': {
      if (operator === 'dalam_x_hari') return { sql: `${LAST_ORDER_AT} >= ${DAYS_AGO('?')}`, params: [value.days] }
      if (operator === 'lebih_dari_x_hari') return { sql: `${LAST_ORDER_AT} < ${DAYS_AGO('?')}`, params: [value.days] }
      return periodBounds(LAST_ORDER_AT, value?.from, value?.to)
    }

    case 'min_orders':
      return numericCompare('c.total_orders', operator, value)
    case 'min_spend':
      return numericCompare('c.total_spend', operator, value)

    case 'rfm_segment': {
      const segments: string[] = Array.isArray(value) ? value : [value]
      return { sql: `c.rfm_segment IN (${segments.map(() => '?').join(',')})`, params: segments }
    }
    case 'rfm_r': case 'rfm_f': case 'rfm_m': {
      const col = field === 'rfm_r' ? 'c.rfm_r' : field === 'rfm_f' ? 'c.rfm_f' : 'c.rfm_m'
      if (operator === 'gte') return { sql: `${col} >= ?`, params: [value] }
      if (operator === 'lte') return { sql: `${col} <= ?`, params: [value] }
      return { sql: `${col} BETWEEN ? AND ?`, params: [value.from, value.to] }
    }
    case 'btyd_label': {
      const labels: string[] = (Array.isArray(value) ? value : [value]).filter(Boolean)
      if (labels.length === 0) return { sql: '0=1', params: [] }
      return btydExists({ sql: `b.label IN (${labels.map(() => '?').join(',')})`, params: labels })
    }
    case 'btyd_p_alive':
      return btydExists(numericCompare('b.p_alive * 100', operator, value))
    case 'btyd_percentile':
      return btydExists(numericCompare('b.percentile', operator, value))
    case 'cltv_status': {
      const statuses: string[] = (Array.isArray(value) ? value : [value]).filter(Boolean)
      if (statuses.length === 0) return { sql: '0=1', params: [] }
      return cltvExists({ sql: `cl.status IN (${statuses.map(() => '?').join(',')})`, params: statuses })
    }
    // NULL until the customer is 12 months past their first order, so an immature customer never
    // matches "CLTV 12 Bulan ≤ X".
    case 'cltv_12m':
      return cltvExists(numericCompare('cl.cltv_12m', operator, value))
    case 'cltv_to_date':
      return cltvExists(numericCompare('cl.cltv_to_date', operator, value))
    // Stored as peer_gap_pct (negative = below peers); the field asks "how far below", so it is
    // flipped and the number inputs stay non-negative.
    case 'cltv_below_peer_pct':
      return cltvExists(numericCompare('(-cl.peer_gap_pct)', operator, value))
    case 'cltv_upside':
      if (!isUpsideKind(value)) return { sql: '0=1', params: [] }
      return cltvExists({ sql: `(${UPSIDE_LISTS[value].predicate})`, params: [] })

    case 'kota':
      return { sql: `c.customer_district LIKE ?`, params: [`%${value}%`] }
    case 'provinsi':
      return { sql: `c.customer_district LIKE ?`, params: [`${value}%`] }

    case 'has_onboarding':
      return { sql: `EXISTS (SELECT 1 FROM onboarding WHERE customer_id=c.id AND status='belum')`, params: [] }
    case 'has_return_alert':
      return { sql: `EXISTS (SELECT 1 FROM return_alerts WHERE customer_id=c.id AND is_handled=0)`, params: [] }
    case 'blasted_everpro':
      return { sql: `EXISTS (SELECT 1 FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read'))`, params: [] }

    case 'last_followup_days': {
      if (operator === 'belum_pernah') return { sql: `c.last_followup_at IS NULL`, params: [] }
      if (operator === 'kurang_dari') return { sql: `c.last_followup_at >= ${DAYS_AGO('?')}`, params: [value] }
      return { sql: `(c.last_followup_at IS NULL OR c.last_followup_at < ${DAYS_AGO('?')})`, params: [value] }
    }
    case 'last_closing_days': {
      if (operator === 'belum_pernah') return { sql: `c.last_closing_at IS NULL`, params: [] }
      if (operator === 'kurang_dari') return { sql: `c.last_closing_at >= ${DAYS_AGO('?')}`, params: [value] }
      return { sql: `(c.last_closing_at IS NULL OR c.last_closing_at < ${DAYS_AGO('?')})`, params: [value] }
    }

    case 'blasted_not_closing':
      return {
        sql: `(
          EXISTS (SELECT 1 FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read') AND ${WIB_NORM} >= ${DAYS_AGO('?')})
          AND (c.last_closing_at IS NULL OR c.last_closing_at < (
            SELECT MAX(${WIB_NORM}) FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read')
          ))
        )`,
        params: [value],
      }
    case 'contacted_not_closing':
      return {
        sql: `(
          EXISTS (
            SELECT 1 FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read') AND ${WIB_NORM} >= ${DAYS_AGO('?')}
            UNION
            SELECT 1 FROM onboarding WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa' AND completed_at >= ${DAYS_AGO('?')}
            UNION
            SELECT 1 FROM follow_ups WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa' AND completed_at >= ${DAYS_AGO('?')}
          )
          AND (c.last_closing_at IS NULL OR c.last_closing_at < (
            SELECT MAX(d) FROM (
              SELECT MAX(${WIB_NORM}) as d FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read')
              UNION ALL SELECT MAX(completed_at) FROM onboarding WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa'
              UNION ALL SELECT MAX(completed_at) FROM follow_ups WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa'
            )
          ))
        )`,
        params: [value, value, value],
      }

    case 'blasted_no_order_window': {
      const { days, window_days } = value
      const blastDate = `(
        SELECT MAX(${WIB_NORM}) FROM everpro_blasts
        WHERE customer_id=c.id AND blast_status IN ('success','delivered','read') AND ${WIB_NORM} <= ${DAYS_AGO('?')}
      )`
      return {
        sql: `(
          ${blastDate} IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM orders o
            WHERE o.customer_id=c.id AND o.status_fulfillment='complete'
            AND o.order_at BETWEEN ${blastDate} AND date(${blastDate}, '+' || ? || ' days')
          )
        )`,
        params: [days, days, days, window_days],
      }
    }

    case 'closing_status': {
      const lastFollowupTs = `(
        SELECT MAX(d) FROM (
          SELECT completed_at as d FROM onboarding WHERE customer_id=c.id AND status='sudah'
          UNION ALL SELECT completed_at FROM follow_ups WHERE customer_id=c.id AND status='sudah'
          UNION ALL SELECT created_at FROM daily_tracker WHERE customer_id=c.id
        )
      )`
      const sudahClosing = `EXISTS (
        SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete'
        AND complete_date > ${lastFollowupTs}
      )`
      return { sql: value === 'sudah' ? sudahClosing : `NOT ${sudahClosing}`, params: [] }
    }

    // A list since Blast List Builder (2026-10-06): its CS chips pick several names at once. A
    // saved segment still holds one string, which productList turns into a one-item list, and
    // `IN (?)` matches exactly what `= ?` did.
    case 'cs_retention_name': {
      const names = productList(value)
      if (names.length === 0) return { sql: '1=1', params: [] }
      const ph = names.map(() => '?').join(',')
      // "terakhir" (Blast List Builder, 2026-10-12): only customers this CS handled last. A list for
      // Asiah took 180 customers whose latest order was another CS's. "eq" stays "ever handled".
      if (operator === 'terakhir') return { sql: `${LAST_CS_HANDLER} IN (${ph})`, params: names }
      return {
        sql: `EXISTS (
          SELECT 1 FROM orders o LEFT JOIN cs_new_mappings m ON m.cs_new_name=o.cs_new_name AND m.is_active=1
          WHERE o.customer_id=c.id AND (o.cs_retention_name IN (${ph}) OR m.cs_retention_name IN (${ph}))
        )`,
        params: [...names, ...names],
      }
    }
    case 'cs_new_name': {
      const names = productList(value)
      if (names.length === 0) return { sql: '1=1', params: [] }
      return { sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND cs_new_name IN (${names.map(() => '?').join(',')}))`, params: names }
    }

    case 'product_bought_period': {
      const p = productMatch(value?.product)
      const win = periodBounds('complete_date', value?.from, value?.to)
      return {
        sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete' AND ${p.sql} AND ${win.sql})`,
        params: [...p.params, ...win.params],
      }
    }

    case 'dead_customer_status': {
      const exists = `EXISTS (SELECT 1 FROM dead_customers WHERE customer_id=c.id)`
      return { sql: value === 'ya' ? exists : `NOT ${exists}`, params: [] }
    }
    case 'dead_customer_category': {
      const categories: string[] = Array.isArray(value) ? value : [value]
      if (categories.length === 0) return { sql: '1=1', params: [] }
      return {
        sql: `EXISTS (SELECT 1 FROM dead_customers WHERE customer_id=c.id AND category IN (${categories.map(() => '?').join(',')}))`,
        params: categories,
      }
    }

    // ---- Nilai & umur pelanggan ----

    // AOV is derived, not stored: customers carries total_spend and total_orders but no average.
    // NULLIF guards the zero-order customer a warehouse import can create (a row whose every
    // order was cancelled) — integer division by zero is NULL in SQLite, and NULL fails every
    // comparison, so such a customer simply never matches instead of erroring.
    case 'aov':
      return numericCompare('(c.total_spend / NULLIF(c.total_orders, 0))', operator, value)

    // first_order_at was not reachable from the builder at all before this. It is the only way to
    // pick a cohort — "customers who first bought more than 90 days ago" — which every repeat-rate
    // question needs, because a customer who first bought last week cannot yet have repeated.
    case 'customer_age_days': {
      if (operator === 'belum_pernah') return { sql: `c.first_order_at IS NULL`, params: [] }
      if (operator === 'antara') return periodBounds('c.first_order_at', value?.from, value?.to)
      if (operator === 'kurang_dari') return { sql: `c.first_order_at >= ${DAYS_AGO('?')}`, params: [value] }
      return { sql: `(c.first_order_at IS NOT NULL AND c.first_order_at < ${DAYS_AGO('?')})`, params: [value] }
    }

    // ---- Aktivitas dalam periode ----
    //
    // c.total_orders / c.total_spend are lifetime figures. These two count only what falls inside
    // the chosen window, which is what a monthly campaign actually selects on ("2+ orders in the
    // last 90 days", not "2+ orders ever"). Scoped to complete fulfilment for the same reason
    // every other purchase field is — see PRODUCT.md on status scope.
    case 'orders_in_period': {
      const win = periodWindow(value)
      const cmp = numericCompare(
        `(SELECT COUNT(*) FROM orders o WHERE o.customer_id=c.id AND o.status_fulfillment='complete' AND ${win.sql})`,
        operator, value?.count
      )
      return { sql: cmp.sql, params: [...win.params, ...cmp.params] }
    }
    case 'spend_in_period': {
      const win = periodWindow(value)
      const cmp = numericCompare(
        `(SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.customer_id=c.id AND o.status_fulfillment='complete' AND ${win.sql})`,
        operator, value?.amount
      )
      return { sql: cmp.sql, params: [...win.params, ...cmp.params] }
    }

    // ---- Guard sebelum blast ----

    // The exclusion half of blasted_everpro. That field only answers "ever blasted"; this one
    // answers "not blasted recently", which is the condition that keeps a campaign from paying
    // twice to reach the same number inside one billing window (see Pengaturan > Biaya Blast).
    // A customer never blasted at all also qualifies — they are, trivially, not blasted recently.
    case 'not_blasted_days':
      return {
        sql: `NOT EXISTS (
          SELECT 1 FROM everpro_blasts
          WHERE customer_id=c.id AND blast_status IN ('success','delivered','read')
          AND ${WIB_NORM} >= ${DAYS_AGO('?')}
        )`,
        params: [value],
      }

    // Counted from orders, not return_alerts: an alert row is raised per lifecycle stage, so one
    // physical return can hold up to three of them (importCsDb.ts step 4 documents this) and
    // counting alerts would treat a single return as three. The order's own status is one row per
    // package. 'problem' is excluded — it is a delivery obstacle, not yet a return.
    case 'return_count':
      return numericCompare(
        `(SELECT COUNT(*) FROM orders o WHERE o.customer_id=c.id AND o.status_fulfillment IN ('returned','request_return'))`,
        operator, value
      )

    // COD vs transfer. A COD-heavy buyer is the population that drives the return rate, so this is
    // mostly used negated ("BUKAN metode bayar COD") to keep them out of a paid blast.
    //
    // LIKE, not '=': the column holds the courier's own spelling, so COD arrives as 'COD', 'JNT
    // COD', 'ID COD' and so on (six spellings live). An equality match on the picker's 'COD' would
    // quietly miss every courier-prefixed one — which is most of them.
    case 'payment_method':
      return {
        sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete' AND payment_method LIKE ?)`,
        params: [`%${value}%`],
      }

    // ---- Keragaman pembelian ----

    // Brand breadth per customer. Note this counts the brand stamped on the ORDERS, which is
    // SKU-derived and correct, not customers.brand — that column holds only one value per
    // customer and misrepresents anyone who buys across both brands.
    case 'brand_count':
      return numericCompare(
        `(SELECT COUNT(DISTINCT o.brand) FROM orders o WHERE o.customer_id=c.id AND o.status_fulfillment='complete' AND o.brand IS NOT NULL)`,
        operator, value
      )

    // Approximates SKU breadth by distinct product_summary strings. product_summary is a single
    // "2 AM-PCH, 1 AM-SRM" blob rather than a normalised line-item table, so two orders that share
    // one SKU but differ in another count as two — this is a breadth signal ("buys one thing
    // repeatedly" vs "explores the catalogue"), not an exact SKU count. Use Analisis Produk for
    // the exact per-SKU figures.
    case 'sku_count':
      return numericCompare(
        `(SELECT COUNT(DISTINCT o.product_summary) FROM orders o WHERE o.customer_id=c.id AND o.status_fulfillment='complete' AND o.product_summary IS NOT NULL)`,
        operator, value
      )

    // Matched by position rather than a bare LIKE '%x%' over the whole district, which would also
    // hit a kota or provinsi that happens to contain the same word.
    case 'kecamatan':
      return { sql: `${KECAMATAN_EXPR} LIKE ?`, params: [`%${value}%`] }

    // Did the blast actually get opened? Everpro reports one final state per message: 'success'
    // (sent, no receipt yet), 'delivered' (on the phone, not opened) and 'read'. A customer
    // matches when ANY blast to them in the window ended in the chosen state — so "delivered"
    // means "at least one blast sat unread", and BUKAN read means "never opened one".
    //
    // The CS is taken from the broadcast name ("<CS> - <segmen> <tanggal>"), the same attribution
    // the Belum Closing tab uses: it answers who SENT the blast, which is the question here,
    // rather than who owns the customer's orders.
    case 'everpro_read_status': {
      const statuses: string[] = Array.isArray(value?.status) ? value.status : value?.status ? [value.status] : ['read']
      const parts = [`blast_status IN (${statuses.map(() => '?').join(',')})`]
      const params: unknown[] = [...statuses]
      if (value?.cs) { parts.push(`broadcast_name LIKE ?`); params.push(`${value.cs} - %`) }
      if (value?.mode === 'range') {
        if (value?.from) { parts.push(`${WIB_NORM} >= ?`); params.push(value.from) }
        if (value?.to) { parts.push(`date(${WIB_NORM}) <= ?`); params.push(value.to) }
      } else if (value?.days) {
        parts.push(`${WIB_NORM} >= ${DAYS_AGO('?')}`); params.push(value.days)
      }
      return { sql: `EXISTS (SELECT 1 FROM everpro_blasts WHERE customer_id=c.id AND ${parts.join(' AND ')})`, params }
    }

    case 'blasted_kirimdev': {
      const b = kdBrand()
      return { sql: `EXISTS (SELECT 1 FROM kirimdev_blasts WHERE customer_id=c.id AND ${KD_REACHED}${b.sql})`, params: b.params }
    }
    case 'not_blasted_kirimdev_days': {
      const b = kdBrand()
      return {
        sql: `NOT EXISTS (SELECT 1 FROM kirimdev_blasts WHERE customer_id=c.id AND ${KD_REACHED}${b.sql} AND ${KD_WIB} >= ${DAYS_AGO('?')})`,
        params: [...b.params, value],
      }
    }
    case 'blasted_kirimdev_not_closing': {
      const b = kdBrand()
      return {
        sql: `(
          EXISTS (SELECT 1 FROM kirimdev_blasts WHERE customer_id=c.id AND ${KD_REACHED}${b.sql} AND ${KD_WIB} >= ${DAYS_AGO('?')})
          AND (c.last_closing_at IS NULL OR c.last_closing_at < (
            SELECT MAX(${KD_WIB}) FROM kirimdev_blasts WHERE customer_id=c.id AND ${KD_REACHED}${b.sql}
          ))
        )`,
        params: [...b.params, value, ...b.params],
      }
    }
    case 'blasted_kirimdev_no_order_window': {
      const { days, window_days } = value
      const b = kdBrand()
      const blastDate = `(
        SELECT MAX(${KD_WIB}) FROM kirimdev_blasts
        WHERE customer_id=c.id AND ${KD_REACHED}${b.sql} AND ${KD_WIB} <= ${DAYS_AGO('?')}
      )`
      const bd = [...b.params, days]
      return {
        sql: `(
          ${blastDate} IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM orders o
            WHERE o.customer_id=c.id AND o.status_fulfillment='complete'${b.sql ? ' AND o.brand=?' : ''}
            AND o.order_at BETWEEN ${blastDate} AND date(${blastDate}, '+' || ? || ' days')
          )
        )`,
        params: [...bd, ...b.params, ...bd, ...bd, window_days],
      }
    }
    case 'kirimdev_read_status': {
      const b = kdBrand()
      const statuses: string[] = Array.isArray(value?.status) ? value.status : value?.status ? [value.status] : ['read']
      const parts = [KD_BLAST + b.sql, `status IN (${statuses.map(() => '?').join(',')})`]
      const params: unknown[] = [...b.params, ...statuses]
      if (value?.cs) { parts.push('phone_number_id = ?'); params.push(value.cs) }
      if (value?.mode === 'range') {
        if (value?.from) { parts.push(`${KD_WIB} >= ?`); params.push(value.from) }
        if (value?.to) { parts.push(`date(${KD_WIB}) <= ?`); params.push(value.to) }
      } else if (value?.days) {
        parts.push(`${KD_WIB} >= ${DAYS_AGO('?')}`); params.push(value.days)
      }
      return { sql: `EXISTS (SELECT 1 FROM kirimdev_blasts WHERE customer_id=c.id AND ${parts.join(' AND ')})`, params }
    }

    // ---- Moved over from Blast List Builder's own engine (2026-10-06) ----

    case 'last_followup_channel':
      return { sql: `c.last_followup_channel = ?`, params: [value] }

    // The customer's MOST RECENT Everpro blast ended in one of these states. everpro_read_status
    // answers a different question: did ANY blast in a window end that way.
    case 'everpro_last_status': {
      const statuses = productList(value)
      if (statuses.length === 0) return { sql: '1=1', params: [] }
      return {
        sql: `EXISTS (
          SELECT 1 FROM everpro_blasts eb
          WHERE eb.customer_id=c.id AND eb.blast_status IN (${statuses.map(() => '?').join(',')})
          AND ${WIB_NORM} = (SELECT MAX(${WIB_NORM}) FROM everpro_blasts WHERE customer_id=c.id)
        )`,
        params: statuses,
      }
    }

    case 'not_closed_after_contact':
      return { sql: `(c.last_closing_at IS NULL OR c.last_followup_at IS NULL OR c.last_closing_at < c.last_followup_at)`, params: [] }

    default:
      return { sql: '1=1', params: [] }
  }
}

/**
 * compileOne, with the row's own "BUKAN" toggle applied.
 *
 * Wrapped as `NOT (...)` rather than by flipping each operator, so the negation means the same
 * thing for every field including the ones whose SQL is an EXISTS subquery. IS NOT TRUE matters:
 * a negated comparison against a NULL column (`NOT (c.first_order_at < ...)`) is NULL, not true,
 * so a customer with no first order would fall out of "BUKAN pelanggan lama" — which is the
 * opposite of what the user asked for. IS NOT TRUE treats NULL as not matching, so the negation
 * is total: every customer matches either the condition or its negation. Postgres rejects the
 * COALESCE(x, 0) form the desktop uses, because it will not mix boolean with integer.
 */
function compileNegatable(cond: SegmentCondition): CompiledFragment {
  const frag = compileOne(cond)
  if (!cond.not) return frag
  return { sql: `(${frag.sql}) IS NOT TRUE`, params: frag.params }
}

/**
 * The joiner in front of each row, resolved: a row's own `joiner` when it has one, else the
 * segment-wide `logic` (every segment saved before per-row joiners existed).
 */
export function resolveJoiner(cond: SegmentCondition, logic: 'AND' | 'OR'): 'AND' | 'OR' {
  return cond.joiner ?? logic
}

/**
 * Splits the rows into the AND-chains that the ORs separate. DAN binds tighter than ATAU — the
 * usual precedence, and the only one that can express "(A dan B) atau C" without brackets:
 * A DAN B ATAU C DAN D reads as (A AND B) OR (C AND D). The builder draws these same groups as
 * boxes, so what the user sees is what compiles.
 */
export function groupConditions(conditions: SegmentCondition[], logic: 'AND' | 'OR'): SegmentCondition[][] {
  const groups: SegmentCondition[][] = []
  conditions.forEach((c, i) => {
    if (i === 0 || resolveJoiner(c, logic) === 'OR') groups.push([c])
    else groups[groups.length - 1].push(c)
  })
  return groups
}

export function compileConditionsToSQL(conditions: SegmentCondition[], logic: 'AND' | 'OR'): { whereClause: string, params: unknown[] } {
  if (conditions.length === 0) return { whereClause: '1=1', params: [] }

  // Groups keep the rows in their original order, so the params flatten in the same left-to-right
  // order as their placeholders appear in the SQL.
  const groups = groupConditions(conditions, logic).map(g => g.map(compileNegatable))
  const combinedSqlWithPlaceholders = groups
    .map(g => `(${g.map(f => `(${f.sql})`).join(' AND ')})`)
    .join(' OR ')
  const allParams = groups.flat().flatMap(f => f.params)

  let i = 0
  const whereClause = combinedSqlWithPlaceholders.replace(/\?/g, () => `$${++i}`)

  return { whereClause, params: allParams }
}
