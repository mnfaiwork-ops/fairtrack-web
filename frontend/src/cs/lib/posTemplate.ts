import * as XLSX from 'xlsx'
import { PRICE_TIERS } from './posPure'

export const PRODUCT_HEADERS = ['Nama Produk', 'SKU', 'Kategori', 'Display Price', ...PRICE_TIERS.map(t => t.column)]
export const BUNDLE_HEADERS = ['Nama Bundle', 'SKU', 'Campaign', 'Display Price', ...PRICE_TIERS.map(t => t.column), 'Nama Produk', 'Qty']

const BRANDS: { key: 'amura' | 'reglow', label: string }[] = [
  { key: 'amura', label: 'Amura' },
  { key: 'reglow', label: 'Reglow' },
]

const SAMPLE_PRODUCTS: Record<string, (string | number)[][]> = {
  amura: [
    ['Amura New Gold Serum 20ml', 'AM-NGS-20', 'Serum', 169000, 99000, 89000, 93000, 95000, 98000, 100000],
    ['Amura HydraGlow Pro-Age Cream 30g', 'AM-HDC-30', 'Moisturizer', 154000, 100000, 90000, 93000, 95000, 97000, 100000],
  ],
  reglow: [
    ['Reglow New Intensive Whitening Night Cream 20g', 'RG-NC-20', 'Cream', 114000, 95000, 76000, 82000, 85000, 89000, 93000],
    ['Reglow New Skin Purifying & Cleansing Facial Wash 90ml', 'RG-FW-90', 'Facial Wash', 102000, 85000, 68000, 73000, 76000, 80000, 84000],
  ],
}

const SAMPLE_BUNDLES: Record<string, (string | number)[][]> = {
  amura: [
    ['Paket Glow Harian', 'BND-AM-1', 'Gebyar Des', 323000, 189000, 170000, 175000, 180000, 184000, 187000, 'Amura New Gold Serum 20ml', 1],
    ['Paket Glow Harian', 'BND-AM-1', 'Gebyar Des', 323000, 189000, 170000, 175000, 180000, 184000, 187000, 'Amura HydraGlow Pro-Age Cream 30g', 1],
  ],
  reglow: [
    ['Paket Rawat Malam', 'BND-RG-1', 'Reglow Cuantik', 216000, 169000, 144000, 152000, 158000, 163000, 167000, 'Reglow New Intensive Whitening Night Cream 20g', 1],
    ['Paket Rawat Malam', 'BND-RG-1', 'Reglow Cuantik', 216000, 169000, 144000, 152000, 158000, 163000, 167000, 'Reglow New Skin Purifying & Cleansing Facial Wash 90ml', 1],
  ],
}

const README_ROWS: string[][] = [
  ['Template Katalog FairTrack Web POS'],
  [],
  ['Cara pakai:'],
  ['1. Isi sheet "Produk Amura" dan "Produk Reglow" lebih dulu, lalu sheet bundle-nya.'],
  ['2. Hapus baris contoh, ganti dengan katalog asli. Jangan ubah nama sheet dan judul kolom.'],
  ['3. Buka FairTrack CS > POS > tab Katalog Produk / Katalog Bundle > tombol "Upload Katalog (.xlsx)".'],
  [],
  ['Sheet produk:'],
  ['Nama Produk', 'Wajib. Kunci pencocokan — nama sama akan memperbarui data lama.'],
  ['SKU / Kategori', 'Opsional. Dipakai untuk pencarian dan chip filter kategori.'],
  ['Display Price', 'Harga coret/normal. Dipakai menghitung hemat di kartu produk & bundle.'],
  ['End User Price & Level 1–5', 'Harga per tier pelanggan/reseller.'],
  [],
  ['Sheet bundle (satu baris per produk di dalam bundle):'],
  ['Nama Bundle', 'Diulang di setiap baris milik bundle itu.'],
  ['SKU / Campaign', 'Opsional. Campaign dipakai untuk chip filter campaign di POS.'],
  ['Display Price, End User Price, Level 1–5', 'Harga bundle per tier. Pastikan konsisten di semua baris bundle yang sama.'],
  ['Nama Produk & Qty', 'Harus persis sama dengan "Nama Produk" di sheet produk brand yang sama.'],
]

export function buildCatalogTemplateBytes(): Uint8Array {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(README_ROWS), 'README')

  for (const brand of BRANDS) {
    const sheet = XLSX.utils.aoa_to_sheet([PRODUCT_HEADERS, ...SAMPLE_PRODUCTS[brand.key]])
    sheet['!cols'] = [{ wch: 36 }, { wch: 14 }, { wch: 14 }, ...PRODUCT_HEADERS.slice(3).map(() => ({ wch: 14 }))]
    XLSX.utils.book_append_sheet(wb, sheet, `Produk ${brand.label}`)
  }

  for (const brand of BRANDS) {
    const sheet = XLSX.utils.aoa_to_sheet([BUNDLE_HEADERS, ...SAMPLE_BUNDLES[brand.key]])
    sheet['!cols'] = [{ wch: 28 }, { wch: 14 }, { wch: 18 }, ...PRICE_TIERS.map(() => ({ wch: 13 })), { wch: 13 }, { wch: 36 }, { wch: 8 }]
    XLSX.utils.book_append_sheet(wb, sheet, `Bundle ${brand.label}`)
  }

  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }))
}

export function exportCatalogTemplate(): void {
  const url = URL.createObjectURL(new Blob([buildCatalogTemplateBytes() as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'Template Katalog FairTrack.xlsx'
  a.click()
  URL.revokeObjectURL(url)
}
