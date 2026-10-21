// Runs a write plan the way tauri-plugin-sql does in the app: each execute() lands on whichever
// pooled connection is free, so two statements in a row can run on two connections. A connection
// that loaded the schema before another one changed it can reject DDL at prepare time: after
// "DROP TABLE x" on one connection, "ALTER TABLE x_next RENAME TO x" on the other fails with
// "there is already another table or index with this name: x" (seen live in 1.10.0, 2026-10-06).
// Alternating between two warmed connections reproduces that for any adjacent pair.
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A fresh file database (connections to ':memory:' would not share it). */
export function tempDbPath() {
  return join(mkdtempSync(join(tmpdir(), 'ft-pool-')), 'test.db')
}

export function openPool(path, size = 2) {
  const conns = Array.from({ length: size }, () => new DatabaseSync(path))
  conns[0].exec('PRAGMA journal_mode=WAL')
  return conns
}

/** Plan items are { sql, params }. `$1` placeholders bind by index, `?` placeholders by position. */
export function runPooled(conns, plan) {
  // Every connection caches the schema as it is now, like an app that has been running a while.
  for (const c of conns) c.prepare('SELECT count(*) FROM sqlite_master').get()
  plan.forEach(({ sql, params = [] }, i) => {
    const c = conns[i % conns.length]
    if (params.length === 0) c.exec(sql)
    else if (sql.includes('$1')) c.prepare(sql).run(Object.fromEntries(params.map((p, k) => [k + 1, p])))
    else c.prepare(sql).run(...params)
  })
}
