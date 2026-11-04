// The CLTV page: lists of customers worth contacting now. Spec (Obsidian vault):
// 04 Specs Archive/fairtrack-cs/specs/2026-10-10-halaman-cltv-design.md. Pure module, no DB:
// the SQL tests import it.
//
// The block from `export type UpsideKind` to the closing brace of `UPSIDE_LISTS` is copied
// byte-for-byte from fairtrack-lead src/lib/cltvUpside.ts. scripts/verify-lead-shared.sh checks
// it, so the four Lead lists mean exactly what they mean in Lead. Do not edit it here.

export type UpsideKind = 'telat_repeat' | 'bawah_kelompok' | 'kandidat_order_2' | 'bernilai_melambat'

export const UPSIDE_KINDS: UpsideKind[] = ['telat_repeat', 'bawah_kelompok', 'kandidat_order_2', 'bernilai_melambat']

// The columns a list sorts on. CustomerRow carries them (segmentasiQueries CLTV_CUSTOMER_COLS_SQL).
export interface UpsideSortable {
  cltv_to_date?: number | null
  peer_gap?: number | null
  first_order_value?: number | null
}

export interface UpsideMeta {
  label: string
  description: string
  // SQL over customer_cltv aliased `cl`.
  predicate: string
  sortKey: keyof UpsideSortable
  sortDir: 'asc' | 'desc'
  sortLabel: string
}

export const UPSIDE_LISTS: Record<UpsideKind, UpsideMeta> = {
  telat_repeat: {
    label: 'Telat repeat',
    description: 'Sudah 2+ kali beli, jarak dari order terakhir melewati jarak biasanya, belum 180 hari.',
    predicate: `cl.status = 'telat'`,
    sortKey: 'cltv_to_date', sortDir: 'desc', sortLabel: 'CLTV sampai hari ini, terbesar dulu',
  },
  bawah_kelompok: {
    label: 'Di bawah kelompok',
    description: 'CLTV 12 bulan lebih dari 50% di bawah customer sejenis (bulan & sumber lead pertama, jumlah beli sama). Hanya customer yang sudah genap 12 bulan.',
    predicate: `cl.purchases_12m >= 2 AND cl.peer_gap_pct < -50`,
    sortKey: 'peer_gap', sortDir: 'asc', sortLabel: 'selisih dari kelompok, terjauh dulu',
  },
  kandidat_order_2: {
    label: 'Kandidat order ke-2',
    description: 'Baru sekali beli, order pertama 14–90 hari lalu.',
    predicate: `cl.status = 'baru' AND cl.is_pre_data = 0
      AND julianday(cl.as_of) - julianday(cl.first_order_at) BETWEEN 14 AND 90`,
    sortKey: 'first_order_value', sortDir: 'desc', sortLabel: 'nilai order pertama, terbesar dulu',
  },
  bernilai_melambat: {
    label: 'Bernilai tinggi melambat',
    description: '20% customer dengan CLTV tertinggi, belum beli lagi lebih dari 1,5× jarak belinya sendiri, belum 180 hari.',
    predicate: `cl.value_rank_pct < 0.2 AND cl.status <> 'berhenti'
      AND cl.median_gap_days IS NOT NULL AND cl.days_since_last > 1.5 * cl.median_gap_days`,
    sortKey: 'cltv_to_date', sortDir: 'desc', sortLabel: 'CLTV sampai hari ini, terbesar dulu',
  },
}

// ---- Lists that exist only in FT CS ----

export type CsExtraKind = 'berhenti_bernilai' | 'siap_order_3' | 'pelanggan_setia'

/** Every list on the page. order_pertama_retur reads orders, not customer_cltv (see cltvListsSql). */
export type CltvListKind = UpsideKind | CsExtraKind | 'order_pertama_retur'

export const CS_EXTRA_LISTS: Record<CsExtraKind, UpsideMeta> = {
  berhenti_bernilai: {
    label: 'Berhenti tapi bernilai',
    description: '20% customer dengan CLTV tertinggi yang sudah 181–365 hari tidak beli.',
    predicate: `cl.status = 'berhenti' AND cl.value_rank_pct < 0.2 AND cl.days_since_last <= 365`,
    sortKey: 'cltv_to_date', sortDir: 'desc', sortLabel: 'CLTV sampai hari ini, terbesar dulu',
  },
  siap_order_3: {
    label: 'Siap order ke-3',
    description: 'Sudah 2 kali beli, masih aktif, dan sudah masuk 80–100% jarak beli biasanya.',
    predicate: `cl.purchase_count = 2 AND cl.status = 'aktif'
      AND cl.expected_gap_days IS NOT NULL AND cl.days_since_last >= 0.8 * cl.expected_gap_days`,
    sortKey: 'cltv_to_date', sortDir: 'desc', sortLabel: 'CLTV sampai hari ini, terbesar dulu',
  },
  pelanggan_setia: {
    label: 'Pelanggan setia (VIP)',
    description: '10% customer dengan CLTV tertinggi yang masih aktif. Untuk apresiasi, upsell, atau minta referral.',
    predicate: `cl.value_rank_pct < 0.1 AND cl.status = 'aktif'`,
    sortKey: 'cltv_to_date', sortDir: 'desc', sortLabel: 'CLTV sampai hari ini, terbesar dulu',
  },
}

