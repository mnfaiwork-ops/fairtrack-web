// Tauri side of "Peluang beli lagi": reads per-brand summaries, trains in a Web Worker, swaps the
// scores into customer_btyd. Runs after every CLTV refresh (cltvEngine.refreshCltvSafely), from the
// "Latih ulang" button, and once at startup when BTYD_VERSION changed. Spec "Data flow".
import { getDB, getConfig, setConfig } from '../db'
import { withDerivedWriteLock } from '../derivedWriteLock'
import {
  BTYD_SCHEMA_SQL, BTYD_VERSION, REFERENCE_DATE_SQL, SUMMARY_SQL, HOLDOUT_SQL, PREVIOUS_MODES_SQL, btydWritePlan,
} from './btydSql'
import { HOLDOUT_DAYS, addDays, type Brand, type BrandInput, type BrandResult, type RankingMode, type WorkerReply, type HoldoutRow } from './btydPipeline'
import type { SummaryRow } from './btydModel'
import { createLatestOnly, Superseded } from './btydRunner'

const VERSION_KEY = 'btyd_version'
const BRANDS: Brand[] = ['amura', 'reglow']

// Called from App.tsx right after ensureCltvSchema(). Idempotent.
export async function ensureBtydSchema(): Promise<void> {
  const d = getDB()
  for (const sql of BTYD_SCHEMA_SQL) await d.execute(sql)
}

export interface BtydStatus { running: boolean, version: number, error: string | null }
let status: BtydStatus = { running: false, version: 0, error: null }
const listeners = new Set<() => void>()

function setStatus(next: BtydStatus): void {
  status = next
  listeners.forEach(l => l())
}

export function subscribeBtydStatus(cb: () => void): () => void {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function getBtydStatus(): BtydStatus {
  return status
}

const pad = (n: number) => String(n).padStart(2, '0')
function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function localTimestamp(d = new Date()): string {
  return `${localDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

const runs = createLatestOnly()
let chain: Promise<void> = Promise.resolve()
let cancelWorker: (() => void) | null = null

export function refreshBtyd(): Promise<void> {
  const ticket = runs.next()
  cancelWorker?.()
  const run = chain.then(() => (runs.isCurrent(ticket) ? runRefresh(ticket) : undefined))
  chain = run.catch(() => {})
  return run
}

let timer: ReturnType<typeof setTimeout> | null = null

// Debounced: a CS batch import refreshes CLTV once per file, BTYD trains once for the batch.
export function scheduleBtydRefresh(delayMs = 1500): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    refreshBtyd().catch(e => console.error('BTYD refresh failed', e))
  }, delayMs)
}

// Startup: a new install or a new BTYD_VERSION trains once even without an import.
export async function ensureBtydFresh(): Promise<void> {
  try {
    if ((await getConfig(VERSION_KEY)) !== BTYD_VERSION) scheduleBtydRefresh(0)
  } catch (e) {
    console.error('BTYD freshness check failed', e)
  }
}

async function readInputs(): Promise<BrandInput[]> {
  const d = getDB()
  const today = localDay()
  const inputs: BrandInput[] = []
  for (const brand of BRANDS) {
    const [ref] = await d.select<{ referenceDate: string | null, firstDay: string | null }[]>(REFERENCE_DATE_SQL, [today, brand])
    if (!ref?.referenceDate) continue
    const calibrationEnd = addDays(ref.referenceDate, -HOLDOUT_DAYS)
    inputs.push({
      brand,
      referenceDate: ref.referenceDate,
      calibrationEnd,
      firstDay: ref.firstDay,
      full: await d.select<SummaryRow[]>(SUMMARY_SQL, [brand, ref.referenceDate, ref.referenceDate]),
      calibration: await d.select<SummaryRow[]>(SUMMARY_SQL, [brand, calibrationEnd, calibrationEnd]),
      holdout: await d.select<HoldoutRow[]>(HOLDOUT_SQL, [brand, calibrationEnd, ref.referenceDate]),
    })
  }
  return inputs
}

function computeInWorker(inputs: BrandInput[]): Promise<BrandResult[]> {
  if (inputs.length === 0) return Promise.resolve([])
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./btyd.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => { worker.terminate(); cancelWorker = null }
    cancelWorker = () => { finish(); reject(new Superseded()) }
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      finish()
      if (e.data.ok) resolve(e.data.results)
      else reject(new Error(e.data.error))
    }
    worker.onerror = e => { finish(); reject(new Error(e.message || 'BTYD worker crashed')) }
    worker.postMessage(inputs)
  })
}

async function runRefresh(ticket: number): Promise<void> {
  setStatus({ ...status, running: true, error: null })
  try {
    const inputs = await withDerivedWriteLock(readInputs)
    runs.check(ticket)
    const results = await computeInWorker(inputs)
    runs.check(ticket)
    await withDerivedWriteLock(async () => {
      runs.check(ticket)
      const d = getDB()
      const rows = await d.select<{ brand: Brand, rankingMode: RankingMode }[]>(PREVIOUS_MODES_SQL)
      const previous = Object.fromEntries(rows.map(r => [r.brand, r.rankingMode])) as Partial<Record<Brand, RankingMode>>
      for (const { sql, params } of btydWritePlan(results, localTimestamp(), previous)) await d.execute(sql, params)
    })
    await setConfig(VERSION_KEY, BTYD_VERSION)
    setStatus({ running: false, version: status.version + 1, error: null })
  } catch (e) {
    if (e instanceof Superseded) {
      setStatus({ ...status, running: false })
      return
    }
    setStatus({ running: false, version: status.version + 1, error: e instanceof Error ? e.message : String(e) })
    throw e
  }
}
