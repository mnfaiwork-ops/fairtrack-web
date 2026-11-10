// Report Weekly (A1 Retention, tab Whatsapp): the numbers and the sheet cells they land in.
// Pure code: the database lives in reportWeeklyQueries.ts, the file in reportWeeklyXlsx.ts.
//
// Rows are business days (14:00 cutoff, Sunday into Monday), so Sunday never has orders of its
// own. The team splits Monday's figures evenly over Sunday and Monday so no date in the table or
// the charts stays empty.

export type ReportScheme = 'internal' | 'finance'

export const SCHEME_LABEL: Record<ReportScheme, string> = {
  internal: 'Internal (Dengan Ongkir)',
  finance: 'Finance (Tanpa Ongkir)',
}

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
export const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

/**
 * A first week this short joins the next one: October 2026 has only Thursday the 1st before the
 * first Friday meeting, and the team reports 1-8. The user can change it per month. This default
 * keeps every month within five weeks, the number of columns the sheet has.
 */
export const DEFAULT_MERGE_FIRST_WEEK_DAYS = 2
export const MAX_WEEKS = 5

function parts(ym: string): [number, number] {
  const [y, m] = ym.split('-').map(Number)
  return [y, m]
}

export function daysInMonth(ym: string): number {
  const [y, m] = parts(ym)
  return new Date(y, m, 0).getDate()
}

export function monthName(ym: string): string {
  return MONTHS[parts(ym)[1] - 1]
}

export function monthLabel(ym: string): string {
  const [y, m] = parts(ym)
  return `${MONTHS[m - 1]} ${y}`
}

export function shortMonth(ym: string): string {
  return SHORT_MONTHS[parts(ym)[1] - 1]
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekday(ym: string, day: number): number {
  const [y, m] = parts(ym)
  return new Date(y, m - 1, day).getDay()
}

export function previousMonth(ym: string): string {
  const [y, m] = parts(ym)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

export interface WeekRange { start: number, end: number }

/** Weeks ending the day before the meeting: Friday meetings report Friday through Thursday. */
export function meetingWeeks(ym: string, meetingDay: number, mergeFirstWeekDays = DEFAULT_MERGE_FIRST_WEEK_DAYS): WeekRange[] {
  const dim = daysInMonth(ym)
  const lastWeekday = (meetingDay + 6) % 7
  const weeks: WeekRange[] = []
  let start = 1
  for (let d = 1; d <= dim; d++) {
    if (weekday(ym, d) === lastWeekday || d === dim) {
      weeks.push({ start, end: d })
      start = d + 1
    }
  }
  if (weeks.length > 1 && weeks[0].end - weeks[0].start + 1 <= mergeFirstWeekDays) {
    weeks.splice(0, 2, { start: 1, end: weeks[1].end })
  }
  return weeks
}

export function calendarWeeks(ym: string): WeekRange[] {
  const dim = daysInMonth(ym)
  const weeks: WeekRange[] = []
  for (let start = 1; start <= dim; start += 7) weeks.push({ start, end: Math.min(start + 6, dim) })
  return weeks
}

/** Parses "1-5, 6-12, 13-19". Throws with a message fit to show the user. */
export function parseCustomWeeks(text: string, ym: string): WeekRange[] {
  const dim = daysInMonth(ym)
  const weeks = text.split(',').map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^(\d{1,2})\s*-\s*(\d{1,2})$/)
    if (!m) throw new Error(`"${s}" bukan rentang tanggal. Contoh: 1-5, 6-12`)
    return { start: Number(m[1]), end: Number(m[2]) }
  })
  if (weeks.length === 0) throw new Error('Isi rentang minggu. Contoh: 1-5, 6-12')
  if (weeks.length > MAX_WEEKS) throw new Error(`Maksimal ${MAX_WEEKS} minggu`)
  weeks.forEach((w, i) => {
    if (w.start > w.end || w.start < 1 || w.end > dim) throw new Error(`Rentang ${w.start}-${w.end} di luar tanggal 1-${dim}`)
    if (i > 0 && w.start <= weeks[i - 1].end) throw new Error(`Rentang ${w.start}-${w.end} menimpa minggu sebelumnya`)
  })
  return weeks
}

