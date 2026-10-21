// Cek Broadcast file handling: column detection, list name/date, split, output files.
//
// Run: node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/broadcastFile.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'

import {
  readSheet, detectPhoneColumn, detectNameColumn, guessListMeta, parseDateFromText, scanMembers,
  splitByHistory, windowFromDays, bisaTable, sudahTable, tableBytes,
} from './broadcastFile.ts'

// The Blast List Builder / Everpro sheet, phones stored as numbers, 26 columns wide with blanks.
function everproXlsx() {
  const header = ['Nama pembeli (wajib diisi)', 'No. Telp, contoh: 628123456789 (wajib diisi)', 'Email', 'Label 1', 'Label 2', 'Label 3', 'Label 4', 'Label 5']
  const label = 'Dwi - Loyal Customer AMTS 12/10/2026'
  const rows = [
    ['Eulis Syamsinar/LIES', 6281220082050, '', label, '', '', '', ''],
    ['Novita Sihotang', 6285270438276, '', label, '', '', '', ''],
    ['Wati', 6285710418818, '', label, '', '', '', ''],
  ]
  const ws = XLSX.utils.aoa_to_sheet([[...header, '', '', ''], ...rows])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1')
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))
}

const kirimCsv = `phone_number,name
6287871107070,Sinda/Ince
085340614449,Fatmah Dunggio
6281313567961,Hj Yk Liestiani
6287871107070,Sinda dobel
6.28E+12,Rusak
`

test('reads the Everpro sheet: phone column by header, numbers kept as exact digits', () => {
  const sheet = readSheet(everproXlsx(), 'xlsx')
  assert.equal(sheet.headers.length, 8)
  const phoneCol = detectPhoneColumn(sheet)
  assert.equal(phoneCol, 1)
  assert.equal(detectNameColumn(sheet, phoneCol), 0)
  assert.equal(sheet.rows[0][phoneCol], '6281220082050')
})

test('list name, CS and date come from Label 1', () => {
  const sheet = readSheet(everproXlsx(), 'xlsx')
  assert.deepEqual(guessListMeta(sheet, 'whatever.xlsx'), { name: 'Dwi - Loyal Customer AMTS 12/10/2026', csName: 'Dwi', date: '2026-10-12' })
})

test('a Google Sheets CSV takes its name from the file, without the Sheet1 tail', () => {
  const sheet = readSheet(kirimCsv, 'csv')
  assert.equal(detectPhoneColumn(sheet), 0)
  assert.deepEqual(guessListMeta(sheet, 'Dwi - First Customer 12_10_2026 - Sheet1.csv'),
    { name: 'Dwi - First Customer 12/10/2026', csName: 'Dwi', date: '2026-10-12' })
})

test('the same list as Everpro xlsx and Kirimdev CSV gets one name, so it is stored once', () => {
  const xlsxName = guessListMeta({ headers: ['No', 'Label 1'], rows: [['6281220082050', 'Dwi - First Customer 12/10/2026']] }, 'a.xlsx').name
  const csvName = guessListMeta({ headers: ['phone_number'], rows: [['6281220082050']] }, 'Dwi - First Customer 12_10_2026 - Sheet1.csv').name
  assert.equal(csvName, xlsxName)
})

test('a Blast List Builder file name reads back as a list name', () => {
  const sheet = { headers: ['No'], rows: [['6281220082050']] }
  assert.deepEqual(guessListMeta(sheet, 'Dwi_-_Loyal_Customer_12_10_2026.xlsx'),
    { name: 'Dwi - Loyal Customer 12/10/2026', csName: 'Dwi', date: '2026-10-12' })
})

test('dates: the formats the team uses, and nonsense rejected', () => {
  assert.equal(parseDateFromText('x 1/9/2026'), '2026-09-01')
  assert.equal(parseDateFromText('2026-10-05 list'), '2026-10-05')
  assert.equal(parseDateFromText('31/02/2026'), null)
  assert.equal(parseDateFromText('Loyal Customer'), null)
})

