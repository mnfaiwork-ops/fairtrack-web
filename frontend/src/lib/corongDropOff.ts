// Corong Drop-off (khusus web): tipe dan hitungan murni. Panggilan API dan export ada di
// corongDropOffApi.ts. Definisi: docs/superpowers/specs/2026-12-04-corong-drop-off-design.md.
export type Period = 'historis' | 'bulan_ini' | 'bulan_lalu' | 'custom'

export interface Counts { masuk: number, naik: number, drop: number, jalan: number }
export interface RatedRow extends Counts { pct: number | null }
export interface SkuRow extends RatedRow { sku: string, customers: number, delta: number }
export interface SkuLists { up: SkuRow[], down: SkuRow[], hidden: { sku: string, customers: number, jalan: number }[] }
export interface GateValue { avg_target_value: number, drop: number, resolved: number }

export interface Gate extends RatedRow {
  gate: 1 | 2 | 3 | 4
  entry: number
  target: number
  cs: (RatedRow & { cs: string })[]
  sku: SkuLists
  touch: {
    onboarding?: { rows: (RatedRow & { key: 'dijalankan' | 'terjadwal' | 'tanpa_jadwal' })[], ignored: number }
    followup: { rows: (RatedRow & { key: 'ada' | 'tidak' })[] }
  }
  timing: { bins: number[], median: number | null }
  trend: { month: string, customers: number, pct: number }[]
  value: GateValue | null
}

export interface CorongData {
  computed_at: string
  as_of: string
  at_risk_days: Partial<Record<'amura' | 'reglow', number>>
  followup_since: string | null
  layers: { order: number, customers: number }[]
  gates: Gate[]
}

export interface Range { from?: string, to?: string }
export interface Filter extends Range { brand: 'amura' | 'reglow' | null }

const pad = (n: number) => String(n).padStart(2, '0')

/** Rentang tanggal order pertama untuk preset periode; `today` = 'YYYY-MM-DD' WIB. */
export function periodRange(period: Period, today: string, custom: Range = {}): Range {
  const [y, m] = today.split('-').map(Number)
  if (period === 'bulan_ini') return { from: `${y}-${pad(m)}-01`, to: today }
  if (period === 'bulan_lalu') {
    const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1
    const last = new Date(Date.UTC(py, pm, 0)).getUTCDate()
    return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(last)}` }
  }
  if (period === 'custom') return { from: custom.from || undefined, to: custom.to || undefined }
  return {}
}

/** Tambahan customer dan omzet kalau % naik bertambah `points` poin. */
export function simulate(v: GateValue, points: number): { customers: number, value: number } {
  const customers = Math.round(v.resolved * points / 100)
  return { customers, value: customers * v.avg_target_value }
}

/** Baris CS atau sentuhan dinilai kalau minimal 30 customer dan paling banyak separuh masih berjalan. */
export function ratedPct(r: RatedRow): number | null {
  return r.masuk < 30 ? null : r.pct
}

export function todayWib(): string {
  const d = new Date(Date.now() + 7 * 3600 * 1000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export function fmtNum(n: number): string { return n.toLocaleString('id-ID') }
export function fmtPct(n: number | null): string { return n == null ? '–' : `${n.toFixed(1).replace('.', ',')}%` }
export function fmtRpShort(n: number): string {
  return n >= 1e9 ? `Rp${(n / 1e9).toFixed(2).replace('.', ',')} M` : `Rp${(n / 1e6).toFixed(1).replace('.', ',')} jt`
}
export function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}
export function monthLabel(ym: string): string { return MONTHS[Number(ym.slice(5, 7)) - 1] }

