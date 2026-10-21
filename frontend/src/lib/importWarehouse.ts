import { getConfig, getDB } from './db'
import { detectBrandItem, parseWarehouseFile, type ParsedOrder } from './parser'
import { calculateRFM } from './rfm'
import { generateSchedulesBatch } from './schedule'
import { getActiveBrand } from './brandStore'
import { refreshCltvSafely } from './cltvEngine'

export interface ImportResult {
  total: number
  success: number
  updated: number
  skipped: number
  errors: number
  newReturnAlerts: number
  /** Rows per detected brand, largest first — so a wrong-workspace import stays visible after the fact. */
  brandRows: { brand: string, rows: number }[]
  /** Rows whose SKU matched neither prefix. */
  undetectedRows: number
}

/** Per-brand tally of a parsed file, used to warn before a wrong-workspace import is written. */
export interface BrandMismatch {
  /** The workspace the user currently has open. */
  activeBrand: string
  /** One entry per brand actually found in the file, largest first. */
  counts: { brand: string, rows: number, sampleSkus: string[] }[]
  /** Rows whose SKU matched neither brand's prefix. Reported, but never blocking on their own. */
  undetectedRows: number
}

/**
 * Parses the file and compares each row's SKU-detected brand against the open workspace.
 * Returns null when every detected row belongs to the active brand — the common case, and the
 * only case where the import may proceed unannounced.
 *
 * This exists because detectBrand() reads the SKU and ignores the workspace entirely, so a file
 * imported into the wrong workspace still lands its orders under the correct brand and produces
 * no error, no warning, and no visible symptom (see the 2026-09-03 audit: 15 batches imported,
 * one of them with a stray cross-brand row nobody noticed). The data stays correct; what the
 * user loses is any signal that they picked the wrong file.
 */
export async function inspectWarehouseFile(filePath: string): Promise<{ mismatch: BrandMismatch | null, orders: ParsedOrder[] }> {
  const orders = await parseWarehouseFile(filePath)
  const activeBrand = getActiveBrand()
  if (!activeBrand) return { mismatch: null, orders }

  const amuraPrefix = ((await getConfig('amura_prefix')) ?? 'AM-').toUpperCase()
  const reglowPrefix = ((await getConfig('reglow_prefix')) ?? 'RG-').toUpperCase()

  const byBrand = new Map<string, { rows: number, sampleSkus: string[] }>()
  let undetectedRows = 0
  for (const o of orders) {
    if (!o.brand) { undetectedRows += 1; continue }
    let entry = byBrand.get(o.brand)
    if (!entry) { entry = { rows: 0, sampleSkus: [] }; byBrand.set(o.brand, entry) }
    entry.rows += 1
    if (entry.sampleSkus.length < 5) {
      // The sample must be the SKU that DECIDED the brand, not the first one in the summary. Taking
      // item [0] blindly showed a code that often carries no brand prefix at all — "1 TAS,1 RG-SPC-90"
      // was listed under Reglow with sample SKU "TAS" (1,044 orders lead with such an item), which
      // is the opposite of the reassurance this dialog exists to give.
      const sku = detectBrandItem(String(o.product_summary ?? ''), amuraPrefix, reglowPrefix)?.sku
      if (sku && !entry.sampleSkus.includes(sku)) entry.sampleSkus.push(sku)
    }
  }

  const foreign = [...byBrand.keys()].filter(b => b !== activeBrand)
  if (foreign.length === 0) return { mismatch: null, orders }

  return {
    mismatch: {
      activeBrand,
      counts: [...byBrand.entries()]
        .map(([brand, v]) => ({ brand, rows: v.rows, sampleSkus: v.sampleSkus }))
        .sort((a, b) => b.rows - a.rows),
      undetectedRows,
    },
    orders,
  }
}

export type ImportStep = 'reading' | 'validating' | 'importing' | 'rfm' | 'cltv' | 'schedule' | 'returns' | 'done'
export interface ImportProgress { current: number, total: number }
type ProgressCallback = (step: ImportStep, progress?: ImportProgress) => void

