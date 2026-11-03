// Membandingkan hasil query rekaman sebagai himpunan baris (urutan diabaikan), untuk memastikan
// BEDA di replay.ts hanya urutan nilai kembar. Argumen setelah rekaman = potongan SQL yang dicek.
//
//   PARITY_SQLITE=… PARITY_BASE=… PARITY_COOKIE=… PARITY_XSRF=… npx tsx scripts/parity/multiset.ts <rekaman.jsonl> "<potongan SQL>" …
import { readFileSync } from 'node:fs'
import { env, gatewayTransport, sqliteTransport, normalize } from './harness'
const want = process.argv.slice(3)
const desktop = sqliteTransport(env('PARITY_SQLITE'))
const web = gatewayTransport(env('PARITY_BASE'), env('PARITY_COOKIE'), env('PARITY_XSRF'))
const seen = new Set<string>()
for (const line of readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)) {
  const c = JSON.parse(line); const k = c.sql + JSON.stringify(c.params ?? [])
  if (seen.has(k) || !want.some(w => c.sql.replace(/\s+/g, ' ').includes(w))) continue
  seen.add(k)
  const s = (rows: unknown[]) => rows.map(r => JSON.stringify(normalize(r))).sort()
  const a = s(await desktop(c.sql, c.params ?? [])), b = s(await web(c.sql, c.params ?? []))
  const eq = a.length === b.length && a.every((x, i) => x === b[i])
  const order = (c.sql.match(/ORDER BY[^)]*$/i) ?? [''])[0].replace(/\s+/g, ' ').slice(0, 120)
  console.log(eq ? 'MULTISET SAMA' : 'MULTISET BEDA', c.page, c.sql.replace(/\s+/g, ' ').slice(0, 60), '|', order)
  if (!eq) console.log('  desktop-only', a.filter(x => !b.includes(x)).slice(0, 3), '\n  web-only', b.filter(x => !a.includes(x)).slice(0, 3))
}
