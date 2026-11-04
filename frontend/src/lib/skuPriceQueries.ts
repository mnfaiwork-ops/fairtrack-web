import { getDB } from './db'
import type { Brand } from './brandStore'
import { SKU_PRICE_UPSERT_SQL } from './cltvSql'

export interface SkuPriceRow { id: number, sku: string, product_name: string | null, end_user_price: number, is_gift: number }

// Release 1 edits only the base price row (spec A8), so this lists that row per SKU.
export async function listSkuPrices(brand: Brand): Promise<SkuPriceRow[]> {
  return getDB().select<SkuPriceRow[]>(
    `SELECT id, sku, product_name, end_user_price, is_gift FROM sku_prices
     WHERE brand = $1 AND valid_from = '2000-01-01' ORDER BY is_gift, sku COLLATE BINARY`, [brand])
}

export async function saveSkuPrice(brand: Brand, sku: string, productName: string | null, price: number, isGift: boolean): Promise<void> {
  const clean = sku.trim()
  if (!clean) throw new Error('SKU tidak boleh kosong')
  if (!isGift && !(price > 0)) throw new Error('Harga harus lebih dari 0, atau tandai sebagai gift')
  await getDB().execute(SKU_PRICE_UPSERT_SQL, [brand, clean, productName?.trim() || null, isGift ? 0 : price, isGift ? 1 : 0])
}

export async function deleteSkuPrice(id: number): Promise<void> {
  await getDB().execute(`DELETE FROM sku_prices WHERE id = $1`, [id])
}
