import type { SegmentCondition } from './segmentEngine'

// The four "Berpotensi" lists (spec "Lead UI" > 5, amended R2-A3/A4). Each list IS a segment
// condition: segmentEngine compiles `cltv_upside` with the predicate below, so the tab, a saved
// segment and the To Do file always hold the same customers. No DB access here.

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

export function isUpsideKind(v: unknown): v is UpsideKind {
  return typeof v === 'string' && (UPSIDE_KINDS as string[]).includes(v)
}

export function upsideCondition(kind: UpsideKind): SegmentCondition {
  return { id: `cltv-upside-${kind}`, field: 'cltv_upside', operator: 'eq', value: kind }
}

// Missing values sort last in both directions, so a customer without a figure never tops a list.
export function sortUpsideRows<T extends UpsideSortable>(kind: UpsideKind, rows: T[]): T[] {
  const { sortKey, sortDir } = UPSIDE_LISTS[kind]
  const sign = sortDir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = a[sortKey], y = b[sortKey]
    if (x == null && y == null) return 0
    if (x == null) return 1
    if (y == null) return -1
    return (x - y) * sign
  })
}

// "Ambil N teratas": empty, zero, negative or non-numeric means the whole list.
export function applyLimit<T>(rows: T[], limit: number | null): T[] {
  if (limit == null || !Number.isFinite(limit)) return rows
  const n = Math.floor(limit)
  return n <= 0 ? rows : rows.slice(0, n)
}

export function parseLimit(text: string): number | null {
  const n = Number(text.replace(/[.,\s]/g, ''))
  return text.trim() === '' || !Number.isFinite(n) || n <= 0 ? null : Math.floor(n)
}
