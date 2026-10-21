import * as XLSX from 'xlsx'
import { readFile } from '@tauri-apps/plugin-fs'
import { getConfig, getDB } from './db'
import { isRetentionRow, isRosterOnlyBrand, loadRetentionRoster } from './csRules'

export interface ParsedOrder {
  order_id: string | null
  reference_no: string | null
  order_at: string | null
  created_at_wh: string | null
  leads: string | null
  cs_raw: string | null
  cs_new_name: string | null
  cs_retention_name: string | null
  customer_name: string | null
  customer_phone: string | null
  customer_address: string | null
  customer_district: string | null
  product_summary: string | null
  qty: number | null
  product_price: number | null
  shipping_fee: number | null
  cod_fee: number | null
  discount: number | null
  discount_shipping_fee: number | null
  discount_promotion: number | null
  promotion: string | null
  other_fee: number | null
  total: number | null
  payment_method: string | null
  courier_type: string | null
  courier: string | null
  courier_services: string | null
  warehouse: string | null
  awb: string | null
  status_order: string | null
  status_fulfillment: string | null
  note: string | null
  reason_return: string | null
  brand: string | null
}

const COLUMN_MAP: Record<string, keyof ParsedOrder> = {
  'Order ID': 'order_id',
  'Reference No': 'reference_no',
  'Order At': 'order_at',
  'Created': 'created_at_wh',
  'Leads': 'leads',
  'Customer Service': 'cs_raw',
  'Customer Name': 'customer_name',
  'Customer Phone': 'customer_phone',
  'Customer Address': 'customer_address',
  'Customer District': 'customer_district',
  'Product Summary': 'product_summary',
  'Qty': 'qty',
  'Product Price': 'product_price',
  'Shipping Fee': 'shipping_fee',
  'Cod Fee': 'cod_fee',
  'Discount': 'discount',
  'Discount Shipping Fee': 'discount_shipping_fee',
  'Discount Promotion': 'discount_promotion',
  'Promotion': 'promotion',
  'Other Fee': 'other_fee',
  'Total': 'total',
  'Payment Method': 'payment_method',
  'Courier Type': 'courier_type',
  'Courier': 'courier',
  'Courier Services': 'courier_services',
  'Warehouse': 'warehouse',
  'Awb': 'awb',
  'Status Order': 'status_order',
  'Status Fulfillment': 'status_fulfillment',
  'Note': 'note',
  'Reason Return': 'reason_return',
}

const NUMERIC_FIELDS = new Set<keyof ParsedOrder>([
  'qty', 'product_price', 'shipping_fee', 'cod_fee', 'discount',
  'discount_shipping_fee', 'discount_promotion', 'other_fee', 'total',
])

export function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = '62' + digits.slice(1)
  else if (digits.startsWith('8')) digits = '62' + digits
  return digits
}

// Some real SKUs (AMTS, AMBS, AMPDRNBDL, ...) drop the dash convention entirely (confirmed
// Amura-only, no brand collision) — matching only the exact "AM-" form left 3781 orders with
// brand=NULL, which then had to be guessed from the customer's other orders (backfillBrand in
// db.ts) and could guess wrong for a genuinely cross-brand customer. Falling back to the
// dash-stripped prefix catches both forms without loosening the match for anything else.
function matchesPrefix(sku: string, prefix: string): boolean {
  if (sku.startsWith(prefix)) return true
  const bare = prefix.replace(/-+$/, '')
  return bare.length > 0 && sku.startsWith(bare)
}

/**
 * The first item in a "<qty> <SKU>, <qty> <SKU>, ..." summary whose SKU carries a brand prefix,
 * together with the brand it decided. Returns the SKU in the same normalised form the match was
 * made on (upper-cased, leading "FREE-" stripped) so a caller showing it to the user shows the code
 * that actually did the deciding — the FIRST item is very often not that one: 1,044 orders lead
 * with an unprefixed item such as "1 TAS" (merch) before their real product.
 */
export function detectBrandItem(
  productSummary: string, amuraPrefix: string, reglowPrefix: string,
): { brand: 'amura' | 'reglow', sku: string } | null {
  for (const item of productSummary.split(',')) {
    const sku = item.trim().split(/\s+/).slice(1).join(' ').toUpperCase().replace(/^FREE-/, '')
    if (matchesPrefix(sku, amuraPrefix)) return { brand: 'amura', sku }
    if (matchesPrefix(sku, reglowPrefix)) return { brand: 'reglow', sku }
  }
  return null
}

