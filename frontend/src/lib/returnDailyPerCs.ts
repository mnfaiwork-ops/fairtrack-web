// Retur Harian per CS (khusus web): panggilan API untuk components/ReturnDailyPerCs.tsx.
// Definisi: docs/superpowers/specs/2026-12-05-retur-harian-per-cs-design.md.
import { api, qs } from '../web/api'
import type { Brand } from './brandStore'

/** value = jumlah total pesanan (orders.total) yang retur hari itu. */
export interface DailyCell { count: number, value: number, baseline: number, rising: boolean }

export interface DailyCsRow {
  cs: string
  total: DailyCell
  own: DailyCell
  csNew: DailyCell
  ratio30: { orders: number, returns: number, pct: number | null }
}

export interface DailyPerCs { date: string, baseline_days: number, rows: DailyCsRow[] }

export type DailyPart = 'total' | 'own' | 'csnew'

export const PART_LABEL: Record<DailyPart, string> = { total: 'Total', own: 'Sendiri', csnew: 'Dari CS New' }

export interface DailyOrder {
  order_id: string | null
  customer_name: string | null
  cs_new_name: string | null
  cs_retention_name: string | null
  courier: string
  total: number | null
  order_date: string | null
  first_alert_at: string
  categories: string | null
  reason: string | null
  part: 'own' | 'csnew'
}

export interface DailyOrders {
  orders: DailyOrder[]
  top_reasons: { label: string, count: number }[]
  top_couriers: { label: string, count: number }[]
}

export function getReturnDailyPerCs(brand: Brand, date: string): Promise<DailyPerCs> {
  return api.get<DailyPerCs>(`/lead/return-daily-per-cs${qs({ brand, date })}`)
}

export function getReturnDailyOrders(brand: Brand, date: string, cs: string, part: DailyPart): Promise<DailyOrders> {
  return api.get<DailyOrders>(`/lead/return-daily-per-cs/orders${qs({ brand, date, cs, part })}`)
}

/** Tanggal WIB 'YYYY-MM-DD', digeser $days hari dari hari ini. */
export function wibDate(days = 0): string {
  const d = new Date(Date.now() + 7 * 3600_000 + days * 86400_000)
  return d.toISOString().slice(0, 10)
}

/** Geser tanggal 'YYYY-MM-DD' sebanyak $days hari. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

/** "Kemarin, Jum 4 Des" / "Hari ini (belum penuh), Sab 5 Des" / "Kam 3 Des 2026". */
export function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const base = `${HARI[d.getUTCDay()]} ${d.getUTCDate()} ${BULAN[d.getUTCMonth()]}`
  if (date === wibDate(0)) return `Hari ini (belum penuh), ${base}`
  if (date === wibDate(-1)) return `Kemarin, ${base}`
  return `${base} ${d.getUTCFullYear()}`
}

export function fmtBaseline(n: number): string {
  return n.toFixed(1).replace('.', ',')
}

/** Rupiah ringkas: "Rp 950 rb", "Rp 1,2 jt". */
export function fmtRpShort(n: number): string {
  if (n >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1).replace('.', ',')} M`
  if (n >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1).replace('.', ',')} jt`
  if (n >= 1_000) return `Rp ${Math.round(n / 1_000).toLocaleString('id-ID')} rb`
  return `Rp ${Math.round(n).toLocaleString('id-ID')}`
}