/** Splits the week holding `day` right after it, or joins it to the next week if a week ends there. */
export function toggleWeekBoundary(weeks: WeekRange[], day: number): WeekRange[] {
  const i = weeks.findIndex(w => w.start <= day && day <= w.end)
  if (i < 0) return weeks
  const w = weeks[i]
  if (w.end === day) {
    const next = weeks[i + 1]
    if (!next) return weeks
    return [...weeks.slice(0, i), { start: w.start, end: next.end }, ...weeks.slice(i + 2)]
  }
  return [...weeks.slice(0, i), { start: w.start, end: day }, { start: day + 1, end: w.end }, ...weeks.slice(i + 1)]
}

export function weeksToText(weeks: WeekRange[]): string {
  return weeks.map(w => `${w.start}-${w.end}`).join(', ')
}

/**
 * The last date worth reporting: a closed month runs to its end. In the running month, today only
 * counts once its 14:00 cutoff has passed, and with a meeting day the report stops at the last
 * date before a meeting (Thursday for Friday), or at the latest date when none has come yet.
 */
export function defaultLastDay(ym: string, now: Date, meetingDay: number | null): number {
  const nowYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  if (ym < nowYm) return daysInMonth(ym)
  if (ym > nowYm) return 0
  const latest = now.getHours() >= 14 ? now.getDate() : now.getDate() - 1
  if (latest < 1) return 0
  if (meetingDay == null) return latest
  const stop = (meetingDay + 6) % 7
  for (let d = latest; d >= 1; d--) if (weekday(ym, d) === stop) return d
  return latest
}

/** The header line under the title. The meeting is named only when the data stops right before one. */
export function reportSubtitle(m: { month: string, compareMonth: string, throughDay: number }, meetingDay: number | null): string {
  if (m.throughDay < 1) return `Belum ada data untuk ${monthLabel(m.month)}.`
  const [y, mo] = parts(m.month)
  const through = new Date(y, mo - 1, m.throughDay)
  const date = (d: Date) => `${DAY_NAMES[d.getDay()]}, ${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`
  let line = `Data sampai ${date(through)} ${y}`
  if (meetingDay != null && (through.getDay() + 1) % 7 === meetingDay) {
    line += `, untuk meeting ${date(new Date(y, mo - 1, m.throughDay + 1))}`
  }
  return `${line}. Banding ${monthLabel(m.compareMonth)} tanggal 1-${m.throughDay}.`
}

export interface DayBucket { closing: number, omzet: number }

export interface DayRow {
  day: number
  closing: number
  omzet: number
  /** Null on a date with no closing. Not halved by a split: both dates keep the pair's AOV. */
  aov: number | null
  /** The undivided pair total when this date shares one, written as the sheet's `=95/2`. */
  splitOf: DayBucket | null
}

/**
 * One row per date through lastDay.
 *
 * Sunday + Monday in one month share Monday's figures. Monday the 1st keeps its own: its Sunday
 * belongs to the month before. A Sunday on the last date has nothing to share, since its orders
 * roll into next month's Monday, so it splits with Saturday instead. A running month stops at
 * Saturday rather than at a Sunday whose Monday has not happened.
 */
export function buildDailyRows(ym: string, byDay: Map<number, DayBucket>, lastDay: number): DayRow[] {
  const dim = daysInMonth(ym)
  let through = Math.min(lastDay, dim)
  if (through >= 1 && through < dim && weekday(ym, through) === 0) through -= 1

  const shared = new Map<number, DayBucket>()
  for (let d = 1; d <= through; d++) {
    if (weekday(ym, d) !== 0) continue
    const partner = d + 1 <= dim ? d + 1 : d - 1
    if (partner < 1) continue
    const pair = byDay.get(partner) ?? { closing: 0, omzet: 0 }
    shared.set(d, pair)
    shared.set(partner, pair)
  }

  const rows: DayRow[] = []
  for (let day = 1; day <= through; day++) {
    const pair = shared.get(day)
    const b = pair ?? byDay.get(day) ?? { closing: 0, omzet: 0 }
    const hasValue = b.closing > 0
    rows.push({
      day,
      closing: pair ? b.closing / 2 : b.closing,
      omzet: pair ? b.omzet / 2 : b.omzet,
      aov: hasValue ? Math.round(b.omzet / b.closing) : null,
      splitOf: pair && hasValue ? b : null,
    })
  }
  return rows
}

