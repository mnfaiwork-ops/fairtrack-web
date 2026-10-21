/**
 * The database-to-database merge machinery shared by every importer that reads another FairTrack
 * install's .db: the CS report importer (importCsDb.ts) and the Lead-to-Lead report transfer
 * (leadTransfer.ts).
 *
 * Extracted rather than copied. Every routine here encodes a failure that was diagnosed in the
 * field — the private decompressed copy that sidesteps a read-only pick folder, the scoped
 * db.close(db.path), the batched writes that keep a 100k-row merge from taking minutes, the
 * upsert that survives two source rows colliding on one destination key. A second importer with
 * its own copy would have to rediscover all of it.
 */
import Database from '@tauri-apps/plugin-sql'
import { readFile, writeFile, remove } from '@tauri-apps/plugin-fs'
import { appLocalDataDir, join } from '@tauri-apps/api/path'
import { invoke } from '@tauri-apps/api/core'
import { sha256Bytes } from './crypto'
import { getDB } from './db'

export type Row = Record<string, unknown>
export const CHUNK_SIZE = 500

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export interface SourceDb {
  db: Database
  hash: string
  dispose: () => Promise<void>
}

async function removeQuietly(path: string): Promise<void> {
  await remove(path).catch(() => { /* nothing to clean up */ })
}

/**
 * Opens a CS export by way of a private copy inside the app's own data directory.
 *
 * A CS .db normally arrives somewhere this app cannot write: a Drive/Takeout extract owned by
 * another user, a read-only mount, a USB stick. Every CS export is in WAL mode, and SQLite must
 * create the `-wal`/`-shm` sidecars *next to the database file* even to read one — so opening the
 * pick location directly fails with SQLITE_READONLY_DIRECTORY, surfaced to the user as
 * "(code: 1544) attempt to write a readonly database" and reported as an invalid/non-FairTrack
 * file. Copying first sidesteps the source folder's permissions entirely.
 *
 * The bytes are already in memory — both callers read the whole file to hash it — so the copy
 * costs one write, not a second read. The filename carries a nonce because tauri-plugin-sql keys
 * its connection pool by path: a fixed name would let a reopened pool hand back the previous
 * file's data.
 *
 * A CS report now arrives gzipped (`fairtrack_<cs>_<date>.db.gz` — compacted, indexes dropped,
 * VACUUMed, ~81% smaller), so the copy step doubles as the decompression step: gzip magic bytes
 * mean the private copy is written by gunzipping the pick instead of copying it byte for byte.
 * Everything downstream sees an ordinary SQLite file either way, which is why this is the only
 * place that needs to know — verifyDbFile() and importCsDb() both funnel through here.
 *
 * The hash stays the hash of the file as delivered, compressed or not. It is only ever written to
 * cs_db_imports as an audit record; nothing reads it back as a duplicate guard, and row-level
 * dedup is content-based, so the same data arriving in both formats merges rather than doubling.
 */
/** gzip's magic bytes. Sniffed rather than trusted to the extension, which users rename. */
function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

export async function loadSourceDb(filePath: string): Promise<SourceDb> {
  const bytes = await readFile(filePath)
  const hash = await sha256Bytes(bytes)
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const copyPath = await join(await appLocalDataDir(), `cs-import-${nonce}.db`)
  if (isGzip(bytes)) {
    // Decompressed in Rust (see src-tauri/src/gzip.rs), not with the webview's
    // DecompressionStream: that exists in the WebKitGTK on these machines but would make importing
    // silently depend on each team machine's webview version. Reads the pick directly and writes
    // only into the app's own directory, so a read-only source folder is still fine.
    try {
      await invoke('gunzip_file', { src: filePath, dest: copyPath })
    } catch (e) {
      // A truncated or corrupted transfer fails here, part-written. Clean up before rethrowing —
      // the caller's dispose() only runs for a SourceDb this function actually returned.
      await removeQuietly(copyPath)
      throw e
    }
  } else {
    await writeFile(copyPath, bytes)
  }

  let db: Database
  try {
    db = await Database.load(`sqlite:${copyPath}`)
  } catch (e) {
    await removeQuietly(copyPath)
    throw e
  }

  return {
    db,
    hash,
    dispose: async () => {
      // Database.close() with no argument closes EVERY pool the app has open, not just this
      // one — passing db.path scopes it to just the copy's own connection. Omitting it was
      // silently killing the main lead.db pool on every .db pick, which then made every
      // subsequent query in the app (including the merge itself) fail with "attempted to acquire
      // a connection on a closed pool", and froze every page's loading state permanently.
      await db.close(db.path).catch(() => { /* best-effort cleanup */ })
      for (const p of [copyPath, `${copyPath}-wal`, `${copyPath}-shm`]) await removeQuietly(p)
    },
  }
}

// CS's local .db can drift ahead of this app's schema (new column added on their side but not
// yet migrated here, or vice versa). Filtering to columns the destination table actually has
// keeps import resilient to that drift instead of throwing "no column named X" mid-merge.
const tableColumnsCache = new Map<string, Set<string>>()
export async function getTableColumns(table: string): Promise<Set<string>> {
  const cached = tableColumnsCache.get(table)
  if (cached) return cached
  const d = getDB()
  const info = await d.select<{ name: string }[]>(`PRAGMA table_info(${table})`)
  const cols = new Set(info.map(c => c.name))
  tableColumnsCache.set(table, cols)
  return cols
}

