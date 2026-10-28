// Menjalankan ulang query yang direkam capture.mjs ke snapshot SQLite desktop dan ke gateway web,
// lalu membandingkan baris mentahnya. Query kembar (SQL + params sama) diuji sekali.
//
//   PARITY_SQLITE=<snapshot.db> PARITY_BASE=… PARITY_COOKIE='…' PARITY_XSRF='…' \
//     npx tsx scripts/parity/replay.ts <rekaman.jsonl>
//
// Query tanpa ORDER BY di tingkat atas boleh beda urutan (SQLite dan Postgres tidak menjamin urutan); hasilnya
// dibandingkan setelah diurutkan dan dicetak "SAMA*".
import { readFileSync } from 'node:fs'
import { diff, env, gatewayTransport, normalize, sqliteTransport } from './harness'

interface Captured { page: string, sql: string, params: unknown[] }

const lines = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)
const unique = new Map<string, Captured>()
for (const line of lines) {
  const c = JSON.parse(line) as Captured
  const key = c.sql + '\u0000' + JSON.stringify(c.params ?? [])
  if (!unique.has(key)) unique.set(key, { ...c, params: c.params ?? [] })
}

const desktop = sqliteTransport(env('PARITY_SQLITE'))
const web = gatewayTransport(env('PARITY_BASE'), env('PARITY_COOKIE'), env('PARITY_XSRF'))
// Diurutkan menurut JSON-nya, tapi yang dibandingkan tetap barisnya supaya toleransi angka diff() berlaku.
const sortRows = (rows: unknown[]) => rows.map(r => [JSON.stringify(r), r] as const).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([, r]) => r)
// ORDER BY di luar kurung saja: ORDER BY di dalam OVER (...) atau subquery tidak mengatur urutan hasil.
function hasTopLevelOrderBy(sql: string): boolean {
  let s = sql.replace(/--[^\n]*/g, ' ').replace(/'(?:[^']|'')*'/g, "''")
  while (/\([^()]*\)/.test(s)) s = s.replace(/\([^()]*\)/g, ' ')
  return /order\s+by/i.test(s)
}
const label = (c: Captured) => `[${c.page}] ${c.sql.replace(/\s+/g, ' ').trim().slice(0, 140)}`
// Waktu gateway per query; yang lambat dicetak di akhir (batas statement_timeout gateway 20 detik).
const SLOW_MS = 2000
const slow: { ms: number, c: Captured }[] = []

let same = 0, failed = 0
console.log(`== Replay ${unique.size} query unik dari ${lines.length} rekaman`)
for (const c of unique.values()) {
  let a: unknown[], b: unknown[]
  try {
    a = normalize(await desktop(c.sql, c.params)) as unknown[]
    const t0 = performance.now()
    b = normalize(await web(c.sql, c.params)) as unknown[]
    const ms = performance.now() - t0
    if (ms >= SLOW_MS) slow.push({ ms, c })
  } catch (e) {
    failed++
    console.log(`GAGAL  ${label(c)}\n  params=${JSON.stringify(c.params)}\n  ${e instanceof Error ? e.message : String(e)}`)
    continue
  }
  const out: string[] = []
  diff(a, b, '', out)
  if (out.length === 0) {
    same++
    console.log(`SAMA   ${label(c)} (${a.length} baris)`)
    continue
  }
  if (!hasTopLevelOrderBy(c.sql) && a.length === b.length) {
    const sortedOut: string[] = []
    diff(sortRows(a), sortRows(b), '', sortedOut)
    if (sortedOut.length === 0) {
      same++
      console.log(`SAMA*  ${label(c)} (${a.length} baris, urutan beda)`)
      continue
    }
  }
  failed++
  console.log(`BEDA   ${label(c)} (${a.length} baris)\n  params=${JSON.stringify(c.params)}\n  ${out.join('\n  ')}`)
}
console.log(`== ${same}/${unique.size} sama, ${failed} beda/gagal`)
if (slow.length) {
  console.log(`== ${slow.length} query web >= ${SLOW_MS} ms:`)
  for (const { ms, c } of slow.sort((x, y) => y.ms - x.ms)) console.log(`  ${Math.round(ms)} ms  ${label(c)}`)
}
if (failed) process.exitCode = 1