export function detectBrand(productSummary: string, amuraPrefix: string, reglowPrefix: string): string | null {
  return detectBrandItem(productSummary, amuraPrefix, reglowPrefix)?.brand ?? null
}

export async function parseWarehouseFile(filePath: string): Promise<ParsedOrder[]> {
  const data = await readFile(filePath)
  const wb = XLSX.read(data, { type: 'array', cellDates: true })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json(ws, { raw: false, defval: null }) as Record<string, string | null>[]

  const amuraPrefix = ((await getConfig('amura_prefix')) ?? 'AM-').toUpperCase()
  const reglowPrefix = ((await getConfig('reglow_prefix')) ?? 'RG-').toUpperCase()
  const roster = await loadRetentionRoster()

  return raw.map(row => {
    const order: Record<string, unknown> = {}
    for (const [col, field] of Object.entries(COLUMN_MAP)) {
      const value = row[col] ?? null
      order[field] = NUMERIC_FIELDS.has(field) && value !== null ? Number(value) : value
    }

    order.brand = detectBrand(String(order.product_summary || ''), amuraPrefix, reglowPrefix)

    const csRaw = String(order.cs_raw || '').trim()
    const retentionRow = isRetentionRow(order.leads as string | null, order.brand as string | null, csRaw, roster)
    order.cs_new_name = retentionRow ? null : (csRaw || null)
    order.cs_retention_name = retentionRow ? (csRaw || null) : null

    if (order.customer_phone) {
      order.customer_phone = normalizePhone(String(order.customer_phone))
    }

    return order as unknown as ParsedOrder
  })
}

// One-time-effective, idempotent: re-detects brand from product_summary for every order using
// the current (possibly since-fixed) prefix rules, and overwrites brand whenever detection
// disagrees with what's stored — including a non-null value, since that may have come from
// db.ts's backfillBrand() guessing off an unrelated order for the same customer rather than
// this order's own SKU. Only ever moves an order toward a real detected brand; leaves brand
// alone when detection still can't tell (no recognizable SKU in this order specifically).
export async function redetectOrderBrands(): Promise<void> {
  const d = getDB()
  const amuraPrefix = ((await getConfig('amura_prefix')) ?? 'AM-').toUpperCase()
  const reglowPrefix = ((await getConfig('reglow_prefix')) ?? 'RG-').toUpperCase()

  const orders = await d.select<{ id: number, product_summary: string | null, brand: string | null }[]>(
    `SELECT id, product_summary, brand FROM orders WHERE product_summary IS NOT NULL`
  )

  const toUpdate: { id: number, brand: string }[] = []
  for (const o of orders) {
    const detected = detectBrand(o.product_summary!, amuraPrefix, reglowPrefix)
    if (detected && detected !== o.brand) toUpdate.push({ id: o.id, brand: detected })
  }
  if (toUpdate.length === 0) return

  const CHUNK_SIZE = 500
  for (let start = 0; start < toUpdate.length; start += CHUNK_SIZE) {
    const rowsChunk = toUpdate.slice(start, start + CHUNK_SIZE)
    const values: (string | number)[] = []
    const placeholders = rowsChunk.map(r => {
      const base = values.length
      values.push(r.id, r.brand)
      return `($${base + 1},$${base + 2})`
    })
    await d.execute(
      `UPDATE orders SET brand=v.column2 FROM (VALUES ${placeholders.join(',')}) AS v WHERE orders.id = v.column1`,
      values
    )
  }
}

// One-time-effective, idempotent: recomputes cs_new_name / cs_retention_name for every order using
// the current brand and the current retention roster.
//
// Needed because the split is frozen at parse time from `order.brand` (see parseWarehouseFile),
// while redetectOrderBrands() corrects orders.brand afterwards and never revisits the CS columns —
// so an order whose brand was fixed kept the split computed under the wrong brand's rule. It also
// re-applies the roster to rows imported before the roster existed.
//
// Run it AFTER redetectOrderBrands() AND backfillBrand(), never before: it reads orders.brand and
// skips rows that have none, so running it earlier both classifies against a brand that is about to
// change and leaves every just-backfilled row unclassified until the following launch.
//
// What it changed is persisted by the caller (App.tsx) into app_config, because every rewritten row
// is a revenue attribution moving and console output is unreadable in the shipped AppImage.
export interface CsSplitRewrite {
  /** Rows written. */
  total: number
  /** `"<brand>:<from>-><to>"` -> count, where from/to are 'retention' | 'new' | 'none'. */
  moves: Record<string, number>
}

