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
const IDLE_MS = 120_000

async function idle(page) {
  await page.waitForLoadState('networkidle', { timeout: IDLE_MS })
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

const PAGES = {
  dashboard: async page => {
    await page.goto(`${base}/#/`); await idle(page)
    for (const p of ['Bulan Lalu', '30 Hari Terakhir']) await clickButton(page, p)
  },
  'monitor-cs': async page => {
    await page.goto(`${base}/#/monitor-cs`); await idle(page)
    await page.locator('div[title^="2026-10-15:"]').click(); await idle(page)
    for (const mode of ['Retur', 'Performa', 'Compare CS', 'Aktivitas']) await clickButton(page, mode)
    const cs = await pickOption(page, 'Semua CS', 1)
    await page.locator('div[title^="2026-10-15:"]').click(); await idle(page)
    for (const mode of ['Retur', 'Performa']) await clickButton(page, mode)
    console.log(`  monitor-cs: CS terpilih ${cs}`)
  },
  'kpi-watch': async page => {
    await page.goto(`${base}/#/kpi-watch`); await idle(page)
    for (const p of ['3 Bulan Lalu', 'Custom', 'Bulan Lalu']) await clickButton(page, p)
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
await page.getByRole('button', { name: /Amura/ }).first().click()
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
