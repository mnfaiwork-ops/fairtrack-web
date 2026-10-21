import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { productList, type SegmentCondition, type FieldType, type OperatorType, type LastOrderMode } from '../lib/segmentEngine'
import {
  getDistinctProvinces, getDistinctCities, getDistinctProducts,
  getDistinctCsRetentionNames, getDistinctCsNewNames, getDistinctDeadCustomerCategories,
  getDistinctPaymentMethods, getDistinctKecamatan,
} from '../lib/segmentasiQueries'
import { getBlastCsPrefixes } from '../lib/everproQueries'
import Select from './Select'
import MultiSelect from './MultiSelect'
import DatePicker from './DatePicker'
import { inputStyle } from '../lib/styles'
import { getKirimdevCsOptions, type KirimdevCsOption } from '../lib/kirimdevQueries'
import { UPSIDE_KINDS, UPSIDE_LISTS } from '../lib/cltvUpside'

// Province/city aren't brand-specific (an address is an address), so those stay a flat cache.
// Products and CS names ARE brand-specific — this cache used to be flat too, which leaked the
// other brand's SKUs/CS names into the picker regardless of the active workspace (reported live:
// Reglow's "SKU Dibeli" picker showing "AM-PCH" etc). Keyed by brand (using the string 'all' for
// the no-brand case) so switching workspace can't serve a stale cross-brand list.
let provincesCache: Promise<string[]> | null = null
let citiesCache: Promise<string[]> | null = null
let kecamatanCache: Promise<string[]> | null = null
let deadCategoriesCache: Promise<string[]> | null = null
const productsCache = new Map<string, Promise<string[]>>()
const csRetentionCache = new Map<string, Promise<string[]>>()
const csNewCache = new Map<string, Promise<string[]>>()
const paymentCache = new Map<string, Promise<string[]>>()
const blastCsCache = new Map<string, Promise<string[]>>()
function loadBlastCs(brand?: 'amura' | 'reglow') {
  const key = brand ?? 'all'
  let cached = blastCsCache.get(key)
  if (!cached) { cached = getBlastCsPrefixes(brand); blastCsCache.set(key, cached) }
  return cached
}
function loadProvinces() { return provincesCache ??= getDistinctProvinces() }
function loadCities() { return citiesCache ??= getDistinctCities() }
function loadKecamatan() { return kecamatanCache ??= getDistinctKecamatan() }
function loadPaymentMethods(brand?: 'amura' | 'reglow') {
  const key = brand ?? 'all'
  let cached = paymentCache.get(key)
  if (!cached) { cached = getDistinctPaymentMethods(brand); paymentCache.set(key, cached) }
  return cached
}
function loadDeadCategories() { return deadCategoriesCache ??= getDistinctDeadCustomerCategories() }
function loadProducts(brand?: 'amura' | 'reglow') {
  const key = brand ?? 'all'
  let cached = productsCache.get(key)
  if (!cached) { cached = getDistinctProducts(brand); productsCache.set(key, cached) }
  return cached
}
function loadCsRetention(brand?: 'amura' | 'reglow') {
  const key = brand ?? 'all'
  let cached = csRetentionCache.get(key)
  if (!cached) { cached = getDistinctCsRetentionNames(brand); csRetentionCache.set(key, cached) }
  return cached
}
function loadCsNew(brand?: 'amura' | 'reglow') {
  const key = brand ?? 'all'
  let cached = csNewCache.get(key)
  if (!cached) { cached = getDistinctCsNewNames(brand); csNewCache.set(key, cached) }
  return cached
}

type ValueKind = 'brand' | 'text' | 'product_picker' | 'kota_picker' | 'provinsi_picker' | 'kecamatan_picker' | 'number' | 'rupiah' | 'days' | 'period' | 'rfm_score' | 'rfm_segment_multi' | 'btyd_label_multi' | 'closing_select' | 'cs_retention_picker' | 'cs_new_picker' | 'product_period_picker' | 'blast_no_order_window' | 'dead_customer_select' | 'dead_customer_category_multi' | 'payment_picker' | 'age' | 'count_in_period' | 'spend_in_period' | 'everpro_read' | 'kirimdev_read' | 'channel_select' | 'everpro_status_multi' | 'choice_multi' | 'choice_one' | 'last_order_products' | 'broadcast_internal' | 'none'

// The gte/lte/between trio, shared by every plain numeric field. Spelled with the words the team
// uses rather than the symbols, because "minimal"/"maksimal" is how the request arrived and how
// the saved segment reads back later.
/** Shared control height for every input in a condition row — see .segment-row in index.css. */
const ROW_H = 44

const NUM_OPS: { value: OperatorType, label: string }[] = [
  { value: 'gte', label: 'minimal (≥)' },
  { value: 'lte', label: 'maksimal (≤)' },
  { value: 'between', label: 'antara' },
]

const BTYD_LABELS = ['tinggi', 'sedang', 'rendah'] as const
const BTYD_LABEL_TEXT: Record<string, string> = { tinggi: 'Tinggi', sedang: 'Sedang', rendah: 'Rendah' }
const EVERPRO_STATUS_TEXT: Record<string, string> = { success: 'Terkirim', delivered: 'Delivered', read: 'Dibaca', failed: 'Gagal' }

// Fixed option lists for 'choice_multi' / 'choice_one' fields. The first choice is the default.
interface Choice { value: string, label: string }

const CLTV_STATUS_CHOICES: Choice[] = [
  { value: 'baru', label: 'Baru' },
  { value: 'aktif', label: 'Aktif' },
  { value: 'telat', label: 'Telat repeat' },
  { value: 'berhenti', label: 'Berhenti (>180 hari)' },
]

// How the picked products must sit in the last order. Worded as the question the team asks of a
// list ("yang beli ketiganya", "yang belinya cuma Gold Serum"), not as AND/OR.
const LAST_ORDER_MODES: { value: LastOrderMode, label: string, hint: string }[] = [
  { value: 'semua', label: 'ada semua produk ini', hint: 'Order terakhir berisi semua produk yang dipilih. Produk lain boleh ikut.' },
  { value: 'salah_satu', label: 'ada salah satu', hint: 'Order terakhir berisi minimal satu produk yang dipilih.' },
  { value: 'hanya', label: 'hanya produk ini', hint: 'Order terakhir tidak berisi produk lain, termasuk item gratis.' },
  { value: 'persis', label: 'persis produk ini', hint: 'Order terakhir berisi semua produk yang dipilih dan tidak ada produk lain, termasuk item gratis.' },
]

