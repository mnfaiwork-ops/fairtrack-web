// Padanan posQueries.ts FT CS: katalog lewat /api/pos, workbook diurai di browser lalu dikirim sebagai JSON.
import * as XLSX from 'xlsx'
import { api, qs } from '../../web/api'
import {
  parseProductTemplateRows, parseBundleTemplateRows, parseCatalogSheetName,
  type BulkProductRow, type BulkBundleRow, type TierPrices,
} from './posPure'

export interface Product extends TierPrices {
  id: number
  brand: string
  name: string
  sku: string | null
  category: string | null
  image_path: string | null
}

export type ProductInput = Omit<Product, 'id' | 'brand'>

export interface BundleItem {
  id: number
  bundle_id: number
  product_id: number
  product_name: string
  product_sku: string | null
  product_image_path: string | null
  qty: number
  display_price: number | null
}

export interface Bundle extends TierPrices {
  id: number
  brand: string
  name: string
  sku: string | null
  category: string | null
  image_path: string | null
  total_price: number
  items: BundleItem[]
}

export interface BundleInput extends TierPrices {
  name: string
  sku: string | null
  category: string | null
  image_path: string | null
  total_price?: number | null
  items: { productId: number, qty: number }[]
}

export interface Catalog { products: Product[], bundles: Bundle[] }

const catalogCache = new Map<string, Catalog>()

export function getCachedCatalog(brand: string): Catalog | null {
  return catalogCache.get(brand) ?? null
}

export function invalidateCatalogCache(brand?: string): void {
  if (brand) catalogCache.delete(brand)
  else catalogCache.clear()
}

export async function getCatalog(brand: string): Promise<Catalog> {
  const res = await api.get<Catalog>(`/pos/catalog${qs({ brand })}`)
  catalogCache.set(brand, res)
  return res
}

export const addProduct = async (brand: string, input: ProductInput) => {
  const res = await api.post<{ id: number }>('/pos/products', { ...input, brand })
  invalidateCatalogCache(brand)
  return res
}

export const updateProduct = async (id: number, input: ProductInput) => {
  const res = await api.put<Product>(`/pos/products/${id}`, input)
  invalidateCatalogCache()
  return res
}

export const deactivateProduct = async (id: number) => {
  const res = await api.delete(`/pos/products/${id}`)
  invalidateCatalogCache()
  return res
}

export const addBundle = async (brand: string, input: BundleInput) => {
  const res = await api.post<{ id: number }>('/pos/bundles', {
    brand,
    name: input.name,
    sku: input.sku,
    category: input.category,
    image_path: input.image_path,
    total_price: input.total_price ?? input.end_user_price ?? input.level_1 ?? input.display_price ?? 0,
    display_price: input.display_price,
    end_user_price: input.end_user_price,
    level_1: input.level_1,
    level_2: input.level_2,
    level_3: input.level_3,
    level_4: input.level_4,
    level_5: input.level_5,
    items: input.items.map(i => ({ product_id: i.productId, qty: i.qty })),
  })
  invalidateCatalogCache(brand)
  return res
}

export const updateBundle = async (id: number, input: BundleInput) => {
  const res = await api.put<Bundle>(`/pos/bundles/${id}`, {
    name: input.name,
    sku: input.sku,
    category: input.category,
    image_path: input.image_path,
    total_price: input.total_price ?? input.end_user_price ?? input.level_1 ?? input.display_price ?? 0,
    display_price: input.display_price,
    end_user_price: input.end_user_price,
    level_1: input.level_1,
    level_2: input.level_2,
    level_3: input.level_3,
    level_4: input.level_4,
    level_5: input.level_5,
    items: input.items.map(i => ({ product_id: i.productId, qty: i.qty })),
  })
  invalidateCatalogCache()
  return res
}

export const deactivateBundle = async (id: number) => {
  const res = await api.delete(`/pos/bundles/${id}`)
  invalidateCatalogCache()
  return res
}

export async function uploadPosImage(brand: string, file: File, slug?: string): Promise<{ image_path: string, bytes: number }> {
  const form = new FormData()
  form.append('brand', brand)
  form.append('image', file)
  if (slug) form.append('slug', slug)
  return api.postForm<{ image_path: string, bytes: number }>('/pos/upload-image', form)
}

export interface CatalogProductGroup { brand: 'amura' | 'reglow', rows: BulkProductRow[] }
export interface CatalogBundleGroup { brand: 'amura' | 'reglow', rows: BulkBundleRow[] }

export interface CatalogFile {
  products: CatalogProductGroup[]
  bundles: CatalogBundleGroup[]
  bundleErrors: string[]
  skippedSheets: string[]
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

export const importCatalog = async (products: CatalogProductGroup[], bundles: CatalogBundleGroup[]) => {
  const res = await api.post<CatalogImportResult>('/pos/catalog/import', { products, bundles })
  invalidateCatalogCache()
  return res
}
