import { useEffect, useState } from 'react'
import { getDB } from './db'
import { SKU_NAME_DICTIONARY } from './skuNameDictionary'

/**
 * Nama lengkap SKU per brand, urutan sumber: `sku_prices.product_name` (Pengaturan > Harga SKU, bisa
 * diubah Lead), lalu kamus tetap di skuNameDictionary.ts, lalu `products.name` (katalog POS, kodenya
 * jarang sama dengan kode Soscom). Kunci dibandingkan tanpa beda huruf besar/kecil.
 */
export async function getSkuNameMap(brand: string): Promise<Map<string, string>> {
  const rows = await getDB().select<{ sku: string, name: string, prio: number }[]>(
    `SELECT sku, product_name AS name, 1 AS prio FROM sku_prices
      WHERE brand = $1 AND product_name IS NOT NULL AND trim(product_name) != ''
     UNION ALL
     SELECT sku, name, 2 AS prio FROM products
      WHERE brand = $1 AND sku IS NOT NULL AND trim(sku) != '' AND trim(name) != ''
     ORDER BY prio`,
    [brand]
  )
  const map = new Map<string, string>()
  const put = (sku: string, name: string) => {
    const key = sku.trim().toUpperCase()
    if (!map.has(key)) map.set(key, name.trim())
  }
  for (const r of rows.filter(r => Number(r.prio) === 1)) put(r.sku, r.name)
  const dict = SKU_NAME_DICTIONARY[brand as keyof typeof SKU_NAME_DICTIONARY] ?? {}
  for (const [sku, name] of Object.entries(dict)) put(sku, name)
  for (const r of rows.filter(r => Number(r.prio) === 2)) put(r.sku, r.name)
  return map
}

/** Peta nama SKU dari kamus lokal saja (untuk halaman CS yang tidak memakai gateway SQL Lead). */
export function getDictionarySkuNameMap(brand?: string | null): Map<string, string> {
  const map = new Map<string, string>()
  const sources = brand === 'amura'
    ? [SKU_NAME_DICTIONARY.amura]
    : brand === 'reglow'
      ? [SKU_NAME_DICTIONARY.reglow]
      : [SKU_NAME_DICTIONARY.amura, SKU_NAME_DICTIONARY.reglow]
  for (const dict of sources) {
    for (const [sku, name] of Object.entries(dict)) {
      const key = sku.trim().toUpperCase()
      if (!map.has(key)) map.set(key, name.trim())
    }
  }
  return map
}

/** Nama SKU, atau null kalau belum ada di Pengaturan Harga SKU maupun katalog POS. */
export function skuNameOf(map: Map<string, string>, sku: string): string | null {
  const key = sku.trim().toUpperCase()
  const direct = map.get(key)
  if (direct) return direct
  // Hadiah ditulis Free-<kode> atau FREE-<kode>; namanya ikut kode dasarnya.
  if (key.startsWith('FREE-')) {
    const base = map.get(key.slice(5))
    if (base) return `Free ${base}`
  }
  return null
}

/** Peta nama SKU untuk brand aktif; kosong selama memuat atau kalau gagal (halaman tetap tampil kode). */
export function useSkuNames(brand: string | null | undefined): Map<string, string> {
  const [map, setMap] = useState<Map<string, string>>(() => new Map())
  useEffect(() => {
    if (!brand) { setMap(new Map()); return }
    let cancelled = false
    getSkuNameMap(brand)
      .then(m => { if (!cancelled) setMap(m) })
      .catch(() => { if (!cancelled) setMap(new Map()) })
    return () => { cancelled = true }
  }, [brand])
  return map
}