interface FieldMeta {
  label: string
  group: string
  operators?: { value: OperatorType, label: string }[]
  valueKind: ValueKind
  choices?: Choice[]
}

const FIELD_META: Record<FieldType, FieldMeta> = {
  brand_bought: { label: 'Brand Dibeli', group: 'Pembelian', valueKind: 'brand' },
  brand_not_bought: { label: 'Brand Belum Dibeli', group: 'Pembelian', valueKind: 'brand' },
  product_bought: { label: 'Produk Dibeli', group: 'Pembelian', valueKind: 'product_picker' },
  product_bought_period: { label: 'Produk Dibeli (Periode Tanggal)', group: 'Pembelian', valueKind: 'product_period_picker' },
  last_order_products: { label: 'Produk di Order Terakhir', group: 'Pembelian', valueKind: 'last_order_products' },
  sku_bought: { label: 'SKU Dibeli', group: 'Pembelian', valueKind: 'product_picker' },
  sku_not_bought: { label: 'SKU Belum Dibeli', group: 'Pembelian', valueKind: 'product_picker' },
  period_last_order: {
    label: 'Periode Pembelian Terakhir', group: 'Pembelian', valueKind: 'period',
    operators: [
      { value: 'dalam_x_hari', label: 'dalam X hari terakhir' },
      { value: 'lebih_dari_x_hari', label: 'lebih dari X hari lalu' },
      { value: 'antara', label: 'antara tanggal' },
    ],
  },
  // Labels dropped the "Min." prefix now that the operator is the user's choice — a row reading
  // "Min. Jumlah Order  maksimal (≤)  5" would contradict itself. The field KEYS stay min_orders /
  // min_spend: they are what every already-saved segment stores in conditions_json.
  min_orders: { label: 'Jumlah Order (Total)', group: 'Pembelian', valueKind: 'number', operators: NUM_OPS },
  min_spend: { label: 'Total Spend (Lifetime)', group: 'Pembelian', valueKind: 'rupiah', operators: NUM_OPS },
  aov: { label: 'Rata-rata Nilai Order (AOV)', group: 'Pembelian', valueKind: 'rupiah', operators: NUM_OPS },
  orders_in_period: { label: 'Jumlah Order dalam Periode', group: 'Pembelian', valueKind: 'count_in_period', operators: NUM_OPS },
  spend_in_period: { label: 'Total Spend dalam Periode', group: 'Pembelian', valueKind: 'spend_in_period', operators: NUM_OPS },
  brand_count: { label: 'Jumlah Brand Berbeda Dibeli', group: 'Pembelian', valueKind: 'number', operators: NUM_OPS },
  sku_count: { label: 'Jumlah Varian Order Berbeda', group: 'Pembelian', valueKind: 'number', operators: NUM_OPS },
  customer_age_days: {
    label: 'Umur Pelanggan (Order Pertama)', group: 'Pembelian', valueKind: 'age',
    operators: [
      { value: 'lebih_dari', label: 'lebih dari X hari lalu' },
      { value: 'kurang_dari', label: 'dalam X hari terakhir' },
      { value: 'antara', label: 'antara tanggal' },
      { value: 'belum_pernah', label: 'belum pernah order' },
    ],
  },
  btyd_label: { label: 'Peluang Beli Lagi', group: 'Pembelian', valueKind: 'btyd_label_multi' },
  btyd_p_alive: { label: 'Peluang Masih Aktif (%)', group: 'Pembelian', valueKind: 'number', operators: NUM_OPS },
  btyd_percentile: { label: 'Persentil Urutan Peluang (0 = teratas)', group: 'Pembelian', valueKind: 'number', operators: NUM_OPS },
  cltv_status: { label: 'Status CLTV', group: 'Pembelian', valueKind: 'choice_multi', choices: CLTV_STATUS_CHOICES },
  cltv_12m: { label: 'CLTV 12 Bulan', group: 'Pembelian', valueKind: 'rupiah', operators: NUM_OPS },
  cltv_to_date: { label: 'CLTV Sampai Hari Ini', group: 'Pembelian', valueKind: 'rupiah', operators: NUM_OPS },
  cltv_below_peer_pct: { label: 'CLTV 12 Bln di Bawah Kelompok (%)', group: 'Pembelian', valueKind: 'number', operators: NUM_OPS },
  cltv_upside: {
    label: 'Daftar Berpotensi (CLTV)', group: 'Pembelian', valueKind: 'choice_one',
    choices: UPSIDE_KINDS.map(k => ({ value: k, label: UPSIDE_LISTS[k].label })),
  },

  last_followup_days: {
    label: 'Terakhir Di-Follow Up', group: 'Follow Up & Closing', valueKind: 'days',
    operators: [
      { value: 'lebih_dari', label: 'lebih dari X hari lalu' },
      { value: 'kurang_dari', label: 'kurang dari X hari lalu' },
      { value: 'belum_pernah', label: 'belum pernah' },
    ],
  },
  last_closing_days: {
    label: 'Terakhir Closing', group: 'Follow Up & Closing', valueKind: 'days',
    operators: [
      { value: 'lebih_dari', label: 'lebih dari X hari lalu' },
      { value: 'kurang_dari', label: 'kurang dari X hari lalu' },
      { value: 'belum_pernah', label: 'belum pernah' },
    ],
  },
  contacted_not_closing: { label: 'Di-follow Up Tapi Belum Closing', group: 'Follow Up & Closing', valueKind: 'days' },
  closing_status: { label: 'Status Closing', group: 'Follow Up & Closing', valueKind: 'closing_select' },

  // One field, shown as one dropdown entry per status (see READ_STATUS_OPTIONS): the statuses were
  // easy to miss as a second select behind a single "Status Baca" entry.
  everpro_read_status: { label: 'Status Baca Blast Everpro', group: 'Blast Everpro', valueKind: 'everpro_read' },
  blasted_everpro: { label: 'Pernah di-blast Everpro', group: 'Blast Everpro', valueKind: 'none' },
  not_blasted_days: { label: 'Belum Di-blast dalam X Hari', group: 'Blast Everpro', valueKind: 'days' },
  blasted_not_closing: { label: 'Di-blast Everpro Tapi Belum Closing', group: 'Blast Everpro', valueKind: 'days' },
  blasted_no_order_window: { label: 'Di-blast Tapi Belum Ada Order (Data WH)', group: 'Blast Everpro', valueKind: 'blast_no_order_window' },

  kirimdev_read_status: { label: 'Status Baca Blast Kirimdev', group: 'Blast Kirimdev', valueKind: 'kirimdev_read' },
  blasted_kirimdev: { label: 'Pernah di-blast Kirimdev', group: 'Blast Kirimdev', valueKind: 'none' },
  not_blasted_kirimdev_days: { label: 'Belum Di-blast Kirimdev dalam X Hari', group: 'Blast Kirimdev', valueKind: 'days' },
  blasted_kirimdev_not_closing: { label: 'Di-blast Kirimdev Tapi Belum Closing', group: 'Blast Kirimdev', valueKind: 'days' },
  blasted_kirimdev_no_order_window: { label: 'Di-blast Kirimdev Tapi Belum Ada Order (Data WH)', group: 'Blast Kirimdev', valueKind: 'blast_no_order_window' },

  broadcast_internal: { label: 'Broadcast Internal (List Cek Broadcast)', group: 'Broadcast Internal', valueKind: 'broadcast_internal' },

  rfm_segment: { label: 'Segmen RFM', group: 'Segmentasi RFM', valueKind: 'rfm_segment_multi' },
  rfm_r: {
    label: 'R Score', group: 'Segmentasi RFM', valueKind: 'rfm_score',
    operators: [{ value: 'gte', label: '≥' }, { value: 'lte', label: '≤' }, { value: 'between', label: 'antara' }],
  },
  rfm_f: {
    label: 'F Score', group: 'Segmentasi RFM', valueKind: 'rfm_score',
    operators: [{ value: 'gte', label: '≥' }, { value: 'lte', label: '≤' }, { value: 'between', label: 'antara' }],
  },
  rfm_m: {
    label: 'M Score', group: 'Segmentasi RFM', valueKind: 'rfm_score',
    operators: [{ value: 'gte', label: '≥' }, { value: 'lte', label: '≤' }, { value: 'between', label: 'antara' }],
  },

  kota: { label: 'Kota', group: 'Lokasi', valueKind: 'kota_picker' },
  provinsi: { label: 'Provinsi', group: 'Lokasi', valueKind: 'provinsi_picker' },
  kecamatan: { label: 'Kecamatan', group: 'Lokasi', valueKind: 'kecamatan_picker' },

  has_onboarding: { label: 'Ada Onboarding Aktif', group: 'Status', valueKind: 'none' },
  has_return_alert: { label: 'Ada Return Alert', group: 'Status', valueKind: 'none' },

  cs_retention_name: { label: 'CS Retention', group: 'CS', valueKind: 'cs_retention_picker' },
  cs_new_name: { label: 'CS New', group: 'CS', valueKind: 'cs_new_picker' },

  dead_customer_status: { label: 'Status Dead Customer', group: 'Status', valueKind: 'dead_customer_select' },
  dead_customer_category: { label: 'Kategori Dead Customer', group: 'Status', valueKind: 'dead_customer_category_multi' },
  return_count: { label: 'Jumlah Retur', group: 'Status', valueKind: 'number', operators: NUM_OPS },
  payment_method: { label: 'Metode Pembayaran', group: 'Status', valueKind: 'payment_picker' },

  // Moved over from Blast List Builder's own form (2026-10-06).
  last_followup_channel: { label: 'Channel Follow Up Terakhir', group: 'Follow Up & Closing', valueKind: 'channel_select' },
  not_closed_after_contact: { label: 'Belum Closing Sejak Kontak Terakhir', group: 'Follow Up & Closing', valueKind: 'none' },
  everpro_last_status: { label: 'Status Blast Everpro Terakhir', group: 'Blast Everpro', valueKind: 'everpro_status_multi' },
}