// reference_no (the resi/tracking number) is the stable identifier across export sources —
// order_id is sometimes an unresolved placeholder (e.g. "0") in one export and the real warehouse
// order_id in another export of the same physical order, which let the same order slip in twice
// when matched on order_id+reference_no together. reference_no alone catches that; order_id is
// only a fallback for the rare legacy row with no reference_no at all.
function orderCacheKey(orderId: string | null, referenceNo: string | null): string | null {
  if (referenceNo) return `ref::${referenceNo}`
  if (orderId) return `oid::${orderId}`
  return null
}

function detectReturnCategory(order: { status_order: string | null, status_fulfillment: string | null }): 'problem' | 'return_process' | 'returned' | null {
  if (order.status_fulfillment === 'problem') return 'problem'
  if (order.status_order === 'returned' && order.status_fulfillment === 'request_return') return 'return_process'
  if (order.status_order === 'returned' && order.status_fulfillment === 'returned') return 'returned'
  return null
}

/**
 * Returns true only when a NEW alert row was raised — the caller counts those for the import
 * summary. An existing row that merely had its reason filled in is not new work for CS.
 *
 * The reason backfill exists because the `problem` stage is raised BEFORE the courier has given
 * a reason. SosCom leaves `Reason Return` blank while a package is still in flight and only fills
 * it once the parcel is on its way back, so an insert-only upsert froze every `problem` alert at
 * "no reason" forever, even after the reason arrived in a later import. Measured 2026-09-14 on the
 * live db: 1.024 `problem` alerts whose order carried a reason their own row never picked up, and
 * zero in any other category — exactly the stage that is raised before its reason exists.
 *
 * Only ever fills a blank; an existing reason is never overwritten. A courier that revises its
 * wording should not silently rewrite what CS already read and acted on.
 */
async function upsertReturnAlert(orderRowId: number, customerId: number | null, category: 'problem' | 'return_process' | 'returned', reasonReturn: string | null): Promise<boolean> {
  const d = getDB()
  const existing = await d.select<{ id: number, reason_return: string | null }[]>(
    'SELECT id, reason_return FROM return_alerts WHERE order_id=$1 AND category=$2', [orderRowId, category]
  )
  if (existing.length > 0) {
    const incoming = (reasonReturn ?? '').trim()
    if (incoming !== '') {
      const blanks = existing.filter(r => (r.reason_return ?? '').trim() === '').map(r => r.id)
      if (blanks.length > 0) {
        const placeholders = blanks.map((_, i) => `$${i + 2}`).join(',')
        await d.execute(
          `UPDATE return_alerts SET reason_return=$1 WHERE id IN (${placeholders})`,
          [reasonReturn, ...blanks]
        )
      }
    }
    return false
  }
  await d.execute(
    'INSERT INTO return_alerts (order_id, customer_id, category, reason_return) VALUES ($1,$2,$3,$4)',
    [orderRowId, customerId, category, reasonReturn]
  )
  return true
}

interface CustomerCacheEntry { id: number, total_orders: number, total_spend: number }

async function preloadCustomersByPhone(): Promise<Map<string, CustomerCacheEntry>> {
  const d = getDB()
  const rows = await d.select<{ id: number, customer_phone: string, total_orders: number, total_spend: number }[]>(
    'SELECT id, customer_phone, total_orders, total_spend FROM customers WHERE customer_phone IS NOT NULL'
  )
  const map = new Map<string, CustomerCacheEntry>()
  for (const r of rows) map.set(r.customer_phone, { id: r.id, total_orders: r.total_orders, total_spend: r.total_spend })
  return map
}

