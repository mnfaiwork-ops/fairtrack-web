// khusus web (T16): naskah WA CP1/CP2 di Onboarding dan Follow Up. Lead mengatur naskahnya di halaman
// Naskah CP; di sini naskah diisi data customer supaya CS tinggal salin.
import { api } from '../../web/api'
import { getActiveBrand } from '../../lib/brandStore'
import type { ScheduleRow, ScheduleTable } from './scheduleQueries'

export interface CpScript { stage: number, code: string, angle: string | null, body: string }
/** products: SKU huruf kecil ke nama produk untuk [produk]; '' berarti gift (dilewati). */
export interface CpScriptSet { cs_name: string, scripts: CpScript[], products: Record<string, string> }

export const SCRIPT_STAGES = [0, 15] as const

export function hasScriptStage(stage: number): boolean {
  return stage === 0 || stage === 15
}

export function fetchCpScripts(table: ScheduleTable): Promise<CpScriptSet> {
  return api.get<CpScriptSet>(`/schedules/${table}/scripts?brand=${encodeURIComponent(getActiveBrand() ?? '')}`)
}

const HONORIFICS = new Set(['ibu', 'ibuk', 'bu', 'bunda', 'bund', 'mbak', 'mba', 'kak', 'ka', 'hj', 'hjh', 'dr', 'drg', 'dra', 'ny', 'nyonya', 'bpk', 'bapak', 'pak'])
const BUSINESS = new Set(['toko', 'tk', 'salon', 'butik', 'cell', 'store', 'shop', 'mart', 'warung', 'klinik', 'apotek', 'cv', 'pt'])

/**
 * Nama panggilan untuk [nama], aturan sama dengan CustomerGreetingFormatter (PHP) di To Do. `check` true
 * bila nama kosong, terlalu pendek, diawali Bapak, atau berisi kata usaha (toko, salon, dst).
 */
export function greetingName(raw: string | null): { name: string | null, check: boolean } {
  const src = (raw ?? '').trim()
  if (!src) return { name: null, check: true }
  const startsBapak = /^(?:bpk|bapak|pak)(?:\.|\s|$)/i.test(src)
  const head = src.split(/[/(,;[]/)[0] ?? ''
  const cleaned = head.replace(/[0-9"'`:]+/g, ' ').replace(/[._-]+/g, ' ')
  const kept: string[] = []
  let leading = true
  let business = false
  for (const tok of cleaned.trim().split(/\s+/)) {
    const letters = tok.replace(/[^\p{L}]/gu, '')
    if (!letters) continue
    const lower = letters.toLowerCase()
    if (leading && HONORIFICS.has(lower)) continue
    if (BUSINESS.has(lower)) { business = true; continue }
    leading = false
    kept.push(letters)
  }
  if (kept.length === 1 && HONORIFICS.has(kept[0].toLowerCase())) kept.length = 0
  const name = kept.join(' ')
  if (!name || name.replace(/ /g, '').length <= 2) return { name: null, check: true }
  return { name, check: startsBapak || business }
}

/**
 * Isi [produk] dari product_summary ("1 AM-NG-20,1 TAS") memakai nama produk di Pengaturan SKU. Gift
 * dilewati. Bila ada SKU yang belum punya nama, hasilnya null supaya CS menulis sendiri, bukan menyalin
 * kode SKU ke customer.
 */
export function productLabel(summary: string | null, products: Record<string, string>): string | null {
  const names: string[] = []
  for (const item of (summary ?? '').split(',')) {
    const sku = item.trim().replace(/^\d+\s+/, '').trim().toLowerCase()
    if (!sku) continue
    const name = products[sku]
    if (name === undefined) return null
    if (name && !names.includes(name)) names.push(name)
  }
  if (names.length === 0) return null
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} dan ${names[names.length - 1]}`
}

export type Segment = { text: string, kind: 'plain' | 'var' | 'missing' }

/**
 * Isi penanda naskah. Segmen 'var' ditandai warna di layar; 'missing' berarti datanya belum ada (resi
 * belum masuk, nama tidak terbaca) dan teks salinannya dibiarkan sebagai penanda supaya CS sadar.
 */
export function fillScript(body: string, row: ScheduleRow, set: CpScriptSet): { segments: Segment[], plain: string } {
  const greet = greetingName(row.customer_name)
  const vals: Record<string, string | null> = {
    nama: greet.name,
    produk: productLabel(row.product_summary, set.products ?? {}),
    resi: row.awb?.trim() || null,
    cs: set.cs_name || null,
  }
  const segments: Segment[] = body.split(/(\[[^[\]]{1,40}\])/).filter(Boolean).map(part => {
    const m = /^\[([^[\]]+)\]$/.exec(part)
    const key = m ? m[1].trim().toLowerCase() : null
    if (!key || !(key in vals)) return { text: part, kind: 'plain' }
    const v = vals[key]
    return v ? { text: v, kind: 'var' } : { text: `[${key} belum ada]`, kind: 'missing' }
  })
  const plain = segments.map(s => s.kind === 'missing' ? `[${s.text.slice(1, s.text.indexOf(' '))}]` : s.text).join('')
  return { segments, plain }
}

export function scriptWarnings(body: string, row: ScheduleRow, set: CpScriptSet): string[] {
  const out: string[] = []
  if (/\[\s*produk\s*\]/i.test(body) && !productLabel(row.product_summary, set.products ?? {})) out.push('Nama produk order ini belum terbaca. Tulis nama produknya sendiri waktu menempel di WA, jangan kode SKU.')
  if (/\[\s*resi\s*\]/i.test(body) && !row.awb?.trim()) out.push('Resi customer ini belum masuk dari gudang. Tunggu resinya, atau hapus kalimat resi waktu menempel di WA.')
  if (greetingName(row.customer_name).check) out.push('Cek panggilan: nama ini terbaca seperti nama toko atau kurang jelas. Pastikan sapaan yang pas sebelum kirim.')
  return out
}

/** Status hasil kontak bawaan dialog Tandai selesai: CP1 kabar resi, CP2 konsultasi. */
export function defaultContactStatus(stage: number): 'follow_up_resi' | 'konsultasi' | null {
  if (stage === 0) return 'follow_up_resi'
  if (stage === 15) return 'konsultasi'
  return null
}
