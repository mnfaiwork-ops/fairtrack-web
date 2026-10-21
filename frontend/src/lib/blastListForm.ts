import type { FieldType, SegmentCondition } from './segmentEngine'

export type BlastGroupId = 'pembelian' | 'followup' | 'broadcast' | 'everpro' | 'kirimdev' | 'skor' | 'lokasi' | 'status' | 'cs'

/** The filters "+ Tambah filter" offers, grouped. CS Retention has its own dropdown and is not here. */
export const BLAST_GROUPS: { id: BlastGroupId, label: string, fields: FieldType[] }[] = [
  { id: 'pembelian', label: 'Pembelian', fields: [
    'period_last_order', 'min_orders', 'min_spend', 'aov', 'orders_in_period', 'spend_in_period', 'customer_age_days',
    'brand_bought', 'brand_not_bought', 'product_bought', 'last_order_products', 'product_bought_period', 'sku_bought', 'sku_not_bought',
    'brand_count', 'sku_count', 'payment_method',
  ] },
  { id: 'followup', label: 'Follow up & closing', fields: [
    'last_followup_days', 'last_followup_channel', 'last_closing_days', 'closing_status', 'contacted_not_closing', 'not_closed_after_contact',
  ] },
  { id: 'broadcast', label: 'Broadcast internal', fields: ['broadcast_internal'] },
  { id: 'everpro', label: 'Blast Everpro', fields: [
    'everpro_last_status', 'everpro_read_status', 'blasted_everpro', 'not_blasted_days', 'blasted_not_closing', 'blasted_no_order_window',
  ] },
  { id: 'kirimdev', label: 'Blast Kirimdev', fields: [
    'kirimdev_read_status', 'blasted_kirimdev', 'not_blasted_kirimdev_days', 'blasted_kirimdev_not_closing', 'blasted_kirimdev_no_order_window',
  ] },
  { id: 'skor', label: 'Skor & segmen', fields: [
    'rfm_segment', 'rfm_r', 'rfm_f', 'rfm_m', 'btyd_label', 'btyd_p_alive', 'btyd_percentile',
    'cltv_status', 'cltv_12m', 'cltv_to_date', 'cltv_below_peer_pct', 'cltv_upside',
  ] },
  { id: 'lokasi', label: 'Lokasi', fields: ['provinsi', 'kota', 'kecamatan'] },
  { id: 'status', label: 'Status customer', fields: ['has_onboarding', 'has_return_alert', 'return_count', 'dead_customer_status', 'dead_customer_category'] },
  { id: 'cs', label: 'CS', fields: ['cs_new_name'] },
]

/** Shown first in "+ Tambah filter", above the groups. */
export const POPULAR_FIELDS: FieldType[] = ['btyd_label', 'product_bought', 'rfm_segment']

export interface BlastFormState {
  csRetention: string[]
  /** A field present here is in use. Key order is the order the filters were added, which is the order they show. */
  rows: Partial<Record<FieldType, SegmentCondition>>
}

export function emptyBlastForm(): BlastFormState {
  return { csRetention: [], rows: {} }
}

export interface BlastTemplate {
  id: string
  label: string
  /** Prefills "Nama segmen" in the export dialog. */
  segmentName: string
  rows: SegmentCondition[]
}

const r = (field: FieldType, operator: SegmentCondition['operator'], value: unknown): SegmentCondition =>
  ({ id: field, field, operator, value })

// Proposed in the approved mockup (2026-10-06); swap for the team's real recipes when they are known.
export const BLAST_TEMPLATES: BlastTemplate[] = [
  {
    id: 'belum-order-60', label: 'Belum order 60 hari', segmentName: 'Belum order 60 hari',
    rows: [r('period_last_order', 'lebih_dari_x_hari', { days: 60 }), r('not_blasted_days', 'eq', 14)],
  },
  {
    id: 'peluang-tinggi', label: 'Peluang beli lagi tinggi', segmentName: 'Peluang beli lagi tinggi',
    rows: [r('btyd_label', 'eq', ['tinggi']), r('not_blasted_days', 'eq', 14)],
  },
  {
    id: 'blast-belum-order', label: 'Di-blast, belum order', segmentName: 'Di-blast belum order',
    rows: [r('blasted_no_order_window', 'eq', { days: 13, window_days: 13 })],
  },
  {
    id: 'loyal-30', label: 'Loyal, belum dikontak 30 hari', segmentName: 'Loyal belum dikontak 30 hari',
    rows: [r('rfm_segment', 'eq', ['loyal']), r('last_followup_days', 'lebih_dari', 30)],
  },
]

