// SQL and counting rules for the daily achievements (achievementMessages.ts has the badges). Pure
// module: the tests run these against node:sqlite.

export interface ContactEvent { src: string, day: string, ts: string | null, k: string | null, status: string | null }

/** One bulk "Tandai Selesai" counts this many customers at most (rows of one source sharing a second). */
export const BULK_CAP = 10
/** Contacts with this status never count: the customer did not answer. */
export const NOT_COUNTED_STATUS = 'tidak_respon'

export interface DayStats {
  followups: number
  closings: number
  /** Earliest closing time that day ('YYYY-MM-DD HH:MM:SS'), for the Closing Pagi badge. */
  firstClosingAt: string | null
  winbackClosing: boolean
}

/**
 * Counts per day under the anti-gaming rules: one customer counts once a day, "tidak respon" does not
 * count, and one bulk action (same source, same second) counts at most BULK_CAP customers.
 */
export function dayStats(events: ContactEvent[]): Map<string, DayStats> {
  const perBulk = new Map<string, number>()
  const followups = new Map<string, Set<string>>()
  const closings = new Map<string, Set<string>>()
  const out = new Map<string, DayStats>()
  const sorted = [...events].sort((a, b) => (a.ts ?? '').localeCompare(b.ts ?? ''))
  for (const e of sorted) {
    if (!e.k || !e.day) continue
    if (!out.has(e.day)) out.set(e.day, { followups: 0, closings: 0, firstClosingAt: null, winbackClosing: false })
    if (e.ts && e.src !== 'manual') {
      const bulkKey = `${e.src}|${e.ts.slice(0, 19)}`
      const n = (perBulk.get(bulkKey) ?? 0) + 1
      perBulk.set(bulkKey, n)
      if (n > BULK_CAP) continue
    }
    const st = out.get(e.day)!
    if (e.status !== NOT_COUNTED_STATUS) {
      if (!followups.has(e.day)) followups.set(e.day, new Set())
      followups.get(e.day)!.add(e.k)
    }
    if (e.status === 'closing') {
      if (!closings.has(e.day)) closings.set(e.day, new Set())
      closings.get(e.day)!.add(e.k)
      if (e.ts && (!st.firstClosingAt || e.ts < st.firstClosingAt)) st.firstClosingAt = e.ts
      if (e.src === 'winback') st.winbackClosing = true
    }
  }
  for (const [day, st] of out) {
    st.followups = followups.get(day)?.size ?? 0
    st.closings = closings.get(day)?.size ?? 0
  }
  return out
}

export function iso(d: Date): string {
  return d.toLocaleDateString('sv-SE')
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`)
  d.setDate(d.getDate() + n)
  return iso(d)
}

export function isSunday(day: string): boolean {
  return new Date(`${day}T12:00:00`).getDay() === 0
}

/** Monday of the week `day` is in. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00`)
  const back = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - back)
  return iso(d)
}

/** One missed working day per calendar month does not break the streak. */
export const STREAK_FREEZES_PER_MONTH = 1

export interface Streak { days: number, freezesUsed: string[] }

/**
 * Working days in a row with at least Perunggu, ending today, or yesterday when today has none yet
 * (the streak is alive until today ends). Sundays neither break nor add. Each calendar month forgives
 * STREAK_FREEZES_PER_MONTH missed working day; a forgiven day adds nothing. Two misses in a month
 * end it.
 */
export function streakDays(daysWithBadge: string[], today: string): Streak {
  const have = new Set(daysWithBadge)
  let day = have.has(today) ? today : addDays(today, -1)
  let days = 0
  let oldestCounted: string | null = null
  const freezes: string[] = []
  for (let guard = 0; guard < 400; guard++) {
    if (have.has(day)) { days++; oldestCounted = day; day = addDays(day, -1); continue }
    if (isSunday(day)) { day = addDays(day, -1); continue }
    const month = day.slice(0, 7)
    if (freezes.filter(f => f.startsWith(month)).length < STREAK_FREEZES_PER_MONTH) {
      freezes.push(day)
      day = addDays(day, -1)
      continue
    }
    break
  }
  // A freeze only counts when a badge day lies before it; one at the far end saved nothing.
  return { days, freezesUsed: oldestCounted ? freezes.filter(f => f > oldestCounted!) : [] }
}
