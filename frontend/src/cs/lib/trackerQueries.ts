// Padanan trackerQueries.ts FT CS, nama fungsinya sama supaya halaman tetap identik. Beda: data lewat
// endpoint /api/tracker dan hanya aktivitas akun yang login. Sumber lain di feed desktop bertambah
// saat penulisannya dipindah ke server, karena baru saat itu tercatat CS yang mengerjakan.
import { api, qs } from '../../web/api'
import { getActiveBrand } from '../../lib/brandStore'

export type TrackerStatus =
  | 'closing' | 'konsultasi' | 'follow_up_resi' | 'follow_up_promo' | 'janji_transfer'
  | 'tidak_respon' | 'komplain_retur' | 'lain_lain'

export type TrackerSource = 'manual' | 'onboarding' | 'follow_up' | 'todo' | 'return_alert' | 'winback' | 'cltv'

export interface TrackerEntry {
  id: string
  raw_id: number
  source: TrackerSource
  track_date: string
  customer_id: number | null
  customer_name: string
  customer_phone: string | null
  channel: 'organic_wa' | 'everpro' | null
  status: TrackerStatus
  note: string | null
  created_at: string
  rfm_segment: string | null
}

export interface NewTrackerEntry {
  customer_id: number | null
  customer_name: string
  customer_phone: string | null
  channel: 'organic_wa' | 'everpro'
  status: TrackerStatus
  note: string | null
}

export interface CustomerSuggestion {
  id: number
  customer_name: string
  customer_phone: string
  rfm_segment: string | null
  brand: string | null
  total_orders: number
  total_spend: number
}

/** Tanggal WIB, sama dengan cap track_date di server (desktop memakai UTC). */
export function todayStr(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
}

export async function getEntriesByDate(date: string): Promise<TrackerEntry[]> {
  const { entries } = await api.get<{ entries: (Omit<TrackerEntry, 'id' | 'raw_id'> & { id: number })[] }>(
    `/tracker/entries${qs({ date })}`
  )
  return entries.map(e => ({ ...e, id: `${e.source}-${e.id}`, raw_id: e.id }))
}

/** Semua aktivitas dalam rentang tanggal (Laporan). Tanpa batas = semua aktivitas akun ini. */
export async function getEntriesInRange(dateFrom?: string, dateTo?: string): Promise<TrackerEntry[]> {
  const { entries } = await api.get<{ entries: (Omit<TrackerEntry, 'id' | 'raw_id'> & { id: number })[] }>(
    `/tracker/entries${qs({ range: 1, date_from: dateFrom, date_to: dateTo })}`
  )
  return entries.map(e => ({ ...e, id: `${e.source}-${e.id}`, raw_id: e.id }))
}

export async function getTodayEntries(): Promise<TrackerEntry[]> {
  return getEntriesByDate(todayStr())
}

export async function getSummaryByDate(date: string): Promise<Record<string, number>> {
  const entries = await getEntriesByDate(date)
  const summary: Record<string, number> = {}
  for (const e of entries) summary[e.status] = (summary[e.status] ?? 0) + 1
  return summary
}

export async function getTodaySummary(): Promise<Record<string, number>> {
  return getSummaryByDate(todayStr())
}

export async function getActivityCountForDate(date: string): Promise<number> {
  return (await getEntriesByDate(date)).length
}

export async function addEntry(entry: NewTrackerEntry): Promise<void> {
  await api.post('/tracker/entries', entry)
}

export async function updateEntry(id: number, fields: Pick<NewTrackerEntry, 'channel' | 'status' | 'note'>): Promise<void> {
  await api.put(`/tracker/entries/${id}`, fields)
}

export async function deleteEntry(id: number): Promise<void> {
  await api.delete(`/tracker/entries/${id}`)
}

export async function searchCustomerForTracker(query: string): Promise<CustomerSuggestion[]> {
  const { customers } = await api.get<{ customers: CustomerSuggestion[] }>(
    `/tracker/customers${qs({ q: query.trim(), brand: getActiveBrand() })}`
  )
  return customers
}
