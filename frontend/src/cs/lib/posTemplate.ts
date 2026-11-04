import * as XLSX from 'xlsx'
import { PRICE_TIERS } from './posPure'

/**
 * Builds the blank catalog workbook CS fill in and upload back through POS → Upload Katalog.
 *
 * The sheet names and column headers here are the same strings readCatalogFile() /
 * parseProductTemplateRows() / parseBundleTemplateRows() match on, so the template and the
 * importer are generated from one place and cannot drift. Until this existed the template was
 * a file passed around by hand, which is how it ended up without an "End User Price" column.
 */

export const PRODUCT_HEADERS = ['Nama Produk', 'Display Price', ...PRICE_TIERS.map(t => t.column)]
export const BUNDLE_HEADERS = ['Nama Bundle', 'Harga Bundle', 'Nama Produk', 'Qty']

const BRANDS: { key: 'amura' | 'reglow', label: string }[] = [
  { key: 'amura', label: 'Amura' },
  { key: 'reglow', label: 'Reglow' },
]

// Two example rows per sheet, in the brand's own product naming, so the shape of the bundle
// sheet (name + price repeated on every contained-product row) is visible without reading the
// README. They are placeholders — CS delete them and type the real catalog over the top.
const SAMPLE_PRODUCTS: Record<string, (string | number)[][]> = {
  amura: [
    ['Amura Serum Glow 20ml', 189000, 149000, 135000, 128000, 120000, 112000, 105000],
    ['Amura Day Cream 15g', 159000, 129000, 118000, 112000, 105000, 98000, 92000],
  ],
  reglow: [
    ['Reglow Night Cream 15g', 179000, 139000, 126000, 119000, 112000, 105000, 98000],
    ['Reglow Facial Wash 60ml', 129000, 99000, 90000, 85000, 80000, 75000, 70000],
  ],
}

const SAMPLE_BUNDLES: Record<string, (string | number)[][]> = {
  amura: [
    ['Paket Glow Harian', 249000, 'Amura Serum Glow 20ml', 1],
    ['Paket Glow Harian', 249000, 'Amura Day Cream 15g', 1],
  ],
  reglow: [
    ['Paket Rawat Malam', 259000, 'Reglow Night Cream 15g', 1],
    ['Paket Rawat Malam', 259000, 'Reglow Facial Wash 60ml', 1],
  ],
}

const README_ROWS: string[][] = [
  ['Template Katalog FairTrack CS'],
  [],
  ['Cara pakai:'],
  ['1. Isi sheet "Produk Amura" dan "Produk Reglow" lebih dulu, lalu sheet bundle-nya.'],
  ['2. Hapus baris contoh, ganti dengan katalog asli. Jangan ubah nama sheet dan judul kolom.'],
  ['3. Buka FairTrack CS > POS > tab Katalog Produk / Katalog Bundle > tombol "Upload Katalog (.xlsx)".'],
  [],
  ['Sheet produk:'],
  ['Nama Produk', 'Wajib. Ini kunci pencocokan — nama yang sama akan menimpa produk lama, bukan menambah baru.'],
  ['Display Price', 'Harga normal/coret. Dipakai menghitung "harga normal total" sebuah bundle.'],
  ['End User Price', 'Harga jual ke konsumen akhir. Ini yang terpilih otomatis di tab Buat Pesanan.'],
  ['Level 1 - Level 5', 'Harga tier reseller. Boleh dikosongkan kalau produknya tidak dijual per tier.'],
  [],
  ['Sheet bundle (satu baris per produk di dalam bundle):'],
  ['Nama Bundle', 'Diulang di setiap baris milik bundle itu.'],
  ['Harga Bundle', 'Harga total satu paket. Harus SAMA persis di semua baris bundle itu, kalau beda barisnya ditolak.'],
  ['Nama Produk', 'Harus persis sama dengan "Nama Produk" di sheet produk brand yang sama.'],
  ['Qty', 'Jumlah produk itu di dalam paket. Kosong dianggap 1.'],
  [],
  ['Angka ditulis polos (149000) atau berformat (Rp 149.000 / 149,000) — dua-duanya terbaca.'],
  ['Sheet ini sendiri diabaikan waktu upload.'],
]

/** Returns the workbook as .xlsx bytes. Pure — no dialog, no filesystem, so it is testable. */
export function buildCatalogTemplateBytes(): Uint8Array {
  const wb = XLSX.utils.book_new()

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(README_ROWS), 'README')

  for (const brand of BRANDS) {
    const sheet = XLSX.utils.aoa_to_sheet([PRODUCT_HEADERS, ...SAMPLE_PRODUCTS[brand.key]])
    sheet['!cols'] = [{ wch: 34 }, ...PRODUCT_HEADERS.slice(1).map(() => ({ wch: 15 }))]
    XLSX.utils.book_append_sheet(wb, sheet, `Produk ${brand.label}`)
  }

  for (const brand of BRANDS) {
    const sheet = XLSX.utils.aoa_to_sheet([BUNDLE_HEADERS, ...SAMPLE_BUNDLES[brand.key]])
    sheet['!cols'] = [{ wch: 30 }, { wch: 15 }, { wch: 34 }, { wch: 8 }]
    XLSX.utils.book_append_sheet(wb, sheet, `Bundle ${brand.label}`)
  }

  // bookType xlsx + array so the bytes go straight to writeFile without a Blob round-trip.
  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }))
}

/** Mengunduh template lewat browser. */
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
