// Padanan laporanQueries.ts FT CS. Data lewat endpoint CS yang sudah ada; jadwal web selalu per brand,
// jadi "Semua Brand" mengambil Amura dan Reglow lalu menggabungkannya.
import * as XLSX from 'xlsx'
import { save } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { api } from '../../web/api'
import { getCurrentUser } from '../../lib/db'
import { getScheduleList, type ScheduleRow } from './scheduleQueries'
import { getEntriesInRange, type TrackerEntry } from './trackerQueries'
import { getReturnAlerts, type ReturnAlertRow } from './returnAlertQueries'
import { getSegmentCounts, type SegmentCount } from './segmentasiQueries'
import { getTodos, type TodoRow } from './todosQueries'

export interface LaporanFilters {
  dateFrom?: string
  dateTo?: string
  brand?: 'amura' | 'reglow'
}

async function scheduleAllBrands(table: 'onboarding' | 'follow_ups', filters: LaporanFilters): Promise<ScheduleRow[]> {
  const user = getCurrentUser()
  const scoped = user?.role === 'cs' && (user.brand_scope === 'amura' || user.brand_scope === 'reglow') ? user.brand_scope : null
  if (scoped && filters.brand && filters.brand !== scoped) return []
  const brands: readonly ('amura' | 'reglow')[] = filters.brand
    ? [filters.brand]
    : scoped
      ? [scoped]
      : ['amura', 'reglow']
  const lists = await Promise.all(brands.map(brand => getScheduleList(table, { dateFrom: filters.dateFrom, dateTo: filters.dateTo, brand })))
  return lists.flat()
}

export async function getLaporanOnboarding(filters: LaporanFilters = {}): Promise<ScheduleRow[]> {
  return scheduleAllBrands('onboarding', filters)
}

export async function getLaporanFollowUp(filters: LaporanFilters = {}): Promise<ScheduleRow[]> {
  return scheduleAllBrands('follow_ups', filters)
}

export async function getLaporanTracker(filters: LaporanFilters = {}): Promise<TrackerEntry[]> {
  return getEntriesInRange(filters.dateFrom, filters.dateTo)
}

export async function getLaporanReturnAlert(filters: LaporanFilters = {}): Promise<ReturnAlertRow[]> {
  // Report export needs every matching row, not one page — SQLite treats a negative LIMIT as unbounded.
  return getReturnAlerts({ dateFrom: filters.dateFrom, dateTo: filters.dateTo, brand: filters.brand }, 0, -1)
}

export async function getLaporanSegmentasi(filters: LaporanFilters = {}): Promise<SegmentCount[]> {
  return getSegmentCounts(filters.brand)
}

export async function getLaporanTodo(filters: LaporanFilters = {}): Promise<TodoRow[]> {
  // Report export needs every matching row, not one page — SQLite treats a negative LIMIT as unbounded.
  return getTodos({ brand: filters.brand, deadlineFrom: filters.dateFrom, deadlineTo: filters.dateTo }, 0, -1)
}

export async function exportToXLSX(data: Record<string, unknown>[], filename: string, sheetName: string): Promise<void> {
  const ws = XLSX.utils.json_to_sheet(data)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, sheetName)
  const dest = await save({ defaultPath: filename, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
  if (!dest) return
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  await writeFile(dest, new Uint8Array(out))
}

export async function getCompletionRate(table: 'onboarding' | 'follow_ups'): Promise<{ total: number, done: number, rate: number }> {
  // A waiting CP3 row is the broadcast's job, not the CS's, so it is not an unfinished task (dihitung server).
  return api.get<{ total: number, done: number, rate: number }>(`/schedules/${table}/completion`)
}
