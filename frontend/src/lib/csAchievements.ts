// Team view of the daily badges FT CS awards (FT CS 1.0.43+, src/lib/achievementMessages.ts there).
// Each CS DB file carries `cs_achievements` (one row per badge per day) and `cs_achievement_targets`
// (that day's personal follow-up targets); importCsDb copies both here, stamped with the CS name.
// Monitor CS › Achievement reads them: badges per CS for a week, Most Improved, and a ready-to-paste
// WhatsApp text for the weekly shout-out.

import { getDB } from './db'
export { LEAD_CS_ACHIEVEMENTS_SCHEMA_SQL, LEAD_CS_ACHIEVEMENT_TARGETS_SCHEMA_SQL } from './csAchievementsSql'

/** Badge codes as FT CS writes them, with the names the team knows. Keep in step with FT CS. */
export const BADGE_LABEL: Record<string, string> = {
  fu1: 'Perunggu', fu2: 'Perak', fu3: 'Emas', fu4: 'Safir', fu5: 'Kristal',
  cl1: '3 Closing', cl2: '5 Closing', cl3: '10 Closing',
  tuntas: 'Tuntas', week: 'Mingguan',
  streak5: 'Streak 5', streak10: 'Streak 10', streak20: 'Streak 20',
  pagi: 'Closing Pagi', winback: 'Comeback Customer', comeback: 'Bangkit',
}
const FOLLOWUP_LEVEL: Record<string, number> = { fu1: 1, fu2: 2, fu3: 3, fu4: 4, fu5: 5 }

type Row = Record<string, unknown>

/** Copies a CS file's badge tables; a re-import of the same day replaces the CS's rows for it. */
export async function mergeCsAchievements(src: { select<T>(sql: string, params?: unknown[]): Promise<T> }, csName: string): Promise<number> {
  const d = getDB()
  const tables = await src.select<{ name: string }[]>(
    `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cs_achievements','cs_achievement_targets')`
  )
  const names = new Set(tables.map(t => t.name))
  let merged = 0
  if (names.has('cs_achievements')) {
    const cols = await src.select<{ name: string }[]>(`SELECT name FROM pragma_table_info('cs_achievements')`)
    // FT CS dev builds of 2 Nov 2026 used a numeric `tier`; only the v2 `code` layout is merged.
    if (cols.some(c => c.name === 'code')) {
      const rows = await src.select<Row[]>('SELECT day, code, count, reached_at FROM cs_achievements')
      for (let i = 0; i < rows.length; i += 200) {
        const part = rows.slice(i, i + 200)
        const values: unknown[] = []
        const ph = part.map((r, j) => {
          values.push(csName, r.day, r.code, r.count, r.reached_at ?? null)
          const b = j * 5
          return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`
        })
        await d.execute(`INSERT OR REPLACE INTO cs_achievements (cs_name, day, code, count, reached_at) VALUES ${ph.join(',')}`, values)
      }
      merged += rows.length
    }
  }
  if (names.has('cs_achievement_targets')) {
    const rows = await src.select<Row[]>('SELECT day, targets, basis, median, record FROM cs_achievement_targets')
    for (let i = 0; i < rows.length; i += 150) {
      const part = rows.slice(i, i + 150)
      const values: unknown[] = []
      const ph = part.map((r, j) => {
        values.push(csName, r.day, r.targets, r.basis ?? null, r.median ?? null, r.record ?? null)
        const b = j * 6
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6})`
      })
      await d.execute(`INSERT OR REPLACE INTO cs_achievement_targets (cs_name, day, targets, basis, median, record) VALUES ${ph.join(',')}`, values)
    }
    merged += rows.length
  }
  return merged
}

function iso(d: Date): string {
  return d.toLocaleDateString('sv-SE')
}

/** Monday of the week `day` falls in. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00`)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return iso(d)
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`)
  d.setDate(d.getDate() + n)
  return iso(d)
}

export interface AchievementRow { cs_name: string, day: string, code: string, count: number }

export interface CsWeek {
  cs: string
  /** Sum over the week of each day's highest follow-up badge (Perunggu 1 ... Kristal 5). */
  points: number
  prevPoints: number
  badges: Record<string, number>
  /** Days with Emas or higher. */
  goldDays: number
  bestClosing: number
}

export interface TeamWeek {
  from: string
  to: string
  rows: CsWeek[]
  mostImproved: CsWeek | null
  totalBadges: number
}

/**
 * The week from Monday `from` (Monday to Sunday) for every CS with a badge this week or last.
 * Points are fair across CS because each CS's badges come from her own targets.
 */
