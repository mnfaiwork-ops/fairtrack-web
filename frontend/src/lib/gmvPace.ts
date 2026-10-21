// Target pace for the Dashboard's GMV card. Business days are Monday to Saturday: an order placed
// on Sunday is booked on Monday (orderScopeSql.BUSINESS_DAY), so a Sunday never adds revenue and
// must not add expected revenue either. Public holidays are not excluded.

function parse(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** Monday-to-Saturday days from `from` to `to`, both inclusive. 0 when `to` is before `from`. */
export function businessDaysBetween(from: string, to: string): number {
  let n = 0
  for (let d = parse(from); d <= parse(to); d.setDate(d.getDate() + 1)) {
    if (d.getDay() !== 0) n++
  }
  return n
}

/** 'YYYY-MM' of a 'YYYY-MM-DD' date. */
export function monthOf(iso: string): string {
  return iso.slice(0, 7)
}

function monthBounds(month: string): { first: string, last: string } {
  const [y, m] = month.split('-').map(Number)
  const lastDay = new Date(y, m, 0).getDate()
  return { first: `${month}-01`, last: `${month}-${String(lastDay).padStart(2, '0')}` }
}

/**
 * How much of `target` the month should have reached once every business day up to and including
 * `closedThrough` is booked. `closedThrough` is the last day closed at 14:00, the same day the
 * Dashboard's revenue period stops at, so the expected figure and the actual one cover the same days.
 */
export function gmvPace(target: number, month: string, closedThrough: string): { elapsed: number, total: number, expected: number } {
  const { first, last } = monthBounds(month)
  const total = businessDaysBetween(first, last)
  const end = closedThrough < last ? closedThrough : last
  const elapsed = end < first ? 0 : businessDaysBetween(first, end)
  return { elapsed, total, expected: total > 0 ? Math.round(target * elapsed / total) : 0 }
}
