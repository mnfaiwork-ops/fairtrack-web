// Padanan posQueries.ts FT CS: katalog lewat /api/pos, workbook diurai di browser lalu dikirim sebagai JSON.
import * as XLSX from 'xlsx'
import { api, qs } from '../../web/api'
import {
  parseProductTemplateRows, parseBundleTemplateRows, parseCatalogSheetName,
  type BulkProductRow, type BulkBundleRow,
} from './posPure'

export interface Product {
  id: number
  brand: string
  name: string
  display_price: number | null
  end_user_price: number | null
  level_1: number | null
  level_2: number | null
  level_3: number | null
  level_4: number | null
  level_5: number | null
}

export type ProductInput = Omit<Product, 'id' | 'brand'>

export interface BundleItem {
  id: number
  bundle_id: number
  product_id: number
  product_name: string
  qty: number
  display_price: number | null
}

export interface Bundle {
  id: number
  brand: string
  name: string
  total_price: number
  items: BundleItem[]
}

export interface Catalog { products: Product[], bundles: Bundle[] }

export const getCatalog = (brand: string) => api.get<Catalog>(`/pos/catalog${qs({ brand })}`)

export const addProduct = (brand: string, input: ProductInput) =>
  api.post<{ id: number }>('/pos/products', { ...input, brand })

export const deactivateProduct = (id: number) => api.delete(`/pos/products/${id}`)

export const addBundle = (brand: string, name: string, totalPrice: number, items: { productId: number, qty: number }[]) =>
  api.post<{ id: number }>('/pos/bundles', {
    brand, name, total_price: totalPrice,
    items: items.map(i => ({ product_id: i.productId, qty: i.qty })),
  })

export const deactivateBundle = (id: number) => api.delete(`/pos/bundles/${id}`)

export interface CatalogProductGroup { brand: 'amura' | 'reglow', rows: BulkProductRow[] }
export interface CatalogBundleGroup { brand: 'amura' | 'reglow', rows: BulkBundleRow[] }

export interface CatalogFile {
  products: CatalogProductGroup[]
  bundles: CatalogBundleGroup[]
  /** Bundle yang tertulis di sheet tapi tidak terbaca: dilaporkan, tidak dibuang diam-diam. */
  bundleErrors: string[]
  /** Sheet yang namanya bukan "<Produk|Bundle> <Brand>", mis. README. */
  skippedSheets: string[]
  /** File format lama tanpa nama sheet yang dikenali: sheet pertama dianggap produk brand aktif. */
  legacy: boolean
  legacyProductRows: BulkProductRow[]
}

export async function readCatalogFile(file: File): Promise<CatalogFile> {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
  const products: CatalogProductGroup[] = []
  const bundles: CatalogBundleGroup[] = []
  const bundleErrors: string[] = []
  const skippedSheets: string[] = []

  for (const sheetName of wb.SheetNames) {
    const target = parseCatalogSheetName(sheetName)
    if (!target) {
      skippedSheets.push(sheetName)
      continue
    }
    const raw = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { raw: true, defval: null }) as Record<string, unknown>[]
    if (target.kind === 'produk') {
      products.push({ brand: target.brand, rows: parseProductTemplateRows(raw) })
    } else {
      const parsed = parseBundleTemplateRows(raw)
      bundles.push({ brand: target.brand, rows: parsed.bundles })
      bundleErrors.push(...parsed.errors.map(e => `${sheetName}: ${e}`))
    }
  }

  if (products.length === 0 && bundles.length === 0 && wb.SheetNames.length > 0) {
    const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { raw: true, defval: null }) as Record<string, unknown>[]
    const legacyProductRows = parseProductTemplateRows(raw)
    if (legacyProductRows.length > 0) {
      return { products: [], bundles: [], bundleErrors: [], skippedSheets: [], legacy: true, legacyProductRows }
    }
  }
  return { products, bundles, bundleErrors, skippedSheets, legacy: false, legacyProductRows: [] }
}

export interface CatalogImportResult {
  products: { brand: string, inserted: number, updated: number }[]
  bundles: { brand: string, inserted: number, updated: number, skipped: string[] }[]
}

export const importCatalog = (products: CatalogProductGroup[], bundles: CatalogBundleGroup[]) =>
  api.post<CatalogImportResult>('/pos/catalog/import', { products, bundles })
