// Runs the BTYD pipeline off the UI thread. Input: BrandInput[]; reply: WorkerReply.
import { runBrandsSafely, type BrandInput, type WorkerReply } from './btydPipeline'

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<BrandInput[]>) => void) | null
  postMessage: (m: WorkerReply) => void
}

ctx.onmessage = e => {
  try {
    ctx.postMessage({ ok: true, results: runBrandsSafely(e.data) })
  } catch (err) {
    ctx.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
