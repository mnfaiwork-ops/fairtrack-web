// Hitung ulang RFM, CLTV, BTYD, dan deteksi duplikasi berjalan di server (fairtrack:derived-run-requested).
import { api } from '../web/api'

export type DerivedPart = 'rfm' | 'cltv' | 'btyd' | 'duplicates'

interface DerivedStatus { pending: DerivedPart[], running: DerivedPart[], finished: string | null, error: string | null }

const POLL_MS = 3000

/** Cron mengambil permintaan paling lambat semenit kemudian, jadi selesainya bisa beberapa menit. */
export async function runDerived(parts: DerivedPart[]): Promise<void> {
  let status = await api.post<DerivedStatus>('/lead/derived/run', { parts })
  const waiting = () => [...status.pending, ...status.running].some(p => parts.includes(p))
  while (waiting()) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
    status = await api.get<DerivedStatus>('/lead/derived/status')
  }
  if (status.error) throw new Error(status.error)
}
