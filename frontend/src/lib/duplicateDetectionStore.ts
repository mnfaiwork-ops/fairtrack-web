import { getDB } from './db'
import { runDerived } from './derivedJobs'
import type { DetectionProgress } from './duplicateDetection'

// Module-level state (same pattern as importStore.ts) so a running analysis survives navigating
// away from the Deteksi Duplikasi page — the page component unmounts on route change, this
// module doesn't. Without this, navigating away and back showed a fresh "not running" button,
// inviting a second concurrent run against the same dup_checked=0 backlog (double-processing
// race, not just a lost-progress annoyance).
interface AnalysisState { running: boolean, result: string | null, error: string | null, progress: DetectionProgress | null }
let state: AnalysisState = { running: false, result: null, error: null, progress: null }
const listeners = new Set<() => void>()

function setState(patch: Partial<AnalysisState>): void {
  state = { ...state, ...patch }
  listeners.forEach(l => l())
}

export function subscribeDuplicateAnalysis(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function getDuplicateAnalysisState(): AnalysisState {
  return state
}

export async function startDuplicateAnalysis(scannedCountAtStart: number): Promise<void> {
  if (state.running) return
  setState({ running: true, result: null, error: null, progress: null })
  try {
    const [{ before }] = await getDB().select<{ before: number }[]>('SELECT COUNT(*) as before FROM duplicate_detections')
    await runDerived(['duplicates'])
    const [{ after }] = await getDB().select<{ after: number }[]>('SELECT COUNT(*) as after FROM duplicate_detections')
    setState({ result: `Selesai — ${scannedCountAtStart} order dianalisis, ${after - before} duplikasi ditemukan.` })
  } catch (e) {
    setState({ error: e instanceof Error ? e.message : String(e) })
  } finally {
    setState({ running: false })
  }
}
