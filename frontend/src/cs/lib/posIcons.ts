/**
 * Klasifikasi jenis produk/bundle → ikon, dari kata kunci nama. MURNI —
 * tanpa DB / Tauri / React, supaya bisa dites headless.
 *
 * Urutan KIND_RULES penting: yang lebih atas menang. 'bundle' paling atas
 * supaya "PDRN BUNDLE CREAM + SERUM" jadi bundle, bukan cream.
 */

export type ProductKind =
  | 'bundle' | 'sunscreen' | 'serum' | 'toner' | 'wash' | 'cream'
  | 'moisturizer' | 'mask' | 'peeling' | 'treatment' | 'eye' | 'default'

export const KIND_RULES: { kind: ProductKind, keywords: string[] }[] = [
  { kind: 'bundle', keywords: ['bundle', 'paket'] },
  { kind: 'sunscreen', keywords: ['sunscreen', 'spf', 'uv '] },
  { kind: 'serum', keywords: ['serum'] },
  { kind: 'toner', keywords: ['toner', 'micellar'] },
  { kind: 'wash', keywords: ['wash', 'cleanser', 'foam', 'pore cleanser'] },
  { kind: 'cream', keywords: ['cream', 'krim'] },
  { kind: 'moisturizer', keywords: ['moisturizer', 'lotion', 'essence'] },
  { kind: 'mask', keywords: ['mask'] },
  { kind: 'peeling', keywords: ['peeling'] },
  { kind: 'treatment', keywords: ['spot', 'retinol'] },
  { kind: 'eye', keywords: ['eye'] },
]

export function classifyProduct(name: string): ProductKind {
  const n = (name ?? '').toLowerCase()
  if (n.trim() === '') return 'default'
  for (const rule of KIND_RULES) {
    if (rule.keywords.some(k => n.includes(k))) return rule.kind
  }
  return 'default'
}

/**
 * 2-3 jenis terbanyak (unik, urut jumlah terbanyak dulu) dari isi bundle.
 * Kosong → ['default'].
 */
export function classifyBundleItems(itemNames: string[]): ProductKind[] {
  if (!itemNames || itemNames.length === 0) return ['default']
  const counts = new Map<ProductKind, number>()
  for (const name of itemNames) {
    const kind = classifyProduct(name)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  // 'default' tidak dianggap jenis nyata; ikut terhitung kalau memang isinya aneh.
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([kind]) => kind)
}
