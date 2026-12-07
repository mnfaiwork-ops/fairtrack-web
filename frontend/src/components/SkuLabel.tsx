import { skuNameOf } from '../lib/skuNames'

/** Nama produk di atas, kode SKU kecil di bawahnya. Tanpa nama: kode saja, seperti sebelumnya. */
export function SkuLabel({ sku, names }: { sku: string, names: Map<string, string> }) {
  const name = skuNameOf(names, sku)
  if (!name) return <span className="font-mono">{sku}</span>
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
      <span style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{name}</span>
      <span className="font-mono" style={{ fontSize: 11, fontWeight: 400, color: 'var(--color-text-secondary)' }}>{sku}</span>
    </span>
  )
}

/** Untuk daftar sebaris (mis. "Sering lanjut ke"): nama kalau ada, kode kalau belum. */
export function skuShort(sku: string, names: Map<string, string>): string {
  return skuNameOf(names, sku) ?? sku
}
