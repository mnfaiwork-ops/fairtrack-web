import type { ScheduleTable } from './scheduleQueries'

// Kolom opsional tabel Onboarding dan Follow Up. Pilihan per akun menyusul bersama Pengaturan
// (Tampilan Tabel); sampai itu tiap CS memakai default desktop.
export type OptionalColumn = 'produk' | 'awb' | 'broadcast' | 'kontak_organic' | 'status'

export const DEFAULT_HIDDEN: Record<ScheduleTable, OptionalColumn[]> = {
  onboarding: ['broadcast', 'status'],
  follow_ups: ['broadcast', 'kontak_organic'],
}
