// Web: simpan lewat setConfig (PUT /api/config), bukan execute(). Baca tetap lewat gateway SQL.
import { getDB, setConfig } from './db'
import { BUSINESS_DAY } from './orderScopeSql'
import { GMV_VALUE, CANCELLED } from './gmvValue'
import { getGmvTarget, type TargetBrand } from './gmvTargets'
import { daysInMonth, type DayBucket, type ReportScheme } from './reportWeekly'

/**
 * One month per business day. Params: $1 = first date, $2 = last date, $3 = brand.
 *
 * Internal matches the team's tracker: order total with shipping, cancelled out, returned in.
 * Finance is the End User price without shipping, cancelled out (order or warehouse status) and
 * returned in, as Finance books it.
 * Both cover the WhatsApp orders the team handles: Amura tags them REPEAT, Reglow tags them RO.
 */
export function reportDailySql(scheme: ReportScheme): string {
  const bd = BUSINESS_DAY()
  const value = GMV_VALUE(scheme === 'finance' ? 'finance' : 'omzet')
  const status = scheme === 'internal' ? ` AND COALESCE(status_order, '') <> 'cancelled'` : ` AND NOT ${CANCELLED()}`
  return `SELECT CAST(strftime('%d', ${bd}) AS INTEGER) AS day, COUNT(*) AS closing, COALESCE(SUM(${value}), 0) AS omzet
    FROM orders
    WHERE ${bd} >= $1 AND ${bd} <= $2 AND brand = $3 AND leads IN ('REPEAT', 'RO')${status}
    GROUP BY day ORDER BY day`
}

export async function getReportDaily(brand: string, month: string, scheme: ReportScheme): Promise<Map<number, DayBucket>> {
  const rows = await getDB().select<{ day: number, closing: number, omzet: number }[]>(
    reportDailySql(scheme),
    [`${month}-01`, `${month}-${String(daysInMonth(month)).padStart(2, '0')}`, brand],
  )
  return new Map(rows.map(r => [Number(r.day), { closing: Number(r.closing), omzet: Math.round(Number(r.omzet)) }]))
}

export interface ReportTargets { omzet: number, aov: number }

const FINANCE_DEFAULT: Record<string, number> = { amura: 700_000_000, reglow: 400_000_000 }
const INTERNAL_DEFAULT: Record<string, number> = { amura: 740_000_000, reglow: 452_200_000 }
const AOV_DEFAULT: Record<string, number> = { 'amura:internal': 260_000 }

function targetKey(brand: string, scheme: ReportScheme, month: string): string {
  return `report_weekly_target:${brand}:${scheme}:${month}`
}

/** What the user saved for this month, else the agreed target. AOV falls back on last month's. */
export async function getReportTargets(brand: string, scheme: ReportScheme, month: string, previousAov: number): Promise<ReportTargets> {
  const rows = await getDB().select<{ value: string }[]>(`SELECT value FROM app_config WHERE key = $1`, [targetKey(brand, scheme, month)])
  if (rows[0]) {
    const saved = JSON.parse(rows[0].value) as ReportTargets
    if (saved.omzet > 0 && saved.aov > 0) return saved
  }
  const fromSettings = scheme === 'finance' ? (await getGmvTarget(brand as TargetBrand, month)).amount : null
  return {
    omzet: fromSettings ?? (scheme === 'finance' ? FINANCE_DEFAULT : INTERNAL_DEFAULT)[brand] ?? 0,
    aov: AOV_DEFAULT[`${brand}:${scheme}`] ?? Math.round(previousAov / 1000) * 1000,
  }
}

export async function saveReportTargets(brand: string, scheme: ReportScheme, month: string, targets: ReportTargets): Promise<void> {
  await setConfig(targetKey(brand, scheme, month), JSON.stringify(targets))
}

export interface ReportWeekSettings {
  mode: 'meeting' | 'calendar' | 'custom'
  meetingDay: number
  mergeFirstWeekDays: number
  customText: string
}

function weekKey(brand: string, month: string): string {
  return `report_weekly_weeks:${brand}:${month}`
}

/** The week setup is kept per month: the team adjusts it to the meetings that month really had. */
export async function getReportWeekSettings(brand: string, month: string): Promise<ReportWeekSettings | null> {
  const rows = await getDB().select<{ value: string }[]>(`SELECT value FROM app_config WHERE key = $1`, [weekKey(brand, month)])
  return rows[0] ? JSON.parse(rows[0].value) as ReportWeekSettings : null
}

export async function saveReportWeekSettings(brand: string, month: string, settings: ReportWeekSettings): Promise<void> {
  await setConfig(weekKey(brand, month), JSON.stringify(settings))
}
