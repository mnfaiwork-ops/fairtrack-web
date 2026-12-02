import { api, qs } from '../web/api'

export type PengajuanCategory = 'diskon_ongkir' | 'diskon_produk' | 'gratis_ongkir' | 'gratis_produk'
export type PengajuanStatus = 'pending' | 'approved' | 'rejected'
export type PengajuanPeriod = 'this_month' | 'last_month' | 'date' | 'custom' | 'all'

export const PENGAJUAN_CATEGORIES: { value: PengajuanCategory, label: string, color: string }[] = [
  { value: 'diskon_ongkir', label: 'Diskon Ongkir', color: '#3B82F6' },
  { value: 'diskon_produk', label: 'Diskon Produk', color: '#8B5CF6' },
  { value: 'gratis_ongkir', label: 'Gratis Ongkir', color: '#06B6D4' },
  { value: 'gratis_produk', label: 'Gratis Produk', color: '#EC4899' },
]

export const CATEGORY_LABEL: Record<PengajuanCategory, string> = {
  diskon_ongkir: 'Diskon Ongkir',
  diskon_produk: 'Diskon Produk',
  gratis_ongkir: 'Gratis Ongkir',
  gratis_produk: 'Gratis Produk',
}

export const STATUS_META: Record<PengajuanStatus, { label: string, fg: string, bg: string }> = {
  pending: { label: 'Menunggu', fg: '#B45309', bg: 'rgba(245, 158, 11, 0.16)' },
  approved: { label: 'Disetujui', fg: '#059669', bg: 'rgba(16, 185, 129, 0.15)' },
  rejected: { label: 'Ditolak', fg: '#DC2626', bg: 'rgba(239, 68, 68, 0.15)' },
}

export interface PengajuanItem {
  id: number
  brand: string
  cs_user_id: number
  cs_name: string
  customer_id: number
  customer_name: string
  customer_phone: string | null
  order_id: number | null
  order_no: string | null
  purchase_date: string
  category: PengajuanCategory
  amount: number
  product_detail: string | null
  reason: string
  status: PengajuanStatus
  reviewed_by: number | null
  reviewed_by_name: string | null
  reviewed_at: string | null
  review_note: string | null
  created_at: string
}

export interface PengajuanSummary {
  total_count: number
  total_amount: number
  pending_count: number
  pending_amount: number
  approved_count: number
  approved_amount: number
  rejected_count: number
  rejected_amount: number
  not_approved_count: number
  not_approved_amount: number
}

export interface PengajuanCategoryBreakdown {
  category: PengajuanCategory
  total_count: number
  total_amount: number
  pending_count: number
  pending_amount: number
  approved_count: number
  approved_amount: number
  rejected_count: number
  rejected_amount: number
  not_approved_count: number
  not_approved_amount: number
}

export interface PengajuanListResponse {
  items: PengajuanItem[]
  summary: PengajuanSummary
  by_category: PengajuanCategoryBreakdown[]
  cs_options?: { id: number, name: string }[]
}

export interface PengajuanFilters {
  brand?: string
  period?: PengajuanPeriod
  date?: string
  date_from?: string
  date_to?: string
  status?: PengajuanStatus | ''
  category?: PengajuanCategory | ''
  cs_user_id?: string
  q?: string
}

export interface PengajuanCustomerOption {
  id: number
  customer_name: string | null
  customer_phone: string | null
  brand: string | null
}

export interface PengajuanCustomerOrder {
  id: number
  order_no: string
  purchase_date: string
  product_summary: string | null
  total: number | null
  shipping_fee: number | null
  status_order: string | null
  status_fulfillment: string | null
}

export function formatRupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n || 0)
}

export function todayWibIso(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })
}

function cleanParams(f: PengajuanFilters): Record<string, string | undefined> {
  return {
    brand: f.brand || undefined,
    period: f.period || undefined,
    date: f.period === 'date' && f.date ? f.date : undefined,
    date_from: f.period === 'custom' && f.date_from ? f.date_from : undefined,
    date_to: f.period === 'custom' && f.date_to ? f.date_to : undefined,
    status: f.status || undefined,
    category: f.category || undefined,
    cs_user_id: f.cs_user_id || undefined,
    q: f.q?.trim() || undefined,
  }
}

// ── CS endpoints ──

export function fetchCsPengajuan(f: PengajuanFilters): Promise<PengajuanListResponse> {
  return api.get<PengajuanListResponse>(`/cs/pengajuan${qs(cleanParams(f))}`)
}

export function searchCsPengajuanCustomers(q: string, brand?: string): Promise<{ customers: PengajuanCustomerOption[] }> {
  return api.get<{ customers: PengajuanCustomerOption[] }>(`/cs/pengajuan/customers${qs({ q, brand })}`)
}

export function fetchCsCustomerOrders(customerId: number): Promise<{ orders: PengajuanCustomerOrder[] }> {
  return api.get<{ orders: PengajuanCustomerOrder[] }>(`/cs/pengajuan/customers/${customerId}/orders`)
}

export function createCsPengajuan(payload: {
  customer_id: number
  order_id?: number | null
  purchase_date: string
  category: PengajuanCategory
  amount: number
  product_detail?: string
  reason: string
  brand?: string
}): Promise<{ item: PengajuanItem }> {
  return api.post<{ item: PengajuanItem }>('/cs/pengajuan', payload)
}

export function deleteCsPengajuan(id: number): Promise<{ deleted: boolean }> {
  return api.delete<{ deleted: boolean }>(`/cs/pengajuan/${id}`)
}

// ── Lead / Admin endpoints ──

export function fetchLeadPengajuan(f: PengajuanFilters): Promise<PengajuanListResponse> {
  return api.get<PengajuanListResponse>(`/lead/pengajuan${qs(cleanParams(f))}`)
}

export function reviewLeadPengajuan(
  id: number,
  decision: 'approved' | 'rejected',
  review_note?: string,
): Promise<{ item: PengajuanItem }> {
  return api.post<{ item: PengajuanItem }>(`/lead/pengajuan/${id}/review`, {
    decision,
    review_note: review_note?.trim() || undefined,
  })
}
