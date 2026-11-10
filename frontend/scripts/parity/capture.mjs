// Merekam semua query baca yang dikirim halaman Lead ke gateway (POST /api/lead/query) saat
// halaman dibuka dan diklik di browser, untuk diuji ulang oleh replay.ts. Dengan cara ini query
// yang ditulis langsung di komponen ikut teruji tanpa disalin ke harness.
//
//   PLAYWRIGHT_DIR=<folder node_modules/playwright> PARITY_BASE=http://127.0.0.1:8011 \
//   PARITY_USER=… PARITY_PASS=… node scripts/parity/capture.mjs <halaman,…> <keluaran.jsonl>
//
// Playwright bukan dependensi proyek; pakai salinan mana saja (mis. cache npx) lewat PLAYWRIGHT_DIR.
// Google Chrome sistem dipakai sebagai browser (PARITY_CHROME untuk path lain).
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_DIR)
const [pageArg, outPath] = process.argv.slice(2)
const base = process.env.PARITY_BASE
// Laporan > Performa CS mengirim ±7 query per CS berurutan (N+1) dan bisa jalan beberapa menit.
const IDLE_MS = Number(process.env.PARITY_IDLE_MS ?? 120_000)

// waitForLoadState('networkidle') hanya melihat navigasi, bukan fetch setelah klik. Tunggu sampai
// tidak ada request /api/ yang berjalan selama QUIET_MS (query halaman sering berantai).
const QUIET_MS = 800
const pending = new Set()
async function idle() {
  const deadline = Date.now() + IDLE_MS
  let quietSince = null
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 100))
    if (pending.size > 0) { quietSince = null; continue }
    quietSince ??= Date.now()
    if (Date.now() - quietSince >= QUIET_MS) return
  }
  const list = [...pending].map(r => `  ${r.method()} ${new URL(r.url()).pathname} ${(r.postData() ?? '').replace(/\s+/g, ' ').slice(0, 300)}`)
  throw new Error(`masih ada ${pending.size} request /api/ setelah ${IDLE_MS} ms:\n${list.join('\n')}`)
}

async function clickButton(page, name) {
  await page.getByRole('button', { name, exact: true }).first().click()
  await idle(page)
}

// Pilih opsi ke-n dari Select (komponen Lead) yang sedang menampilkan label `current`.
async function pickOption(page, current, n) {
  await clickButton(page, current)
  const options = page.locator('body > div:not(#root) button')
  const label = (await options.nth(n).innerText()).trim()
  await options.nth(n).click()
  await idle(page)
  return label
}

// Halaman analitik: buka lalu klik tiap tombol di area utama satu per satu. Tombol yang mengubah
// data atau mengunduh file dilewati.
const SKIP_BUTTON = /export|download|unduh|import|hapus|simpan|salin|kirim|buat|generate|segarkan|tarik|refresh|keluar|ganti/i
function analytics(path) {
  return async page => {
    await page.goto(`${base}/#${path}`); await idle(page)
    const seen = new Set()
    for (let round = 0; round < 25; round++) {
      const labels = (await page.locator('main button:visible').allInnerTexts()).map(t => t.trim())
      const next = labels.find(t => t && t.length < 40 && !seen.has(t) && !SKIP_BUTTON.test(t))
      if (!next) break
      seen.add(next)
      await page.locator('main button:visible', { hasText: next }).first().click({ timeout: 3000 }).catch(() => {})
      await new Promise(r => setTimeout(r, 300)); await idle(page)
    }
    console.log(`  ${path}: tombol diklik ${[...seen].join(' | ').slice(0, 300)}`)
  }
}