test('members: unique valid numbers, 08 normalized to 62, broken and duplicate rows counted', () => {
  const sheet = readSheet(kirimCsv, 'csv')
  const scan = scanMembers(sheet, 0, 1)
  assert.deepEqual(scan.members.map(m => m.phone), ['6287871107070', '6285340614449', '6281313567961'])
  assert.equal(scan.members[0].name, 'Sinda/Ince')
  assert.equal(scan.invalid, 1)
  assert.equal(scan.duplicates, 1)
})

test('a file with no header row still finds its numbers', () => {
  const sheet = readSheet('6287871107070,Sinda\n6281313567961,Liestiani\n', 'csv')
  assert.equal(sheet.rows.length, 2)
  assert.equal(detectPhoneColumn(sheet), 0)
})

test('split: sudah carries the latest hit, bisa keeps the original columns, duplicates dropped', () => {
  const sheet = readSheet(kirimCsv, 'csv')
  const hits = new Map([['6285340614449', { date: '2026-10-05', name: 'Dwi - Gold Serum 05/10/2026', count: 2 }]])
  const split = splitByHistory(sheet, 0, hits)
  assert.deepEqual(split.bisa.map(r => r.phone), ['6287871107070', '6281313567961'])
  assert.deepEqual(split.sudah.map(r => r.phone), ['6285340614449'])
  assert.equal(split.invalid.length, 1)
  assert.equal(split.duplicates, 1)

  assert.deepEqual(bisaTable(sheet, split), [['phone_number', 'name'], ['6287871107070', 'Sinda/Ince'], ['6281313567961', 'Hj Yk Liestiani']])
  assert.deepEqual(sudahTable(sheet, split)[1], ['6285340614449', 'Fatmah Dunggio', '2026-10-05', 'Dwi - Gold Serum 05/10/2026', 2])
})

test('window from days counts back from today', () => {
  assert.deepEqual(windowFromDays(7, new Date(2026, 9, 12)), { from: '2026-10-05', to: null })
  assert.deepEqual(windowFromDays(14, new Date(2026, 2, 3)), { from: '2026-02-17', to: null })
})

test('output files round-trip: CSV keeps the digits, xlsx reopens with the same rows', () => {
  const table = [['phone_number', 'name'], ['6287871107070', 'Sinda']]
  const csv = new TextDecoder().decode(tableBytes(table, 'csv'))
  assert.match(csv, /6287871107070,Sinda/)
  const back = readSheet(tableBytes(table, 'xlsx'), 'xlsx')
  assert.deepEqual(back.rows, [['6287871107070', 'Sinda']])
})

test('a 200k-row file reads without overflowing the stack', () => {
  const csv = 'phone,name\n' + Array.from({ length: 200000 }, (_, i) => `62812${String(i).padStart(7, '0')},N${i}`).join('\n')
  const sheet = readSheet(csv, 'csv')
  assert.equal(sheet.rows.length, 200000)
  assert.equal(detectPhoneColumn(sheet), 0)
})

test('semicolon and tab separated files, as Excel saves them in Indonesian locale', () => {
  for (const csv of ['nama;no hp\nSinda;081234567890\n', 'nama\tno hp\nSinda\t081234567890\n']) {
    const sheet = readSheet(csv, 'csv')
    assert.equal(detectPhoneColumn(sheet), 1)
    assert.equal(scanMembers(sheet, 1, 0).members[0].phone, '6281234567890')
  }
})

test('name column: "Nama" wins over a customer id column', () => {
  const sheet = { headers: ['customer_id', 'No HP', 'Nama Pelanggan'], rows: [['17', '6281234567890', 'Sinda']] }
  assert.equal(detectNameColumn(sheet, 1), 2)
  assert.equal(detectNameColumn({ headers: ['customer_id', 'No HP'], rows: [] }, 1), -1)
})

test('columns of money or order numbers are not mistaken for phones', () => {
  const sheet = { headers: ['Total', 'No Order', 'HP'], rows: [['62000000', '2510120001234', '081234567890'], ['6200000', '2510120001235', '081234567891']] }
  assert.equal(detectPhoneColumn(sheet), 2)
})