export interface MetricTriple { closing: number, omzet: number, aov: number }

export interface WeekResult {
  label: string
  /** False for a week the report has not reached: its column stays empty. */
  hasData: boolean
  lm: number
  target: number
  running: number
}

export interface ReportInput {
  brandLabel: string
  scheme: ReportScheme
  month: string
  compareMonth: string
  current: Map<number, DayBucket>
  previous: Map<number, DayBucket>
  lastDay: number
  weeks: WeekRange[]
  targetOmzet: number
  targetAov: number
}

export interface ReportModel extends ReportInput {
  currentRows: DayRow[]
  previousRows: DayRow[]
  /** The date the current table really reaches, and the cap on the previous month's figure. */
  throughDay: number
  currentTotal: MetricTriple
  previousTotal: MetricTriple
  previousToDate: MetricTriple
  targetClosing: number
  weekResults: WeekResult[]
}

function div(a: number, b: number): number {
  return b ? a / b : 0
}

function total(rows: DayRow[]): MetricTriple {
  const closing = rows.reduce((s, r) => s + r.closing, 0)
  const omzet = rows.reduce((s, r) => s + r.omzet, 0)
  return { closing, omzet, aov: div(omzet, closing) }
}

export function buildReport(input: ReportInput): ReportModel {
  const currentRows = buildDailyRows(input.month, input.current, input.lastDay)
  const previousRows = buildDailyRows(input.compareMonth, input.previous, daysInMonth(input.compareMonth))
  const throughDay = currentRows.length
  const sumRange = (rows: DayRow[], from: number, to: number) =>
    rows.filter(r => r.day >= from && r.day <= to).reduce((s, r) => s + r.omzet, 0)
  const dim = daysInMonth(input.month)
  const weekResults = input.weeks.map((w, i) => {
    const end = Math.min(w.end, throughDay)
    const hasData = w.start <= throughDay
    return {
      label: `${i + 1} (${w.start}-${w.end})`,
      hasData,
      lm: hasData ? sumRange(previousRows, w.start, end) : 0,
      target: hasData ? (input.targetOmzet / dim) * (end - w.start + 1) : 0,
      running: hasData ? sumRange(currentRows, w.start, end) : 0,
    }
  })
  return {
    ...input,
    currentRows,
    previousRows,
    throughDay,
    currentTotal: total(currentRows),
    previousTotal: total(previousRows),
    previousToDate: total(previousRows.filter(r => r.day <= throughDay)),
    targetClosing: div(input.targetOmzet, input.targetAov),
    weekResults,
  }
}

export interface Cell { v?: number | string, f?: string }

const FIRST_ROW = 7
const LAST_ROW = 37
const WEEK_COLS = ['F', 'G', 'H', 'I', 'J']

function dayRow(day: number): number {
  return FIRST_ROW + day - 1
}

function writeTable(cells: Map<string, Cell>, rows: DayRow[], cols: [string, string, string, string]) {
  const [dayCol, closingCol, omzetCol, aovCol] = cols
  for (let day = 1; day <= 31; day++) cells.set(`${dayCol}${dayRow(day)}`, { v: day })
  for (const r of rows) {
    const row = dayRow(r.day)
    cells.set(`${closingCol}${row}`, r.splitOf ? { f: `${r.splitOf.closing}/2`, v: r.closing } : { v: r.closing })
    cells.set(`${omzetCol}${row}`, r.splitOf ? { f: `${r.splitOf.omzet}/2`, v: r.omzet } : { v: r.omzet })
    if (r.aov != null) cells.set(`${aovCol}${row}`, { v: r.aov })
  }
}