const PAGES = {
  import: analytics('/import'),
  pengaturan: analytics('/pengaturan'),
  'blast-list-builder': analytics('/blast-list-builder'),
  'everpro-blast': analytics('/everpro-blast'),
  'cek-broadcast': analytics('/cek-broadcast'),
  'kirimdev-blast': analytics('/kirimdev-blast'),
  stock: analytics('/stock'),
  forecast: analytics('/forecast'),
  'mom-runrate': analytics('/mom-runrate'),
  cltv: analytics('/cltv'),
  'buying-pattern': analytics('/buying-pattern'),
  'analisis-produk': analytics('/analisis-produk'),
  'analisis-kombinasi': analytics('/analisis-kombinasi'),
  'geo-location': analytics('/geo-location'),
  'konversi-repeat': analytics('/konversi-repeat'),
  dashboard: async page => {
    await page.goto(`${base}/#/`); await idle(page)
    for (const p of ['Bulan Lalu', '30 Hari Terakhir']) await clickButton(page, p)
  },
  'monitor-cs': async page => {
    await page.goto(`${base}/#/monitor-cs`); await idle(page)
    await page.locator('div[title^="2026-10-15:"]').click(); await idle(page)
    for (const mode of ['Retur', 'Performa', 'Compare CS', 'Achievement', 'Aktivitas']) await clickButton(page, mode)
    const cs = await pickOption(page, 'Semua CS', 1)
    await page.locator('div[title^="2026-10-15:"]').click(); await idle(page)
    for (const mode of ['Retur', 'Performa']) await clickButton(page, mode)
    console.log(`  monitor-cs: CS terpilih ${cs}`)
  },
  'kpi-watch': async page => {
    await page.goto(`${base}/#/kpi-watch`); await idle(page)
    for (const p of ['3 Bulan Lalu', 'Custom', 'Bulan Lalu']) await clickButton(page, p)
  },
  laporan: async page => {
    const reports = ['A. Onboarding', 'B. Follow Up Manual', 'C. Daily Tracker', 'D. Return Alert', 'E. Segmentasi & RFM', 'F. To Do', 'I. Performa CS']
    const paginated = new Set(['A. Onboarding', 'B. Follow Up Manual', 'D. Return Alert'])
    const allReports = async () => {
      for (const r of reports) {
        await clickButton(page, r)
        const next = page.getByRole('button', { name: 'Next', exact: true })
        if (paginated.has(r) && await next.isVisible() && await next.isEnabled()) { await next.click(); await idle(page) }
      }
    }
    // DatePicker kosong berlabel "Pilih tanggal"; panel kalender (portal) membuka bulan berjalan.
    const pickDate = async day => {
      await clickButton(page, 'Pilih tanggal')
      await page.locator('body > div:not(#root)').getByRole('button', { name: String(day), exact: true }).click()
      await idle(page)
    }
    await page.goto(`${base}/#/laporan`); await idle(page)
    await allReports()
    await pickDate(1); await pickDate(15)
    await allReports()
    await clickButton(page, 'A. Onboarding')
    const cs = await pickOption(page, 'Semua CS', 1)
    await allReports()
    await clickButton(page, 'Import .db & Verifikasi')
    console.log(`  laporan: CS terpilih ${cs}`)
  },
  pelanggan: async page => {
    const next = async () => { await page.getByRole('button', { name: 'Next' }).click(); await idle(page) }
    await page.goto(`${base}/#/pelanggan`); await idle(page)
    await next()
    await pickOption(page, 'Urutkan: Total spend', 1); await next()
    const segment = await pickOption(page, 'Semua Segmen', 2)
    const cs = await pickOption(page, 'Semua CS', 1)
    for (const t of ['Ada Return Alert', 'Ada Onboarding Aktif']) { await clickButton(page, t); await clickButton(page, t) }
    // Filter gabungan di atas bisa kosong; pencarian, Detail, dan ekspor dimulai dari halaman bersih.
    await page.reload(); await idle(page)
    await page.getByPlaceholder('Cari nama, HP, atau alamat...').fill('siti')
    await new Promise(r => setTimeout(r, 500)); await idle(page)
    await page.getByRole('button', { name: 'Detail', exact: true }).first().click(); await idle(page)
    // Drawer ditutup lewat overlay di kiri (tidak menangkap Escape).
    await page.mouse.click(50, 450); await idle(page)
    // Ekspor hasil pencarian (bukan seluruh pelanggan): menguji query ekspor per batch.
    await clickButton(page, 'Export .xlsx')
    console.log(`  pelanggan: segmen ${segment}, CS ${cs}`)
  },
  segmentasi: async page => {
    await page.goto(`${base}/#/segmentasi`); await idle(page)
    // Kartu segmen (7, termasuk At-Risk dan Lost terpisah sejak Lead 1.20.0): drilldown per segmen.
    const cards = ['New Customer', 'Developing', 'Active', 'Loyal', 'At-Risk', 'Lost', 'Belum Tersegmentasi']
    for (const label of cards) {
      await page.locator('div[style*="cursor: pointer"]').filter({ has: page.getByText(label, { exact: true }) }).first().click()
      await idle(page)
    }
    await page.locator('div[style*="cursor: pointer"]').filter({ has: page.getByText('Active', { exact: true }) }).first().click(); await idle(page)
    const cs = await pickOption(page, 'Semua CS', 1)
    await page.getByRole('button', { name: 'Export', exact: true }).first().click(); await idle(page)
    // Segmen tersimpan: hitungannya sudah jalan saat halaman dibuka; Load menjalankan preview builder.
    await clickButton(page, 'Buat Filter Kustom ▼')
    const loads = page.getByRole('button', { name: 'Load', exact: true })
    const n = await loads.count()
    for (let i = 0; i < n; i++) {
      await loads.nth(i).click()
      await new Promise(r => setTimeout(r, 700)); await idle(page)
    }
    console.log(`  segmentasi: CS ${cs}, ${n} segmen tersimpan di-Load`)
  },
}

