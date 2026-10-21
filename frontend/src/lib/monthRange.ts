import { toLocalDateString, toLocalDateTimeString } from './kpiDateUtils'

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

function pad2(n: number): string { return n < 10 ? `0${n}` : String(n) }

function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/**
 * The running month: 1st of this month through today, both in local time.
 *
 * Local time on purpose — toISOString() would render the 1st of the month as the previous month's
 * last day for any timezone east of UTC, WIB included, which silently drops a day of work from
 * every "bulan berjalan" figure.
 */
export function currentMonthRange(): { from: string, to: string } {
  const today = new Date()
  return {
    from: `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-01`,
    to: localDateStr(today),
  }
}

/** 'September 2026' from any 'YYYY-MM-DD' or 'YYYY-MM'. */
export function monthLabel(date: string): string {
  const [y, m] = date.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

const CUTOFF_HOUR = 14

/**
 * The closing cut-off of the period named by (year, month0): the last Saturday of that month at
 * 14:00 local time. The team's month closes there, not at midnight on the 1st, so every
 * "bulan ini / bulan lalu" figure has to be bounded by this instead of by the calendar.
 *
 * Local time on purpose, same reason as currentMonthRange(): the DB stores order_at as WIB
 * wall-clock 'YYYY-MM-DD HH:MM:SS', so the bounds must be built the same way to compare.
 */
export function monthCutoff(year: number, month0: number): Date {
  const last = new Date(year, month0 + 1, 0)
  // Walk back to Saturday (day 6). Day-of-month arithmetic on a Date normalises the month for us,
  // which is also why an out-of-range month0 (-1, or 12) is a legal argument here.
  last.setDate(last.getDate() - ((last.getDay() - 6 + 7) % 7))
  return new Date(last.getFullYear(), last.getMonth(), last.getDate(), CUTOFF_HOUR, 0, 0, 0)
}

export interface CutoffWindow {
  /** 'YYYY-MM-DD HH:MM:SS', inclusive. */
  from: string
  /** 'YYYY-MM-DD HH:MM:SS', exclusive. */
  to: string
  /** The month the window closes in, e.g. 'September 2026'. */
  label: string
}

/**
 * The cut-off month window `offset` periods before the one `now` falls in: offset 0 is the window
 * currently running, 1 the one before it.
 *
 * A window runs from one month's cut-off to the next, so the window in progress on 10 Sep 2026 is
 * 29 Aug 14:00 → 26 Sep 14:00 and is named for the cut-off that closes it. Past that closing time
 * the running window becomes the next one — the period a date belongs to is decided by the
 * cut-offs that bracket it, never by its calendar month.
 */
export function cutoffMonthWindow(now: Date, offset: number): CutoffWindow {
  const year = now.getFullYear()
  let month = now.getMonth()
  if (now.getTime() >= monthCutoff(year, month).getTime()) month += 1
  month -= offset

  const start = monthCutoff(year, month - 1)
  const end = monthCutoff(year, month)
  return {
    from: toLocalDateTimeString(start),
    to: toLocalDateTimeString(end),
    label: monthLabel(toLocalDateString(end)),
  }
}

/** '29 Agu 14:00 → 26 Sep 14:00', for showing which window a figure covers. */
export function cutoffWindowLabel(w: CutoffWindow): string {
  const fmt = (s: string) => {
    const [date, time] = s.split(' ')
    const [, m, d] = date.split('-').map(Number)
    return `${d} ${SHORT_MONTHS[m - 1]} ${time.slice(0, 5)}`
  }
  return `${fmt(w.from)} → ${fmt(w.to)}`
}
