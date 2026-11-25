// Padanan segmentasiQueries.ts FT CS: nama fungsi sama, data lewat /api/cs/segments. Kondisi builder
// diterjemahkan ke SQL di server (app/Cs/SegmentSql.php) dan pelanggannya dibatasi milik akun yang login.
import { api, qs } from '../../web/api'
import type { SegmentCondition } from './segmentEngine'
import { SEGMENT_CRITERIA } from '../../lib/rfmSegment'

export interface SegmentCount {
  segment: string
  count: number
  percentage: number
  avg_spend: number
  avg_orders: number
}

export interface CustomerRow {
  id: number
  customer_name: string | null
  customer_phone: string | null
  customer_district: string | null
  brand: string | null
  rfm_r: number | null
  rfm_f: number | null
  rfm_m: number | null
  rfm_segment: string | null
  total_orders: number
  total_spend: number
  last_order_at: string | null
  last_followup_at: string | null
  last_closing_at: string | null
}

export interface SavedSegment {
  id: number
  name: string
  description: string | null
  conditions_json: string
  brand: string | null
  created_at: string
  updated_at: string | null
}

interface CountRow { rfm_segment: string | null, c: number, avg_spend: number, avg_orders: number }

export function getSegmentCriteriaLabel(segment: string): string {
  return (SEGMENT_CRITERIA as Record<string, string>)[segment] ?? ''
}

function fetchCounts(brand?: string): Promise<CountRow[]> {
  return api.get<{ rows: CountRow[] }>(`/cs/segments/counts${qs({ brand })}`).then(r => r.rows)
}

export async function getSegmentCounts(brand?: string): Promise<SegmentCount[]> {
  const rows = await fetchCounts(brand)
  const total = rows.reduce((sum, r) => sum + r.c, 0)
  return rows.map(r => ({
    segment: r.rfm_segment ?? 'unsegmented',
    count: r.c,
    percentage: total > 0 ? Math.round((r.c / total) * 1000) / 10 : 0,
    avg_spend: r.avg_spend,
    avg_orders: r.avg_orders,
  }))
}

/** Padanan SELECT COUNT(*) FROM customers di halaman desktop: semua pelanggan milik CS ini. */
export async function getTotalCustomers(): Promise<number> {
  return (await fetchCounts()).reduce((sum, r) => sum + r.c, 0)
}

export async function getCustomersBySegment(segment: string, brand?: string): Promise<CustomerRow[]> {
  return (await api.get<{ rows: CustomerRow[] }>(`/cs/segments/customers${qs({ segment, brand })}`)).rows
}

export async function executeSegmentBuilder(conditions: SegmentCondition[], logic: 'AND' | 'OR', brand?: string): Promise<CustomerRow[]> {
  return (await api.post<{ rows: CustomerRow[] }>('/cs/segments/preview', { conditions, logic, brand: brand ?? null })).rows
}

export async function getSavedSegments(): Promise<SavedSegment[]> {
  return (await api.get<{ rows: SavedSegment[] }>('/cs/saved-segments')).rows
}

export async function saveSegment(name: string, description: string, conditionsJson: string, brand: string | null): Promise<void> {
  await api.post('/cs/saved-segments', { name, description: description || null, conditions_json: conditionsJson, brand })
}

export async function deleteSegment(id: number): Promise<void> {
  await api.delete(`/cs/saved-segments/${id}`)
}

export async function loadSegment(id: number): Promise<SavedSegment | null> {
  return (await getSavedSegments()).find(s => s.id === id) ?? null
}

export async function touchSegment(id: number): Promise<void> {
  await api.post(`/cs/saved-segments/${id}/touch`, {})
}

interface Options { provinces: string[], cities: string[], products: string[] }
let optionsCache: Promise<Options> | null = null
export function resetSegmentOptions(): void { optionsCache = null }
function options(): Promise<Options> {
  return optionsCache ??= api.get<Options>('/cs/segments/options').catch(e => { optionsCache = null; throw e })
}

export async function getDistinctProvinces(): Promise<string[]> {
  return (await options()).provinces
}

export async function getDistinctCities(): Promise<string[]> {
  return (await options()).cities
}

export async function getDistinctProducts(): Promise<string[]> {
  return (await options()).products
}