const browser = await chromium.launch({ executablePath: process.env.PARITY_CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const captured = []
const problems = []
let current = 'login'
page.on('request', req => {
  if (req.method() === 'POST' && req.url().endsWith('/api/lead/query')) captured.push({ page: current, ...req.postDataJSON() })
})
const isApi = req => new URL(req.url()).pathname.startsWith('/api/')
page.on('request', req => { if (isApi(req)) pending.add(req) })
for (const ev of ['requestfinished', 'requestfailed']) page.on(ev, req => pending.delete(req))
page.on('pageerror', e => problems.push(`${current}: ${String(e).slice(0, 300)}`))
page.on('response', res => {
  if (res.url().includes('/api/') && res.status() >= 400 && !/\/auth\/me|login-stats/.test(res.url())) {
    problems.push(`${current}: HTTP ${res.status()} ${res.url().replace(/.*\/api/, '/api')}`)
  }
})

await page.goto(`${base}/`)
await page.locator('input').nth(0).fill(process.env.PARITY_USER)
await page.locator('input').nth(1).fill(process.env.PARITY_PASS)
await page.getByRole('button', { name: 'Masuk' }).click()
// Akun yang sudah pernah memilih workspace langsung masuk app (tombol "Amura" di sana justru
// pengganti workspace). Layar pilih hanya muncul untuk akun baru; pilihannya disimpan lewat PUT,
// jadi tunggu selesai supaya goto berikutnya tidak kembali ke layar itu.
const picker = page.getByText('Pilih Workspace')
await Promise.race([picker.waitFor(), page.locator('nav, aside').first().waitFor()])
if (await picker.isVisible()) {
  await Promise.all([
    page.waitForResponse(res => res.url().endsWith('/me/preferences/active_brand') && res.request().method() === 'PUT'),
    page.getByRole('button', { name: /Amura/ }).first().click(),
  ])
} else {
  const { value } = await page.evaluate(() => fetch('/api/me/preferences/active_brand').then(r => r.json()))
  if (value !== 'amura') throw new Error(`workspace aktif akun ${process.env.PARITY_USER} = ${value}, harus amura`)
}
await idle(page)

for (const name of pageArg.split(',')) {
  if (!PAGES[name]) throw new Error(`halaman tidak dikenal: ${name} (ada: ${Object.keys(PAGES).join(', ')})`)
  current = name
  const before = captured.length
  await PAGES[name](page)
  console.log(`  ${name}: ${captured.length - before} query`)
}
await browser.close()

writeFileSync(outPath, captured.map(c => JSON.stringify(c)).join('\n') + '\n')
console.log(`== ${captured.length} query direkam ke ${outPath}`)
if (problems.length) {
  console.log(`== ${problems.length} masalah di halaman:\n  ${problems.join('\n  ')}`)
  process.exitCode = 1
}
