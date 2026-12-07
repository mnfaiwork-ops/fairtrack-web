import { api, ApiError, qs } from '../web/api'
import { SKU_NAME_DICTIONARY } from './skuNameDictionary'

export type IssueType = 'produk' | 'pengiriman'
export type IssueStatus = 'baru' | 'ditinjau' | 'selesai'
export type IssuePeriod = 'this_month' | 'last_month' | '90d' | 'all'

/** Kunci kategori sama dengan IssueReportController::CATEGORIES. */
export const ISSUE_CATEGORIES: Record<IssueType, { value: string, label: string }[]> = {
  produk: [
    { value: 'tekstur_warna', label: 'Tekstur atau warna tidak normal (cair, menggumpal, berubah warna)' },
    { value: 'isi_terpisah', label: 'Isi terpisah atau keluar minyak' },
    { value: 'kemasan_cacat', label: 'Kemasan cacat dari pabrik (penyok, pump macet, segel rusak)' },
    { value: 'aroma', label: 'Bau berubah' },
    { value: 'reaksi_kulit', label: 'Reaksi kulit setelah dipakai' },
    { value: 'produk_lainnya', label: 'Lainnya (produk)' },
  ],
  pengiriman: [
    { value: 'penyok', label: 'Penyok saat pengiriman' },
    { value: 'bocor', label: 'Bocor' },
    { value: 'pecah', label: 'Pecah' },
    { value: 'isi_kurang', label: 'Isi paket kurang atau salah kirim' },
    { value: 'pengiriman_lainnya', label: 'Lainnya (pengiriman)' },
  ],
}

const SHORT_LABEL: Record<string, string> = {
  tekstur_warna: 'Tekstur/warna',
  isi_terpisah: 'Isi terpisah/minyak',
  kemasan_cacat: 'Kemasan cacat',
  aroma: 'Bau berubah',
  reaksi_kulit: 'Reaksi kulit',
  produk_lainnya: 'Lainnya (produk)',
  penyok: 'Penyok',
  bocor: 'Bocor',
  pecah: 'Pecah',
  isi_kurang: 'Isi kurang/salah kirim',
  pengiriman_lainnya: 'Lainnya (pengiriman)',
}

export function categoryLabel(key: string): string {
  return SHORT_LABEL[key] ?? key
}

export const TYPE_LABEL: Record<IssueType, string> = { produk: 'Produk', pengiriman: 'Pengiriman' }

export const STATUS_META: Record<IssueStatus, { label: string, fg: string, bg: string }> = {
  baru: { label: 'Belum ditinjau', fg: '#B45309', bg: 'rgba(245, 158, 11, 0.16)' },
  ditinjau: { label: 'Ditinjau', fg: '#1D4ED8', bg: 'rgba(59, 130, 246, 0.14)' },
  selesai: { label: 'Selesai', fg: '#047857', bg: 'rgba(16, 185, 129, 0.15)' },
}

export interface IssueOrder {
  id: number
  order_no: string
  order_date: string | null
  customer_name: string | null
  customer_phone: string | null
  courier: string | null
  awb: string | null
  product_summary: string | null
  total: number | null
  status_order: string | null
  status_fulfillment: string | null
}

export interface IssueItem {
  id: number
  brand: string
  cs_user_id: number
  cs_name: string
  customer_name: string
  customer_phone: string | null
  order_id: number | null
  order_no: string
  order_date: string | null
  courier: string | null
  awb: string | null
  product_summary: string | null
  issue_type: IssueType
  category: string
  sku: string | null
  batch_code: string | null
  batch_unknown: boolean
  detail: string
  evidence_url: string
  status: IssueStatus
  lead_note: string | null
  handled_by_name: string | null
  handled_at: string | null
  created_at: string
}

export interface IssueSummary {
  total: number
  baru: number
  ditinjau: number
  selesai: number
  produk: number
  pengiriman: number
  batch_unknown: number
}

export interface IssueLeadData {
  items: IssueItem[]
  summary: IssueSummary
  by_category: { issue_type: IssueType, category: string, cnt: number }[]
  by_sku: { sku: string, cnt: number, produk_cnt: number, pengiriman_cnt: number }[]
  by_batch: { sku: string | null, batch_code: string, cnt: number, categories: string, last_at: string }[]
  by_week: { week: string, produk: number, pengiriman: number }[]
  by_courier: { courier: string, cnt: number }[]
  cs_options: { id: number, name: string }[]
}

export interface IssueFilters {
  brand?: string
  period?: IssuePeriod
  issue_type?: IssueType | ''
  status?: IssueStatus | ''
  cs_user_id?: string
  sku?: string
  q?: string
}

export interface NewIssue {
  order_id: number
  issue_type: IssueType
  category: string
  sku: string
  batch_code: string
  batch_unknown: boolean
  detail: string
  evidence_url: string
}

export function searchIssueOrders(q: string): Promise<{ orders: IssueOrder[] }> {
  return api.get(`/cs/issues/orders${qs({ q })}`)
}

export function fetchCsIssues(f: IssueFilters): Promise<{ items: IssueItem[] }> {
  return api.get(`/cs/issues${qs({ ...f })}`)
}

export function createCsIssue(body: NewIssue): Promise<{ item: IssueItem }> {
  return api.post('/cs/issues', body)
}

export function deleteCsIssue(id: number): Promise<{ deleted: boolean }> {
  return api.delete(`/cs/issues/${id}`)
}

export function fetchLeadIssues(f: IssueFilters): Promise<IssueLeadData> {
  return api.get(`/lead/issues${qs({ ...f })}`)
}

export function updateLeadIssue(id: number, status: IssueStatus, leadNote: string): Promise<{ item: IssueItem }> {
  return api.put(`/lead/issues/${id}`, { status, lead_note: leadNote })
}

/** Pesan validasi per kolom dari respons 422 Laravel; kosong kalau bukan error validasi. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError) || e.status !== 422) return {}
  const body = e.body as { errors?: Record<string, string[]> } | null
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(body?.errors ?? {})) out[k] = v[0]
  return out
}

/** "1 AM-SS50,2 AM-NG-20" menjadi daftar kode SKU unik. */
export function skusOf(productSummary: string | null): string[] {
  if (!productSummary) return []
  const out: string[] = []
  for (const part of productSummary.split(',')) {
    const sku = part.trim().replace(/^\d+\s+/, '').trim()
    if (sku && !out.includes(sku)) out.push(sku)
  }
  return out
}

/** Nama produk dari kamus tetap; dipakai di sisi CS yang tidak boleh memakai gateway SQL Lead. */
export function dictionarySkuName(brand: string | null | undefined, sku: string): string | null {
  const dict = SKU_NAME_DICTIONARY[brand as keyof typeof SKU_NAME_DICTIONARY]
  if (!dict) return null
  const key = sku.trim().toUpperCase()
  const hit = Object.entries(dict).find(([k]) => k.toUpperCase() === key)
  if (hit) return hit[1]
  if (key.startsWith('FREE-')) {
    const base = Object.entries(dict).find(([k]) => k.toUpperCase() === key.slice(5))
    if (base) return `Free ${base[1]}`
  }
  return null
}
