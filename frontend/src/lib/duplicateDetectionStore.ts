import { runDuplicateDetectionBacklog, type DetectionProgress } from './duplicateDetection'

// Module-level state (same pattern as importStore.ts) so a running analysis survives navigating
// away from the Deteksi Duplikasi page — the page component unmounts on route change, this
// module doesn't. Without this, navigating away and back showed a fresh "not running" button,
// inviting a second concurrent run against the same dup_checked=0 backlog (double-processing
// race, not just a lost-progress annoyance).
interface AnalysisState { running: boolean, result: string | null, error: string | null, progress: DetectionProgress | null }
let state: AnalysisState = { running: false, result: null, error: null, progress: null }
const listeners = new Set<() => void>()
let cancelRequested = false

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

// Cooperative cancel: already-processed batches keep their duplicate_detections rows and
// dup_checked=1 (real work, not thrown away) — this just stops picking up further batches. The
// next "Analisis Duplikasi" click resumes from wherever this left off, since it re-queries
// dup_checked=0 fresh each time.
export function cancelDuplicateAnalysis(): void {
  cancelRequested = true
}

export async function startDuplicateAnalysis(scannedCountAtStart: number): Promise<void> {
  if (state.running) return
  cancelRequested = false
  setState({ running: true, result: null, error: null, progress: { processed: 0, total: scannedCountAtStart } })
  try {
    const found = await runDuplicateDetectionBacklog({
      shouldCancel: () => cancelRequested,
      onProgress: p => setState({ progress: p }),
    })
    const processed = state.progress?.processed ?? scannedCountAtStart
    const label = cancelRequested ? 'Dihentikan' : 'Selesai'
    setState({ result: `${label} — ${processed} order dianalisis, ${found} duplikasi ditemukan.` })
  } catch (e) {
    setState({ error: String(e) })
  } finally {
    setState({ running: false, progress: null })
  }
}