const FIELD_GROUPS = ['Pembelian', 'Follow Up & Closing', 'Blast Everpro', 'Blast Kirimdev', 'Broadcast Internal', 'Segmentasi RFM', 'Lokasi', 'Status', 'CS']

// Each read-status field shows one dropdown entry per status, in the order a blast moves through them.
// Everpro's export calls "sent, no receipt yet" success; Kirimdev's API calls it sent.
type ReadStatusField = 'everpro_read_status' | 'kirimdev_read_status'
const READ_STATUS_FIELDS: Record<ReadStatusField, { kind: ValueKind, options: { status: string, label: string }[] }> = {
  everpro_read_status: { kind: 'everpro_read', options: [
    { status: 'read', label: 'Status Baca: Sudah Dibaca' },
    { status: 'delivered', label: 'Status Baca: Delivered, Belum Dibaca' },
    { status: 'success', label: 'Status Baca: Terkirim, Belum Delivered' },
    { status: 'failed', label: 'Status Baca: Gagal Terkirim' },
  ] },
  kirimdev_read_status: { kind: 'kirimdev_read', options: [
    { status: 'read', label: 'Kirimdev: Sudah Dibaca' },
    { status: 'delivered', label: 'Kirimdev: Delivered, Belum Dibaca' },
    { status: 'sent', label: 'Kirimdev: Terkirim, Belum Delivered' },
    { status: 'failed', label: 'Kirimdev: Gagal Terkirim' },
  ] },
}
const isReadStatusField = (f: string): f is ReadStatusField => f in READ_STATUS_FIELDS

const RFM_SEGMENTS = ['new_customer', 'developing', 'active', 'loyal', 'at_risk', 'lost']
const RFM_SEGMENT_LABELS: Record<string, string> = {
  new_customer: 'New Customer', developing: 'Developing', active: 'Active',
  loyal: 'Loyal', at_risk: 'At-Risk', lost: 'Lost',
}

const rp = (n: unknown) => `Rp${Number(n ?? 0).toLocaleString('id-ID')}`

function dateRange(from?: string, to?: string): string {
  if (from && to) return `${from} s.d. ${to}`
  if (from) return `sejak ${from}`
  if (to) return `sampai ${to}`
  return 'semua tanggal'
}

function numberText(v: any, operator: OperatorType, fmt: (n: unknown) => string = String): string {
  return operator === 'between' ? `${fmt(v?.from)} s.d. ${fmt(v?.to)}` : fmt(v)
}

function windowText(v: any): string {
  return v?.mode === 'range' ? dateRange(v?.from, v?.to) : `${v?.days ?? 0} hari terakhir`
}

