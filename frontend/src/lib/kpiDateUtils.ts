// Local calendar date as YYYY-MM-DD, and full local datetime as
// 'YYYY-MM-DD HH:MM:SS' — never `.toISOString()`, which serializes in UTC
// and silently shifts by a day/hours in WIB (UTC+7). This exact bug has
// already hit this codebase (see Dashboard.tsx's toLocalDateString).
export function toLocalDateString(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function toLocalDateTimeString(d: Date): string {
  const h = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  const s = String(d.getSeconds()).padStart(2, '0')
  return `${toLocalDateString(d)} ${h}:${mi}:${s}`
}

// Which business day an order attributes to: past the cutoff hour rolls to
// the next calendar day; Sunday is never a business day so it always rolls
// further, to Monday.
export function businessDayOf(timestamp: Date, cutoffHour = 14): Date {
  const d = new Date(timestamp.getFullYear(), timestamp.getMonth(), timestamp.getDate())
  if (timestamp.getHours() >= cutoffHour) d.setDate(d.getDate() + 1)
  while (d.getDay() === 0) d.setDate(d.getDate() + 1)
  return d
}

// The business day immediately before `d` (skips backward over a Sunday).
export function previousBusinessDay(d: Date): Date {
  const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)
  if (prev.getDay() === 0) prev.setDate(prev.getDate() - 1)
  return prev
}

// The accumulation window for the business day currently in progress: from
// the previous business day's cutoff time up to now (this business day
// hasn't reached its own cutoff yet, so it's still open).
export function currentBusinessDayWindow(now: Date, cutoffHour = 14): { businessDay: Date, windowStart: Date, windowEnd: Date } {
  const businessDay = businessDayOf(now, cutoffHour)
  const prevBizDay = previousBusinessDay(businessDay)
  const windowStart = new Date(prevBizDay.getFullYear(), prevBizDay.getMonth(), prevBizDay.getDate(), cutoffHour, 0, 0, 0)
  return { businessDay, windowStart, windowEnd: now }
}

// Last calendar day of (year, month). month is 1-indexed (1=January).
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}