export const RETUR_LIST_META = {
  label: 'Order pertama diretur',
  description: 'Order pertamanya diretur dalam 180 hari terakhir, belum pernah beli lagi, dan Return Alert-nya sudah ditangani.',
  sortLabel: 'nilai order yang diretur, terbesar dulu',
}

/** Tab order on the page: the most urgent money first. */
export const CLTV_LIST_ORDER: CltvListKind[] = [
  'bernilai_melambat', 'telat_repeat', 'siap_order_3', 'kandidat_order_2',
  'berhenti_bernilai', 'pelanggan_setia', 'bawah_kelompok', 'order_pertama_retur',
]

export function isCustomerCltvKind(kind: CltvListKind): kind is UpsideKind | CsExtraKind {
  return kind !== 'order_pertama_retur'
}

export function listMeta(kind: CltvListKind): { label: string, description: string, sortLabel: string } {
  if (kind === 'order_pertama_retur') return RETUR_LIST_META
  if (kind in UPSIDE_LISTS) return UPSIDE_LISTS[kind as UpsideKind]
  return CS_EXTRA_LISTS[kind as CsExtraKind]
}

/** Lists whose rank or peer figure is measured against this CS's own customers only. */
export const OWN_CUSTOMERS_ONLY_KINDS: CltvListKind[] = ['bernilai_melambat', 'berhenti_bernilai', 'pelanggan_setia', 'bawah_kelompok']

/** "Sudah dihubungi" = any contact today or in the 13 days before it. */
export const CONTACT_WINDOW_DAYS = 14

export type CltvContactStatus = 'belum' | 'sudah' | 'skip'

export interface CltvListRow {
  customer_id: number
  brand: string
  customer_name: string | null
  customer_phone: string | null
  /** Status rows are keyed to this: the last order (CLTV lists) or the returned order (retur list). */
  anchor_at: string
  last_order_at: string
  days_since_last: number | null
  purchase_count: number | null
  cltv_to_date: number | null
  first_order_value: number | null
  median_gap_days: number | null
  expected_gap_days: number | null
  value_rank_pct: number | null
  peer_gap_pct: number | null
  last_contact_at: string | null
  /** 1 when last_contact_at falls inside CONTACT_WINDOW_DAYS, else 0 (SQLite has no boolean). */
  contacted_recently: number
  status: CltvContactStatus
  channel: string | null
  contact_status: string | null
  note: string | null
}

/** One status row: which customer, in which list, after which order. */
export interface CltvListKey {
  customer_id: number
  brand: string
  list_kind: CltvListKind
  anchor_at: string
}

export function cltvRowKey(kind: CltvListKind, r: Pick<CltvListRow, 'customer_id' | 'brand' | 'anchor_at'>): string {
  return `${kind}|${r.customer_id}|${r.brand}|${r.anchor_at}`
}

export interface CltvListFilter {
  statuses: CltvContactStatus[]
  hideContacted: boolean
  search: string
}

/** Same search rule as Winback: name contains, or phone digits contain the typed digits. */
export function filterListRows(rows: CltvListRow[], f: CltvListFilter): CltvListRow[] {
  const wanted: CltvContactStatus[] = f.statuses.length > 0 ? f.statuses : ['belum', 'sudah', 'skip']
  const q = f.search.trim().toLowerCase()
  const qDigits = q.replace(/\D/g, '')
  return rows.filter(r => {
    if (!wanted.includes(r.status)) return false
    if (f.hideContacted && r.contacted_recently === 1) return false
    if (!q) return true
    const nameMatch = !!r.customer_name && r.customer_name.toLowerCase().includes(q)
    const phoneMatch = qDigits.length > 0 && !!r.customer_phone && r.customer_phone.replace(/\D/g, '').includes(qDigits)
    return nameMatch || phoneMatch
  })
}

/** The number on each tab: still to do and not contacted recently. */
export function actionableCount(rows: CltvListRow[]): number {
  return rows.filter(r => r.status === 'belum' && r.contacted_recently !== 1).length
}

export function rupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n)
}

function days(n: number | null): string {
  return n == null ? '—' : `${Math.round(n)} hari`
}

function topPct(rank: number | null): string {
  return rank == null ? '—' : `Top ${Math.max(1, Math.ceil(rank * 100))}% nilai`
}

/** The "Info" column: the one figure that explains why this customer is on this list. */
export function rowInfo(kind: CltvListKind, r: CltvListRow): string {
  switch (kind) {
    case 'bernilai_melambat': return `Biasanya beli tiap ${days(r.median_gap_days)}`
    case 'telat_repeat':
    case 'siap_order_3': return `Jarak beli biasanya ${days(r.expected_gap_days)}`
    case 'kandidat_order_2': return r.first_order_value == null ? '—' : `Order pertama ${rupiah(r.first_order_value)}`
    case 'berhenti_bernilai':
    case 'pelanggan_setia': return topPct(r.value_rank_pct)
    case 'bawah_kelompok': return r.peer_gap_pct == null ? '—' : `${Math.round(r.peer_gap_pct)}% dari kelompoknya`
    case 'order_pertama_retur': return r.first_order_value == null ? '—' : `Order ${rupiah(r.first_order_value)} diretur`
  }
}
