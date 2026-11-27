// Uji tampilan HP v2: login, buka tiap halaman, simpan screenshot, cek scroll samping.
// Pakai: node hp-check.mjs <folder-output> <cs|owner> [lebar=390]
// Env: HP_USER, HP_PASS (akun uji di DB verify), PLAYWRIGHT_DIR (folder node_modules berisi playwright),
//      PLAYWRIGHT_BROWSERS_PATH (cache browser), HP_BASE (default http://127.0.0.1:8011).
import { createRequire } from 'module'
const require = createRequire((process.env.PLAYWRIGHT_DIR ?? '/home/crm-sinergi/.npm/_npx/6bcb61ec6d5aea22/node_modules') + '/')
const { chromium } = require('playwright')

const BASE = process.env.HP_BASE ?? 'http://127.0.0.1:8011'
const WIDTH = Number(process.argv[4] ?? 390)
const OUT = process.argv[2]
const who = process.argv[3] // cs | owner
const routes = who === 'cs'
  ? ['dashboard', 'onboarding', 'follow-up', 'daily-tracker', 'menu', 'data-pelanggan', 'follow-up-bulanan', 'return-alert', 'todo', 'cltv', 'segmentasi', 'analisis-produk', 'laporan', 'pos', 'pesan-gabung', 'gabung-gambar', 'pengaturan']
  : ['dashboard', 'monitor-cs', 'pelanggan', 'laporan', 'menu', 'kpi-watch', 'import', 'geo-location', 'deteksi-duplikasi', 'follow-up-bulanan', 'return-alert', 'buying-pattern', 'konversi-repeat', 'cltv', 'blast-list-builder', 'cek-broadcast', 'everpro-blast', 'kirimdev-blast', 'segmentasi', 'analisis-produk', 'mom-runrate', 'forecast', 'stock', 'analisis-kombinasi', 'pengaturan']

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: WIDTH, height: WIDTH < 768 ? 844 : 900 }, deviceScaleFactor: 1 })
const errors = []
page.on('pageerror', e => errors.push(`${page.url()}: ${e.message}`))
await page.goto(BASE + '/')
await page.fill('#login-username', process.env.HP_USER ?? '')
await page.fill('#login-password', process.env.HP_PASS ?? '')
await page.keyboard.press('Enter')
await page.waitForTimeout(2500)
async function pickWs() {
  const pick = page.getByText('Pilih Workspace')
  if (await pick.count()) { await page.getByRole('button', { name: /Amura/ }).first().click(); await page.waitForTimeout(2000) }
}
await page.waitForTimeout(2000)
await pickWs()
const report = []
for (const r of routes) {
  await page.evaluate(h => { location.hash = h }, `#/${r}`)
  await pickWs()
  await page.waitForTimeout(1500)
  await page.waitForFunction(() => !/Memuat/.test(document.body.innerText), null, { timeout: 25000 }).catch(() => {})
  await page.waitForTimeout(800)
  const o = await page.evaluate(() => {
    const main = document.querySelector('.m-main') || document.scrollingElement
    const wide = []
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect()
      if (b.width > 0 && b.right > window.innerWidth + 2 && getComputedStyle(el).position !== 'fixed') {
        // abaikan isi wadah yang memang bisa digeser
        let p = el.parentElement, scroller = false
        while (p) { const ox = getComputedStyle(p).overflowX; if (ox === 'auto' || ox === 'scroll') { scroller = true; break } p = p.parentElement }
        if (!scroller) wide.push(`${el.tagName.toLowerCase()}.${(el.className && el.className.baseVal === undefined ? el.className : '').toString().slice(0, 30)} ${Math.round(b.right)}`)
      }
    }
    return { docW: document.documentElement.scrollWidth, wide: wide.slice(0, 4) }
  })
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el)
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4 && el.clientWidth > 300) {
        el.style.overflow = 'visible'; el.style.height = 'auto'; el.style.maxHeight = 'none'; el.style.flex = 'none'
        let p = el.parentElement
        while (p && p !== document.body) { p.style.height = 'auto'; p.style.maxHeight = 'none'; p.style.overflow = 'visible'; p = p.parentElement }
      }
    }
    document.documentElement.style.height = 'auto'; document.body.style.height = 'auto'
  })
  await page.screenshot({ path: `${OUT}/${who}-${r}.png`, fullPage: true })
  report.push(`${r}: docW=${o.docW}${o.wide.length ? ' LEBIH: ' + o.wide.join(' | ') : ''}`)
}
console.log(report.join('\n'))
if (errors.length) console.log('ERR\n' + errors.slice(0, 8).join('\n'))
await browser.close()