/** One condition as a line of text, worded like the builder row, for the export's Filter sheet. */
export function describeCondition(cond: SegmentCondition): string {
  const meta = FIELD_META[cond.field]
  if (!meta) return cond.field
  const v = cond.value
  const status = Array.isArray(v?.status) ? v.status[0] : v?.status
  const label = isReadStatusField(cond.field)
    ? READ_STATUS_FIELDS[cond.field].options.find(o => o.status === status)?.label ?? meta.label
    : meta.label
  const op = meta.operators?.find(o => o.value === cond.operator)?.label ?? ''

  let value: string
  switch (meta.valueKind) {
    case 'none': value = ''; break
    case 'brand': value = v === 'reglow' ? 'Reglow' : 'Amura'; break
    case 'number': case 'rfm_score': value = numberText(v, cond.operator); break
    case 'rupiah': value = numberText(v, cond.operator, rp); break
    case 'days': value = cond.operator === 'belum_pernah' ? '' : `${v ?? 0} hari`; break
    case 'age':
      value = cond.operator === 'belum_pernah' ? '' : cond.operator === 'antara' ? dateRange(v?.from, v?.to) : `${v ?? 0} hari`
      break
    case 'period': value = cond.operator === 'antara' ? dateRange(v?.from, v?.to) : `${v?.days ?? 0} hari`; break
    case 'count_in_period': value = `${numberText(v?.count, cond.operator)} order, ${windowText(v)}`; break
    case 'spend_in_period': value = `${numberText(v?.amount, cond.operator, rp)}, ${windowText(v)}`; break
    case 'rfm_segment_multi': case 'dead_customer_category_multi':
      value = (Array.isArray(v) ? v : [v]).filter(Boolean).map(s => RFM_SEGMENT_LABELS[s] ?? s).join(', ')
      break
    case 'btyd_label_multi':
      value = (Array.isArray(v) ? v : [v]).filter(Boolean).map(s => BTYD_LABEL_TEXT[s] ?? s).join(', ')
      break
    case 'choice_multi':
      value = (Array.isArray(v) ? v : [v]).filter(Boolean).map(s => meta.choices?.find(c => c.value === s)?.label ?? s).join(', ')
      break
    case 'choice_one': value = meta.choices?.find(c => c.value === v)?.label ?? String(v ?? ''); break
    case 'closing_select': value = v === 'sudah' ? 'Sudah Closing' : 'Belum Closing'; break
    case 'dead_customer_select': value = v === 'tidak' ? 'Bukan Dead Customer' : 'Dead Customer'; break
    case 'product_picker': value = productList(v).join(cond.field === 'sku_not_bought' ? ' dan ' : ' atau '); break
    case 'product_period_picker': value = `${productList(v?.product).join(' atau ')}, ${dateRange(v?.from, v?.to)}`; break
    case 'last_order_products':
      value = `${LAST_ORDER_MODES.find(m => m.value === v?.mode)?.label ?? 'ada semua produk ini'}: ${productList(v?.products).join(', ') || 'semua produk'}`
      break
    case 'broadcast_internal':
      value = `${v?.status === 'sudah' ? 'sudah dibroadcast' : 'belum dibroadcast'}, ${windowText(v)}`
      break
    case 'blast_no_order_window': value = `blast ${v?.days ?? 0} hari lalu, window ${v?.window_days ?? 0} hari`; break
    // Kirimdev stores the CS as its phone_number_id; the name needs a lookup this sync helper can't do.
    case 'everpro_read': case 'kirimdev_read':
      value = `${v?.cs ? `CS ${v.cs}` : 'Semua CS'}, ${windowText(v)}`
      break
    case 'channel_select': value = v === 'organic_wa' ? 'Organic' : 'Everpro'; break
    case 'everpro_status_multi':
      value = (Array.isArray(v) ? v : [v]).filter(Boolean).map(s => EVERPRO_STATUS_TEXT[s] ?? s).join(', ')
      break
    // Blast List Builder's CS chips store a list; a saved Segmentasi row stores one name.
    case 'cs_retention_picker': case 'cs_new_picker': value = (Array.isArray(v) ? v : [v]).filter(Boolean).join(', '); break
    default: value = v == null ? '' : String(v)
  }

  const head = [cond.not ? 'BUKAN' : '', label, op].filter(Boolean).join(' ')
  if (!value) return head
  // Read-status labels already carry a colon ("Status Baca: Sudah Dibaca").
  return isReadStatusField(cond.field) ? `${head} (${value})` : `${head}: ${value}`
}

function defaultValueFor(kind: ValueKind): unknown {
  switch (kind) {
    case 'brand': return 'amura'
    case 'product_picker': return []
    case 'text': case 'kota_picker': case 'provinsi_picker': case 'kecamatan_picker':
    case 'cs_retention_picker': case 'cs_new_picker': case 'payment_picker': return ''
    case 'number': return 0
    case 'rupiah': return 0
    case 'age': return 90
    case 'count_in_period': return { mode: 'days', days: 90, count: 2 }
    case 'spend_in_period': return { mode: 'days', days: 90, amount: 0 }
    case 'days': return 7
    case 'period': return { days: 30 }
    case 'rfm_score': return 3
    case 'rfm_segment_multi': return []
    case 'btyd_label_multi': return ['tinggi']
    case 'closing_select': return 'belum'
    case 'product_period_picker': return { product: [], from: '', to: '' }
    case 'last_order_products': return { mode: 'semua', products: [] }
    case 'broadcast_internal': return { status: 'belum', mode: 'days', days: 14 }
    case 'blast_no_order_window': return { days: 13, window_days: 13 }
    case 'dead_customer_select': return 'ya'
    case 'dead_customer_category_multi': return []
    case 'everpro_read': case 'kirimdev_read': return { status: 'read', cs: '', mode: 'days', days: 30 }
    case 'channel_select': return 'everpro'
    case 'everpro_status_multi': return ['read']
    default: return null
  }
}

