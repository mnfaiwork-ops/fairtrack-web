import { importWarehouseFile, inspectWarehouseFile, type ImportResult as WarehouseResult, type ImportStep, type ImportProgress, type BrandMismatch } from './importWarehouse'
import { importEverproCsv, type EverproImportResult } from './importEverpro'
import { refreshCltvSafely } from './cltvEngine'
import { importCsDb, type CsDbImportResult } from './importCsDb'

// Module-level state (not React state) so an import in flight survives navigating away from
// the Import Data page — the page component unmounts on route change, this module doesn't.

let anyImportRunning = false

interface WarehouseState { importing: boolean, step: ImportStep | null, progress: ImportProgress | null, result: WarehouseResult | null, error: string | null }
let warehouseState: WarehouseState = { importing: false, step: null, progress: null, result: null, error: null }
const warehouseListeners = new Set<() => void>()
function setWarehouseState(patch: Partial<WarehouseState>) {
  warehouseState = { ...warehouseState, ...patch }
  warehouseListeners.forEach(l => l())
}
export function subscribeWarehouseImport(cb: () => void): () => void {
  warehouseListeners.add(cb)
  return () => warehouseListeners.delete(cb)
}
export function getWarehouseImportState(): WarehouseState {
  return warehouseState
}
export async function startWarehouseImport(
  filePath: string,
  filename: string,
  confirmMismatch?: (m: BrandMismatch) => Promise<boolean>,
): Promise<void> {
  if (anyImportRunning) throw new Error('Ada proses import lain yang masih berjalan, tunggu sampai selesai.')
  anyImportRunning = true
  setWarehouseState({ importing: true, step: null, progress: null, result: null, error: null })
  try {
    const { mismatch, orders } = await inspectWarehouseFile(filePath)
    // The check happens after parsing but before the first INSERT, so declining writes nothing at
    // all — no import_batches row, no orders, nothing to undo.
    if (mismatch && confirmMismatch && !(await confirmMismatch(mismatch))) {
      setWarehouseState({ error: 'Import dibatalkan — brand file tidak cocok dengan workspace yang aktif.' })
      return
    }
    const res = await importWarehouseFile(filePath, filename, (step, progress) => setWarehouseState({ step, progress: progress ?? null }), orders)
    setWarehouseState({ result: res })
  } catch (e) {
    setWarehouseState({ error: String(e) })
  } finally {
    anyImportRunning = false
    setWarehouseState({ importing: false, step: null, progress: null })
  }
}

export interface EverproFileItem {
  filename: string
  status: 'pending' | 'importing' | 'success' | 'failed'
  result?: EverproImportResult
  error?: string
}
// `result` is the sum over the files that succeeded; `count` is the row counter of the file being
// read right now.
interface EverproState { importing: boolean, count: number, files: EverproFileItem[], result: EverproImportResult | null, error: string | null }
let everproState: EverproState = { importing: false, count: 0, files: [], result: null, error: null }
const everproListeners = new Set<() => void>()
function setEverproState(patch: Partial<EverproState>) {
  everproState = { ...everproState, ...patch }
  everproListeners.forEach(l => l())
}
export function subscribeEverproImport(cb: () => void): () => void {
  everproListeners.add(cb)
  return () => everproListeners.delete(cb)
}
export function getEverproImportState(): EverproState {
  return everproState
}
/**
 * Imports the picked Everpro CSVs one after another. Each file gets its own import batch, so a
 * wrong file can still be deleted on its own from Riwayat Import, and a file that fails does not
 * stop the ones after it.
 */
export async function startEverproImport(files: { path: string, filename: string }[]): Promise<void> {
  if (anyImportRunning) throw new Error('Ada proses import lain yang masih berjalan, tunggu sampai selesai.')
  if (files.length === 0) return
  anyImportRunning = true
  let items: EverproFileItem[] = files.map(f => ({ filename: f.filename, status: 'pending' }))
  const setItem = (i: number, patch: Partial<EverproFileItem>) => {
    items = items.map((it, j) => j === i ? { ...it, ...patch } : it)
    setEverproState({ files: items })
  }
  setEverproState({ importing: true, count: 0, files: items, result: null, error: null })
  const total: EverproImportResult = { total: 0, matched: 0, unmatched: 0 }
  try {
    for (let i = 0; i < files.length; i++) {
      setItem(i, { status: 'importing' })
      setEverproState({ count: 0 })
      try {
        const res = await importEverproCsv(files[i].path, files[i].filename, count => setEverproState({ count }))
        total.total += res.total
        total.matched += res.matched
        total.unmatched += res.unmatched
        setItem(i, { status: 'success', result: res })
      } catch (e) {
        setItem(i, { status: 'failed', error: String(e) })
      }
    }
    const failed = items.filter(it => it.status === 'failed').length
    setEverproState({
      result: total,
      error: failed > 0 ? `${failed} dari ${files.length} file gagal diimport.` : null,
    })
  } finally {
    anyImportRunning = false
    setEverproState({ importing: false })
  }
}

export interface DbBatchItem {
  filename: string
  status: 'pending' | 'importing' | 'success' | 'failed'
  result?: CsDbImportResult
  error?: string
}
interface DbBatchState { running: boolean, items: DbBatchItem[] }
let dbBatchState: DbBatchState = { running: false, items: [] }
const dbBatchListeners = new Set<() => void>()
function setDbBatchState(patch: Partial<DbBatchState>) {
  dbBatchState = { ...dbBatchState, ...patch }
  dbBatchListeners.forEach(l => l())
}
export function subscribeDbImportBatch(cb: () => void): () => void {
  dbBatchListeners.add(cb)
  return () => dbBatchListeners.delete(cb)
}
export function getDbImportBatchState(): DbBatchState {
  return dbBatchState
}

// Clears the previous batch's finished items so a fresh file pick doesn't resurrect the old
// batch's summary (see DbImportTab's handlePick in ImportData.tsx, which calls this the moment
// a new pick starts).
export function resetDbImportBatch(): void {
  setDbBatchState({ running: false, items: [] })
}

// Sequential on purpose: importCsDb dedupes customers/orders against what's already in the
// lead db, so file N's dedupe lookups must see file N-1's writes. Each file's failure is caught
// locally so one bad .db doesn't abort the rest of the batch.
export async function startDbImportBatch(files: { path: string, filename: string }[]): Promise<void> {
  if (anyImportRunning) throw new Error('Ada proses import lain yang masih berjalan, tunggu sampai selesai.')
  anyImportRunning = true
  const items: DbBatchItem[] = files.map(f => ({ filename: f.filename, status: 'pending' }))
  setDbBatchState({ running: true, items: [...items] })
  let anyMerged = false
  try {
    for (let i = 0; i < files.length; i++) {
      items[i] = { ...items[i], status: 'importing' }
      setDbBatchState({ items: [...items] })
      try {
        const res = await importCsDb(files[i].path, files[i].filename, { skipCltvRefresh: true })
        items[i] = { ...items[i], status: 'success', result: res }
        anyMerged = true
      } catch (e) {
        items[i] = { ...items[i], status: 'failed', error: String(e) }
      }
      setDbBatchState({ items: [...items] })
    }
    // One CLTV refresh for the whole batch, even if some files failed (earlier ones already merged).
    if (anyMerged) await refreshCltvSafely()
  } finally {
    anyImportRunning = false
    setDbBatchState({ running: false })
  }
}

export function isAnyImportRunning(): boolean {
  return anyImportRunning
}
