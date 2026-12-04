// Segment rules, decided by Fai on 2026-10-13; recency thresholds per brand added 2026-11-26.
// Keep this file identical in fairtrack-lead and fairtrack-cs so a segment means the same thing
// in both apps.
// Recency is checked first: a customer past their brand's At-Risk threshold is At-Risk or Lost
// whatever their order count.

// Bump when the rules below change, so every install recalculates on its next start.
export const RFM_RULES_VERSION = '2026-11-26'

export interface RecencyThresholds {
  atRiskAfterDays: number
  lostAfterDays: number
}

// Reglow customers take longer to buy a second time (order 1 to 2: p75 139 days vs Amura 90).
// A Reglow customer 120 days quiet is as likely to buy again in the next 90 days as an Amura
// customer 90 days quiet (11.4% vs 10.9%, measured 2026-11-26). Amura keeps 90/180.
const DEFAULT_THRESHOLDS: RecencyThresholds = { atRiskAfterDays: 90, lostAfterDays: 180 }
const BRAND_THRESHOLDS: Record<string, RecencyThresholds> = {
  amura: DEFAULT_THRESHOLDS,
  reglow: { atRiskAfterDays: 120, lostAfterDays: 240 },
}

export function thresholdsFor(brand: string | null | undefined): RecencyThresholds {
  return BRAND_THRESHOLDS[(brand ?? '').trim().toLowerCase()] ?? DEFAULT_THRESHOLDS
}

export type RfmSegment = 'new_customer' | 'developing' | 'active' | 'loyal' | 'at_risk' | 'lost'

export function assignSegment(recencyDays: number, orderCount: number, brand?: string | null): RfmSegment {
  const t = thresholdsFor(brand)
  if (recencyDays > t.lostAfterDays) return 'lost'
  if (recencyDays > t.atRiskAfterDays) return 'at_risk'
  if (orderCount >= 6) return 'loyal'
  if (orderCount >= 4) return 'active'
  if (orderCount >= 2) return 'developing'
  return 'new_customer'
}

// Card label for a segment. With no brand (a view over both brands) the Amura numbers lead and
// Reglow's follow in brackets, e.g. "Terakhir beli 91-180 hari lalu (Reglow 121-240)".
export function segmentCriteria(segment: string, brand?: string | null): string {
  const a = thresholdsFor(brand ?? 'amura')
  const r = thresholdsFor('reglow')
  const both = !brand
  const within = `≤${a.atRiskAfterDays} hari` + (both ? ` (Reglow ≤${r.atRiskAfterDays})` : '')
  const labels: Record<RfmSegment | 'unsegmented', string> = {
    new_customer: `1x order · beli ${within}`,
    developing: `2-3x order · beli ${within}`,
    active: `4-5x order · beli ${within}`,
    loyal: `6x+ order · beli ${within}`,
    at_risk: `Terakhir beli ${a.atRiskAfterDays + 1}-${a.lostAfterDays} hari lalu`
      + (both ? ` (Reglow ${r.atRiskAfterDays + 1}-${r.lostAfterDays})` : ''),
    lost: `Terakhir beli >${a.lostAfterDays} hari lalu` + (both ? ` (Reglow >${r.lostAfterDays})` : ''),
    unsegmented: 'Belum ada order valid',
  }
  return labels[segment as RfmSegment | 'unsegmented'] ?? ''
}

// Whole calendar days between the order date and today, both read as local dates, so an order
// placed late yesterday counts as 1 day ago. Future-dated orders (source typos) count as 0.
export function daysSince(orderAt: string, today: Date): number {
  const [y, m, d] = orderAt.slice(0, 10).split('-').map(Number)
  const orderDay = Date.UTC(y, m - 1, d)
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.max(0, Math.round((todayDay - orderDay) / 86400000))
}

// True when the last run (an ISO timestamp) happened on today's local date.
export function isFreshToday(lastIso: string | null, today: Date): boolean {
  if (!lastIso) return false
  const last = new Date(lastIso)
  return !Number.isNaN(last.getTime()) && last.getFullYear() === today.getFullYear()
    && last.getMonth() === today.getMonth() && last.getDate() === today.getDate()
}

// 1-5 score relative to the other customers in the same list, used by the R Score and M Score
// filters. Ranked by count of strictly smaller values so tied values share one score.
export function quintileScores(values: number[]): number[] {
  const n = values.length
  const sorted = [...values].sort((a, b) => a - b)
  function countLess(v: number): number {
    let lo = 0, hi = n
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid] < v) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  return values.map(v => Math.min(5, Math.floor((countLess(v) / n) * 5) + 1))
}
