// Menjalankan engine RFM, CLTV, dan BTYD Lead apa adanya di server, tanpa browser. Dipanggil oleh
// `php artisan fairtrack:derived-refresh`: tiap query dikirim ke PHP sebagai satu baris JSON di stdout
// dan jawabannya dibaca dari stdin, supaya penulisan ulang SQL tetap satu pintu di SqliteSql.php.
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'

interface Reply { id: number, rows?: unknown[], rowsAffected?: number, error?: string }

const waiting = new Map<number, { resolve: (r: Reply) => void, reject: (e: Error) => void }>()
let nextId = 1

function send(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function rpc(op: 'select' | 'execute', sql: string, params: unknown[]): Promise<Reply> {
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    send({ id, op, sql, params })
  })
}

createInterface({ input: process.stdin }).on('line', line => {
  const reply = JSON.parse(line) as Reply
  const pending = waiting.get(reply.id)
  waiting.delete(reply.id)
  if (reply.error) pending?.reject(new Error(reply.error))
  else pending?.resolve(reply)
})

// console.log bawaan engine tidak boleh mengotori jalur JSON di stdout.
console.log = (...args: unknown[]) => console.error(...args)

// Klien API web dipakai setConfig() di db.ts. Di sini tidak ada server HTTP, jadi PUT /config diarahkan
// langsung ke app_config.
;(globalThis as Record<string, unknown>).document = { cookie: '' }
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const match = /\/api\/config\/(.+)$/.exec(String(url))
  if (!match || init?.method !== 'PUT') throw new Error(`Tidak tersedia di server: ${String(url)}`)
  const { value } = JSON.parse(String(init.body)) as { value: string }
  await rpc('execute', 'INSERT INTO app_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [decodeURIComponent(match[1]), value])
  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch

const { setSqlTransport, setExecuteTransport } = await import('../../src/web/tauri/plugin-sql')
setSqlTransport(async (sql, params) => (await rpc('select', sql, params)).rows ?? [])
setExecuteTransport(async (sql, params) => ({ rowsAffected: (await rpc('execute', sql, params)).rowsAffected ?? 0 }))

const { getDB, setConfig } = await import('../../src/lib/db')
const { calculateRFM } = await import('../../src/lib/rfm')
const { runDuplicateDetectionBacklog } = await import('../../src/lib/duplicateDetection')
const { CLTV_REFRESH_PLAN, CLTV_VERSION, asOfNow } = await import('../../src/lib/cltvSql')
const { BTYD_VERSION, REFERENCE_DATE_SQL, SUMMARY_SQL, HOLDOUT_SQL, PREVIOUS_MODES_SQL, btydWritePlan } = await import('../../src/lib/btyd/btydSql')
const { HOLDOUT_DAYS, addDays, runBrandsSafely } = await import('../../src/lib/btyd/btydPipeline')

const pad = (n: number) => String(n).padStart(2, '0')
function wib(): Date {
  return new Date(Date.now() + 7 * 3600 * 1000)
}
function wibParts(): { day: string, timestamp: string } {
  const d = wib()
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  return { day, timestamp: `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` }
}

// SQL CLTV dan BTYD memakai dialek SQLite yang rapat (bool sebagai angka, max() skalar, tipe longgar).
// Supaya hasilnya persis desktop, SQL itu dijalankan apa adanya di SQLite memori berisi salinan kolom
// yang dipakai, lalu hasilnya ditulis ke Postgres.
const ORDER_COLUMNS = [
  'id', 'customer_id', 'brand', 'leads', 'order_at', 'status_order', 'status_fulfillment', 'product_summary',
  'total', 'shipping_fee', 'cod_fee', 'discount', 'discount_shipping_fee', 'payment_method', 'customer_district',
  'cs_new_name', 'cs_retention_name', 'finance_value', 'finance_source',
]
const REAL_COLUMNS = new Set(['total', 'shipping_fee', 'cod_fee', 'discount', 'discount_shipping_fee', 'finance_value'])
type Row = Record<string, string | number | null>

let local: DatabaseSync | null = null
const originalFinance = new Map<number, string>()

function financeKey(value: unknown, source: unknown): string {
  return `${value ?? ''}|${source ?? ''}`
}

async function localDb(): Promise<DatabaseSync> {
  if (local) return local
  const db = new DatabaseSync(':memory:')
  const defs = ORDER_COLUMNS.map(c => `${c} ${c === 'id' ? 'INTEGER PRIMARY KEY' : c === 'customer_id' ? 'INTEGER' : REAL_COLUMNS.has(c) ? 'REAL' : 'TEXT'}`)
  db.exec(`CREATE TABLE orders (${defs.join(', ')}); CREATE INDEX idx_o ON orders(customer_id)`)
  db.exec('CREATE TABLE sku_prices (id INTEGER PRIMARY KEY, brand TEXT, sku TEXT, product_name TEXT, end_user_price REAL, is_gift INTEGER, valid_from TEXT); CREATE INDEX idx_s ON sku_prices(brand, sku)')
  const d = getDB()
  const insert = db.prepare(`INSERT INTO orders VALUES (${ORDER_COLUMNS.map(() => '?').join(',')})`)
  db.exec('BEGIN')
  for (let last = 0; ;) {
    const rows = await d.select<Row[]>(`SELECT ${ORDER_COLUMNS.join(', ')} FROM orders WHERE id > $1 ORDER BY id LIMIT 20000`, [last])
    if (rows.length === 0) break
    for (const r of rows) {
      insert.run(...ORDER_COLUMNS.map(c => r[c] ?? null))
      originalFinance.set(Number(r.id), financeKey(r.finance_value, r.finance_source))
    }
    last = Number(rows[rows.length - 1].id)
  }
  const price = db.prepare('INSERT INTO sku_prices VALUES (?,?,?,?,?,?,?)')
  for (const r of await d.select<Row[]>('SELECT id, brand, sku, product_name, end_user_price, is_gift, valid_from FROM sku_prices')) {
    price.run(r.id, r.brand, r.sku, r.product_name, r.end_user_price, r.is_gift, r.valid_from)
  }
  db.exec('COMMIT')
  local = db
  return db
}

// Parameter $1 milik SQL desktop diterima SQLite sebagai parameter bernama.
function runLocal(db: DatabaseSync, sql: string, params: unknown[]): void {
  const named = Object.fromEntries(params.map((v, i) => [`$${i + 1}`, v])) as Record<string, string>
  for (const statement of sql.split(/;\s*\n/)) {
    if (statement.trim()) db.prepare(statement).run(named)
  }
}

function selectLocal<T>(db: DatabaseSync, sql: string, params: (string | number)[]): T[] {
  return db.prepare(sql).all(...params) as T[]
}

const WRITE_CHUNK = 500

async function refreshCltv(): Promise<void> {
  const db = await localDb()
  const asOf = asOfNow(wib())
  for (const { sql, params } of CLTV_REFRESH_PLAN(asOf)) runLocal(db, sql, params)

  const d = getDB()
  const changed = (db.prepare('SELECT id, finance_value, finance_source FROM orders').all() as Row[])
    .filter(r => originalFinance.get(Number(r.id)) !== financeKey(r.finance_value, r.finance_source))
  const targetColumns = (await d.select<{ column_name: string, data_type: string }[]>(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customer_cltv'`, []
  ))
  const boolColumns = new Set(targetColumns.filter(c => c.data_type === 'boolean').map(c => c.column_name))
  const known = new Set(targetColumns.map(c => c.column_name))
  const rows = db.prepare('SELECT * FROM customer_cltv').all() as Row[]
  const columns = Object.keys(rows[0] ?? {}).filter(c => known.has(c))
  const toValue = (r: Row, c: string) => (boolColumns.has(c) && r[c] !== null ? Boolean(r[c]) : r[c])

  // Satu transaksi: halaman yang sedang membaca tetap melihat data lama sampai semua selesai.
  await d.execute('BEGIN')
  try {
    for (let i = 0; i < changed.length; i += WRITE_CHUNK) {
      const chunk = changed.slice(i, i + WRITE_CHUNK)
      const params: unknown[] = []
      const values = chunk.map(r => {
        params.push(Number(r.id), r.finance_value, r.finance_source)
        return `($${params.length - 2}::bigint,$${params.length - 1}::double precision,$${params.length}::text)`
      })
      await d.execute(`UPDATE orders SET finance_value = v.column2, finance_source = v.column3 FROM (VALUES ${values.join(',')}) AS v WHERE orders.id = v.column1`, params)
    }
    await d.execute('DELETE FROM customer_cltv')
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      const chunk = rows.slice(i, i + WRITE_CHUNK)
      const params: unknown[] = []
      const values = chunk.map(r => `(${columns.map(c => { params.push(toValue(r, c)); return `$${params.length}` }).join(',')})`)
      await d.execute(`INSERT INTO customer_cltv (${columns.join(', ')}) VALUES ${values.join(',')}`, params)
    }
    await d.execute('COMMIT')
  } catch (e) {
    await d.execute('ROLLBACK').catch(() => {})
    throw e
  }
  await setConfig('cltv_version', CLTV_VERSION)
  await setConfig('cltv_as_of', asOf)
  await setConfig('cltv_refreshed_at', new Date().toISOString())
}