async function upsertCustomer(order: ParsedOrder, cache: Map<string, CustomerCacheEntry>): Promise<number | null> {
  if (!order.customer_phone) return null
  const d = getDB()
  const c = cache.get(order.customer_phone)

  if (c) {
    const newTotalOrders = c.total_orders + 1
    const newTotalSpend = c.total_spend + (order.total ?? 0)
    await d.execute(
      // Contact details move only for an order newer than the last one seen; files often run newest first.
      `UPDATE customers SET
        customer_name = CASE WHEN $5 >= COALESCE(last_order_at, '') THEN $1 ELSE customer_name END,
        customer_address = CASE WHEN $5 >= COALESCE(last_order_at, '') THEN $2 ELSE customer_address END,
        customer_district = CASE WHEN $5 >= COALESCE(last_order_at, '') THEN $3 ELSE customer_district END,
        brand = COALESCE($4, brand), last_order_at = MAX(COALESCE(last_order_at, $5), COALESCE($5, last_order_at)),
        total_orders = $6, total_spend = $7
      WHERE id = $8`,
      [
        order.customer_name, order.customer_address, order.customer_district,
        order.brand, order.order_at,
        newTotalOrders, newTotalSpend,
        c.id,
      ]
    )
    c.total_orders = newTotalOrders
    c.total_spend = newTotalSpend
    return c.id
  }

  const inserted = await d.execute(
    `INSERT INTO customers
      (customer_name, customer_phone, customer_address, customer_district, brand,
       first_order_at, last_order_at, total_orders, total_spend)
     VALUES ($1,$2,$3,$4,$5,$6,$6,1,$7)`,
    [
      order.customer_name, order.customer_phone, order.customer_address,
      order.customer_district, order.brand, order.order_at, order.total ?? 0,
    ]
  )
  const id = inserted.lastInsertId ?? null
  if (id != null) cache.set(order.customer_phone, { id, total_orders: 1, total_spend: order.total ?? 0 })
  return id
}

export async function deleteImportBatch(batchId: number): Promise<void> {
  const d = getDB()
  const orders = await d.select<{ id: number, customer_id: number | null }[]>(
    'SELECT id, customer_id FROM orders WHERE import_batch_id=$1', [batchId]
  )
  const orderIds = orders.map(o => o.id)
  const customerIds = Array.from(new Set(orders.map(o => o.customer_id).filter((c): c is number => c != null)))

  if (orderIds.length > 0) {
    const placeholders = orderIds.map((_, i) => `$${i + 1}`).join(',')
    await d.execute(`DELETE FROM onboarding WHERE order_id IN (${placeholders})`, orderIds)
    await d.execute(`DELETE FROM follow_ups WHERE order_id IN (${placeholders})`, orderIds)
    await d.execute(`DELETE FROM return_alerts WHERE order_id IN (${placeholders})`, orderIds)
    await d.execute(`DELETE FROM return_handling_events WHERE order_id IN (${placeholders})`, orderIds)
  }
  await d.execute('DELETE FROM orders WHERE import_batch_id=$1', [batchId])

  for (const customerId of customerIds) {
    const [remaining] = await d.select<{ count: number, total_spend: number, first_order_at: string | null, last_order_at: string | null }[]>(
      `SELECT COUNT(*) as count, COALESCE(SUM(total),0) as total_spend,
        MIN(order_at) as first_order_at, MAX(order_at) as last_order_at
       FROM orders WHERE customer_id=$1`, [customerId]
    )
    if (!remaining || remaining.count === 0) {
      await d.execute('DELETE FROM customers WHERE id=$1', [customerId])
    } else {
      await d.execute(
        'UPDATE customers SET total_orders=$1, total_spend=$2, first_order_at=$3, last_order_at=$4 WHERE id=$5',
        [remaining.count, remaining.total_spend, remaining.first_order_at, remaining.last_order_at, customerId]
      )
    }
  }

  await d.execute('DELETE FROM import_batches WHERE id=$1', [batchId])
  await calculateRFM()
  await refreshCltvSafely()
}

