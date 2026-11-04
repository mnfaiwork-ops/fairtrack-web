export function formatRupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

export function normalizeProductName(name: string): string {
  return name.trim().toLowerCase()
}

export interface BulkProductRow {
  name: string
  display_price: number | null
  end_user_price: number | null
  level_1: number | null
  level_2: number | null
  level_3: number | null
  level_4: number | null
  level_5: number | null
}

// Handles both real numbers (from XLSX raw:true reads) and formatted text (CSV sources,
// text-typed cells, or "Rp 99.000" style strings). For strings we strip everything but
// digits/-/./ , then resolve the Indonesian convention — '.' as thousands separator,
// ',' as decimal separator — with one carve-out: a lone comma followed by exactly 3
// digits (grouped in 3s, e.g. "150,000" or "1,234,567") reads as a US-formatted thousands
// separator instead, since a genuine Indonesian decimal comma is never grouped that way.
function parseNumericCell(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null

  const str = String(value).trim()
  if (str === '') return null
  let cleaned = str.replace(/[^0-9.,-]/g, '')
  if (cleaned === '' || cleaned === '-') return null

  const hasDot = cleaned.includes('.')
  const hasComma = cleaned.includes(',')

  if (hasDot && hasComma) {
    // "99.500,50" -> strip dot thousands separators, comma becomes the decimal point.
    cleaned = cleaned.replace(/\./g, '').replace(',', '.')
  } else if (hasComma) {
    const isThousandsGroupedComma = /^-?\d{1,3}(,\d{3})+$/.test(cleaned)
    cleaned = isThousandsGroupedComma ? cleaned.replace(/,/g, '') : cleaned.replace(',', '.')
  } else if (hasDot) {
    // "150.000" -> Indonesian thousands separator.
    cleaned = cleaned.replace(/\./g, '')
  }

  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

export function parseNonNegative(value: string | number | null | undefined, fallback: number): number {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'string' && value.trim() === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

export function parsePositiveInt(value: string | number | null | undefined, fallback: number): number {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'string' && value.trim() === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) && n > 0 && Number.isInteger(n) ? n : fallback
}

// Rows come from XLSX.utils.sheet_to_json({ raw: true, defval: null }) so numeric-looking
// cells arrive as real numbers; parseNumericCell also tolerates formatted text (CSV sources,
// text-typed cells) as a fallback. Rows with a blank "Nama Produk" are skipped (blank
// trailing rows are common in hand-edited spreadsheets).
export function parseProductTemplateRows(raw: Record<string, unknown>[]): BulkProductRow[] {
  return raw
    .filter(r => r['Nama Produk'] && String(r['Nama Produk']).trim())
    .map(r => ({
      name: String(r['Nama Produk']).trim(),
      display_price: parseNumericCell(r['Display Price']),
      // Older catalog files have no such column; the cell reads undefined and lands as null,
      // which is exactly what a product with no end-user price should store.
      end_user_price: parseNumericCell(r['End User Price']),
      level_1: parseNumericCell(r['Level 1']),
      level_2: parseNumericCell(r['Level 2']),
      level_3: parseNumericCell(r['Level 3']),
      level_4: parseNumericCell(r['Level 4']),
      level_5: parseNumericCell(r['Level 5']),
    }))
}

/**
 * The price columns a product carries, in the order CS picks them in the Pesanan tab.
 *
 * "End User" leads because it is the everyday case — a walk-in customer — and the reseller
 * tiers follow. Shared with the catalog template builder so the workbook's column headers and
 * the dropdown can never drift apart.
 */
export type PriceTier = 'end_user_price' | 'level_1' | 'level_2' | 'level_3' | 'level_4' | 'level_5'

export const PRICE_TIERS: { id: PriceTier, label: string, column: string }[] = [
  { id: 'end_user_price', label: 'End User', column: 'End User Price' },
  { id: 'level_1', label: 'Level 1', column: 'Level 1' },
  { id: 'level_2', label: 'Level 2', column: 'Level 2' },
  { id: 'level_3', label: 'Level 3', column: 'Level 3' },
  { id: 'level_4', label: 'Level 4', column: 'Level 4' },
  { id: 'level_5', label: 'Level 5', column: 'Level 5' },
]

export function sumBundleOriginalPrice(items: { display_price: number | null, qty: number }[]): number {
  return items.reduce((sum, item) => sum + (item.display_price ?? 0) * item.qty, 0)
}

export interface OrderLineItem {
  name: string
  qty: number
  lineTotal: number
}

export interface OrderRecapInput {
  brand: string
  paymentMethod: 'Transfer' | 'COD'
  items: OrderLineItem[]
  /** Discount on the goods. */
  diskon: number
  ongkir: number
  /**
   * Discount on shipping, kept apart from `diskon` rather than folded into it or netted off
   * `ongkir`. Free-shipping promos are budgeted and reported separately from product discounts,
   * and a customer who sees "Ongkir: Rp 25.000 / Diskon Ongkir: -Rp 25.000" reads it as a perk;
   * a silent "Ongkir: Rp 0" reads as if shipping were never charged at all.
   * Capped against `ongkir` at render time so a stale value can never make the total negative.
   */
  diskonOngkir: number
  biayaPenanganan: number
  now: Date
}

const BRAND_LABEL: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }

// Falls back to title-casing an unrecognized brand string instead of returning undefined —
// the recap header must never read "*undefined Official Whatsapp*".
function brandLabel(brand: string): string {
  const known = BRAND_LABEL[brand]
  if (known) return known
  return brand.length === 0 ? brand : brand[0].toUpperCase() + brand.slice(1).toLowerCase()
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

// "DD/MM/YY, HH.mm", selalu WIB walau jam laptop CS berbeda zona.
export function formatRecapTimestamp(d: Date): string {
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000)
  const day = pad2(wib.getUTCDate())
  const month = pad2(wib.getUTCMonth() + 1)
  const year = pad2(wib.getUTCFullYear() % 100)
  const hour = pad2(wib.getUTCHours())
  const minute = pad2(wib.getUTCMinutes())
  return `${day}/${month}/${year}, ${hour}.${minute}`
}

export function buildOrderRecapText(order: OrderRecapInput): string {
  const subtotal = order.items.reduce((sum, item) => sum + item.lineTotal, 0)
  // A shipping discount can only ever cancel the shipping fee, never pay toward the goods: CS
  // typing 50.000 against a 25.000 ongkir means "gratis ongkir", not "and 25.000 off the order".
  const diskonOngkir = Math.min(order.diskonOngkir, order.ongkir)
  const total = subtotal - order.diskon + order.ongkir - diskonOngkir + order.biayaPenanganan

  const itemBlocks = order.items.map((item, i) =>
    `${i + 1}. ${item.name} (x${item.qty})\n   = Total Paket: ${formatRupiah(item.lineTotal)}`
  )

  return [
    `*${brandLabel(order.brand)} Official Whatsapp*`,
    'Rincian Pesanan',
    formatRecapTimestamp(order.now),
    `Metode Pembayaran: ${order.paymentMethod}`,
    '__________________',
    '',
    itemBlocks.join('\n\n'),
    '',
    `Subtotal: ${formatRupiah(subtotal)}`,
    `Diskon: -${formatRupiah(order.diskon)}`,
    `Ongkir: ${formatRupiah(order.ongkir)}`,
    `Diskon Ongkir: -${formatRupiah(diskonOngkir)}`,
    `Biaya Penanganan: ${formatRupiah(order.biayaPenanganan)}`,
    `*TOTAL: ${formatRupiah(total)}*`,
  ].join('\n')
}

export type CatalogSheetKind = 'produk' | 'bundle'

export interface CatalogSheetTarget {
  kind: CatalogSheetKind
  brand: 'amura' | 'reglow'
}

// A catalog workbook says which brand and which kind of rows a sheet holds through its own
// name — "Produk Amura", "Bundle Reglow". Anything else (a README, a scratch tab) returns
// null so the caller can report it as skipped rather than guess at its contents.
// Matching is case- and whitespace-insensitive because these names get retyped by hand.
export function parseCatalogSheetName(sheetName: string): CatalogSheetTarget | null {
  const normalized = sheetName.trim().toLowerCase().replace(/\s+/g, ' ')
  const match = /^(produk|bundle) (amura|reglow)$/.exec(normalized)
  if (!match) return null
  return { kind: match[1] as CatalogSheetKind, brand: match[2] as 'amura' | 'reglow' }
}

export interface BulkBundleItem {
  productName: string
  qty: number
}

export interface BulkBundleRow {
  name: string
  totalPrice: number
  items: BulkBundleItem[]
}

export interface BundleTemplateParse {
  bundles: BulkBundleRow[]
  errors: string[]
}

// The bundle sheet is flat — one row per contained product, with the bundle's name and total
// price repeated on every one of its rows. That shape is far easier to hand-edit than a pair
// of linked sheets, but it means the same bundle's price is stated several times, so a typo in
// any one of them has to be caught here rather than silently resolved to whichever row won.
// Rows are grouped by trimmed bundle name, keeping first-appearance order.
export function parseBundleTemplateRows(raw: Record<string, unknown>[]): BundleTemplateParse {
  const groups = new Map<string, { name: string, prices: (number | null)[], items: BulkBundleItem[] }>()
  const order: string[] = []

  for (const row of raw) {
    const rawName = row['Nama Bundle']
    if (!rawName || !String(rawName).trim()) continue
    const name = String(rawName).trim()
    const key = name.toLowerCase()
    if (!groups.has(key)) {
      groups.set(key, { name, prices: [], items: [] })
      order.push(key)
    }
    const group = groups.get(key)!
    group.prices.push(parseNumericCell(row['Harga Bundle']))

    const rawProduct = row['Nama Produk']
    if (rawProduct && String(rawProduct).trim()) {
      group.items.push({
        productName: String(rawProduct).trim(),
        qty: parsePositiveInt(row['Qty'] as string | number | null | undefined, 1),
      })
    }
  }

  const bundles: BulkBundleRow[] = []
  const errors: string[] = []

  for (const key of order) {
    const group = groups.get(key)!
    const distinct = [...new Set(group.prices)]
    if (distinct.length > 1) {
      errors.push(`${group.name}: "Harga Bundle" berbeda antar baris (${distinct.map(p => p ?? 'kosong').join(', ')}) — samakan dulu`)
      continue
    }
    const totalPrice = distinct[0]
    if (totalPrice === null || !(totalPrice > 0)) {
      errors.push(`${group.name}: "Harga Bundle" kosong atau bukan angka positif`)
      continue
    }
    if (group.items.length === 0) {
      errors.push(`${group.name}: tidak punya satu pun baris "Nama Produk"`)
      continue
    }
    bundles.push({ name: group.name, totalPrice, items: group.items })
  }

  return { bundles, errors }
}
