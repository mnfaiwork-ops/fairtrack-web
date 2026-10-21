// Verifikasi paritas: fungsi data Lead yang sama dijalankan ke SQLite (snapshot desktop) dan ke
// gateway SQL web (Postgres berisi impor snapshot yang sama), lalu hasilnya dibandingkan nilai
// per nilai. Dipakai tiap halaman yang dipindah (Fase 2).
//
//   PARITY_SQLITE=<snapshot.db> PARITY_BASE=http://127.0.0.1:8001 PARITY_COOKIE='…' PARITY_XSRF='…' \
//     npx tsx scripts/parity/dashboard.ts
//   PARITY_ONLY=<regex nama kasus> menjalankan sebagian kasus saja.
import { DatabaseSync } from 'node:sqlite'
import { setSqlTransport, type SqlTransport } from '../../src/web/tauri/plugin-sql'

export interface ParityCase {
  name: string
  run: () => Promise<unknown>
}

/** Selisih yang sudah dijelaskan (data desktop rusak, fitur yang memang berbeda di web). Tetap dicetak. */
export interface ExpectedDiff {
  cases: RegExp
  paths: RegExp
  reason: string
}

export function env(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} belum diisi`)
  return v
}

export function sqliteTransport(path: string): SqlTransport {
  const db = new DatabaseSync(path, { readOnly: true })
  return async (sql, params) => {
    const bound = params.map(p => (typeof p === 'boolean' ? (p ? 1 : 0) : p === undefined ? null : p))
    return db.prepare(sql.replace(/\$(\d+)/g, '?$1')).all(...(bound as (string | number | null)[]))
  }
}

export function gatewayTransport(base: string, cookie: string, xsrf: string): SqlTransport {
  return async (sql, params) => {
    const res = await fetch(`${base}/api/lead/query`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Cookie: cookie, 'X-XSRF-TOKEN': xsrf },
      body: JSON.stringify({ sql, params }),
    })
    const body = await res.json() as { rows?: unknown[], error?: string }
    if (!res.ok) throw new Error(`gateway ${res.status}: ${body.error}\n  SQL: ${sql.replace(/\s+/g, ' ').slice(0, 400)}`)
    return body.rows ?? []
  }
}

export function normalize(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v.entries()].map(([k, x]) => [String(k), normalize(x)]))
  if (v instanceof Set) return [...v].map(normalize)
  if (Array.isArray(v)) return v.map(normalize)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalize(x)]))
  return v
}

export function diff(a: unknown, b: unknown, path: string, out: string[]): void {
  if (out.length >= 15) return
  if (typeof a === 'number' && typeof b === 'number') {
    if (Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(a))) out.push(`${path}: desktop=${a} web=${b}`)
    return
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path}: panjang desktop=${a.length} web=${b.length}`)
    for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], `${path}[${i}]`, out)
    return
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out)
    }
    return
  }
  if (a !== b) out.push(`${path}: desktop=${JSON.stringify(a)} web=${JSON.stringify(b)}`)
}

export async function runParity(title: string, cases: ParityCase[], expected: ExpectedDiff[] = []): Promise<void> {
  const desktop = sqliteTransport(env('PARITY_SQLITE'))
  const web = gatewayTransport(env('PARITY_BASE'), env('PARITY_COOKIE'), env('PARITY_XSRF'))
  const only = process.env.PARITY_ONLY ? new RegExp(process.env.PARITY_ONLY) : null
  if (only) cases = cases.filter(c => only.test(c.name))
  let failed = 0
  let explained = 0
  console.log(`== Paritas ${title}: ${cases.length} kasus`)
  for (const c of cases) {
    let a: unknown, b: unknown
    try {
      setSqlTransport(desktop)
      a = normalize(await c.run())
      setSqlTransport(web)
      b = normalize(await c.run())
    } catch (e) {
      failed++
      console.log(`GAGAL  ${c.name}\n  ${e instanceof Error ? e.message : String(e)}`)
      continue
    }
    const out: string[] = []
    diff(a, b, '', out)
    const size = Array.isArray(a) ? `${a.length} baris` : 'objek'
    const rules = expected.filter(r => r.cases.test(c.name))
    const known = out.filter(line => rules.some(r => r.paths.test(line.slice(0, line.indexOf(':')))))
    if (out.length === 0) {
      console.log(`SAMA   ${c.name} (${size})`)
    } else if (known.length === out.length) {
      explained++
      const reasons = [...new Set(rules.filter(r => known.some(l => r.paths.test(l.slice(0, l.indexOf(':'))))).map(r => r.reason))]
      console.log(`DIKET  ${c.name} (${size}): ${reasons.join('; ')}\n  ${out.slice(0, 3).join('\n  ')}`)
    } else {
      failed++
      console.log(`BEDA   ${c.name} (${size})\n  ${out.join('\n  ')}`)
    }
  }
  console.log(`== ${cases.length - failed - explained}/${cases.length} sama, ${explained} beda yang sudah dijelaskan, ${failed} beda/gagal`)
  if (failed) process.exitCode = 1
}
