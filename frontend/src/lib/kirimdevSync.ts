// Web: sinkron Kirimdev jalan di server (php artisan fairtrack:kirimdev-sync, tiap 15 menit). Modul ini
// hanya membaca statusnya dan meminta server menjalankan sinkron. Key tidak pernah sampai ke browser.
import { api } from '../web/api'
import type { Brand } from './brandStore'

export interface KirimdevBrandStatus {
  brand: Brand
  has_key: boolean
  finished_at: string | null
  accounts: number
  broadcasts: number
  recipients: number
  error: string | null
}

export interface KirimdevSyncStatus {
  running: boolean
  lastFinishedAt: string | null
  brands: KirimdevBrandStatus[]
}

const POLL_IDLE_MS = 60_000
const POLL_RUNNING_MS = 5_000

let status: KirimdevSyncStatus = { running: false, lastFinishedAt: null, brands: [] }
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null

export function getKirimdevSyncStatus(): KirimdevSyncStatus {
  return status
}

/** Selesai paling baru di antara brand; berubah tiap server menyelesaikan satu putaran. */
function latest(brands: KirimdevBrandStatus[]): string | null {
  return brands.map(b => b.finished_at).filter((t): t is string => !!t).sort().pop() ?? null
}

export async function refreshKirimdevSyncStatus(): Promise<void> {
  const res = await api.get<{ brands: KirimdevBrandStatus[], queued: boolean }>('/lead/kirimdev/status')
  status = { running: res.queued, lastFinishedAt: latest(res.brands), brands: res.brands }
  listeners.forEach(l => l())
}

function schedule() {
  if (timer) clearTimeout(timer)
  if (listeners.size === 0) { timer = null; return }
  timer = setTimeout(() => { refreshKirimdevSyncStatus().catch(() => {}).finally(schedule) }, status.running ? POLL_RUNNING_MS : POLL_IDLE_MS)
}

export function subscribeKirimdevSync(cb: () => void): () => void {
  listeners.add(cb)
  if (listeners.size === 1) refreshKirimdevSyncStatus().catch(() => {}).finally(schedule)
  return () => { listeners.delete(cb); if (listeners.size === 0) schedule() }
}

/** Minta server sinkron sekarang. Dikerjakan worker queue, biasanya mulai dalam satu menit. */
export async function syncKirimdev(): Promise<void> {
  await api.post('/lead/kirimdev/sync')
  status = { ...status, running: true }
  listeners.forEach(l => l())
  schedule()
}

/**
 * Kirimdev › Template › Refresh: server menarik ulang template nomor-nomor brand ini saja
 * (padanan syncBrandTemplates Lead 1.23.0). Kembali dengan jumlah template dan error per nomor.
 */
export async function syncBrandTemplates(brand: Brand): Promise<{ templates: number, errors: string[] }> {
  try {
    return await api.post<{ templates: number, errors: string[] }>('/lead/kirimdev/templates/refresh', { brand })
  } catch (e) {
    return { templates: 0, errors: [e instanceof Error ? e.message : String(e)] }
  }
}