function writeTotals(cells: Map<string, Cell>, cols: [string, string, string, string], ym: string, rows: DayRow[], t: MetricTriple) {
  const [labelCol, closingCol, omzetCol, aovCol] = cols
  const range = (c: string) => `${c}${FIRST_ROW}:${c}${LAST_ROW}`
  const filled = rows.length
  cells.set(`${labelCol}38`, { v: `Total ${monthName(ym)}` })
  cells.set(`${closingCol}38`, { f: `SUM(${range(closingCol)})`, v: t.closing })
  cells.set(`${omzetCol}38`, { f: `SUM(${range(omzetCol)})`, v: t.omzet })
  cells.set(`${aovCol}38`, { f: `ROUND(IFERROR(${omzetCol}38/${closingCol}38,0),0)`, v: Math.round(t.aov) })
  cells.set(`${closingCol}39`, { f: `ROUND(IFERROR(${closingCol}38/COUNT(${range(closingCol)}),0),0)`, v: Math.round(div(t.closing, filled)) })
  cells.set(`${omzetCol}39`, { f: `ROUND(IFERROR(${omzetCol}38/COUNT(${range(omzetCol)}),0),0)`, v: Math.round(div(t.omzet, filled)) })
  cells.set(`${aovCol}39`, { f: `${aovCol}38`, v: Math.round(t.aov) })
}

/** Every cell the report fills, keyed by reference. Formulas carry their computed value too. */
export function buildReportCells(m: ReportModel): Map<string, Cell> {
  const cells = new Map<string, Cell>()
  cells.set('A1', { v: `${m.brandLabel} - Skema ${SCHEME_LABEL[m.scheme]}` })
  cells.set('B5', { v: `Performa Repeat ${monthLabel(m.compareMonth)}` })
  cells.set('H5', { v: `Performa Repeat ${monthLabel(m.month)}` })
  writeTable(cells, m.previousRows, ['A', 'B', 'C', 'D'])
  writeTable(cells, m.currentRows, ['G', 'H', 'I', 'J'])
  writeTotals(cells, ['A', 'B', 'C', 'D'], m.compareMonth, m.previousRows, m.previousTotal)
  writeTotals(cells, ['G', 'H', 'I', 'J'], m.month, m.currentRows, m.currentTotal)

  const lastRow = m.throughDay ? dayRow(m.throughDay) : FIRST_ROW
  const prev = { ...m.previousToDate, aov: Math.round(m.previousToDate.aov) }
  const cur = { ...m.currentTotal, aov: Math.round(m.currentTotal.aov) }
  const t = { closing: m.targetClosing, omzet: m.targetOmzet, aov: m.targetAov }
  const span = m.throughDay ? ` (1-${m.throughDay})` : ''
  cells.set('A45', { v: `${shortMonth(m.compareMonth)}${span}` })
  cells.set('A46', { v: `${shortMonth(m.month)}${span}` })
  cells.set('A50', { v: 'Target' })
  cells.set('B45', { f: `SUM(B${FIRST_ROW}:B${lastRow})`, v: prev.closing })
  cells.set('C45', { f: `SUM(C${FIRST_ROW}:C${lastRow})`, v: prev.omzet })
  cells.set('D45', { f: 'ROUND(IFERROR(C45/B45,0),0)', v: Math.round(prev.aov) })
  cells.set('B46', { f: 'H38', v: cur.closing })
  cells.set('C46', { f: 'I38', v: cur.omzet })
  cells.set('D46', { f: 'J38', v: cur.aov })
  const keys = ['closing', 'omzet', 'aov'] as const
  ;(['B', 'C', 'D'] as const).forEach((c, i) => {
    const k = keys[i]
    cells.set(`${c}47`, { f: `${c}46-${c}45`, v: cur[k] - prev[k] })
    cells.set(`${c}48`, { f: `${c}46-${c}50`, v: cur[k] - t[k] })
    cells.set(`${c}49`, { f: `IFERROR(${c}46/${c}50,0)`, v: div(cur[k], t[k]) })
  })
  cells.set('B50', { f: 'IFERROR(C50/D50,0)', v: t.closing })
  cells.set('C50', { v: t.omzet })
  cells.set('D50', { v: t.aov })

  const reached = m.weekResults.filter(w => w.hasData)
  const sum = (f: (w: WeekResult) => number) => reached.reduce((s, w) => s + f(w), 0)
  m.weekResults.forEach((w, i) => {
    const c = WEEK_COLS[i]
    cells.set(`${c}61`, { v: w.label })
    if (!w.hasData) return
    const range = m.weeks[i]
    const from = dayRow(range.start)
    const to = dayRow(Math.min(range.end, m.throughDay))
    const days = Math.min(range.end, m.throughDay) - range.start + 1
    cells.set(`${c}62`, { f: `SUM(C${from}:C${to})`, v: w.lm })
    cells.set(`${c}63`, { f: `($C$50/${daysInMonth(m.month)})*${days}`, v: w.target })
    cells.set(`${c}64`, { f: `SUM(I${from}:I${to})`, v: w.running })
    cells.set(`${c}65`, { f: `${c}64-${c}62`, v: w.running - w.lm })
    cells.set(`${c}66`, { f: `${c}64-${c}63`, v: w.running - w.target })
    cells.set(`${c}67`, { f: `IFERROR((${c}64-${c}62)/${c}62,0)`, v: div(w.running - w.lm, w.lm) })
    cells.set(`${c}68`, { f: `IFERROR((${c}64-${c}63)/${c}63,0)`, v: div(w.running - w.target, w.target) })
  })
  const lm = sum(w => w.lm)
  const target = sum(w => w.target)
  const running = sum(w => w.running)
  const weekRange = (row: number) => `F${row}:J${row}`
  cells.set('K62', { f: `SUM(${weekRange(62)})`, v: lm })
  cells.set('K63', { f: `SUM(${weekRange(63)})`, v: target })
  cells.set('K64', { f: `SUM(${weekRange(64)})`, v: running })
  cells.set('K65', { f: `SUM(${weekRange(65)})`, v: running - lm })
  cells.set('K66', { f: `SUM(${weekRange(66)})`, v: running - target })
  cells.set('K67', { f: 'IFERROR((K64-K62)/K62,0)', v: div(running - lm, lm) })
  cells.set('K68', { f: 'IFERROR((K64-K63)/K63,0)', v: div(running - target, target) })
  return cells
}