export function summarizeWeek(rows: AchievementRow[], from: string): TeamWeek {
  const to = addDays(from, 6)
  const prevFrom = addDays(from, -7)
  const byCs = new Map<string, CsWeek>()
  const dayLevel = new Map<string, number>()
  for (const r of rows) {
    if (r.day < prevFrom || r.day > to) continue
    if (!byCs.has(r.cs_name)) byCs.set(r.cs_name, { cs: r.cs_name, points: 0, prevPoints: 0, badges: {}, goldDays: 0, bestClosing: 0 })
    const lvl = FOLLOWUP_LEVEL[r.code]
    if (lvl) {
      const k = `${r.cs_name}|${r.day}`
      dayLevel.set(k, Math.max(dayLevel.get(k) ?? 0, lvl))
    }
    if (r.day >= from) {
      const w = byCs.get(r.cs_name)!
      w.badges[r.code] = (w.badges[r.code] ?? 0) + 1
      if (r.code.startsWith('cl')) w.bestClosing = Math.max(w.bestClosing, r.count)
    }
  }
  for (const [k, lvl] of dayLevel) {
    const [cs, day] = k.split('|')
    const w = byCs.get(cs)!
    if (day >= from) { w.points += lvl; if (lvl >= 3) w.goldDays++ } else w.prevPoints += lvl
  }
  const list = [...byCs.values()].sort((a, b) => b.points - a.points || a.cs.localeCompare(b.cs))
  const candidates = list.filter(w => w.points > 0 && w.points > w.prevPoints)
  const mostImproved = candidates.sort((a, b) => (b.points - b.prevPoints) - (a.points - a.prevPoints) || b.points - a.points)[0] ?? null
  const totalBadges = list.reduce((n, w) => n + Object.values(w.badges).reduce((a, b) => a + b, 0), 0)
  return { from, to, rows: list.filter(w => w.points > 0 || Object.keys(w.badges).length > 0), mostImproved, totalBadges }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
function shortDate(day: string, withYear = false): string {
  const [y, m, d] = day.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`
}

function names(list: CsWeek[]): string {
  return list.map(w => w.cs.replace(/^cs\s+/i, '')).join(', ')
}

/** The weekly shout-out for the team WhatsApp group. Lines with nobody to name are left out. */
export function buildHallOfFameText(week: TeamWeek): string {
  const lines = [`Hall of Fame tim CS, ${shortDate(week.from)} sampai ${shortDate(addDays(week.from, 5), true)}`, '']
  if (week.mostImproved) {
    const w = week.mostImproved
    lines.push(`Most Improved: ${names([w])}, naik ${w.points - w.prevPoints} poin dari minggu lalu`)
  }
  const gold = week.rows.filter(w => w.goldDays > 0).sort((a, b) => b.goldDays - a.goldDays).slice(0, 3)
  if (gold.length) lines.push(`Emas terbanyak: ${gold.map(w => `${names([w])} (${w.goldDays} hari)`).join(', ')}`)
  const kristal = week.rows.filter(w => (w.badges.fu5 ?? 0) > 0)
  if (kristal.length) lines.push(`Pecah rekor (Kristal): ${names(kristal)}`)
  const closing10 = week.rows.filter(w => (w.badges.cl3 ?? 0) > 0)
  if (closing10.length) lines.push(`10 closing dalam sehari: ${names(closing10)}`)
  const weekly = week.rows.filter(w => (w.badges.week ?? 0) > 0)
  if (weekly.length) lines.push(`Badge Mingguan: ${names(weekly)}`)
  const streak = week.rows.filter(w => w.badges.streak20 || w.badges.streak10 || w.badges.streak5)
  if (streak.length) lines.push(`Streak: ${streak.map(w => `${names([w])} (${w.badges.streak20 ? 20 : w.badges.streak10 ? 10 : 5} hari)`).join(', ')}`)
  if (lines.length === 2) lines.push('Belum ada badge yang tercatat minggu ini.')
  lines.push('', 'Terima kasih buat kerja kerasnya minggu ini. Lanjut minggu depan!')
  return lines.join('\n')
}

export async function loadAchievementRows(from: string): Promise<AchievementRow[]> {
  return getDB().select<AchievementRow[]>(
    'SELECT cs_name, day, code, count FROM cs_achievements WHERE day >= $1 AND day <= $2 ORDER BY day',
    [addDays(from, -7), addDays(from, 6)]
  )
}

/** When each CS's badges were last brought in, so stale numbers are visible. */
export async function lastAchievementDayPerCs(): Promise<Record<string, string>> {
  const rows = await getDB().select<{ cs_name: string, d: string }[]>('SELECT cs_name, MAX(day) AS d FROM cs_achievements GROUP BY cs_name')
  return Object.fromEntries(rows.map(r => [r.cs_name, r.d]))
}
