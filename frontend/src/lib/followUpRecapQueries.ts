import { getDB } from './db'
import type { Brand } from './brandStore'

export interface FollowUpRecapRow {
  cs: string
  /** Onboarding tasks DUE in the period and still open. */
  onboardingBelum: number
  /** Onboarding tasks due in the period already worked. */
  onboardingSudah: number
  /** Follow-up tasks due in the period and still open. */
  fuBelum: number
  /** Follow-up tasks due in the period already worked. */
  fuSudah: number
  /** daily_tracker entries logged in the period — manual CS work, no schedule of its own. */
  tracker: number
}

/**
 * "Apa yang sudah dan belum CS follow up" for a period, per CS.
 *
 * The period is read on the SCHEDULED date, not on when a contact was logged. The question is "of
 * the work that fell due in this window, how much is still open", so a Day-15 task due in September
 * and worked in October belongs to September and stays visible as a gap there. Counting completions
 * instead — what CsActivityPanel does for the running month — answers a different question ("how
 * much did they do") and would let every overdue item vanish from the period it was due in.
 *
 * Rows with status 'skip' (customer already repeated, order cancelled/returned) are left out of the
 * Belum/Sudah columns: they are neither outstanding nor worked, and folding them in would flatter a
 * CS whose list was resolved without a contact. The panel says so under the table.
 *
 * Ownership follows the same rule getCsActivityByCs uses, so the two per-CS tables can never
 * disagree about who owns a row: onboarding is New-team work resolved through cs_new_mappings
 * first, follow_ups is retention work keyed on the order's own retention CS, and daily_tracker
 * carries the CS name stamped at import time. A row whose CS cannot be resolved lands in
 * '(Tanpa CS)' rather than being dropped, so the Total row still reconciles with the task counts.
 */
export async function getFollowUpRecap(brand: Brand | null, from: string, to: string): Promise<FollowUpRecapRow[]> {
  const d = getDB()
  const params: unknown[] = []
  const p = (v: unknown) => { params.push(v); return `$${params.length}` }
  const range = (col: string) => `date(${col}) >= ${p(from)} AND date(${col}) <= ${p(to)}`
  const brandCond = (alias: string) => brand ? ` AND ${alias}.brand = ${p(brand)}` : ''

  const parts = [
    `SELECT COALESCE(m.cs_retention_name, o.cs_retention_name) AS cs,
       CASE WHEN ob.status = 'belum' THEN 1 ELSE 0 END AS ob_belum,
       CASE WHEN ob.status = 'sudah' THEN 1 ELSE 0 END AS ob_sudah,
       0 AS fu_belum, 0 AS fu_sudah, 0 AS tracker
     FROM onboarding ob
     JOIN orders o ON o.id = ob.order_id
     LEFT JOIN cs_new_mappings m ON m.cs_new_name = o.cs_new_name AND m.is_active = 1
     JOIN customers c ON c.id = ob.customer_id
     WHERE ${range('ob.scheduled_date')}${brandCond('c')}`,

    `SELECT o.cs_retention_name AS cs,
       0, 0,
       CASE WHEN fu.status = 'belum' THEN 1 ELSE 0 END,
       CASE WHEN fu.status = 'sudah' THEN 1 ELSE 0 END,
       0
     FROM follow_ups fu
     JOIN orders o ON o.id = fu.order_id
     JOIN customers c ON c.id = fu.customer_id
     WHERE ${range('fu.scheduled_date')}${brandCond('c')}`,

    `SELECT dt.cs_name AS cs, 0, 0, 0, 0, 1
     FROM daily_tracker dt
     LEFT JOIN customers c ON c.id = dt.customer_id
     WHERE ${range('dt.track_date')}${brandCond('c')}`,
  ]

  return d.select<FollowUpRecapRow[]>(
    `SELECT COALESCE(cs, '(Tanpa CS)') AS cs,
       SUM(ob_belum) AS onboardingBelum,
       SUM(ob_sudah) AS onboardingSudah,
       SUM(fu_belum) AS fuBelum,
       SUM(fu_sudah) AS fuSudah,
       SUM(tracker) AS tracker
     FROM (${parts.join(' UNION ALL ')})
     GROUP BY COALESCE(cs, '(Tanpa CS)')
     ORDER BY (SUM(ob_belum) + SUM(ob_sudah) + SUM(fu_belum) + SUM(fu_sudah) + SUM(tracker)) DESC`,
    params
  )
}
