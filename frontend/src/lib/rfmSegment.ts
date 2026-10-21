// Segment rules, decided by Fai on 2026-10-13. Keep this file identical in fairtrack-lead and
// fairtrack-cs so a segment means the same thing in both apps.
// Recency is checked first: a customer past 90 days is At-Risk or Lost whatever their order count.

// Bump when the rules below change, so every install recalculates on its next start.
export const RFM_RULES_VERSION = '2026-10-13'

export const AT_RISK_AFTER_DAYS = 90
export const LOST_AFTER_DAYS = 180

export type RfmSegment = 'new_customer' | 'developing' | 'active' | 'loyal' | 'at_risk' | 'lost'

export function assignSegment(recencyDays: number, orderCount: number): RfmSegment {
  if (recencyDays > LOST_AFTER_DAYS) return 'lost'
  if (recencyDays > AT_RISK_AFTER_DAYS) return 'at_risk'
  if (orderCount >= 6) return 'loyal'
  if (orderCount >= 4) return 'active'
  if (orderCount >= 2) return 'developing'
  return 'new_customer'
}

export const SEGMENT_CRITERIA: Record<RfmSegment | 'unsegmented', string> = {
  new_customer: `1x order · beli ≤${AT_RISK_AFTER_DAYS} hari`,
  developing: `2-3x order · beli ≤${AT_RISK_AFTER_DAYS} hari`,
  active: `4-5x order · beli ≤${AT_RISK_AFTER_DAYS} hari`,
  loyal: `6x+ order · beli ≤${AT_RISK_AFTER_DAYS} hari`,
  at_risk: `Terakhir beli ${AT_RISK_AFTER_DAYS + 1}-${LOST_AFTER_DAYS} hari lalu`,
  lost: `Terakhir beli >${LOST_AFTER_DAYS} hari lalu`,
  unsegmented: 'Belum ada order valid',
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
