import { distance } from 'fastest-levenshtein'
import { getDB, getConfig } from './db'

type Row = Record<string, unknown>
const CHUNK_SIZE = 500
const BATCH_SIZE = 1000

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

// The fuzzy-match pass below is pure synchronous JS (no `await` inside its inner loop), which on
// a large batch blocks the event loop for however long that pass takes — freezing clicks/renders
// across the whole app, not just this page (reported live: couldn't navigate away at all while
// an analysis was running). Yielding periodically lets the UI thread breathe between chunks.
function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0
  const d = distance(a.toLowerCase().trim(), b.toLowerCase().trim())
  const maxLen = Math.max(a.length, b.length)
  return maxLen === 0 ? 1 : 1 - d / maxLen
}

interface CustomerRow { id: number, customer_name: string | null, customer_phone: string | null, customer_address: string | null, brand: string | null }
interface OrderHistoryRow { id: number, cs_new_name: string | null, order_at: string | null }
interface InsertRow { orderId: number, customerId: number, criteria: string, score: number, csNewName: string, brand: string | null }

// Standard record-linkage "blocking": bucketing candidates by their first-3-char prefix turns an
// O(orders × customers) full cross product (54k customers × ~65k first-time orders in a real
// backlog run — 3.5 billion comparisons, ~70min of pure Levenshtein time even before IPC/query
// overhead) into a lookup plus a scan of just the matching bucket — verified against a real prod
// DB copy at ~200x faster. A short/empty string gets its own catch-all bucket rather than being
// dropped, so it can still match another equally-short/empty string.
// Known trade-off: a real match whose first 3 characters differ (e.g. "Evi Supilawati" vs "Elvi
// Susilawati" — an extra letter right at the start) won't share a bucket and gets missed, even
// though its overall similarity clears the threshold. Measured ~3.6% of true matches lost this
// way on a real sample — accepted because the alternative (no blocking) doesn't finish in any
// practical time at this scale, so effectively 0% would ever get detected at all.
function blockKey(s: string | null): string {
  const t = (s ?? '').toLowerCase().trim()
  return t.length >= 3 ? t.slice(0, 3) : t
}

function buildBlockIndex<K extends 'customer_name' | 'customer_address'>(customers: CustomerRow[], field: K): Map<string, CustomerRow[]> {
  const index = new Map<string, CustomerRow[]>()
  for (const c of customers) {
    const key = blockKey(c[field])
    const bucket = index.get(key)
    if (bucket) bucket.push(c); else index.set(key, [c])
  }
  return index
}

// Fuzzy fallback for a customer's genuine first-ever order: phone match (exact — reliable on its
// own), or name+address match TOGETHER, against other customers of the same brand, to catch a
// returning customer hiding behind a new phone number. Name alone or address alone used to
// independently qualify as a match — reported live and confirmed on real data as a serious
// precision problem: short/common Indonesian first names (Lya, Titi, Linda, Setyowati, ...)
// collide constantly across 54k+ customers, so "name" alone produced 17,705 matches, the vast
// majority clearly different people at completely different addresses/phone prefixes (spot check:
// "Lya" 6281775xxxxxx matched to an unrelated "Lya" 6282184xxxxxx). Phone barely appearing (3
// matches) isn't a bug either — two customer *rows* essentially never share a phone in the first
// place, since upsertCustomer already unifies by phone at import time; this fallback exists
// specifically for the phone-changed case, where phone can't help by definition. Requiring name
// AND address to both clear their thresholds on the *same* candidate is real corroborating
// evidence a name collision alone can't fake — same person, not same first name.
//
// Candidates come from the preloaded name/address block indexes (see blockKey) instead of a
// per-order full-table query — re-querying+scanning the full customer table per order (the
// original design) meant a full-table IPC transfer *and* a full Levenshtein cross-product for
// every single first-time-customer order, which on a full historical backlog made a ~72k-order
// scan run at roughly 50-100 orders/minute — projected 12-24+ hours instead of the couple of
// minutes this preload-once, blocked version verified against a real prod DB copy.
function findIdentityMatch(
  order: Row, phoneIndex: Map<string, number>, nameBlocks: Map<string, CustomerRow[]>, addressBlocks: Map<string, CustomerRow[]>,
  nameThreshold: number, addressThreshold: number
): { matchedCustomerId: number, criteria: string, score: number } | null {
  const selfId = order.customer_id as number
  const phone = order.customer_phone as string | null
  if (phone) {
    const match = phoneIndex.get(phone)
    if (match != null && match !== selfId) return { matchedCustomerId: match, criteria: 'phone', score: 1 }
  }

  const brand = order.brand as string | null
  const name = String(order.customer_name ?? '')
  const address = String(order.customer_address ?? '')

  const candidates = new Map<number, CustomerRow>()
  for (const c of nameBlocks.get(blockKey(name)) ?? []) if (c.id !== selfId && c.brand === brand) candidates.set(c.id, c)
  for (const c of addressBlocks.get(blockKey(address)) ?? []) if (c.id !== selfId && c.brand === brand) candidates.set(c.id, c)

  for (const cand of candidates.values()) {
    const nameSim = similarity(name, cand.customer_name ?? '')
    if (nameSim < nameThreshold) continue
    const addrSim = similarity(address, cand.customer_address ?? '')
    if (addrSim < addressThreshold) continue
    return { matchedCustomerId: cand.id, criteria: 'name_address', score: Math.min(nameSim, addrSim) }
  }
  return null
}