function splitSide(csNew: string | null, csRetention: string | null): 'retention' | 'new' | 'none' {
  if (csRetention !== null) return 'retention'
  return csNew !== null ? 'new' : 'none'
}

export async function reclassifyOrderCsSplit(): Promise<CsSplitRewrite> {
  const d = getDB()
  const roster = await loadRetentionRoster()
  if (roster.size === 0) return { total: 0, moves: {} }

  const orders = await d.select<{ id: number, leads: string | null, brand: string | null, cs_raw: string | null, cs_new_name: string | null, cs_retention_name: string | null }[]>(
    `SELECT id, leads, brand, cs_raw, cs_new_name, cs_retention_name FROM orders WHERE brand IS NOT NULL`
  )

  const toUpdate: { id: number, csNew: string | null, csRetention: string | null }[] = []
  const moves: Record<string, number> = {}
  for (const o of orders) {
    // A brand with no active pairings tells us nothing, so leave its rows alone. Rewriting them
    // would null out cs_retention_name for the whole brand - and so drop it out of the revenue
    // scope - the moment someone clears that brand's mappings in Pengaturan. (removeCsNewMapping
    // is a soft delete, so this is one is_active=0 away, and the global roster.size check above
    // cannot catch it while the OTHER brand still has pairings.)
    if (!o.brand || !roster.has(o.brand)) continue
    const csRaw = (o.cs_raw ?? '').trim()
    const retention = isRetentionRow(o.leads, o.brand, csRaw, roster)
    const csNew = retention ? null : (csRaw || null)
    const csRetention = retention ? (csRaw || null) : null
    // For a roster-only brand (reglow) this pass may ADD a retention attribution but never REMOVE
    // one. The roster is that brand's only signal, and it is user-editable: reassigning or deleting
    // a single pairing in Pengaturan drops a retention CS off the roster, and without this guard the
    // next launch would silently null every order that CS ever handled out of cs_retention_name -
    // i.e. out of the revenue scope entirely (measured: 3,620 orders / Rp 1.19 B for one CS). Roster
    // absence is not positive evidence that a historical attribution was wrong. Amura is exempt
    // because its `leads` signal is stored on the order and does not move when the roster is edited.
    //
    // Cost of the guard: an order whose retention attribution really is wrong stays wrong until its
    // cs_raw or brand is corrected. One such row exists today (185537, 1 order / Rp 14,500), and its
    // actual defect is a stale backfilled brand, not the split.
    if (csRetention === null && o.cs_retention_name !== null && isRosterOnlyBrand(o.brand)) continue
    if (csNew !== o.cs_new_name || csRetention !== o.cs_retention_name) {
      toUpdate.push({ id: o.id, csNew, csRetention })
      const move = `${o.brand}:${splitSide(o.cs_new_name, o.cs_retention_name)}->${splitSide(csNew, csRetention)}`
      moves[move] = (moves[move] ?? 0) + 1
    }
  }
  if (toUpdate.length === 0) return { total: 0, moves: {} }

  const CHUNK_SIZE = 500
  for (let start = 0; start < toUpdate.length; start += CHUNK_SIZE) {
    const rowsChunk = toUpdate.slice(start, start + CHUNK_SIZE)
    const values: (string | number | null)[] = []
    const placeholders = rowsChunk.map(r => {
      const base = values.length
      values.push(r.id, r.csNew, r.csRetention)
      return `($${base + 1},$${base + 2},$${base + 3})`
    })
    await d.execute(
      `UPDATE orders SET cs_new_name=v.column2, cs_retention_name=v.column3
       FROM (VALUES ${placeholders.join(',')}) AS v WHERE orders.id = v.column1`,
      values
    )
  }
  return { total: toUpdate.length, moves }
}

export async function extractCsNames(filePath: string): Promise<{
  allNames: string[]
  retentionNames: string[]
  newNames: string[]
}> {
  const orders = await parseWarehouseFile(filePath)
  const retention = new Set<string>()
  const csNew = new Set<string>()

  for (const o of orders) {
    if (o.cs_retention_name) retention.add(o.cs_retention_name.trim())
    if (o.cs_new_name) csNew.add(o.cs_new_name.trim())
  }

  const allNames = Array.from(new Set([...retention, ...csNew])).sort()
  return {
    allNames,
    retentionNames: Array.from(retention).sort(),
    newNames: Array.from(csNew).sort(),
  }
}