export default function SegmentConditionRow({ condition, onChange, onRemove, brand }: {
  condition: SegmentCondition
  onChange: (next: SegmentCondition) => void
  onRemove: () => void
  brand?: 'amura' | 'reglow'
}) {
  function setField(field: FieldType) {
    const nextMeta = FIELD_META[field]
    onChange({
      ...condition,
      field,
      operator: nextMeta.operators?.[0]?.value ?? 'eq',
      value: defaultValueForMeta(nextMeta),
    })
  }

  // Picking another status keeps the CS and period already set on the row.
  function setFieldOption(option: string) {
    const [field, status] = option.split(':')
    if (!status || !isReadStatusField(field)) return setField(option as FieldType)
    const base = condition.field === field && condition.value
      ? condition.value
      : defaultValueFor(READ_STATUS_FIELDS[field].kind) as Record<string, unknown>
    onChange({ ...condition, field, operator: 'eq', value: { ...base, status } })
  }

  const readStatus = Array.isArray(condition.value?.status) ? condition.value.status[0] : condition.value?.status
  const fieldOption = isReadStatusField(condition.field) ? `${condition.field}:${readStatus ?? 'read'}` : condition.field

  const negated = condition.not === true

  return (
    <div className="segment-row">
      {/* Negation is a per-row toggle instead of a "Brand Belum Dibeli"-style twin field: twins only
          exist for the handful someone needed at the time, and every field added later would need
          its own. The label swaps rather than just highlighting, so a saved segment reads as a
          sentence — "BUKAN Kota Surabaya" — at a glance. */}
      <button
        onClick={() => onChange({ ...condition, not: !negated })}
        title={negated ? 'Klik untuk kembali ke kondisi normal' : 'Klik untuk membalik kondisi ini (BUKAN)'}
        style={{
          height: ROW_H, padding: '0 12px', borderRadius: 9, fontSize: 12, fontWeight: 700, cursor: 'pointer',
          fontFamily: 'inherit', whiteSpace: 'nowrap',
          border: negated ? 'none' : '1px solid var(--color-border)',
          background: negated ? 'var(--color-danger)' : 'var(--color-surface)',
          color: negated ? '#fff' : 'var(--color-text-muted)',
        }}
      >{negated ? 'BUKAN' : 'ADALAH'}</button>

      <Select value={fieldOption} onChange={setFieldOption} style={{ height: ROW_H }}>
        {FIELD_GROUPS.map(group => (
          <optgroup key={group} label={group}>
            {Object.entries(FIELD_META).filter(([, m]) => m.group === group).flatMap(([key, m]) =>
              isReadStatusField(key)
                ? READ_STATUS_FIELDS[key].options.map(o => <option key={o.status} value={`${key}:${o.status}`}>{o.label}</option>)
                : [<option key={key} value={key}>{m.label}</option>]
            )}
          </optgroup>
        ))}
      </Select>

      <ConditionControls condition={condition} onChange={onChange} brand={brand} />

      <button onClick={onRemove} title="Hapus kondisi" style={{
        border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-muted)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', height: ROW_H, width: 32, borderRadius: 8,
      }}>
        <X size={16} />
      </button>
    </div>
  )
}

/**
 * The operator and value controls of one condition, with the option lists they load. Shared by
 * the Segmentasi row (which adds the BUKAN toggle, the field picker and remove) and Blast List
 * Builder's fixed form, so a value has the same shape on both screens. `withStatus` adds the
 * read-status picker that the Segmentasi row keeps inside its field dropdown instead.
 */