export interface DetectionProgress { processed: number, total: number }
export interface DetectionOptions { shouldCancel?: () => boolean, onProgress?: (p: DetectionProgress) => void }

// Runs over the given order ids (never re-run on updates to an existing order, so a customer is
// never re-flagged just because their order status changed later — callers pass only
// newly-inserted or never-scanned rows). Processes in batches of 1000: each batch's orders only
// get dup_checked=1 once that batch's inserts are actually committed — so a cancel (or a crash)
// mid-run never marks an order "checked" that was never really analyzed, and each batch boundary
// is a clean resume point next time this runs. Batches also double as yield points (see
// yieldToEventLoop) so a long run doesn't freeze the UI thread throughout.
//
// Two signals, split by cost:
//  - "same_cs_new" / "different_cs_new": this order is tagged as a new lead (cs_new_name set)
//    but the customer it resolved to already has an earlier order — i.e. they're not actually
//    new. Comparing the incoming cs_new_name against the CS New who ran their very first order
//    is answered from a preloaded per-customer order history, no per-order query.
//  - "phone" / "name" / "address": this order really is the customer's first-ever order, so
//    there's nothing to compare against by customer_id — instead check whether they're a known
//    customer hiding behind a new phone number (fuzzy name/address match against the preloaded
//    customer directory). This is also why detection is a manual, on-demand analysis (Deteksi
//    Duplikasi > Analisis) rather than wired into warehouse import: the fuzzy fallback's cost
//    grows with the customer base, and running it inline would make every import slower over time.
export async function runDuplicateDetection(newOrderIds: number[], options: DetectionOptions = {}): Promise<number> {
  if (newOrderIds.length === 0) return 0
  const lead = getDB()
  const nameThreshold = Number((await getConfig('name_threshold')) ?? '0.85')
  const addressThreshold = Number((await getConfig('address_threshold')) ?? '0.80')

  const mappingRows = await lead.select<{ cs_new_name: string, cs_retention_name: string }[]>(
    `SELECT cs_new_name, cs_retention_name FROM cs_new_mappings WHERE is_active=1`
  )
  const mappingByCsNew = new Map(mappingRows.map(r => [r.cs_new_name, r.cs_retention_name]))

  // Customer directory + block indexes cost real seconds to build — loaded once for the whole
  // run (all batches share it), not per-batch.
  const allCustomers = await lead.select<CustomerRow[]>(
    `SELECT id, customer_name, customer_phone, customer_address, brand FROM customers`
  )
  const phoneIndex = new Map<string, number>()
  for (const c of allCustomers) if (c.customer_phone) phoneIndex.set(c.customer_phone, c.id)
  const nameBlocks = buildBlockIndex(allCustomers, 'customer_name')
  const addressBlocks = buildBlockIndex(allCustomers, 'customer_address')

  let totalFound = 0
  let processed = 0

  for (const batchIds of chunk(newOrderIds, BATCH_SIZE)) {
    if (options.shouldCancel?.()) break

    const orders: Row[] = []
    for (const idsChunk of chunk(batchIds, CHUNK_SIZE)) {
      const placeholders = idsChunk.map((_, i) => `$${i + 1}`).join(',')
      orders.push(...await lead.select<Row[]>(`SELECT * FROM orders WHERE id IN (${placeholders})`, idsChunk))
    }

    const customerIds = [...new Set(orders.map(o => o.customer_id).filter((id): id is number => id != null))]
    const historyByCustomer = new Map<number, OrderHistoryRow[]>()
    for (const idsChunk of chunk(customerIds, CHUNK_SIZE)) {
      const placeholders = idsChunk.map((_, i) => `$${i + 1}`).join(',')
      const rows = await lead.select<{ id: number, customer_id: number, cs_new_name: string | null, order_at: string | null }[]>(
        `SELECT id, customer_id, cs_new_name, order_at FROM orders WHERE customer_id IN (${placeholders}) ORDER BY order_at ASC`, idsChunk
      )
      for (const r of rows) {
        const list = historyByCustomer.get(r.customer_id) ?? []
        list.push({ id: r.id, cs_new_name: r.cs_new_name, order_at: r.order_at })
        historyByCustomer.set(r.customer_id, list)
      }
    }

    const inserts: InsertRow[] = []
    const needsFuzzy: Row[] = []

    for (const order of orders) {
      const customerId = order.customer_id as number | null
      if (!customerId) continue
      const csNewName = order.cs_new_name as string | null

      if (csNewName) {
        const history = historyByCustomer.get(customerId) ?? []
        const earliest = history.find(h => h.id !== order.id)
        if (earliest) {
          if (earliest.cs_new_name) {
            const criteria = earliest.cs_new_name === csNewName ? 'same_cs_new' : 'different_cs_new'
            inserts.push({ orderId: order.id as number, customerId, criteria, score: 1, csNewName, brand: order.brand as string | null })
          }
          continue
        }
      }

      if (order.leads === 'REPEAT' || !csNewName) continue
      needsFuzzy.push(order)
    }

    for (let i = 0; i < needsFuzzy.length; i++) {
      const order = needsFuzzy[i]
      const match = findIdentityMatch(order, phoneIndex, nameBlocks, addressBlocks, nameThreshold, addressThreshold)
      if (match) {
        inserts.push({
          orderId: order.id as number, customerId: match.matchedCustomerId, criteria: match.criteria, score: match.score,
          csNewName: order.cs_new_name as string, brand: order.brand as string | null,
        })
      }
      if (i > 0 && i % 200 === 0) await yieldToEventLoop()
    }

    for (const rowsChunk of chunk(inserts, CHUNK_SIZE)) {
      const values: unknown[] = []
      const placeholders = rowsChunk.map(r => {
        const base = values.length
        values.push(r.orderId, r.customerId, r.criteria, r.score, r.csNewName, mappingByCsNew.get(r.csNewName) ?? null, r.brand)
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7})`
      })
      await lead.execute(
        `INSERT INTO duplicate_detections (new_order_id, matched_customer_id, match_criteria, match_score, cs_new_name, cs_retention_name, brand)
         VALUES ${placeholders.join(',')}`,
        values
      )
    }

    // Mark checked only after this batch's inserts are actually committed.
    for (const idsChunk of chunk(batchIds, CHUNK_SIZE)) {
      const placeholders = idsChunk.map((_, i) => `$${i + 1}`).join(',')
      await lead.execute(`UPDATE orders SET dup_checked=TRUE WHERE id IN (${placeholders})`, idsChunk)
    }

    totalFound += inserts.length
    processed += batchIds.length
    options.onProgress?.({ processed, total: newOrderIds.length })
    await yieldToEventLoop()
  }

  return totalFound
}

// Orders not yet scanned: new-lead rows (cs_new_name set) that haven't run through
// runDuplicateDetection yet, whether they came from a warehouse import (which no longer
// scans inline) or predate this feature entirely.
export async function getUnscannedOrderCount(): Promise<number> {
  const [{ c }] = await getDB().select<{ c: number }[]>(
    `SELECT COUNT(*) as c FROM orders WHERE dup_checked=0 AND cs_new_name IS NOT NULL`
  )
  return c
}

export async function runDuplicateDetectionBacklog(options: DetectionOptions = {}): Promise<number> {
  const ids = await getDB().select<{ id: number }[]>(
    `SELECT id FROM orders WHERE dup_checked=0 AND cs_new_name IS NOT NULL`
  )
  return runDuplicateDetection(ids.map(r => r.id), options)
}
