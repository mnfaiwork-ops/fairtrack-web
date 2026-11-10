// Comparing omzet with target (Fai, 2026-10-06): every revenue comparison leads with "vs target",
// last period beside it. Targets are monthly per brand and per CS, in calendar months; a shorter
// period gets the business-day share of each month it touches (Monday to Saturday, same as pace).
// No DB access here, so all of it is tested.
import { businessDaysBetween } from './gmvPace'

function monthBounds(month: string): { first: string, last: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return { first: `${month}-01`, last: `${month}-${String(last).padStart(2, '0')}` }
}

/** Each 'YYYY-MM' the range touches, in order. */
export function monthsInRange(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.slice(0, 7).split('-').map(Number)
  const end = to.slice(0, 7)
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`
    out.push(key)
    if (key >= end) break
    m += 1
    if (m > 12) { m = 1; y += 1 }
  }
  return out
}

/**
 * The target for [from, to]: each touched month's target times the share of that month's business
 * days the range covers. Null when no touched month has a target.
 */
export function periodTarget(from: string, to: string, targetOf: (month: string) => number | null): number | null {
  let total = 0
  let any = false
  for (const month of monthsInRange(from, to)) {
    const t = targetOf(month)
    if (t == null) continue
    any = true
    const { first, last } = monthBounds(month)
    const days = businessDaysBetween(first, last)
    const a = from > first ? from : first
    const b = to < last ? to : last
    if (days > 0 && a <= b) total += t * businessDaysBetween(a, b) / days
  }
  return any ? total : null
}

/** Business days left in `month` after `closedThrough`. */
export function remainingBusinessDays(month: string, closedThrough: string): number {
  const { first, last } = monthBounds(month)
  if (closedThrough >= last) return 0
  const next = new Date(closedThrough)
  next.setDate(next.getDate() + 1)
  const start = closedThrough < first ? first : `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
  return businessDaysBetween(start, last)
}

export interface CsTargetRow {
  cs: string
  now: number
  prev: number
  monthTarget: number | null
  /** The part of the month target this period should have reached. */
  periodTarget: number | null
  vsTarget: number | null
  /** What each remaining business day needs to reach the month target; null when done or none left. */
  needPerDay: number | null
  vsPrev: number
}

/**
 * One row per CS, most behind target first; CS without a target go last, by omzet.
 * `share` is the fraction of the month target due by now (pace), `daysLeft` the business days left.
 */
export function csTargetRows(
  rows: { cs: string, now: number, prev: number }[],
  targets: Map<string, number>,
  opts: { share: number, daysLeft: number },
): CsTargetRow[] {
  const out = rows.map(r => {
    const monthTarget = targets.get(r.cs) ?? null
    const periodTarget = monthTarget != null ? monthTarget * opts.share : null
    const vsTarget = periodTarget != null ? r.now - periodTarget : null
    const needPerDay = monthTarget != null && opts.daysLeft > 0 ? Math.max(0, monthTarget - r.now) / opts.daysLeft : null
    return { cs: r.cs, now: r.now, prev: r.prev, monthTarget, periodTarget, vsTarget, needPerDay, vsPrev: r.now - r.prev }
  })
  return out.sort((a, b) => {
    if ((a.vsTarget == null) !== (b.vsTarget == null)) return a.vsTarget == null ? 1 : -1
    if (a.vsTarget != null && b.vsTarget != null) return a.vsTarget - b.vsTarget
    return b.now - a.now
  })
}

/**
 * Starting targets per CS: the June 2026 monthly "GMV WhatsApp Sales" targets from the KPI tracker
 * (sheet CRO Social Commerce, chosen by Fai on 2026-10-06), keyed by the CS name the app uses.
 * Seeded once into October 2026; edited in Pengaturan from then on.
 */
export const KPI_JUNE_CS_TARGETS: Record<'amura' | 'reglow', [string, number][]> = {
  amura: [
    ['Nurul Khadijah', 152679883],
    ['Siti Asiah', 147226695],
    ['Dwi Lestari', 90094917],
    ['Fetiya Rahmawati', 86421015],
    ['Melisa', 81586183],
    ['Putri Fauziah', 81586183],
    ['Maudy Fitri Fazriani', 64389727],
  ],
  reglow: [
    ['Agita', 160272000], // Agita Dani Nur Baiti
    ['CS Rizka', 101027000], // Rizka Meitha Fadilla
    ['CS Sefti', 99711000], // Sefti Khoerunisya
    ['CS Dilla', 86586000], // Nurul Fadillah
    ['CS Indah', 83010000], // Indah
    ['CS Regina', 31894000], // Regina
  ],
}
export const KPI_SEED_MONTH = '2026-10'

/**
 * November 2026 targets per CS on the Finance basis (End User price per SKU), the GMV this app
 * reports. Fai's final split of 5 Nov 2026 (Amura 700 jt, Reglow 415 jt, Regina raised to 60 jt),
 * plus a 2 jt buffer per CS asked by the CRM Lead on 9 Nov: Amura 714 jt, Reglow 427 jt.
 * Note 11 KPI Management/SMT II 2026/2026-11-05-pencapaian-oktober.
 */
export const FINANCE_CS_TARGETS_MONTH = '2026-11'
export const FINANCE_CS_TARGETS: Record<'amura' | 'reglow', [string, number][]> = {
  amura: [
    ['Nurul Khadijah', 148600000],
    ['Siti Asiah', 139000000],
    ['Fetiya Rahmawati', 100400000], // Tia
    ['Dwi Lestari', 96000000],
    ['Melisa', 85300000],
    ['Putri Fauziah', 80000000],
    ['Maudy Fitri Fazriani', 64700000],
  ],
  reglow: [
    ['Agita', 109300000],
    ['CS Rizka', 69600000],
    ['CS Sefti', 68600000],
    ['CS Regina', 62000000],
    ['CS Dilla', 60000000],
    ['CS Indah', 57500000],
  ],
}
/** Reglow's team target for October 2026 (Fai, 2026-10-06). */
export const REGLOW_TEAM_TARGET_SEED = 400000000
