import { getDB, getConfig, setConfig, refreshCustomerOrderStats } from './db'
import { RFM_VALID_ORDER_SQL } from './segmentLtv'
import { assignSegment, daysSince, quintileScores, RFM_RULES_VERSION, isFreshToday } from './rfmSegment'

interface CustomerAgg {
  customerId: number
  brand: string
  recencyDays: number
  frequency: number
  monetary: number
}

// One run at a time: a background refresh that read the orders before an import finished must not
// write its older result over the import's.
let queue: Promise<void> = Promise.resolve()
export function calculateRFM(): Promise<void> {
  const run = queue.then(runCalculateRFM)
  queue = run.catch(() => {})
  return run
}

// Segments depend on today's date, so they are recalculated once a day even without an import.
export async function ensureRfmFresh(): Promise<void> {
  try {
    const last = await getConfig('rfm_last_calculated_at')
    const rules = await getConfig('rfm_rules_version')
    if (rules === RFM_RULES_VERSION && isFreshToday(last, new Date())) return
    await calculateRFM()
  } catch (e) {
    console.error('RFM recalculation failed', e)
  }
}

async function runCalculateRFM(): Promise<void> {
  const d = getDB()
  // Every import path ends here, so the customer totals the segment filters read stay in step.
  await refreshCustomerOrderStats()
  const orders = await d.select<{ customer_id: number, total: number | null, order_at: string | null }[]>(
    `SELECT customer_id, total, order_at FROM orders
     WHERE ${RFM_VALID_ORDER_SQL}`
  )

  const byCustomer = new Map<number, { lastDate: string, count: number, spend: number }>()
  for (const o of orders) {
    // order_at, not complete_date: RFM recency measures "last time this customer ordered", not
    // "last time an order was completed" — matches fairtrack-cs's rfm.ts.
    const date = o.order_at
    if (!date) continue
    const entry = byCustomer.get(o.customer_id)
    if (!entry) {
      byCustomer.set(o.customer_id, { lastDate: date, count: 1, spend: o.total ?? 0 })
    } else {
      entry.count += 1
      entry.spend += o.total ?? 0
      if (date > entry.lastDate) entry.lastDate = date
    }
  }

  const now_iso = new Date().toISOString()
  // A customer whose orders were all cancelled or returned keeps no segment from an earlier run.
  await d.execute(
    `UPDATE customers SET rfm_r=NULL, rfm_f=NULL, rfm_m=NULL, rfm_segment=NULL, rfm_updated_at=$1
     WHERE rfm_segment IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM orders WHERE customer_id = customers.id AND ${RFM_VALID_ORDER_SQL})`,
    [now_iso]
  )

  if (byCustomer.size === 0) {
    await markCalculated(now_iso)
    return
  }

  const brands = await d.select<{ id: number, brand: string | null }[]>('SELECT id, brand FROM customers')
  const brandOf = new Map(brands.map(b => [b.id, b.brand ?? '']))
  const today = new Date()
  const aggs: CustomerAgg[] = Array.from(byCustomer.entries()).map(([customerId, v]) => ({
    customerId,
    brand: brandOf.get(customerId) ?? '',
    recencyDays: daysSince(v.lastDate, today),
    frequency: v.count,
    monetary: v.spend,
  }))

  // R and M scores rank a customer against their own brand only, so a newer brand is not scored
  // as "old" next to Amura's longer history. Segments do not use them; segments use the brand's
  // own recency thresholds (rfmSegment.ts thresholdsFor).
  const recencyScores: number[] = new Array(aggs.length)
  const monetaryScores: number[] = new Array(aggs.length)
  const byBrand = new Map<string, number[]>()
  aggs.forEach((a, i) => {
    const idx = byBrand.get(a.brand)
    if (idx) idx.push(i)
    else byBrand.set(a.brand, [i])
  })
  for (const idx of byBrand.values()) {
    const r = quintileScores(idx.map(i => -aggs[i].recencyDays))
    const m = quintileScores(idx.map(i => aggs[i].monetary))
    idx.forEach((i, k) => { recencyScores[i] = r[k]; monetaryScores[i] = m[k] })
  }

  // tauri-plugin-sql pulls a connection from a pool per execute() call, with no
  // guarantee two calls share a connection — so a BEGIN/COMMIT spanning multiple
  // execute() calls can start the transaction on one connection and try to commit
  // on another, which SQLite rejects ("cannot rollback - no transaction is active").
  // Batching each chunk into a single multi-row UPDATE keeps every write inside one
  // execute() call (one connection, one statement, implicitly atomic) while still
  // cutting tens of thousands of round-trips down to a couple hundred.
  const CHUNK_SIZE = 500
  for (let start = 0; start < aggs.length; start += CHUNK_SIZE) {
    const chunk = aggs.slice(start, start + CHUNK_SIZE)
    const values: (string | number)[] = []
    const rows = chunk.map((agg, j) => {
      const i = start + j
      const r = recencyScores[i], f = agg.frequency, m = monetaryScores[i]
      const segment = assignSegment(agg.recencyDays, agg.frequency, agg.brand)
      const base = values.length
      values.push(agg.customerId, r, f, m, segment, now_iso)
      return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6})`
    })
    await d.execute(
      // SQLite has no `AS v(col1, col2, ...)` derived-table column-alias-list syntax (that's
      // Postgres/standard SQL) — a bare VALUES clause gets implicit names column1, column2, ...
      `UPDATE customers SET rfm_r=v.column2, rfm_f=v.column3, rfm_m=v.column4, rfm_segment=v.column5, rfm_updated_at=CAST(v.column6 AS timestamptz)
       FROM (VALUES ${rows.join(',')}) AS v
       WHERE customers.id = v.column1`,
      values
    )
  }
  await markCalculated(now_iso)
}

async function markCalculated(now_iso: string): Promise<void> {
  await setConfig('rfm_last_calculated_at', now_iso)
  await setConfig('rfm_rules_version', RFM_RULES_VERSION)
}
