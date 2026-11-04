// Padanan cltvListsQueries.ts FT CS: nama fungsi sama, data lewat /api/cltv-lists. Predikat daftar ada
// di server (CltvListController); yang di cltvLists.ts dipakai hanya untuk label dan keterangan.
import { api, qs } from '../../web/api'
import type { TrackerStatus } from './trackerQueries'
import type { CltvListKind, CltvListRow, CltvListKey } from './cltvLists'

export type CltvBrand = 'amura' | 'reglow'

const BULK_SIZE = 500

interface Lists { lists: Record<CltvListKind, CltvListRow[]>, count: number }

const fetchLists = (brand: CltvBrand) => api.get<Lists>(`/cltv-lists${qs({ brand })}`)

export async function getAllCltvLists(brand: CltvBrand): Promise<Record<CltvListKind, CltvListRow[]>> {
  return (await fetchLists(brand)).lists
}

export async function countCltvCustomers(brand: CltvBrand): Promise<number> {
  return (await fetchLists(brand)).count
}

export async function markCltvDone(keys: CltvListKey[], channel: 'organic_wa' | 'everpro', status: TrackerStatus, note: string): Promise<void> {
  for (let i = 0; i < keys.length; i += BULK_SIZE) {
    await api.post('/cltv-lists/done', { keys: keys.slice(i, i + BULK_SIZE), channel, status, note: note || null })
  }
}

export async function markCltvSkip(keys: CltvListKey[], reason: string): Promise<void> {
  for (let i = 0; i < keys.length; i += BULK_SIZE) {
    await api.post('/cltv-lists/skip', { keys: keys.slice(i, i + BULK_SIZE), reason })
  }
}