export async function importWarehouseFile(
  filePath: string,
  filename: string,
  onProgress?: ProgressCallback,
  preParsed?: ParsedOrder[],
): Promise<ImportResult> {
  const d = getDB()

  onProgress?.('reading')
  // inspectWarehouseFile() has usually parsed the file already, to compare its brands against the
  // open workspace before anything is written. Reusing those rows avoids a second full xlsx parse.
  const orders = preParsed ?? await parseWarehouseFile(filePath)

  onProgress?.('validating')

  onProgress?.('importing')
  // Dominant brand across the parsed file — real usage is one brand per file (per-brand exports),
  // so this tags the batch for Import Data's brand-scoped history even though rows are still
  // inserted with their own per-row detected brand regardless of this tag.
  const brandCounts = new Map<string, number>()
  let undetectedRows = 0
  for (const o of orders) {
    if (o.brand) brandCounts.set(o.brand, (brandCounts.get(o.brand) ?? 0) + 1)
    else undetectedRows += 1
  }
  const dominantBrand = [...brandCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null

  const batch = await d.execute(
    `INSERT INTO import_batches (import_type, filename, total_rows, status, brand) VALUES ('warehouse',$1,$2,'running',$3)`,
    [filename, orders.length, dominantBrand]
  )
  const batchId = batch.lastInsertId ?? null

  let success = 0, updated = 0, skipped = 0, errors = 0
  const toSchedule: { id: number, customer_id: number | null, leads: string | null, brand: string | null, awb_date: string | null, complete_date: string | null }[] = []
  let newReturnAlerts = 0

  try {
  const customerCache = await preloadCustomersByPhone()
  const orderRows = await d.select<{ id: number, order_id: string, reference_no: string | null, customer_id: number | null, awb_date: string | null, complete_date: string | null, status_order: string | null, status_fulfillment: string | null, awb: string | null, note: string | null, reason_return: string | null }[]>(
    'SELECT id, order_id, reference_no, customer_id, awb_date, complete_date, status_order, status_fulfillment, awb, note, reason_return FROM orders WHERE order_id IS NOT NULL'
  )
  const orderCache = new Map<string, { id: number, customer_id: number | null, awb_date: string | null, complete_date: string | null, status_order: string | null, status_fulfillment: string | null, awb: string | null, note: string | null, reason_return: string | null }>()
  for (const r of orderRows) {
    const key = orderCacheKey(r.order_id, r.reference_no)
    if (key) orderCache.set(key, {
      id: r.id, customer_id: r.customer_id, awb_date: r.awb_date, complete_date: r.complete_date,
      status_order: r.status_order, status_fulfillment: r.status_fulfillment, awb: r.awb, note: r.note, reason_return: r.reason_return,
    })
  }

  for (let i = 0; i < orders.length; i++) {
    const order = orders[i]
    try {
      const newAwbDate = order.awb ? order.order_at : null
      // No true completion-date column exists in the WH export — this used to stamp today's
      // date the first time an order was ever seen as 'complete', which is a fine proxy for
      // small daily imports (today ≈ real completion date) but badly distorts RFM recency on a
      // large backfill: a file with thousands of already-complete historical orders would stamp
      // all of them with the same import-day date regardless of how old the order actually was
      // (confirmed live: one 24,940-row backfill collapsed ~82% of Reglow's recency scores onto
      // a single quintile). order_at is a closer real-world proxy for orders already complete on
      // first sighting than "the day we happened to import the file."
      const newCompleteDate = order.status_fulfillment === 'complete' ? order.order_at : null

      const orderKey = orderCacheKey(order.order_id, order.reference_no)
      const existing = orderKey ? orderCache.get(orderKey) ?? null : null

      let orderRowId: number
      let customerId: number | null
      let awbDate: string | null
      let completeDate: string | null
      let changed = false

      if (existing) {
        customerId = existing.customer_id
        awbDate = existing.awb_date ?? newAwbDate
        completeDate = existing.complete_date ?? newCompleteDate
        orderRowId = existing.id

        changed = awbDate !== existing.awb_date || completeDate !== existing.complete_date
          || order.status_order !== existing.status_order || order.status_fulfillment !== existing.status_fulfillment
          || order.awb !== existing.awb || order.note !== existing.note || order.reason_return !== existing.reason_return

        if (changed) {
          await d.execute(
            `UPDATE orders SET status_order=$1, status_fulfillment=$2, awb=$3, note=$4,
              reason_return=$5, awb_date=$6, complete_date=$7 WHERE id=$8`,
            [order.status_order, order.status_fulfillment, order.awb, order.note,
              order.reason_return, awbDate, completeDate, existing.id]
          )
          updated++
        } else {
          skipped++
        }
      } else {
        customerId = await upsertCustomer(order, customerCache)
        awbDate = newAwbDate
        completeDate = newCompleteDate

        const inserted = await d.execute(
          `INSERT INTO orders (
            order_id, reference_no, order_at, created_at_wh, leads,
            cs_raw, cs_new_name, cs_retention_name, customer_id,
            customer_name, customer_phone, customer_address, customer_district,
            product_summary, qty, product_price, shipping_fee, cod_fee,
            discount, discount_shipping_fee, discount_promotion, promotion, other_fee,
            total, payment_method, courier_type, courier, courier_services, warehouse,
            awb, status_order, status_fulfillment, note, reason_return, brand,
            awb_date, complete_date, import_batch_id
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
            $19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38
          )`,
          [
            order.order_id, order.reference_no, order.order_at, order.created_at_wh, order.leads,
            order.cs_raw, order.cs_new_name, order.cs_retention_name, customerId,
            order.customer_name, order.customer_phone, order.customer_address, order.customer_district,
            order.product_summary, order.qty, order.product_price, order.shipping_fee, order.cod_fee,
            order.discount, order.discount_shipping_fee, order.discount_promotion, order.promotion, order.other_fee,
            order.total, order.payment_method, order.courier_type, order.courier, order.courier_services, order.warehouse,
            order.awb, order.status_order, order.status_fulfillment, order.note, order.reason_return, order.brand,
            awbDate, completeDate, batchId,
          ]
        )
        orderRowId = inserted.lastInsertId ?? 0
        success++
        if (orderKey) orderCache.set(orderKey, {
          id: orderRowId, customer_id: customerId, awb_date: awbDate, complete_date: completeDate,
          status_order: order.status_order, status_fulfillment: order.status_fulfillment,
          awb: order.awb, note: order.note, reason_return: order.reason_return,
        })
      }

      const isNewOrChanged = !existing || changed

      if (isNewOrChanged) toSchedule.push({ id: orderRowId, customer_id: customerId, leads: order.leads, brand: order.brand, awb_date: awbDate, complete_date: completeDate })

      const category = detectReturnCategory(order)
      if (category && isNewOrChanged) {
        const isNew = await upsertReturnAlert(orderRowId, customerId, category, order.reason_return)
        if (isNew) newReturnAlerts++
      }
    } catch (e) {
      if (errors === 0) console.error('Import row failed:', e)
      errors++
    }
    if (i % 10 === 0 || i === orders.length - 1) onProgress?.('importing', { current: i + 1, total: orders.length })
  }

  onProgress?.('rfm')
  await calculateRFM()
  onProgress?.('cltv')
  await refreshCltvSafely()

  onProgress?.('schedule', { current: 0, total: toSchedule.length })
  await generateSchedulesBatch(toSchedule)
  onProgress?.('schedule', { current: toSchedule.length, total: toSchedule.length })

  } catch (e) {
    await d.execute(`UPDATE import_batches SET status='failed' WHERE id=$1`, [batchId])
    throw e
  }

  onProgress?.('returns')
  const status = errors > 0 ? (success + updated > 0 ? 'partial' : 'failed') : 'success'
  await d.execute(
    `UPDATE import_batches SET success_rows=$1, skipped_rows=$2, error_rows=$3, status=$4 WHERE id=$5`,
    [success + updated, skipped, errors, status, batchId]
  )

  onProgress?.('done')
  const brandRows = [...brandCounts.entries()]
    .map(([brand, rows]) => ({ brand, rows }))
    .sort((a, b) => b.rows - a.rows)
  return { total: orders.length, success, updated, skipped, errors, newReturnAlerts, brandRows, undetectedRows }
}
