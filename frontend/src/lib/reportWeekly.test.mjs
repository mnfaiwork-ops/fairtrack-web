// Run from the repo root with Node 24:
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/reportWeekly.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import * as XLSX from 'xlsx'
import { unzipSync, strFromU8 } from 'fflate'

import {
  buildDailyRows, buildReport, buildReportCells, buildSheetPasteText, calendarWeeks, defaultLastDay, meetingWeeks,
  parseCustomWeeks, reportSubtitle, toggleWeekBoundary,
} from './reportWeekly.ts'
import { buildReportWorkbook, patchSheetXml } from './reportWeeklyXlsx.ts'
import { reportDailySql } from './reportWeeklyQueries.ts'

const ranges = w => w.map(x => `${x.start}-${x.end}`).join(' ')

test('Friday meetings: November 2026 runs 1-5, 6-12 and on', () => {
  assert.equal(ranges(meetingWeeks('2026-11', 5)), '1-5 6-12 13-19 20-26 27-30')
})

test('a first week of one day joins the next: October 2026 is 1-8, as the team reports it', () => {
  assert.equal(ranges(meetingWeeks('2026-10', 5)), '1-8 9-15 16-22 23-29 30-31')
})

test('the first-week merge can be adjusted', () => {
  assert.equal(ranges(meetingWeeks('2026-10', 5, 0)), '1-1 2-8 9-15 16-22 23-29 30-31')
  assert.equal(ranges(meetingWeeks('2026-11', 5, 5)), '1-12 13-19 20-26 27-30')
})

test('clicking between two dates splits a week, clicking a week end joins it to the next', () => {
  const oct = meetingWeeks('2026-10', 5)
  assert.equal(ranges(toggleWeekBoundary(oct, 1)), '1-1 2-8 9-15 16-22 23-29 30-31')
  assert.equal(ranges(toggleWeekBoundary(oct, 8)), '1-15 16-22 23-29 30-31')
  assert.equal(ranges(toggleWeekBoundary(oct, 31)), ranges(oct))
})

test('the subtitle names the meeting only when the data stops right before one', () => {
  const m = { month: '2026-11', compareMonth: '2026-10', throughDay: 5 }
  assert.equal(reportSubtitle(m, 5), 'Data sampai Kamis, 5 Nov 2026, untuk meeting Jumat, 6 Nov. Banding Oktober 2026 tanggal 1-5.')
  assert.equal(reportSubtitle({ ...m, throughDay: 3 }, 5), 'Data sampai Selasa, 3 Nov 2026. Banding Oktober 2026 tanggal 1-3.')
  assert.equal(reportSubtitle({ ...m, throughDay: 0 }, 5), 'Belum ada data untuk November 2026.')
})

test('every month in five years fits the five week columns', () => {
  for (let y = 2026; y <= 2030; y++) for (let m = 1; m <= 12; m++) {
    const ym = `${y}-${String(m).padStart(2, '0')}`
    for (let day = 1; day <= 6; day++) assert.ok(meetingWeeks(ym, day).length <= 5, `${ym} day ${day}`)
    assert.ok(calendarWeeks(ym).length <= 5, ym)
  }
})

test('custom weeks reject bad ranges with a readable message', () => {
  assert.equal(ranges(parseCustomWeeks('1-5, 6-12', '2026-11')), '1-5 6-12')
  assert.throws(() => parseCustomWeeks('1-5, 4-12', '2026-11'), /menimpa/)
  assert.throws(() => parseCustomWeeks('1-31', '2026-11'), /di luar/)
  assert.throws(() => parseCustomWeeks('awal', '2026-11'), /bukan rentang/)
})

test('Sunday the 1st still splits with Monday the 2nd', () => {
  const rows = buildDailyRows('2026-11', new Map([[2, { closing: 95, omzet: 25425798 }]]), 2)
  assert.deepEqual(rows.map(r => [r.closing, r.omzet, r.aov]), [[47.5, 12712899, 267640], [47.5, 12712899, 267640]])
  assert.equal(rows[0].splitOf.closing, 95)
})

test('Monday the 1st keeps its figures: its Sunday is in the month before', () => {
  const rows = buildDailyRows('2026-06', new Map([[1, { closing: 10, omzet: 1000 }]]), 1)
  assert.deepEqual([rows[0].closing, rows[0].splitOf], [10, null])
})

test('Sunday on the last date splits with Saturday', () => {
  const rows = buildDailyRows('2027-01', new Map([[30, { closing: 10, omzet: 1000 }]]), 31)
  assert.deepEqual(rows.slice(29).map(r => r.closing), [5, 5])
})

test('a running month stops at Saturday, not at a Sunday whose Monday has not happened', () => {
  assert.equal(buildDailyRows('2026-11', new Map(), 8).length, 7)
})

test('the default last date follows the meeting and the 14:00 cutoff', () => {
  assert.equal(defaultLastDay('2026-11', new Date(2026, 10, 5, 14, 30), 5), 5)
  assert.equal(defaultLastDay('2026-11', new Date(2026, 10, 6, 15, 0), 5), 5)
  assert.equal(defaultLastDay('2026-11', new Date(2026, 10, 3, 15, 0), 5), 3)
  assert.equal(defaultLastDay('2026-10', new Date(2026, 10, 5, 15, 0), 5), 31)
})

function fixtureDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE orders (order_at TEXT, brand TEXT, leads TEXT, status_order TEXT, total REAL, shipping_fee REAL, cod_fee REAL, finance_value REAL, status_fulfillment TEXT)`)
  const add = db.prepare('INSERT INTO orders (order_at, brand, leads, status_order, total, shipping_fee, cod_fee, finance_value) VALUES (?,?,?,?,?,?,?,?)')
  add.run('2026-10-01 09:00:00', 'amura', 'REPEAT', 'completed', 110, 10, 0, 90)
  add.run('2026-10-01 10:00:00', 'amura', 'REPEAT', 'cancelled', 220, 20, 0, 190)
  add.run('2026-10-01 11:00:00', 'amura', 'REPEAT', 'returned', 330, 30, 0, 290)
  add.run('2026-10-01 15:00:00', 'amura', 'REPEAT', 'completed', 440, 40, 0, 390)
  add.run('2026-10-01 09:00:00', 'amura', 'Meta KCT', 'completed', 550, 50, 0, 490)
  add.run('2026-10-01 09:00:00', 'reglow', 'RO', 'completed', 660, 60, 0, 590)
  add.run('2026-10-01 09:00:00', 'reglow', 'FB BCA', 'completed', 770, 70, 0, 690)
  return db
}

test('Internal counts total with shipping, drops cancelled, keeps returned, repeat only', () => {
  const rows = fixtureDb().prepare(reportDailySql('internal').replace(/\$1/g, "'2026-10-01'").replace(/\$2/g, "'2026-10-31'").replace(/\$3/g, "'amura'")).all()
  assert.deepEqual(rows.map(r => [r.day, r.closing, r.omzet]), [[1, 2, 440], [2, 1, 440]])
})

test('Finance counts End User value, drops cancelled, keeps returned', () => {
  const rows = fixtureDb().prepare(reportDailySql('finance').replace(/\$1/g, "'2026-10-01'").replace(/\$2/g, "'2026-10-31'").replace(/\$3/g, "'amura'")).all()
  assert.deepEqual(rows.map(r => [r.day, r.closing, r.omzet]), [[1, 2, 380], [2, 1, 390]])
})

test('Reglow repeat orders carry leads RO', () => {
  const rows = fixtureDb().prepare(reportDailySql('finance').replace(/\$1/g, "'2026-10-01'").replace(/\$2/g, "'2026-10-31'").replace(/\$3/g, "'reglow'")).all()
  assert.deepEqual(rows.map(r => [r.day, r.closing, r.omzet]), [[1, 1, 590]])
})

function sampleModel() {
  return buildReport({
    brandLabel: 'Amura', scheme: 'internal', month: '2026-11', compareMonth: '2026-10',
    current: new Map([[2, { closing: 100, omzet: 26000000 }], [3, { closing: 80, omzet: 20000000 }]]),
    previous: new Map([[1, { closing: 90, omzet: 22000000 }], [2, { closing: 70, omzet: 18000000 }]]),
    lastDay: 3, weeks: meetingWeeks('2026-11', 5), targetOmzet: 740000000, targetAov: 260000,
  })
}

test('labels follow the months and the Monday split stays a formula', () => {
  const cells = buildReportCells(sampleModel())
  assert.equal(cells.get('A38').v, 'Total Oktober')
  assert.equal(cells.get('G38').v, 'Total November')
  assert.equal(cells.get('B5').v, 'Performa Repeat Oktober 2026')
  assert.deepEqual(cells.get('H7'), { f: '100/2', v: 50 })
  assert.equal(cells.get('B50').f, 'IFERROR(C50/D50,0)')
})

test('a week the report has not reached leaves its column empty, keeping the label', () => {
  const cells = buildReportCells(sampleModel())
  assert.equal(cells.get('G61').v, '2 (6-12)')
  assert.equal(cells.has('G64'), false)
  assert.equal(cells.get('F63').f, '($C$50/30)*3')
})

test('patching refuses a cell the template does not have', () => {
  assert.throws(() => patchSheetXml('<c r="A1" s="2"/>', new Map([['Z9', { v: 1 }]])), /Z9/)
})

test('the workbook keeps one sheet, three charts, styles, and holds no leftover figures', () => {
  const bytes = buildReportWorkbook(sampleModel())
  const files = unzipSync(bytes)
  assert.ok(files['xl/charts/chart3.xml'] && !files['xl/charts/chart4.xml'] && !files['xl/worksheets/sheet2.xml'])
  assert.match(strFromU8(files['xl/charts/chart2.xml']), /Omzet Okt 2026.*Omzet Nov 2026/s)
  assert.ok(strFromU8(files['xl/worksheets/sheet1.xml']).includes('<f>100/2</f><v>50</v>'))
  const wb = XLSX.read(bytes)
  assert.deepEqual(wb.SheetNames, ['Whatsapp'])
  const ws = wb.Sheets.Whatsapp
  assert.equal(ws.AB7, undefined)
  assert.equal(ws.M54, undefined)
  assert.equal(ws.E53, undefined)
  assert.equal(ws.A1.v, 'Amura - Skema Internal (Dengan Ongkir)')
})

test('the paste text is A1:M68 with cells in their sheet positions', () => {
  const rows = buildSheetPasteText(sampleModel()).split('\n').map(r => r.split('\t'))
  assert.equal(rows.length, 68)
  assert.ok(rows.every(r => r.length === 13))
  const at = ref => rows[Number(ref.slice(1)) - 1][ref.charCodeAt(0) - 65]
  assert.equal(at('H7'), '=100/2')
  assert.equal(at('H9'), '80')
  assert.equal(at('A6'), 'Tanggal')
  assert.equal(at('G38'), 'Total November')
  assert.equal(at('F64'), '=SUM(I7:I9)')
  assert.equal(at('E68'), '% Target')
  assert.equal(at('M63'), '')
})