export function ConditionControls({ condition, onChange, brand, withStatus }: {
  condition: SegmentCondition
  onChange: (next: SegmentCondition) => void
  brand?: 'amura' | 'reglow'
  withStatus?: boolean
}) {
  const meta = FIELD_META[condition.field]
  const [provinces, setProvinces] = useState<string[]>([])
  const [cities, setCities] = useState<string[]>([])
  const [products, setProducts] = useState<string[]>([])
  const [csRetentionOptions, setCsRetentionOptions] = useState<string[]>([])
  const [csNewOptions, setCsNewOptions] = useState<string[]>([])
  const [deadCategories, setDeadCategories] = useState<string[]>([])
  const [kecamatanOptions, setKecamatanOptions] = useState<string[]>([])
  const [paymentOptions, setPaymentOptions] = useState<string[]>([])
  const [blastCsOptions, setBlastCsOptions] = useState<string[]>([])
  const [kirimdevCsOptions, setKirimdevCsOptions] = useState<KirimdevCsOption[]>([])

  useEffect(() => {
    if (meta.valueKind === 'provinsi_picker') loadProvinces().then(setProvinces)
    if (meta.valueKind === 'kota_picker') loadCities().then(setCities)
    if (meta.valueKind === 'product_picker' || meta.valueKind === 'product_period_picker' || meta.valueKind === 'last_order_products') loadProducts(brand).then(setProducts)
    if (meta.valueKind === 'cs_retention_picker') loadCsRetention(brand).then(setCsRetentionOptions)
    if (meta.valueKind === 'cs_new_picker') loadCsNew(brand).then(setCsNewOptions)
    if (meta.valueKind === 'kecamatan_picker') loadKecamatan().then(setKecamatanOptions)
    if (meta.valueKind === 'payment_picker') loadPaymentMethods(brand).then(setPaymentOptions)
    if (meta.valueKind === 'dead_customer_category_multi') loadDeadCategories().then(setDeadCategories)
    if (meta.valueKind === 'everpro_read') loadBlastCs(brand).then(setBlastCsOptions)
    if (meta.valueKind === 'kirimdev_read' && brand) getKirimdevCsOptions(brand).then(setKirimdevCsOptions)
  }, [meta.valueKind, brand])

  // Switching the operator reshapes the value, because the engine reads a different shape per
  // operator (a bare number for ≥/≤, a { from, to } pair for "antara"/"between"). The window/amount
  // kinds are the exception: their window survives an operator change, so only the compared number
  // is reset — re-picking the date range after every operator click was the old builder's worst
  // papercut.
  function setOperator(operator: OperatorType) {
    const kind = meta.valueKind
    let value = condition.value
    if (operator === 'belum_pernah') value = null
    else if (kind === 'count_in_period') value = { ...(condition.value ?? { mode: 'days', days: 90 }), count: operator === 'between' ? { from: 1, to: 5 } : 2 }
    else if (kind === 'spend_in_period') value = { ...(condition.value ?? { mode: 'days', days: 90 }), amount: operator === 'between' ? { from: 0, to: 0 } : 0 }
    else if (operator === 'antara') value = { from: '', to: '' }
    else if (operator === 'between') value = kind === 'rfm_score' ? { from: 1, to: 5 } : { from: 0, to: 0 }
    else if (kind === 'period') value = { days: 30 }
    else if (kind === 'age') value = 90
    else if (kind === 'days') value = 7
    else if (kind === 'rfm_score') value = 3
    else if (kind === 'number' || kind === 'rupiah') value = 0
    onChange({ ...condition, operator, value })
  }

  function setValue(value: unknown) {
    onChange({ ...condition, value })
  }

  const readStatus = Array.isArray(condition.value?.status) ? condition.value.status[0] : condition.value?.status

  return (
    <>
      {/* Always rendered, empty when the field has no operators, so the value control stays in the
          same grid column for every row instead of sliding left on operator-less fields. */}
      <div className="segment-row-op">
        {meta.operators && (
          <Select value={condition.operator} onChange={v => setOperator(v as OperatorType)} style={{ height: ROW_H }}>
            {meta.operators.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        )}
      </div>

      <div className="segment-row-value">
        {withStatus && isReadStatusField(condition.field) && (
          <div style={{ minWidth: 220 }}>
            <Select style={{ height: ROW_H }} value={readStatus ?? 'read'} onChange={st => setValue({ ...condition.value, status: st })}>
              {READ_STATUS_FIELDS[condition.field].options.map(o => <option key={o.status} value={o.status}>{o.label}</option>)}
            </Select>
          </div>
        )}
        {renderValueInput(meta, condition, setValue, { provinces, cities, products, csRetentionOptions, csNewOptions, deadCategories, kecamatanOptions, paymentOptions, blastCsOptions, kirimdevCsOptions })}
      </div>

    </>
  )
}

// A field with its own choice list starts on the first choice; every other field on its kind's default.
function defaultValueForMeta(meta: FieldMeta): unknown {
  if (meta.choices) return meta.valueKind === 'choice_multi' ? [meta.choices[0].value] : meta.choices[0].value
  return defaultValueFor(meta.valueKind)
}

export function defaultConditionFor(field: FieldType): SegmentCondition {
  const meta = FIELD_META[field]
  return { id: field, field, operator: meta.operators?.[0]?.value ?? 'eq', value: defaultValueForMeta(meta) }
}

export function fieldLabel(field: FieldType): string {
  return FIELD_META[field]?.label ?? field
}

/**
 * The from/to pair behind every "antara" numeric operator. Guarded on '' rather than coercing an
 * empty box straight to Number(''), which is 0 — clearing the field to retype it would otherwise
 * snap the bound to zero mid-keystroke and re-run the preview against the wrong number.
 */
function NumberRange({ value, onChange, wide }: { value: any, onChange: (v: unknown) => void, wide?: boolean }) {
  const v = value ?? { from: 0, to: 0 }
  const w = wide ? 140 : 80
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <input type="number" min={0} value={v.from} onChange={e => e.target.value !== '' && onChange({ ...v, from: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: w }} />
      <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
      <input type="number" min={0} value={v.to} onChange={e => e.target.value !== '' && onChange({ ...v, to: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: w }} />
    </div>
  )
}

function ProductPicker({ values, onChange, products, negated }: {
  values: string[], onChange: (v: string[]) => void, products: string[], negated?: boolean
}) {
  return (
    <MultiSelect
      values={values} onChange={onChange} options={products} allowCustom
      placeholder="Pilih atau ketik produk..."
      hint={negated ? 'Customer belum pernah beli satu pun yang dipilih.' : 'Customer cukup pernah beli salah satu yang dipilih.'}
      style={{ height: ROW_H, minWidth: 180 }}
    />
  )
}

function renderValueInput(
  meta: FieldMeta, condition: SegmentCondition, setValue: (v: unknown) => void,
  lists: { provinces: string[], cities: string[], products: string[], csRetentionOptions: string[], csNewOptions: string[], deadCategories: string[], kecamatanOptions: string[], paymentOptions: string[], blastCsOptions: string[], kirimdevCsOptions: KirimdevCsOption[] }
) {
  switch (meta.valueKind) {
    case 'brand':
      return (
        <div style={{ minWidth: 120 }}>
          <Select style={{ height: ROW_H }} value={condition.value} onChange={setValue}>
            <option value="amura">Amura</option>
            <option value="reglow">Reglow</option>
          </Select>
        </div>
      )
    case 'text':
      return <input value={condition.value ?? ''} onChange={e => setValue(e.target.value)} placeholder="Ketik..." style={{ ...inputStyle, height: ROW_H, width: 160 }} />
    case 'product_picker':
      return <ProductPicker values={productList(condition.value)} onChange={setValue} products={lists.products} negated={condition.field === 'sku_not_bought'} />
    case 'kota_picker':
      return (
        <div style={{ minWidth: 200 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? ''} onChange={setValue} searchable allowCustom placeholder="Pilih atau ketik kota...">
            {lists.cities.map(k => <option key={k} value={k}>{k}</option>)}
          </Select>
        </div>
      )
    case 'provinsi_picker':
      return (
        <div style={{ minWidth: 200 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? ''} onChange={setValue} searchable allowCustom placeholder="Pilih atau ketik provinsi...">
            {lists.provinces.map(p => <option key={p} value={p}>{p}</option>)}
          </Select>
        </div>
      )
    case 'number':
    case 'rupiah': {
      const wide = meta.valueKind === 'rupiah'
      if (condition.operator === 'between') return <NumberRange value={condition.value} onChange={setValue} wide={wide} />
      return <input type="number" min={0} value={condition.value ?? 0} onChange={e => setValue(Number(e.target.value))} style={{ ...inputStyle, height: ROW_H, width: wide ? 160 : 120 }} />
    }
    case 'kecamatan_picker':
      return (
        <div style={{ minWidth: 200, flex: 1 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? ''} onChange={setValue} searchable allowCustom placeholder="Pilih atau ketik kecamatan...">
            {lists.kecamatanOptions.map(k => <option key={k} value={k}>{k}</option>)}
          </Select>
        </div>
      )
    case 'payment_picker':
      return (
        <div style={{ minWidth: 180, flex: 1 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? ''} onChange={setValue} searchable allowCustom placeholder="Pilih metode bayar...">
            {lists.paymentOptions.map(m => <option key={m} value={m}>{m}</option>)}
          </Select>
        </div>
      )
    case 'count_in_period':
    case 'spend_in_period': {
      const key = meta.valueKind === 'count_in_period' ? 'count' : 'amount'
      const v = condition.value ?? { mode: 'days', days: 90, [key]: 0 }
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {condition.operator === 'between'
            ? <NumberRange value={v[key]} onChange={n => setValue({ ...v, [key]: n })} wide={key === 'amount'} />
            : <input type="number" min={0} value={v[key] ?? 0} onChange={e => setValue({ ...v, [key]: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: key === 'amount' ? 150 : 90 }} />}
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{key === 'count' ? 'order' : 'rupiah'} dalam</span>
          <div style={{ width: 130 }}>
            <Select style={{ height: ROW_H }} value={v.mode ?? 'days'} onChange={m => setValue({ ...v, mode: m })}>
              <option value="days">X hari terakhir</option>
              <option value="range">rentang tanggal</option>
            </Select>
          </div>
          {v.mode === 'range' ? (
            <>
              <DatePicker value={v.from ?? ''} onChange={val => setValue({ ...v, from: val })} style={{ height: ROW_H, width: 140 }} />
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
              <DatePicker value={v.to ?? ''} onChange={val => setValue({ ...v, to: val })} style={{ height: ROW_H, width: 140 }} />
            </>
          ) : (
            <>
              <input type="number" min={1} value={v.days ?? 90} onChange={e => setValue({ ...v, days: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 80 }} />
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
            </>
          )}
        </div>
      )
    }
    case 'age': {
      if (condition.operator === 'belum_pernah') return null
      if (condition.operator === 'antara') {
        const v = condition.value ?? { from: '', to: '' }
        return (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <DatePicker value={v.from} onChange={val => setValue({ ...v, from: val })} style={{ height: ROW_H, width: 140 }} />
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
            <DatePicker value={v.to} onChange={val => setValue({ ...v, to: val })} style={{ height: ROW_H, width: 140 }} />
          </div>
        )
      }
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="number" min={0} value={condition.value ?? 90} onChange={e => setValue(Number(e.target.value))} style={{ ...inputStyle, height: ROW_H, width: 90 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
        </div>
      )
    }
    case 'days':
      if (condition.operator === 'belum_pernah') return null
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="number" value={condition.value ?? 0} onChange={e => setValue(Number(e.target.value))} style={{ ...inputStyle, height: ROW_H, width: 90 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
        </div>
      )
    case 'period':
      if (condition.operator === 'antara') {
        const v = condition.value ?? { from: '', to: '' }
        return (
          <div style={{ display: 'flex', gap: 6 }}>
            <DatePicker value={v.from} onChange={val => setValue({ ...v, from: val })} style={{ height: ROW_H, width: 140 }} />
            <DatePicker value={v.to} onChange={val => setValue({ ...v, to: val })} style={{ height: ROW_H, width: 140 }} />
          </div>
        )
      }
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="number" value={condition.value?.days ?? 0} onChange={e => setValue({ days: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 90 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
        </div>
      )
    case 'rfm_score':
      if (condition.operator === 'between') {
        const v = condition.value ?? { from: 1, to: 5 }
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="number" min={1} max={5} value={v.from} onChange={e => e.target.value !== '' && setValue({ ...v, from: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 70 }} />
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
            <input type="number" min={1} max={5} value={v.to} onChange={e => e.target.value !== '' && setValue({ ...v, to: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 70 }} />
          </div>
        )
      }
      return <input type="number" min={1} max={5} value={condition.value ?? 3} onChange={e => setValue(Number(e.target.value))} style={{ ...inputStyle, height: ROW_H, width: 80 }} />
    case 'rfm_segment_multi': {
      const selected: string[] = Array.isArray(condition.value) ? condition.value : []
      return (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {RFM_SEGMENTS.map(s => {
            const active = selected.includes(s)
            return (
              <button key={s} onClick={() => setValue(active ? selected.filter(x => x !== s) : [...selected, s])} style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                border: active ? 'none' : '1px solid var(--color-border)',
                background: active ? 'var(--color-primary)' : 'var(--color-surface)',
                color: active ? '#fff' : 'var(--color-text-primary)',
              }}>{RFM_SEGMENT_LABELS[s]}</button>
            )
          })}
        </div>
      )
    }
    case 'btyd_label_multi': {
      const selected: string[] = Array.isArray(condition.value) ? condition.value : []
      return (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {BTYD_LABELS.map(s => {
            const active = selected.includes(s)
            return (
              <button key={s} onClick={() => setValue(active ? selected.filter(x => x !== s) : [...selected, s])} style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                border: active ? 'none' : '1px solid var(--color-border)',
                background: active ? 'var(--color-primary)' : 'var(--color-surface)',
                color: active ? '#fff' : 'var(--color-text-primary)',
              }}>{BTYD_LABEL_TEXT[s]}</button>
            )
          })}
        </div>
      )
    }
    case 'channel_select':
      return (
        <div style={{ minWidth: 140 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? 'everpro'} onChange={setValue}>
            <option value="everpro">Everpro</option>
            <option value="organic_wa">Organic</option>
          </Select>
        </div>
      )
    case 'everpro_status_multi': {
      const selected: string[] = Array.isArray(condition.value) ? condition.value : []
      return (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {Object.entries(EVERPRO_STATUS_TEXT).map(([st, label]) => {
            const active = selected.includes(st)
            return (
              <button key={st} type="button" aria-pressed={active} onClick={() => setValue(active ? selected.filter(x => x !== st) : [...selected, st])} style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                border: active ? 'none' : '1px solid var(--color-border)',
                background: active ? 'var(--color-primary)' : 'var(--color-surface)',
                color: active ? '#fff' : 'var(--color-text-primary)',
              }}>{label}</button>
            )
          })}
        </div>
      )
    }
    case 'choice_multi': {
      const selected: string[] = Array.isArray(condition.value) ? condition.value : []
      return (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(meta.choices ?? []).map(c => {
            const active = selected.includes(c.value)
            return (
              <button key={c.value} onClick={() => setValue(active ? selected.filter(x => x !== c.value) : [...selected, c.value])} style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                border: active ? 'none' : '1px solid var(--color-border)',
                background: active ? 'var(--color-primary)' : 'var(--color-surface)',
                color: active ? '#fff' : 'var(--color-text-primary)',
              }}>{c.label}</button>
            )
          })}
        </div>
      )
    }
    case 'choice_one':
      return (
        <div style={{ minWidth: 200 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? ''} onChange={setValue}>
            {(meta.choices ?? []).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </div>
      )
    case 'closing_select':
      return (
        <div style={{ minWidth: 130 }}>
          <Select style={{ height: ROW_H }} value={condition.value} onChange={setValue}>
            <option value="sudah">Sudah Closing</option>
            <option value="belum">Belum Closing</option>
          </Select>
        </div>
      )
    case 'cs_retention_picker':
      return (
        <div style={{ minWidth: 200 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? ''} onChange={setValue} searchable placeholder="Pilih CS Retention...">
            {lists.csRetentionOptions.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>
      )
    case 'cs_new_picker':
      return (
        <div style={{ minWidth: 200 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? ''} onChange={setValue} searchable placeholder="Pilih CS New...">
            {lists.csNewOptions.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>
      )
    case 'product_period_picker': {
      const v = condition.value ?? { product: [], from: '', to: '' }
      // Siblings in the row's wrapping flex, so the dates drop to a new line instead of running
      // under the remove button.
      return (
        <>
          <ProductPicker values={productList(v.product)} onChange={product => setValue({ ...v, product })} products={lists.products} />
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <DatePicker value={v.from} onChange={val => setValue({ ...v, from: val })} style={{ height: ROW_H, width: 140 }} />
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
            <DatePicker value={v.to} onChange={val => setValue({ ...v, to: val })} style={{ height: ROW_H, width: 140 }} />
          </div>
        </>
      )
    }
    case 'last_order_products': {
      const v = condition.value ?? { mode: 'semua', products: [] }
      const mode = LAST_ORDER_MODES.find(m => m.value === v.mode) ?? LAST_ORDER_MODES[0]
      return (
        <>
          <div style={{ width: 190 }}>
            <Select style={{ height: ROW_H }} value={mode.value} onChange={m => setValue({ ...v, mode: m })}>
              {LAST_ORDER_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </div>
          <MultiSelect
            values={productList(v.products)} onChange={products => setValue({ ...v, products })} options={lists.products}
            placeholder="Pilih SKU..." hint={mode.hint} style={{ height: ROW_H, minWidth: 180 }}
          />
        </>
      )
    }
    case 'broadcast_internal': {
      const v = condition.value ?? { status: 'belum', mode: 'days', days: 14 }
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div style={{ width: 170 }}>
            <Select style={{ height: ROW_H }} value={v.status ?? 'belum'} onChange={status => setValue({ ...v, status })}>
              <option value="belum">belum dibroadcast</option>
              <option value="sudah">sudah dibroadcast</option>
            </Select>
          </div>
          <div style={{ width: 150 }}>
            <Select style={{ height: ROW_H }} value={v.mode ?? 'days'} onChange={m => setValue({ ...v, mode: m })}>
              <option value="days">dalam X hari terakhir</option>
              <option value="range">rentang tanggal</option>
            </Select>
          </div>
          {v.mode === 'range' ? (
            <>
              <DatePicker value={v.from ?? ''} onChange={val => setValue({ ...v, from: val })} style={{ height: ROW_H, width: 140 }} />
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>s.d.</span>
              <DatePicker value={v.to ?? ''} onChange={val => setValue({ ...v, to: val })} style={{ height: ROW_H, width: 140 }} placeholder="hari ini" />
            </>
          ) : (
            <>
              <input type="number" min={1} aria-label="Jumlah hari" value={v.days ?? 14} onChange={e => e.target.value !== '' && setValue({ ...v, days: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 80 }} />
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
            </>
          )}
        </div>
      )
    }
    case 'blast_no_order_window': {
      const v = condition.value ?? { days: 13, window_days: 13 }
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="number" min={1} value={v.days} onChange={e => setValue({ ...v, days: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 80 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari lalu, window</span>
          <input type="number" min={1} value={v.window_days} onChange={e => setValue({ ...v, window_days: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 80 }} />
          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
        </div>
      )
    }
    case 'dead_customer_select':
      return (
        <div style={{ minWidth: 140 }}>
          <Select style={{ height: ROW_H }} value={condition.value ?? 'ya'} onChange={setValue}>
            <option value="ya">Dead Customer</option>
            <option value="tidak">Bukan Dead Customer</option>
          </Select>
        </div>
      )
    case 'dead_customer_category_multi': {
      const selected: string[] = Array.isArray(condition.value) ? condition.value : []
      if (lists.deadCategories.length === 0) {
        return <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Belum ada kategori dead customer.</span>
      }
      return (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {lists.deadCategories.map(cat => {
            const active = selected.includes(cat)
            return (
              <button key={cat} onClick={() => setValue(active ? selected.filter(x => x !== cat) : [...selected, cat])} style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                border: active ? 'none' : '1px solid var(--color-border)',
                background: active ? 'var(--color-primary)' : 'var(--color-surface)',
                color: active ? '#fff' : 'var(--color-text-primary)',
              }}>{cat}</button>
            )
          })}
        </div>
      )
    }
    case 'everpro_read': case 'kirimdev_read': {
      const v = condition.value ?? { status: 'read', cs: '', mode: 'days', days: 30 }
      // Everpro names the CS in the broadcast prefix; Kirimdev has one number per CS, so its value is the number id.
      const csChoices = meta.valueKind === 'kirimdev_read'
        ? lists.kirimdevCsOptions.map(o => ({ value: o.phone_number_id, label: o.cs_name }))
        : lists.blastCsOptions.map(c => ({ value: c, label: c }))
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {/* The status is picked in the field dropdown (READ_STATUS_FIELDS), so only CS and period live here. */}
          <div style={{ width: 150 }}>
            <Select style={{ height: ROW_H }} value={v.cs ?? ''} onChange={cs => setValue({ ...v, cs })}>
              <option value="">Semua CS</option>
              {csChoices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </div>
          <div style={{ width: 130 }}>
            <Select style={{ height: ROW_H }} value={v.mode ?? 'days'} onChange={m => setValue({ ...v, mode: m })}>
              <option value="days">X hari terakhir</option>
              <option value="range">rentang tanggal</option>
            </Select>
          </div>
          {v.mode === 'range' ? (
            <>
              <DatePicker value={v.from ?? ''} onChange={val => setValue({ ...v, from: val })} style={{ height: ROW_H, width: 140 }} />
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>—</span>
              <DatePicker value={v.to ?? ''} onChange={val => setValue({ ...v, to: val })} style={{ height: ROW_H, width: 140 }} />
            </>
          ) : (
            <>
              <input type="number" min={1} value={v.days ?? 30} onChange={e => setValue({ ...v, days: Number(e.target.value) })} style={{ ...inputStyle, height: ROW_H, width: 80 }} />
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>hari</span>
            </>
          )}
        </div>
      )
    }
    case 'none':
    default:
      return null
  }
}