// Padanan readInputs + runRefresh di btydEngine.ts, tanpa Web Worker.
async function refreshBtyd(): Promise<void> {
  const db = await localDb()
  const d = getDB()
  const { day: today, timestamp } = wibParts()
  const inputs = []
  for (const brand of ['amura', 'reglow'] as const) {
    const [ref] = selectLocal<{ referenceDate: string | null, firstDay: string | null }>(db, REFERENCE_DATE_SQL, [today, brand])
    if (!ref?.referenceDate) continue
    const calibrationEnd = addDays(ref.referenceDate, -HOLDOUT_DAYS)
    inputs.push({
      brand,
      referenceDate: ref.referenceDate,
      calibrationEnd,
      firstDay: ref.firstDay,
      full: selectLocal<never>(db, SUMMARY_SQL, [brand, ref.referenceDate, ref.referenceDate]),
      calibration: selectLocal<never>(db, SUMMARY_SQL, [brand, calibrationEnd, calibrationEnd]),
      holdout: selectLocal<never>(db, HOLDOUT_SQL, [brand, calibrationEnd, ref.referenceDate]),
    })
  }
  const results = runBrandsSafely(inputs)
  const rows = await d.select<{ brand: 'amura' | 'reglow', rankingMode: 'model' | 'gabungan' | 'last_order' }[]>(PREVIOUS_MODES_SQL)
  const previous = Object.fromEntries(rows.map(r => [r.brand, r.rankingMode]))
  for (const { sql, params } of btydWritePlan(results, timestamp, previous)) await d.execute(sql, params)
  await setConfig('btyd_version', BTYD_VERSION)
}

async function detectDuplicates(): Promise<void> {
  const found = await runDuplicateDetectionBacklog()
  send({ op: 'log', message: `${found} duplikasi baru` })
}

const steps: Record<string, () => Promise<void>> = { rfm: calculateRFM, cltv: refreshCltv, btyd: refreshBtyd, duplicates: detectDuplicates }
const only = (process.argv[2] ?? 'rfm,cltv,btyd').split(',')
try {
  for (const name of only) {
    const started = Date.now()
    await steps[name]()
    send({ op: 'log', message: `${name} selesai ${Math.round((Date.now() - started) / 1000)} dtk` })
  }
  send({ op: 'done' })
} catch (e) {
  send({ op: 'failed', error: e instanceof Error ? e.message : String(e) })
}
process.exit(0)
