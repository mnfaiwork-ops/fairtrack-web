/**
 * Logika murni daftar tugas Dashboard. TANPA DB / Tauri / React — bisa dites headless.
 *
 * Bentuk task sengaja generik (`kind: string`, `day: number | null`) supaya sumber tugas
 * fase 2 (upload harian, daily tracker, return alert, ToDo) bisa ditambah tanpa bongkar ulang.
 */
import type { ScheduleRow } from './scheduleQueries'

export type TaskUrgency = 'telat' | 'hari_ini' | 'akan_datang'

export interface DashboardTask {
  id: number
  table: 'onboarding' | 'follow_ups'
  kind: string
  day: number | null
  customerName: string | null
  customerPhone: string | null
  sisaHari: number
  urgency: TaskUrgency
  urgencyLabel: string
  everproBroadcastName: string | null
  everproCreatedAt: string | null
}

/** Delapan kartu pertama tampil; sisanya di balik "Lihat semua". */
export const TASK_FOLD = 8

export function urgencyOf(sisaHari: number): TaskUrgency {
  if (sisaHari < 0) return 'telat'
  if (sisaHari === 0) return 'hari_ini'
  return 'akan_datang'
}

export function urgencyLabel(sisaHari: number): string {
  if (sisaHari < 0) return `Telat ${Math.abs(sisaHari)} hari`
  if (sisaHari === 0) return 'Hari ini'
  return `${sisaHari} hari lagi`
}

export function toTask(row: ScheduleRow, table: 'onboarding' | 'follow_ups'): DashboardTask {
  return {
    id: row.id,
    table,
    kind: table === 'onboarding' ? 'Onboarding' : 'Follow Up',
    day: row.stage,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    sisaHari: row.sisa_hari,
    urgency: urgencyOf(row.sisa_hari),
    urgencyLabel: urgencyLabel(row.sisa_hari),
    everproBroadcastName: row.everpro_broadcast_name,
    everproCreatedAt: row.everpro_created_at,
  }
}

/** Urutkan: telat paling lama dulu, lalu hari ini, lalu akan datang paling dekat. */
export function sortByUrgency(tasks: DashboardTask[]): DashboardTask[] {
  return [...tasks].sort((a, b) => a.sisaHari - b.sisaHari)
}

export function buildDashboardTasks(
  rows: ScheduleRow[],
  table: 'onboarding' | 'follow_ups',
): DashboardTask[] {
  return sortByUrgency(rows.map(r => toTask(r, table)))
}
