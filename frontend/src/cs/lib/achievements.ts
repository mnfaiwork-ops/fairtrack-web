import { api, qs } from '../../web/api'
import { getCurrentUser } from '../../lib/db'
import { getScheduleCounts } from './scheduleQueries'
import { todayStr as localToday } from './trackerQueries'
import {
  ALL_BADGES, BADGE_MESSAGES, CLOSING_BADGES, CLOSING_TARGETS, FOLLOWUP_BADGES, SECRET_BADGES, STREAK_BADGES,
  STREAK_MILESTONES, TUNTAS_BADGE, WEEK_BADGE, WEEK_GOLD_DAYS, badgeMeta, computeFollowupTargets, fillMessage,
  pickMessageIndex, type BadgeCode, type BadgeMeta, type FollowupTargets,
} from './achievementMessages'
import { addDays, dayStats, isSunday, streakDays, weekStart, type ContactEvent, type DayStats, type Streak } from './achievementSql'

interface BadgeRow { day: string, code: string, count: number, message_idx: number }
interface AchievementContext {
  events: ContactEvent[]
  target: { targets: string, basis: string, median: number | null, record: number | null } | null
  previous_record: number | null
  badges: BadgeRow[]
  tuntas_done: number
}

// Daily achievements. checkAchievements() reads the last 45 days of done contacts, fixes today's
// personal targets on its first run of the day, records every badge newly reached and queues one
// celebration per kind (the highest follow-up badge, the highest closing badge, then the rest). It
// runs on a short poll from AppShell and right after the pages that mark contacts done. A badge is
// recorded once per day, so reopening the app never repeats it.

export interface Celebration {
  meta: BadgeMeta
  title: string
  message: string
  /** "x lagi ke badge y", or null when there is nothing above it. */
  next: string | null
}

export interface AchievementState {
  day: string
  followups: number
  closings: number
  targets: FollowupTargets | null
  earned: BadgeCode[]
  streak: Streak
  weekGoldDays: number
  /** CP4/CP5 still due today, and how many were done today. */
  tuntas: { due: number, doneToday: number }
  queue: Celebration[]
}

const EMPTY_STREAK: Streak = { days: 0, freezesUsed: [] }
let state: AchievementState = {
  day: '', followups: 0, closings: 0, targets: null, earned: [], streak: EMPTY_STREAK, weekGoldDays: 0,
  tuntas: { due: 0, doneToday: 0 }, queue: [],
}
const listeners = new Set<() => void>()
let running = false

