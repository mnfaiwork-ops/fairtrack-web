// CLTV and BTYD both rebuild derived tables from orders. tauri-plugin-sql gives no cross-call
// transaction (see rfm.ts), so the two refreshes take turns through this one queue instead of
// writing at the same time (BTYD amendment A4). A failed holder does not block the next caller.
let tail: Promise<unknown> = Promise.resolve()

export function withDerivedWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn)
  tail = run.catch(() => {})
  return run
}