/**
 * Ids are the field names, so the list is stable between renders and the live query's
 * JSON key only changes when a value does.
 */
export function toConditions(s: BlastFormState): SegmentCondition[] {
  const out: SegmentCondition[] = []
  if (s.csRetention.length > 0) out.push({ id: 'cs_retention_name', field: 'cs_retention_name', operator: 'terakhir', value: s.csRetention, not: false, joiner: 'AND' })
  const rows = Object.values(s.rows).filter((r): r is SegmentCondition => r != null)
  // Compiled in one fixed order, not the order the filters were added. DAN makes the result the same
  // either way, but a team test (2026-10-12) read CS > periode > produk and CS > produk > periode as
  // different lists; with one order the two build the identical query, so click order can never matter.
  rows.sort((a, b) => fieldRank(a.field) - fieldRank(b.field))
  for (const row of rows) out.push({ ...row, id: row.field, not: false, joiner: 'AND' })
  return out
}

const FIELD_ORDER: FieldType[] = BLAST_GROUPS.flatMap(g => g.fields)
function fieldRank(f: FieldType): number {
  const i = FIELD_ORDER.indexOf(f)
  return i < 0 ? FIELD_ORDER.length : i
}

export function setRow(s: BlastFormState, field: FieldType, row: SegmentCondition | null): BlastFormState {
  const rows = { ...s.rows }
  if (row) rows[field] = row
  else delete rows[field]
  return { ...s, rows }
}

export function clearCondition(s: BlastFormState, field: FieldType): BlastFormState {
  if (field === 'cs_retention_name') return { ...s, csRetention: [] }
  return setRow(s, field, null)
}

/** The template's filters replace the current ones; the CS Retention pick stays. */
export function applyTemplate(s: BlastFormState, t: BlastTemplate): BlastFormState {
  const rows: BlastFormState['rows'] = {}
  for (const row of t.rows) rows[row.field] = { ...row }
  return { ...s, rows }
}

// "Peluang beli lagi" is one filter shown two ways: by label (Tinggi/Sedang/Rendah, a rank band)
// or by percent (p_alive). Labels are rank-based, so Amura "Tinggi" spans 0 to 97.8% (2026-10-06);
// the percent view is the one that says how likely a customer still is.
const PELUANG_FIELDS: FieldType[] = ['btyd_label', 'btyd_p_alive']
export type PeluangMode = 'label' | 'persen'

export function isPeluangField(f: FieldType): boolean {
  return PELUANG_FIELDS.includes(f)
}

/** Swaps the Peluang beli lagi filter between label and percent, in the same place in the list. */
export function setPeluangMode(s: BlastFormState, mode: PeluangMode): BlastFormState {
  const replacement: SegmentCondition = mode === 'persen'
    ? r('btyd_p_alive', 'gte', 40)
    : r('btyd_label', 'eq', ['tinggi'])
  const rows: BlastFormState['rows'] = {}
  for (const [field, row] of Object.entries(s.rows) as [FieldType, SegmentCondition | undefined][]) {
    if (isPeluangField(field)) rows[replacement.field] = replacement
    else rows[field] = row
  }
  return { ...s, rows }
}

/** What "+ Tambah filter" lists: filters not yet in use, popular ones once at the top. */
export function availableFields(s: BlastFormState): { popular: FieldType[], groups: { id: BlastGroupId, label: string, fields: FieldType[] }[] } {
  const peluangInUse = PELUANG_FIELDS.some(f => s.rows[f])
  const unused = (f: FieldType) => !s.rows[f] && !(peluangInUse && isPeluangField(f))
  return {
    popular: POPULAR_FIELDS.filter(unused),
    groups: BLAST_GROUPS
      .map(g => ({ ...g, fields: g.fields.filter(f => unused(f) && !POPULAR_FIELDS.includes(f)) }))
      .filter(g => g.fields.length > 0),
  }
}
