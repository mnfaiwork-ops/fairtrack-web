export function formatRupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

export function normalizeProductName(name: string): string {
  return name.trim().toLowerCase()
}

/**
 * Rumus COD Fee aktual dari data FT Lead (99,8% order COD lintas semua kurir & brand):
 * 3% biaya COD + PPN 11% = 3,33% dihitung gross-up terhadap total tagihan COD.
 * cod_fee = floor(base * 0.0333 / (1 - 0.0333)).
 */
export const COD_FEE_RATE = 0.0333

export function calculateAutoCodFee(base: number): number {
  if (!Number.isFinite(base) || base <= 0) return 0
  return Math.floor((base * COD_FEE_RATE) / (1 - COD_FEE_RATE))
}

export interface TierPrices {
  display_price: number | null
  end_user_price: number | null
  level_1: number | null
  level_2: number | null
  level_3: number | null
  level_4: number | null
  level_5: number | null
}

export interface BulkProductRow extends TierPrices {
  name: string
  sku?: string | null
  category?: string | null
}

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
    cleaned = cleaned.replace(/\./g, '').replace(',', '.')
  } else if (hasComma) {
    const isThousandsGroupedComma = /^-?\d{1,3}(,\d{3})+$/.test(cleaned)
    cleaned = isThousandsGroupedComma ? cleaned.replace(/,/g, '') : cleaned.replace(',', '.')
  } else if (hasDot) {
    cleaned = cleaned.replace(/\./g, '')
  }

  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

function parseTextCell(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const s = String(value).trim()
  return s === '' ? null : s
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

export function parseProductTemplateRows(raw: Record<string, unknown>[]): BulkProductRow[] {
  return raw
    .filter(r => r['Nama Produk'] && String(r['Nama Produk']).trim())
    .map(r => ({
      name: String(r['Nama Produk']).trim(),
      sku: parseTextCell(r['SKU']),
      category: parseTextCell(r['Kategori']),
      display_price: parseNumericCell(r['Display Price']),
      end_user_price: parseNumericCell(r['End User Price']),
      level_1: parseNumericCell(r['Level 1']),
      level_2: parseNumericCell(r['Level 2']),
      level_3: parseNumericCell(r['Level 3']),
      level_4: parseNumericCell(r['Level 4']),
      level_5: parseNumericCell(r['Level 5']),
    }))
}

export type PriceTier = 'end_user_price' | 'level_1' | 'level_2' | 'level_3' | 'level_4' | 'level_5'

export const PRICE_TIERS: { id: PriceTier, label: string, column: string }[] = [
  { id: 'end_user_price', label: 'End User', column: 'End User Price' },
  { id: 'level_1', label: 'Level 1', column: 'Level 1' },
  { id: 'level_2', label: 'Level 2', column: 'Level 2' },
  { id: 'level_3', label: 'Level 3', column: 'Level 3' },
  { id: 'level_4', label: 'Level 4', column: 'Level 4' },
  { id: 'level_5', label: 'Level 5', column: 'Level 5' },
]

export function resolveTierPrice(
  prices: Partial<Record<PriceTier, number | null>>,
  tier: PriceTier,
  fallback?: number | null,
): number | null {
  const direct = prices[tier]
  if (direct != null && direct > 0) return direct
  if (tier !== 'end_user_price' && prices.end_user_price != null && prices.end_user_price > 0) {
    return prices.end_user_price
  }
  if (fallback != null && fallback > 0) return fallback
  return direct ?? null
}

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
  diskon: number
  ongkir: number
  diskonOngkir: number
  biayaPenanganan: number
  now: Date
}

const BRAND_LABEL: Record<string, string> = { amura: 'Amura', reglow: 'Reglow' }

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
  const diskonOngkir = Math.min(order.diskonOngkir, order.ongkir)
  const total = subtotal - order.diskon + order.ongkir - diskonOngkir + order.biayaPenanganan

  const itemBlocks = order.items.map((item, i) =>
    `${i + 1}. ${item.name} (x${item.qty})\n   = Total Paket: ${formatRupiah(item.lineTotal)}`
  )

  const feeLabel = order.paymentMethod === 'COD' ? 'Biaya COD' : 'Biaya Penanganan'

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
    `${feeLabel}: ${formatRupiah(order.biayaPenanganan)}`,
    `*TOTAL: ${formatRupiah(total)}*`,
  ].join('\n')
}

export type CatalogSheetKind = 'produk' | 'bundle'

export interface CatalogSheetTarget {
  kind: CatalogSheetKind
  brand: 'amura' | 'reglow'
}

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

export interface BulkBundleRow extends Partial<TierPrices> {
  name: string
  sku?: string | null
  category?: string | null
  totalPrice: number
  items: BulkBundleItem[]
}

export interface BundleTemplateParse {
  bundles: BulkBundleRow[]
  errors: string[]
}

export function parseBundleTemplateRows(raw: Record<string, unknown>[]): BundleTemplateParse {
  const groups = new Map<string, {
    name: string
    sku: string | null
    category: string | null
    prices: (number | null)[]
    tiers: Partial<TierPrices>
    items: BulkBundleItem[]
  }>()
  const order: string[] = []

  for (const row of raw) {
    const rawName = row['Nama Bundle']
    if (!rawName || !String(rawName).trim()) continue
    const name = String(rawName).trim()
    const key = name.toLowerCase()
    if (!groups.has(key)) {
      groups.set(key, { name, sku: null, category: null, prices: [], tiers: {}, items: [] })
      order.push(key)
    }
    const group = groups.get(key)!
    const sku = parseTextCell(row['SKU'])
    const category = parseTextCell(row['Campaign'] ?? row['Kategori'])
    if (sku && !group.sku) group.sku = sku
    if (category && !group.category) group.category = category

    const endUser = parseNumericCell(row['End User Price'])
    const legacy = parseNumericCell(row['Harga Bundle'])
    group.prices.push(endUser ?? legacy)

    const tierCols: [keyof TierPrices, string][] = [
      ['display_price', 'Display Price'],
      ['end_user_price', 'End User Price'],
      ['level_1', 'Level 1'],
      ['level_2', 'Level 2'],
      ['level_3', 'Level 3'],
      ['level_4', 'Level 4'],
      ['level_5', 'Level 5'],
    ]
    for (const [field, col] of tierCols) {
      const val = parseNumericCell(row[col])
      if (val != null && group.tiers[field] == null) {
        group.tiers[field] = val
      }
    }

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
      errors.push(`${group.name}: "End User Price / Harga Bundle" berbeda antar baris (${distinct.map(p => p ?? 'kosong').join(', ')}) — samakan dulu`)
      continue
    }
    const totalPrice = distinct[0] ?? group.tiers.level_1 ?? group.tiers.display_price ?? null
    if (totalPrice === null || !(totalPrice > 0)) {
      errors.push(`${group.name}: "Harga Bundle / End User Price" kosong atau bukan angka positif`)
      continue
    }
    if (group.items.length === 0) {
      errors.push(`${group.name}: tidak punya satu pun baris "Nama Produk"`)
      continue
    }
    bundles.push({
      name: group.name,
      sku: group.sku,
      category: group.category,
      totalPrice,
      ...group.tiers,
      end_user_price: group.tiers.end_user_price ?? totalPrice,
      items: group.items,
    })
  }

  return { bundles, errors }
}
