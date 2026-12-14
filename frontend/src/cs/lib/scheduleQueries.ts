// Padanan scheduleQueries.ts FT CS: nama fungsi sama, data lewat /api/schedules. Server yang membatasi
// baris milik akun dan brand aktif; prioritas tetap dihitung di sini.
import { api } from '../../web/api'
import { getActiveBrand } from '../../lib/brandStore'
import type { TrackerStatus } from './trackerQueries'
import { todayStr } from './trackerQueries'
import { priorityOf, priorityRank, type PriorityInput, type Priority } from './priority'

export type ScheduleTable = 'onboarding' | 'follow_ups'
export type ScheduleStatus = 'belum' | 'sudah' | 'skip'
export type ScheduleStage = 0 | 15 | 30 | 35 | 39

export interface ScheduleRow {
  id: number
  order_id: number
  customer_id: number | null
  customer_name: string | null
  customer_phone: string | null
  product_summary: string | null
  brand: string | null
  stage: number
  awb: string | null
  complete_date: string | null
  scheduled_date: string
  sisa_hari: number
  status: ScheduleStatus
  channel: string | null
  note: string | null
  contact_status: TrackerStatus | null
  cs_retention_name: string | null
  last_organic_contact: string | null
  everpro_broadcast_name: string | null
  everpro_created_at: string | null
  global_last_followup_at: string | null
  global_last_followup_channel: string | null
  broadcast_at: string | null
  broadcast_source: 'everpro' | 'kirimdev' | null
  priority: Priority
}

export interface ScheduleFilters {
  stage?: ScheduleStage
  statuses?: ScheduleStatus[]
  dateFrom?: string
  dateTo?: string
  /** Web: jadwal selalu per brand; tanpa ini dipakai brand workspace aktif. Diisi Laporan. */
  brand?: 'amura' | 'reglow'
}

export interface ScheduleCounts { all: number, day0: number, day15: number, day30: number, cp4: number, cp5: number }

const BULK_SIZE = 500

function query(filters: ScheduleFilters): string {
  const p = new URLSearchParams({ brand: filters.brand ?? getActiveBrand() ?? '' })
  if (filters.stage !== undefined) p.set('stage', String(filters.stage))
  for (const s of filters.statuses ?? []) p.append('statuses[]', s)
  if (filters.dateFrom) p.set('date_from', filters.dateFrom)
  if (filters.dateTo) p.set('date_to', filters.dateTo)
  return `?${p}`
}

export async function getScheduleList(table: ScheduleTable, filters: ScheduleFilters = {}): Promise<ScheduleRow[]> {
  const { rows } = await api.get<{ rows: (Omit<ScheduleRow, 'sisa_hari' | 'priority'> & PriorityInput)[] }>(
    `/schedules/${table}${query(filters)}`
  )
  const todayMs = new Date(todayStr()).getTime()
  return rows.map(r => ({
    ...r,
    sisa_hari: Math.round((new Date(r.scheduled_date).getTime() - todayMs) / 86400000),
    priority: priorityOf(r),
  })).sort((a, b) => priorityRank(b.priority.tier) - priorityRank(a.priority.tier)
    || (b.priority.score ?? 0) - (a.priority.score ?? 0)
    || (a.scheduled_date < b.scheduled_date ? 1 : a.scheduled_date > b.scheduled_date ? -1 : 0))
}

export async function getScheduleCounts(table: ScheduleTable, filters: ScheduleFilters = {}): Promise<ScheduleCounts> {
  return api.get<ScheduleCounts>(`/schedules/${table}/counts${query({ ...filters, stage: undefined })}`)
}

/** scriptCodes (khusus web, T16): kode naskah CP1/CP2 yang disalin CS, per id jadwal. */
export async function bulkMarkScheduleDone(table: ScheduleTable, ids: number[], channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string, scriptCodes?: Record<number, string>): Promise<void> {
  for (let i = 0; i < ids.length; i += BULK_SIZE) {
    const chunk = ids.slice(i, i + BULK_SIZE)
    const codes = scriptCodes ? Object.fromEntries(chunk.filter(id => scriptCodes[id]).map(id => [id, scriptCodes[id]])) : {}
    await api.post(`/schedules/${table}/done`, { ids: chunk, channel, status, note: note || null, ...(Object.keys(codes).length ? { script_codes: codes } : {}) })
  }
}

export async function markScheduleDone(table: ScheduleTable, id: number, channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string, scriptCode?: string | null): Promise<void> {
  await bulkMarkScheduleDone(table, [id], channel, status, note, scriptCode ? { [id]: scriptCode } : undefined)
}

export async function bulkMarkScheduleSkip(table: ScheduleTable, ids: number[], reason: string): Promise<void> {
  for (let i = 0; i < ids.length; i += BULK_SIZE) {
    await api.post(`/schedules/${table}/skip`, { ids: ids.slice(i, i + BULK_SIZE), reason })
  }
}

export async function markScheduleSkip(table: ScheduleTable, id: number, reason: string): Promise<void> {
  await bulkMarkScheduleSkip(table, [id], reason)
}
