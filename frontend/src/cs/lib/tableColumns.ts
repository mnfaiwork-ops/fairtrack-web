import { api } from '../../web/api'
import type { ScheduleTable } from './scheduleQueries'

// Which optional columns the Onboarding and Follow Up tables show (Fai, 2026-11-02). The table was
// wider than the screen, so Selesai sat off to the right behind a sideways scroll. Two columns are
// hidden by default per page; the CS can bring any back in Pengaturan › Tampilan Tabel (per akun). A hidden
// column's information still shows elsewhere in the row (see OnboardingTable).

export type OptionalColumn = 'produk' | 'awb' | 'broadcast' | 'kontak_organic' | 'status'

export const OPTIONAL_COLUMN_LABEL: Record<OptionalColumn, string> = {
  produk: 'Produk',
  awb: 'AWB / Tgl Complete',
  broadcast: 'Broadcast',
  kontak_organic: 'Kontak Organic Terakhir',
  status: 'Status',
}

/** Optional columns each page has. Onboarding has no organic-contact column. */
export const TABLE_COLUMNS: Record<ScheduleTable, OptionalColumn[]> = {
  onboarding: ['produk', 'awb', 'broadcast', 'status'],
  follow_ups: ['produk', 'awb', 'broadcast', 'kontak_organic', 'status'],
}

export const DEFAULT_HIDDEN: Record<ScheduleTable, OptionalColumn[]> = {
  onboarding: ['broadcast', 'status'],
  follow_ups: ['broadcast', 'kontak_organic'],
}

const key = (table: ScheduleTable) => `table_hidden_columns_${table}`

export async function getHiddenColumns(table: ScheduleTable): Promise<Set<OptionalColumn>> {
  const raw = (await api.get<{ value: string | null }>(`/me/preferences/${key(table)}`)).value
  if (raw == null) return new Set(DEFAULT_HIDDEN[table])
  try {
    const list = JSON.parse(raw)
    return new Set((Array.isArray(list) ? list : []).filter((c: string) => TABLE_COLUMNS[table].includes(c as OptionalColumn)))
  } catch {
    return new Set(DEFAULT_HIDDEN[table])
  }
}

export async function setHiddenColumns(table: ScheduleTable, hidden: Set<OptionalColumn>): Promise<void> {
  await api.put(`/me/preferences/${key(table)}`, { value: JSON.stringify([...hidden]) })
}