function emit(next: Partial<AchievementState>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

export function subscribeAchievements(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function getAchievementState(): AchievementState {
  return state
}

/** Closes the celebration on screen; the next one in the queue, if any, shows after it. */
export function dismissCelebration(): void {
  emit({ queue: state.queue.slice(1) })
}

export { localToday }

const fmt = (n: number) => n.toLocaleString('id-ID')

interface Reach { meta: BadgeMeta, count: number, sisa: number | null }
async function loadTargets(day: string, stats: Map<string, DayStats>, ctx: AchievementContext): Promise<FollowupTargets> {
  if (ctx.target) {
    return { targets: JSON.parse(ctx.target.targets), basis: ctx.target.basis as FollowupTargets['basis'], median: ctx.target.median ?? 0, record: ctx.target.record ?? 0 }
  }
  const past = [...stats.entries()].filter(([k, v]) => k < day && v.followups > 0)
  const history = past.filter(([k]) => !isSunday(k)).sort((a, b) => b[0].localeCompare(a[0])).map(([, v]) => v.followups)
  const record = Math.max(ctx.previous_record ?? 0, ...past.map(([, v]) => v.followups), 0)
  const t = computeFollowupTargets(history, record)
  await api.post('/cs/achievements/targets', { day, targets: t.targets, basis: t.basis, median: t.median, record: t.record })
  return t
}

async function loadTuntas(day: string, doneToday: number): Promise<{ due: number, doneToday: number }> {
  const [ob, fu] = await Promise.all([
    getScheduleCounts('onboarding', { statuses: ['belum'], dateTo: day }),
    getScheduleCounts('follow_ups', { statuses: ['belum'], dateTo: day }),
  ])
  return { due: ob.cp4 + ob.cp5 + fu.cp4 + fu.cp5, doneToday }
}

/** The working day before `day` with any follow-up, within a week. */
function previousWorkingCount(day: string, stats: Map<string, DayStats>): number {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(day, -i)
    if (isSunday(d)) continue
    const n = stats.get(d)?.followups ?? 0
    if (n > 0) return n
  }
  return 0
}

export async function checkAchievements(): Promise<void> {
  if (running) return
  running = true
  try {
    const day = localToday()
    const ctx = await api.get<AchievementContext>(`/cs/achievements/context${qs({ day })}`)
    const stats = dayStats(ctx.events)
    const today = stats.get(day) ?? { followups: 0, closings: 0, firstClosingAt: null, winbackClosing: false }
    const targets = await loadTargets(day, stats, ctx)
    const tuntas = await loadTuntas(day, ctx.tuntas_done)
    const earned = new Set(ctx.badges.filter(r => r.day === day).map(r => r.code))

    // Which badges today's numbers reach.
    const reach: Reach[] = []
    FOLLOWUP_BADGES.forEach((b, i) => {
      if (today.followups >= targets.targets[i]) {
        reach.push({ meta: b, count: today.followups, sisa: i < 4 ? targets.targets[i + 1] - today.followups : null })
      }
    })
    CLOSING_BADGES.forEach((b, i) => {
      if (today.closings >= CLOSING_TARGETS[i]) {
        reach.push({ meta: b, count: today.closings, sisa: i < 2 ? CLOSING_TARGETS[i + 1] - today.closings : null })
      }
    })
    if (tuntas.due === 0 && tuntas.doneToday > 0) reach.push({ meta: TUNTAS_BADGE, count: tuntas.doneToday, sisa: null })
    if (today.firstClosingAt && today.firstClosingAt.slice(11, 19) < '10:00:00') reach.push({ meta: SECRET_BADGES[0], count: today.closings, sisa: null })
    if (today.winbackClosing) reach.push({ meta: SECRET_BADGES[1], count: today.closings, sisa: null })
    const prev = previousWorkingCount(day, stats)
    if (prev > 0 && today.followups >= prev * 2 && today.followups >= targets.targets[0]) {
      reach.push({ meta: SECRET_BADGES[2], count: today.followups, sisa: null })
    }

    // Weekly and streak hang off Emas / Perunggu, including one reached in this very run.
    const goldToday = earned.has('fu3') || reach.some(r => r.meta.code === 'fu3')
    const bronzeToday = earned.has('fu1') || reach.some(r => r.meta.code === 'fu1')
    const ws = weekStart(day)
    const weekRows = ctx.badges.filter(r => r.day >= ws && r.day <= day && (r.code === 'fu3' || r.code === 'week'))
    const goldDays = new Set(weekRows.filter(r => r.code === 'fu3').map(r => r.day))
    if (goldToday) goldDays.add(day)
    const weekDone = weekRows.some(r => r.code === 'week')
    if (!weekDone && goldDays.size >= WEEK_GOLD_DAYS) reach.push({ meta: WEEK_BADGE, count: goldDays.size, sisa: null })

    const bronzeDays = [...new Set(ctx.badges.filter(r => r.code === 'fu1').map(r => r.day))]
    if (bronzeToday && !bronzeDays.includes(day)) bronzeDays.push(day)
    const streak = streakDays(bronzeDays, day)
    if (bronzeToday) {
      const idx = STREAK_MILESTONES.indexOf(streak.days as typeof STREAK_MILESTONES[number])
      if (idx >= 0) reach.push({ meta: STREAK_BADGES[idx], count: streak.days, sisa: null })
    }

    // Record the new ones; celebrate the highest follow-up and closing badge plus every other kind.
    const me = getCurrentUser()
    const csName = me?.display_name || me?.username || ''
    const fresh: (Reach & { idx: number })[] = []
    for (const r of reach) {
      if (earned.has(r.meta.code)) continue
      const recent = ctx.badges.filter(x => x.code === r.meta.code).slice(0, 45)
      const idx = pickMessageIndex(r.meta.code, recent.map(x => x.message_idx))
      const res = await api.post<{ added: boolean }>('/cs/achievements', { day, code: r.meta.code, count: r.count, message_idx: idx })
      earned.add(r.meta.code)
      if (res.added) fresh.push({ ...r, idx })
    }
    const highestOf = (group: string) => fresh.filter(f => f.meta.group === group).slice(-1)
    const toShow = [...highestOf('followup'), ...highestOf('closing'), ...fresh.filter(f => f.meta.group !== 'followup' && f.meta.group !== 'closing')]
    const celebrations = toShow.map(f => buildCelebration(f.meta, f.count, f.idx, f.sisa, csName, targets))

    emit({
      day, followups: today.followups, closings: today.closings, targets,
      earned: ALL_BADGES.filter(b => earned.has(b.code)).map(b => b.code),
      streak, weekGoldDays: goldDays.size, tuntas,
      queue: [...state.queue, ...celebrations],
    })
  } catch (e) {
    // Never let a counting problem break the page that triggered it.
    console.error('checkAchievements failed:', e)
  } finally {
    running = false
  }
}

function buildCelebration(meta: BadgeMeta, count: number, idx: number, sisa: number | null, csName: string, targets: FollowupTargets | null): Celebration {
  const message = fillMessage(BADGE_MESSAGES[meta.code][idx] ?? BADGE_MESSAGES[meta.code][0], { n: count, nama: csName, sisa })
  let title: string
  let next: string | null = null
  switch (meta.group) {
    case 'followup': {
      title = `${fmt(count)} customer hari ini`
      const i = FOLLOWUP_BADGES.findIndex(b => b.code === meta.code)
      next = i < 4 && targets ? `${fmt(targets.targets[i + 1] - count)} customer lagi ke badge ${FOLLOWUP_BADGES[i + 1].medal} (${targets.targets[i + 1]}).` : 'Semua badge follow up hari ini sudah kamu dapat.'
      break
    }
    case 'closing': {
      title = `${fmt(count)} closing hari ini`
      const i = CLOSING_BADGES.findIndex(b => b.code === meta.code)
      next = i < 2 ? `${CLOSING_TARGETS[i + 1] - count} closing lagi ke badge ${CLOSING_BADGES[i + 1].badge}.` : 'Badge closing tertinggi hari ini sudah kamu dapat.'
      break
    }
    case 'tuntas': title = 'CP4 dan CP5 hari ini tuntas'; break
    case 'week': title = `${count} hari Emas minggu ini`; break
    case 'streak': title = `${count} hari berturut-turut`; break
    default: title = `Badge rahasia: ${meta.badge}`
  }
  return { meta, title, message, next }
}

/**
 * Shows the celebration for a badge without recording anything. Dev builds only, from the devtools
 * console: `__celebrate('fu3')`, `__celebrate('cl2')`, `__celebrate('pagi')`.
 */
export function previewCelebration(code: BadgeCode, count = 42): void {
  const meta = badgeMeta(code)
  if (!meta) return
  const idx = Math.floor(Math.random() * BADGE_MESSAGES[code].length)
  emit({ queue: [...state.queue, buildCelebration(meta, count, idx, 5, 'CS Preview', { targets: [15, 30, 45, 55, 65], basis: 'default', median: 0, record: 0 })] })
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __celebrate: typeof previewCelebration }).__celebrate = previewCelebration
}

/** Badges earned this month, per code. */
export async function getMonthTally(): Promise<Partial<Record<BadgeCode, number>>> {
  const day = localToday()
  const ctx = await api.get<AchievementContext>(`/cs/achievements/context${qs({ day })}`)
  const out: Partial<Record<BadgeCode, number>> = {}
  for (const r of ctx.badges) {
    if (r.day.slice(0, 7) === day.slice(0, 7)) out[r.code as BadgeCode] = (out[r.code as BadgeCode] ?? 0) + 1
  }
  return out
}