export async function insertRow(table: string, row: Row, overrides: Row = {}): Promise<number> {
  const d = getDB()
  const destCols = await getTableColumns(table)
  const data: Row = { ...row, ...overrides }
  delete data.id
  const cols = Object.keys(data).filter(c => destCols.has(c))
  const placeholders = cols.map((_, i) => `$${i + 1}`)
  const values = cols.map(c => data[c])
  const result = await d.execute(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${placeholders.join(',')})`, values)
  return result.lastInsertId ?? 0
}

// Batch-inserts many rows in one statement per chunk and hands back their new ids, in the same
// order as `rows`. Relies on two guarantees this app already provides: every write funnels
// through db.ts's single serialized queue (no other writer can interleave mid-statement), and
// SQLite's AUTOINCREMENT assigns strictly sequential rowids to a multi-row VALUES insert in the
// order the rows are listed — so `lastInsertId` minus the chunk length gives the whole range.
export async function batchInsert(table: string, cols: string[], rows: Row[]): Promise<number[]> {
  if (rows.length === 0 || cols.length === 0) return []
  const d = getDB()
  const ids: number[] = []
  for (const part of chunk(rows, CHUNK_SIZE)) {
    const values: unknown[] = []
    const placeholders = part.map(row => {
      const base = values.length
      for (const c of cols) values.push(row[c] ?? null)
      return `(${cols.map((_, i) => `$${base + i + 1}`).join(',')})`
    })
    const result = await d.execute(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${placeholders.join(',')}`, values)
    const lastId = result.lastInsertId ?? 0
    const startId = lastId - part.length + 1
    for (let i = 0; i < part.length; i++) ids.push(startId + i)
  }
  return ids
}

/**
 * Chunked INSERT OR IGNORE, for an append-only table whose UNIQUE key IS the dedupe rule.
 *
 * Deliberately not batchUpsert: a return_handling_event is a record that something happened at a
 * point in time, so a row already present must be left exactly as it is, never refreshed from a
 * later file. Two CS reports covering the same order carry the same event, and re-importing a
 * file replays all of them — both must be no-ops, or the attempt count inflates every time
 * somebody re-imports.
 */
export async function batchInsertOrIgnore(table: string, cols: string[], rows: Row[]): Promise<void> {
  if (rows.length === 0 || cols.length === 0) return
  const d = getDB()
  for (const part of chunk(rows, CHUNK_SIZE)) {
    const values: unknown[] = []
    const placeholders = part.map(row => {
      const base = values.length
      for (const c of cols) values.push(row[c] ?? null)
      return `(${cols.map((_, i) => `$${base + i + 1}`).join(',')})`
    })
    await d.execute(`INSERT OR IGNORE INTO ${table} (${cols.join(',')}) VALUES ${placeholders.join(',')}`, values)
  }
}

/**
 * Chunked INSERT ... ON CONFLICT(<conflictCol>) DO UPDATE, for tables whose merge key carries a
 * UNIQUE constraint. Every non-key column is overwritten from the incoming row, so the CS side
 * stays the source of truth for state it owns.
 *
 * Used instead of a read-then-split-then-write pass wherever the incoming batch can itself contain
 * two rows for one key: the split cannot see a collision it is about to create, an upsert cannot
 * miss one.
 */
export async function batchUpsert(table: string, cols: string[], conflictCol: string, rows: Row[]): Promise<void> {
  if (rows.length === 0 || cols.length === 0) return
  if (!cols.includes(conflictCol)) throw new Error(`batchUpsert(${table}): conflict column ${conflictCol} missing from columns`)
  const d = getDB()
  const updatable = cols.filter(c => c !== conflictCol)
  // Nothing to merge into beyond the key itself — DO NOTHING is the only meaningful action.
  const action = updatable.length > 0
    ? `DO UPDATE SET ${updatable.map(c => `${c}=excluded.${c}`).join(', ')}`
    : 'DO NOTHING'
  for (const part of chunk(rows, CHUNK_SIZE)) {
    const values: unknown[] = []
    const placeholders = part.map(row => {
      const base = values.length
      for (const c of cols) values.push(row[c] ?? null)
      return `(${cols.map((_, i) => `$${base + i + 1}`).join(',')})`
    })
    await d.execute(
      `INSERT INTO ${table} (${cols.join(',')}) VALUES ${placeholders.join(',')} ON CONFLICT(${conflictCol}) ${action}`,
      values
    )
  }
}

// Looks up existing row ids for a batch of key values in one query per chunk, instead of one
// query per row. First match wins per key (matches the original per-row loop's `existing[0]`).
export async function fetchIdMapBy(table: string, col: string, values: string[]): Promise<Map<string, number>> {
  const d = getDB()
  const map = new Map<string, number>()
  for (const part of chunk([...new Set(values)], CHUNK_SIZE)) {
    const placeholders = part.map((_, i) => `$${i + 1}`).join(',')
    const rows = await d.select<{ id: number, key: string | number }[]>(`SELECT id, ${col} as key FROM ${table} WHERE ${col} IN (${placeholders})`, part)
    // String(): callers pass string keys and look up with string keys, but an INTEGER column comes
    // back from the driver as a JS number, so keying the map on the raw value made every lookup
    // against an integer column miss and route existing rows into the insert path.
    for (const r of rows) { const key = String(r.key); if (!map.has(key)) map.set(key, r.id) }
  }
  return map
}

