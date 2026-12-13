// khusus web: aturan hitung ROAS gabungan Everpro + Kirimdev (dipakai roasCombined.ts, dites tanpa DB).
// Waktu berupa teks WIB 'YYYY-MM-DD HH:MM:SS', jadi dibandingkan sebagai teks, sama seperti SQL-nya.
import type { BlastCategory, BlastRates } from './roasEngine'

export function sumCost(rows: { category: BlastCategory | null, cnt: number }[], rates: BlastRates): { cost: number, billed: number, uncategorized: number } {
  let cost = 0, billed = 0, uncategorized = 0
  for (const r of rows) {
    if (r.category) { cost += r.cnt * rates[r.category]; billed += r.cnt } else uncategorized += r.cnt
  }
  return { cost, billed, uncategorized }
}

/** Blast terakhir dari dua channel. Satu order hanya diatribusikan ke satu blast. */
export function pickLatestBlast(everproAt: string | null, kirimdevAt: string | null): string | null {
  if (everproAt === null) return kirimdevAt
  if (kirimdevAt === null) return everproAt
  return kirimdevAt > everproAt ? kirimdevAt : everproAt
}

function shiftDate(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Sama dengan SQL: order dan blast di [from, to], blast ≤ order, blast ≥ date(order − windowDays). */
export function isAttributed(lastBlastAt: string | null, orderAt: string, from: string, to: string, windowDays: number): boolean {
  if (lastBlastAt === null) return false
  return orderAt >= from && orderAt < shiftDate(to, 1)
    && lastBlastAt <= orderAt
    && lastBlastAt >= shiftDate(orderAt, -windowDays)
    && lastBlastAt >= from
    && lastBlastAt < shiftDate(to, 1)
}

/** Peringatan data Kirimdev per brand: 'none' = belum ada data sama sekali, 'stale' = berhenti > 1 hari sebelum akhir periode. */
export function kirimdevDataWarning(maxDate: string | null, periodTo: string): 'none' | 'stale' | null {
  if (maxDate === null) return 'none'
  return maxDate < shiftDate(periodTo, -1) ? 'stale' : null
}