/** Labels the template already holds. The paste covers the whole block, so it must carry them. */
const STATIC_LABELS: Record<string, Cell> = Object.fromEntries(Object.entries({
  A6: 'Tanggal', B6: 'Closing', C6: 'Omzet', D6: 'AOV', G6: 'Tanggal', H6: 'Closing', I6: 'Omzet', J6: 'AOV',
  A39: 'Rata - Rata Harian', G39: 'Rata - Rata Harian', A44: 'Monthly', B44: 'Closing', C44: 'GMV', D44: 'AOV',
  A47: 'Monthly Gap', A48: 'Target Gap', A49: 'Achievement', E61: 'Week', K61: 'Total', E62: 'LM Achievement',
  E63: 'Weekly Breakdown Target', E64: 'Running Rate', E65: 'vs LM Achievement', E66: 'vs Breakdown',
  E67: '% Last month', E68: '% Target',
}).map(([ref, v]) => [ref, { v }]))

const PASTE_COLUMNS = 'ABCDEFGHIJKLM'.split('')
const PASTE_LAST_ROW = 68

/**
 * Tab-separated A1:M68, pasted at A1 of the team's live Whatsapp sheet. Pasting values into the
 * existing sheet keeps its chart objects, which Slides links to, and the cell formats. Empty
 * cells are included so leftovers such as M63 are cleared.
 */
export function buildSheetPasteText(m: ReportModel): string {
  const cells = buildReportCells(m)
  const lines: string[] = []
  for (let row = 1; row <= PASTE_LAST_ROW; row++) {
    lines.push(PASTE_COLUMNS.map(col => {
      const cell = cells.get(`${col}${row}`) ?? STATIC_LABELS[`${col}${row}`]
      if (!cell) return ''
      return cell.f != null ? `=${cell.f}` : String(cell.v ?? '')
    }).join('\t'))
  }
  return lines.join('\n')
}

/** Chart legend names per chart file, so the legend says which line is which month. */
export function chartSeriesNames(m: ReportModel): Record<string, [string, string]> {
  const prev = `${shortMonth(m.compareMonth)} ${parts(m.compareMonth)[0]}`
  const cur = `${shortMonth(m.month)} ${parts(m.month)[0]}`
  return {
    'xl/charts/chart1.xml': [`Closing ${prev}`, `Closing ${cur}`],
    'xl/charts/chart2.xml': [`Omzet ${prev}`, `Omzet ${cur}`],
    'xl/charts/chart3.xml': [`AOV ${prev}`, `AOV ${cur}`],
  }
}

export function reportFileName(m: ReportModel): string {
  return `A1 Retention Data - ${m.brandLabel} - ${monthLabel(m.month)} - ${m.scheme === 'finance' ? 'Finance' : 'Internal'}.xlsx`
}
